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
export function ensureReviewRecord(wordText: string, language: TargetLanguage, level: WordLevel): void {
  const db = getDatabase();

  const existing = db.prepare(
    'SELECT id FROM review_records WHERE word_text = ? AND language = ?'
  ).get(wordText, language) as { id: number } | undefined;

  if (!existing) {
    const nextReviewDate = calculateNextReviewDate(level);
    db.prepare(`
      INSERT INTO review_records (word_text, language, next_review_date, consecutive_correct, consecutive_wrong, last_reviewed_at)
      VALUES (?, ?, ?, 0, 0, NULL)
    `).run(wordText, language, nextReviewDate);
  }
}

/**
 * Get the flashcard queue for a given language.
 * Only includes Level 2 and Level 3 words that are due for review.
 */
export function getDueCards(language: TargetLanguage): Flashcard[] {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const rows = db.prepare(`
    SELECT w.text AS word, w.language, w.level,
           COALESCE(
             (SELECT wd.definition FROM word_definitions wd WHERE wd.word_text = w.text AND wd.language = w.language LIMIT 1),
             ''
           ) AS definition,
           COALESCE(
             (SELECT wc.sentence FROM word_contexts wc WHERE wc.word_text = w.text AND wc.language = w.language LIMIT 1),
             ''
           ) AS contextSentence,
           rr.next_review_date AS nextReviewDate
    FROM words w
    INNER JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language
    WHERE w.language = ?
      AND w.level IN (2, 3)
      AND rr.next_review_date <= ?
  `).all(language, now) as Array<{
    word: string;
    language: string;
    level: number;
    definition: string;
    contextSentence: string;
    nextReviewDate: string;
  }>;

  return rows.map(row => ({
    word: row.word,
    language: row.language as TargetLanguage,
    definition: row.definition,
    contextSentence: row.contextSentence,
    level: row.level as WordLevel,
    nextReviewDate: row.nextReviewDate,
  }));
}

/**
 * Get all words in the flashcard queue (Level 2 and Level 3) for a language,
 * regardless of whether they are due.
 */
export function getFlashcardQueue(language: TargetLanguage): Flashcard[] {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT w.text AS word, w.language, w.level,
           COALESCE(
             (SELECT wd.definition FROM word_definitions wd WHERE wd.word_text = w.text AND wd.language = w.language LIMIT 1),
             ''
           ) AS definition,
           COALESCE(
             (SELECT wc.sentence FROM word_contexts wc WHERE wc.word_text = w.text AND wc.language = w.language LIMIT 1),
             ''
           ) AS contextSentence,
           COALESCE(rr.next_review_date, '') AS nextReviewDate
    FROM words w
    LEFT JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language
    WHERE w.language = ?
      AND w.level IN (2, 3)
  `).all(language) as Array<{
    word: string;
    language: string;
    level: number;
    definition: string;
    contextSentence: string;
    nextReviewDate: string;
  }>;

  return rows.map(row => ({
    word: row.word,
    language: row.language as TargetLanguage,
    definition: row.definition,
    contextSentence: row.contextSentence,
    level: row.level as WordLevel,
    nextReviewDate: row.nextReviewDate,
  }));
}

/**
 * Get the count of words due for review in a language.
 */
export function getQueueSize(language: TargetLanguage): number {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const row = db.prepare(`
    SELECT COUNT(*) as count
    FROM words w
    INNER JOIN review_records rr ON rr.word_text = w.text AND rr.language = w.language
    WHERE w.language = ? AND w.level IN (2, 3) AND rr.next_review_date <= ?
  `).get(language, now) as { count: number };

  return row.count;
}

/**
 * Process a review result for a word.
 * 
 * Business rules for consecutive results:
 * - 2× remembered (✅✅) → level +1 (max 4), reset consecutive counts, update next_review_date
 * - 2× forgotten (❌❌) → level -1 (floor at 1), reset consecutive counts, update next_review_date
 * - Mixed (❌✅ or ✅❌) → level unchanged, reset the opposite counter
 * 
 * When a word passes Level 4 (already at 4 and gets 2× remembered), remove from review queue
 * (set next_review_date to NULL so it won't appear in due cards).
 * 
 * Validates: Requirements 4.4, 4.5, 4.6
 */
export function processReview(wordText: string, language: TargetLanguage, result: ReviewResult): void {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  // Ensure the review record exists for this word
  const existing = db.prepare(
    'SELECT id, consecutive_correct, consecutive_wrong FROM review_records WHERE word_text = ? AND language = ?'
  ).get(wordText, language) as { id: number; consecutive_correct: number; consecutive_wrong: number } | undefined;

  if (!existing) {
    // Create a new review record
    const consecutiveCorrect = result === 'remembered' ? 1 : 0;
    const consecutiveWrong = result === 'forgotten' ? 1 : 0;

    // Get current word level
    const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get(wordText, language) as { level: number } | undefined;
    const currentLevel = (word?.level || 1) as WordLevel;
    const nextReview = calculateNextReviewDate(currentLevel);

    db.prepare(`
      INSERT INTO review_records (word_text, language, consecutive_correct, consecutive_wrong, last_reviewed_at, next_review_date)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(wordText, language, consecutiveCorrect, consecutiveWrong, now, nextReview);
    return;
  }

  // Update existing review record
  let consecutiveCorrect = existing.consecutive_correct;
  let consecutiveWrong = existing.consecutive_wrong;

  if (result === 'remembered') {
    consecutiveCorrect += 1;
    consecutiveWrong = 0; // Reset opposite counter
  } else {
    consecutiveWrong += 1;
    consecutiveCorrect = 0; // Reset opposite counter
  }

  // Get current word level
  const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get(wordText, language) as { level: number } | undefined;
  let currentLevel = (word?.level || 1) as WordLevel;

  let levelChanged = false;

  // Check if we've hit 2 consecutive same results
  if (consecutiveCorrect >= 2) {
    // 2× remembered → level +1
    if (currentLevel < 4) {
      currentLevel = (currentLevel + 1) as WordLevel;
      levelChanged = true;
    } else {
      // Already at Level 4 with 2× remembered → remove from review queue
      db.prepare(`
        UPDATE review_records SET consecutive_correct = 0, consecutive_wrong = 0, last_reviewed_at = ?, next_review_date = NULL
        WHERE word_text = ? AND language = ?
      `).run(now, wordText, language);
      return;
    }
    // Reset consecutive counts after level change
    consecutiveCorrect = 0;
    consecutiveWrong = 0;
  } else if (consecutiveWrong >= 2) {
    // 2× forgotten → level -1 (floor at 1)
    if (currentLevel > 1) {
      currentLevel = (currentLevel - 1) as WordLevel;
      levelChanged = true;
    }
    // Reset consecutive counts after level change (or attempted change at floor)
    consecutiveCorrect = 0;
    consecutiveWrong = 0;
  }

  // Update word level in words table if it changed
  if (levelChanged) {
    db.prepare(`
      UPDATE words SET level = ?, updated_at = ? WHERE text = ? AND language = ?
    `).run(currentLevel, now, wordText, language);
  }

  // Calculate next review date based on (potentially new) level
  const nextReview = calculateNextReviewDate(currentLevel);

  // Update the review record
  db.prepare(`
    UPDATE review_records SET consecutive_correct = ?, consecutive_wrong = ?, last_reviewed_at = ?, next_review_date = ?
    WHERE word_text = ? AND language = ?
  `).run(consecutiveCorrect, consecutiveWrong, now, nextReview, wordText, language);
}
