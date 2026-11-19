import { getDatabase } from '../db/database';
import { TargetLanguage, WordLevel, ReviewResult, Flashcard, REVIEW_INTERVALS } from '../types';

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

  let query = 'SELECT id FROM review_records WHERE word_text = ? AND language = ?';
  const params: any[] = [wordText, language];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const existing = db.prepare(query).get(...params) as { id: number } | undefined;

  if (!existing) {
    const nextReviewDate = calculateNextReviewDate(level);
    db.prepare(`
      INSERT INTO review_records (user_id, word_text, language, next_review_date, consecutive_correct, consecutive_wrong, last_reviewed_at)
      VALUES (?, ?, ?, ?, 0, 0, NULL)
    `).run(userId || null, wordText, language, nextReviewDate);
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
             } LIMIT 1),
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
             } LIMIT 1),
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

  let sql = `
    SELECT COUNT(*) as count
    FROM words w
    INNER JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language AND (rr.user_id = w.user_id OR (rr.user_id IS NULL AND w.user_id IS NULL))
    WHERE w.language = ? AND w.level IN (2, 3) AND rr.next_review_date <= ?
  `;
  const params: any[] = [language, now];

  if (userId) {
    sql += ' AND w.user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(sql).get(...params) as { count: number };
  return row.count;
}

export function processReview(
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
    if (currentLevel > 1) {
      currentLevel = (currentLevel - 1) as WordLevel;
      levelChanged = true;
    }
    consecutiveCorrect = 0;
    consecutiveWrong = 0;
  }

  if (levelChanged) {
    let updateWordSql = 'UPDATE words SET level = ?, updated_at = ? WHERE text = ? AND language = ?';
    const updateWordParams: any[] = [currentLevel, now, wordText, language];
    if (userId) {
      updateWordSql += ' AND user_id = ?';
      updateWordParams.push(userId);
    }
    db.prepare(updateWordSql).run(...updateWordParams);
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

