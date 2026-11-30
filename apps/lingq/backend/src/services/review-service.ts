import { getDatabase } from '../db/database';
import { TargetLanguage, WordLevel, ReviewResult, Flashcard, REVIEW_INTERVALS } from '../types';
import { levelToFluencyStage } from './vocabulary-service';
import { reconcileSeedStateAfterMastered } from './seed-service';

/**
 * Review Service - Manages spaced repetition review logic.
 * Validates: Requirements 4.1, 4.2, 4.4, 4.5, 4.6, 4.7, 4.8
 */

/**
 * Calculate the next review date based on the word's level.
 * Uses the fixed REVIEW_INTERVALS mapping.
 */
export function calculateNextReviewDate(level: WordLevel, fromDate: Date = new Date()): string {
  const intervalDays = REVIEW_INTERVALS[level];
  const next = new Date(fromDate);
  next.setDate(next.getDate() + intervalDays);
  return next.toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
}

/**
 * Ensure a review_record exists for a word.
 * Called when a word is promoted to Level 2 (e.g., via addDefinition).
 * Sets next_review_date = now + REVIEW_INTERVALS[level] days.
 */
export function ensureReviewRecord(
  wordText: string,
  language: TargetLanguage,
  level: WordLevel,
  userId?: string
): void {
  const db = getDatabase();

  let query = 'SELECT id, next_review_date FROM review_records WHERE word_text = ? AND language = ?';
  const params: any[] = [wordText, language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const existing = db.prepare(query).get(...params) as { id: number; next_review_date: string | null } | undefined;

  if (!existing) {
    const nextReviewDate = calculateNextReviewDate(level);
    db.prepare(`
      INSERT INTO review_records (user_id, word_text, language, next_review_date, consecutive_correct, consecutive_wrong, last_reviewed_at)
      VALUES (?, ?, ?, ?, 0, 0, NULL)
    `).run(userId || null, wordText, language, nextReviewDate);
  } else if (existing.next_review_date === null) {
    db.prepare('UPDATE review_records SET next_review_date = ? WHERE id = ?')
      .run(calculateNextReviewDate(level), existing.id);
  }
}

export function getDueCards(language: TargetLanguage, userId?: string): Flashcard[] {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  let sql = `
    SELECT w.text AS word, w.language, w.level,
           COALESCE(
             (SELECT wd.definition FROM word_definitions wd WHERE wd.word_text = w.text AND wd.language = w.language ${
               userId ? 'AND wd.user_id = ?' : ''
             } LIMIT 1),
             ''
           ) AS definition,
           COALESCE(
             (SELECT wc.sentence FROM word_contexts wc WHERE wc.word_text = w.text AND wc.language = w.language ${
               userId ? 'AND wc.user_id = ?' : ''
             } ORDER BY wc.id DESC LIMIT 1),
             ''
           ) AS contextSentence,
           rr.next_review_date AS nextReviewDate
    FROM words w
    INNER JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language AND (rr.user_id = w.user_id OR (rr.user_id IS NULL AND w.user_id IS NULL))
    WHERE w.language = ?
      AND w.level IN (2, 3)
      AND rr.next_review_date <= ?
  `;

  const params: any[] = [];
  if (userId) {
    params.push(userId, userId);
  }
  params.push(language, now);
  if (userId) {
    sql += ' AND w.user_id = ?';
    params.push(userId);
  }

  const rows = db.prepare(sql).all(...params) as Array<{
    word: string;
    language: string;
    level: number;
    definition: string;
    contextSentence: string;
    nextReviewDate: string;
  }>;

  return rows.map((row) => ({
    word: row.word,
    language: row.language as TargetLanguage,
    definition: row.definition,
    contextSentence: row.contextSentence,
    level: row.level as WordLevel,
    nextReviewDate: row.nextReviewDate,
  }));
}

export function getFlashcardQueue(language: TargetLanguage, userId?: string): Flashcard[] {
  const db = getDatabase();

  let sql = `
    SELECT w.text AS word, w.language, w.level,
           COALESCE(
             (SELECT wd.definition FROM word_definitions wd WHERE wd.word_text = w.text AND wd.language = w.language ${
               userId ? 'AND wd.user_id = ?' : ''
             } LIMIT 1),
             ''
           ) AS definition,
           COALESCE(
             (SELECT wc.sentence FROM word_contexts wc WHERE wc.word_text = w.text AND wc.language = w.language ${
               userId ? 'AND wc.user_id = ?' : ''
             } ORDER BY wc.id DESC LIMIT 1),
             ''
           ) AS contextSentence,
           COALESCE(rr.next_review_date, '') AS nextReviewDate
    FROM words w
    LEFT JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language AND (rr.user_id = w.user_id OR (rr.user_id IS NULL AND w.user_id IS NULL))
    WHERE w.language = ?
      AND w.level IN (2, 3)
  `;

  const params: any[] = [];
  if (userId) {
    params.push(userId, userId);
  }
  params.push(language);
  if (userId) {
    sql += ' AND w.user_id = ?';
    params.push(userId);
  }

  const rows = db.prepare(sql).all(...params) as Array<{
    word: string;
    language: string;
    level: number;
    definition: string;
    contextSentence: string;
    nextReviewDate: string;
  }>;

  return rows.map((row) => ({
    word: row.word,
    language: row.language as TargetLanguage,
    definition: row.definition,
    contextSentence: row.contextSentence,
    level: row.level as WordLevel,
    nextReviewDate: row.nextReviewDate,
  }));
}

export function getQueueSize(language: TargetLanguage, userId?: string): number {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  if (userId) {
    // The nonempty owner matches the words index expression and excludes legacy NULL owners.
    const row = db.prepare(`
      SELECT COUNT(*) AS count
      FROM review_records rr
      JOIN words w ON COALESCE(w.user_id, '') = @userId
        AND w.text = rr.word_text AND w.language = rr.language
      WHERE rr.user_id = @userId AND rr.language = @language AND rr.next_review_date <= @now
        AND w.level IN (2, 3)
    `).get({ userId, language, now }) as { count: number };
    return row.count;
  }

  const row = db.prepare(`
    SELECT COUNT(*) as count
    FROM words w
    INNER JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language AND (rr.user_id = w.user_id OR (rr.user_id IS NULL AND w.user_id IS NULL))
    WHERE w.language = ? AND w.level IN (2, 3) AND rr.next_review_date <= ?
  `).get(language, now) as { count: number };
  return row.count;
}

export function processReview(
  wordText: string,
  language: TargetLanguage,
  result: ReviewResult,
  userId?: string,
  dueAt?: string
): 'applied' | 'duplicate' | 'stale' {
  const db = getDatabase();
  return db.transaction((): 'applied' | 'duplicate' | 'stale' => {
    if (dueAt === undefined) {
      applyReviewResult(wordText, language, result, userId);
      return 'applied';
    }
    const card = db.prepare(`
      SELECT rr.id, rr.next_review_date, rs.due_at, rs.result, w.level
      FROM review_records rr
      JOIN words w ON w.user_id IS rr.user_id AND w.text = rr.word_text AND w.language = rr.language
      LEFT JOIN review_submissions rs ON rs.review_id = rr.id
      WHERE rr.user_id IS ? AND rr.word_text = ? AND rr.language = ?
    `).get(userId ?? null, wordText, language) as {
      id: number; next_review_date: string | null; due_at: string | null; result: ReviewResult | null; level: number;
    } | undefined;
    if (card?.due_at === dueAt) return card.result === result ? 'duplicate' : 'stale';
    if (!card || card.next_review_date !== dueAt || ![2, 3].includes(card.level)) return 'stale';
    applyReviewResult(wordText, language, result, userId);
    db.prepare(`
      INSERT INTO review_submissions (review_id, due_at, result) VALUES (?, ?, ?)
      ON CONFLICT(review_id) DO UPDATE SET due_at = excluded.due_at, result = excluded.result
    `).run(card.id, dueAt, result);
    return 'applied';
  }).immediate();
}

function applyReviewResult(
  wordText: string,
  language: TargetLanguage,
  result: ReviewResult,
  userId?: string
): void {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  let recordSql = 'SELECT id, consecutive_correct, consecutive_wrong FROM review_records WHERE word_text = ? AND language = ?';
  const recordParams: any[] = [wordText, language];
  if (userId) {
    recordSql += ' AND user_id = ?';
    recordParams.push(userId);
  }

  const existing = db.prepare(recordSql).get(...recordParams) as
    | { id: number; consecutive_correct: number; consecutive_wrong: number }
    | undefined;

  if (!existing) {
    const consecutiveCorrect = result === 'remembered' ? 1 : 0;
    const consecutiveWrong = result === 'forgotten' ? 1 : 0;

    let wordSql = 'SELECT level FROM words WHERE text = ? AND language = ?';
    const wordParams: any[] = [wordText, language];
    if (userId) {
      wordSql += ' AND user_id = ?';
      wordParams.push(userId);
    }
    const word = db.prepare(wordSql).get(...wordParams) as { level: number } | undefined;
    const currentLevel = (word?.level || 1) as WordLevel;
    const nextReview = calculateNextReviewDate(currentLevel);

    db.prepare(`
      INSERT INTO review_records (user_id, word_text, language, consecutive_correct, consecutive_wrong, last_reviewed_at, next_review_date)
      VALUES (?, ?, ?, ?, ?, ?, ?)
    `).run(userId || null, wordText, language, consecutiveCorrect, consecutiveWrong, now, nextReview);
    return;
  }

  let consecutiveCorrect = existing.consecutive_correct;
  let consecutiveWrong = existing.consecutive_wrong;

  if (result === 'remembered') {
    consecutiveCorrect += 1;
    consecutiveWrong = 0;
  } else {
    consecutiveWrong += 1;
    consecutiveCorrect = 0;
  }

  let wordSql = 'SELECT level FROM words WHERE text = ? AND language = ?';
  const wordParams: any[] = [wordText, language];
  if (userId) {
    wordSql += ' AND user_id = ?';
    wordParams.push(userId);
  }
  const word = db.prepare(wordSql).get(...wordParams) as { level: number } | undefined;
  let currentLevel = (word?.level || 1) as WordLevel;

  let levelChanged = false;

  if (consecutiveCorrect >= 2) {
    if (currentLevel < 4) {
      currentLevel = (currentLevel + 1) as WordLevel;
      levelChanged = true;
    } else {
      let removeSql = `
        UPDATE review_records SET consecutive_correct = 0, consecutive_wrong = 0, last_reviewed_at = ?, next_review_date = NULL
        WHERE word_text = ? AND language = ?
      `;
      const removeParams: any[] = [now, wordText, language];
      if (userId) {
        removeSql += ' AND user_id = ?';
        removeParams.push(userId);
      }
      db.prepare(removeSql).run(...removeParams);
      return;
    }
    consecutiveCorrect = 0;
    consecutiveWrong = 0;
  } else if (consecutiveWrong >= 2) {
    if (currentLevel > 2) {
      currentLevel = (currentLevel - 1) as WordLevel;
      levelChanged = true;
    }
    consecutiveCorrect = 0;
    consecutiveWrong = 0;
  }

  if (levelChanged) {
    const fluency = levelToFluencyStage(currentLevel);
    let updateWordSql = currentLevel >= 4
      ? 'UPDATE words SET level = ?, fluency_stage = ?, seed_priority = 0, updated_at = ? WHERE text = ? AND language = ?'
      : 'UPDATE words SET level = ?, fluency_stage = ?, updated_at = ? WHERE text = ? AND language = ?';
    const updateWordParams: any[] = [currentLevel, fluency, now, wordText, language];
    if (userId) {
      updateWordSql += ' AND user_id = ?';
      updateWordParams.push(userId);
    }
    db.prepare(updateWordSql).run(...updateWordParams);
    // Seed pool reconciliation (SEED-REQ-10): a review-promoted word leaves the
    // companion pool with the same semantics as a capture.
    if (currentLevel >= 4) {
      reconcileSeedStateAfterMastered(db, { word: wordText, language, userId });
    }
  }

  const nextReview = calculateNextReviewDate(currentLevel);

  let updateRecSql = `
    UPDATE review_records SET consecutive_correct = ?, consecutive_wrong = ?, last_reviewed_at = ?, next_review_date = ?
    WHERE word_text = ? AND language = ?
  `;
  const updateRecParams: any[] = [consecutiveCorrect, consecutiveWrong, now, nextReview, wordText, language];
  if (userId) {
    updateRecSql += ' AND user_id = ?';
    updateRecParams.push(userId);
  }
  db.prepare(updateRecSql).run(...updateRecParams);
}

