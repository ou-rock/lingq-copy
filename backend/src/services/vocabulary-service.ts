import { getDatabase } from '../db/database';
import { TargetLanguage, WordLevel, WordStatus } from '../types';
import { isPunctuationOnly } from './import-service';
import { ensureReviewRecord } from './review-service';

/**
 * Vocabulary Service - Manages word statuses and definitions.
 * Uses (text, language) as unique key for cross-article sharing.
 * Validates: Requirements 2.2, 2.3, 2.4, 2.5, 2.6, 9.1, 9.2
 */

/**
 * Get the current word status for a given word and language.
 * Returns null if the word has not been encountered yet.
 */
export function getWordStatus(text: string, language: TargetLanguage): WordStatus | null {
  const db = getDatabase();
  const row = db.prepare(
    'SELECT text, language, level, created_at, updated_at FROM words WHERE text = ? AND language = ?'
  ).get(text, language) as { text: string; language: string; level: number; created_at: string; updated_at: string } | undefined;

  if (!row) {
    return null;
  }

  return {
    text: row.text,
    language: row.language as TargetLanguage,
    level: row.level as WordLevel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/**
 * Set the word level directly (idempotent).
 * Creates the word at the specified level if it doesn't exist.
 * Updates updated_at timestamp on change.
 */
export function updateWordStatus(text: string, language: TargetLanguage, level: WordLevel): WordStatus {
  // Don't track pure punctuation as vocabulary
  if (isPunctuationOnly(text)) {
    return { text, language, level, createdAt: '', updatedAt: '' };
  }

  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  // Insert or update using INSERT ... ON CONFLICT
  db.prepare(`
    INSERT INTO words (text, language, level, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(text, language) DO UPDATE SET level = excluded.level, updated_at = excluded.updated_at
  `).run(text, language, level, now, now);

  // Levels 2 and 3 are the flashcard range, so a word landing there needs a
  // review record or it would never surface in the review queue.
  if (level === 2 || level === 3) {
    ensureReviewRecord(text, language, level);
  }

  return getWordStatus(text, language)!;
}

/**
 * Add a definition for a word.
 * If the word is at Level 1, promotes it to Level 2.
 * If the word doesn't exist, creates it at Level 1 first, then promotes to Level 2.
 * Words at Level 2+ are not changed in level.
 */
export function addDefinition(text: string, language: TargetLanguage, definition: string): void {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  // Ensure the word exists (initialize at Level 1 if new)
  db.prepare(`
    INSERT INTO words (text, language, level, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(text, language) DO NOTHING
  `).run(text, language, now, now);

  // Add the definition
  db.prepare(`
    INSERT INTO word_definitions (word_text, language, definition, is_immersion, created_at)
    VALUES (?, ?, ?, 0, ?)
  `).run(text, language, definition, now);

  // Promote Level 1 → Level 2 (only if currently at Level 1)
  db.prepare(`
    UPDATE words SET level = 2, updated_at = ?
    WHERE text = ? AND language = ? AND level = 1
  `).run(now, text, language);

  // Schedule the word for review. Defining a word is the main way it enters the
  // flashcard range, so without this the review queue stays permanently empty.
  const current = getWordStatus(text, language);
  if (current && (current.level === 2 || current.level === 3)) {
    ensureReviewRecord(text, language, current.level);
  }
}

/**
 * Get all definitions for a word.
 */
export function getDefinitions(text: string, language: TargetLanguage): string[] {
  const db = getDatabase();
  const rows = db.prepare(
    'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ?'
  ).all(text, language) as { definition: string }[];

  return rows.map(r => r.definition);
}

/**
 * Get all word statuses for tokens in a lesson.
 * Returns WordStatus for each unique token that exists in the words table.
 */
export function getWordsForLesson(lessonId: string): WordStatus[] {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT DISTINCT w.text, w.language, w.level, w.created_at, w.updated_at
    FROM lesson_tokens lt
    JOIN words w ON lt.text = w.text
    JOIN lessons l ON lt.lesson_id = l.id AND w.language = l.language
    WHERE lt.lesson_id = ?
  `).all(lessonId) as { text: string; language: string; level: number; created_at: string; updated_at: string }[];

  return rows.map(row => ({
    text: row.text,
    language: row.language as TargetLanguage,
    level: row.level as WordLevel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

/**
 * Mark a word as known (Level 4) directly, regardless of current level.
 */
export function markAsKnown(text: string, language: TargetLanguage): WordStatus {
  return updateWordStatus(text, language, 4);
}
