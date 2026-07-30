/**
 * Phrase Service — manages phrase creation and lifecycle.
 * A phrase is formed by selecting consecutive tokens in a lesson.
 * Validates: Requirements 3.7
 */

import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import type { Phrase, WordLevel, TargetLanguage } from '../types';

/**
 * Create a phrase from consecutive tokens in a lesson.
 * Concatenates token texts between startPosition and endPosition (inclusive).
 * The phrase starts at Word_Status Level 1 with its own independent level.
 */
export function createPhrase(
  lessonId: string,
  startPosition: number,
  endPosition: number,
  language: TargetLanguage
): Phrase {
  const db = getDatabase();

  // Fetch tokens between startPosition and endPosition for the given lesson
  const tokens = db
    .prepare(
      `SELECT text FROM lesson_tokens
       WHERE lesson_id = ? AND position >= ? AND position <= ?
       ORDER BY position ASC`
    )
    .all(lessonId, startPosition, endPosition) as { text: string }[];

  if (tokens.length === 0) {
    throw new Error(
      `No tokens found for lesson ${lessonId} between positions ${startPosition} and ${endPosition}`
    );
  }

  // Concatenate token texts to form the phrase text.
  // Space-separated languages (German, Italian, Korean) join with a space;
  // character-based languages (Cantonese/Chinese, Japanese) join without separator.
  const usesSpaces = language === 'german' || language === 'italian' || language === 'korean';
  const separator = usesSpaces ? ' ' : '';
  const phraseText = tokens.map((t) => t.text).join(separator);

  // Saving the same span twice is a no-op rather than an error: the user may
  // re-accept a scanned phrase, and a unique index guards the table.
  const existing = db
    .prepare(
      `SELECT id, level FROM phrases
       WHERE lesson_id = ? AND text = ? AND start_position = ? AND end_position = ?`
    )
    .get(lessonId, phraseText, startPosition, endPosition) as
    | { id: string; level: number }
    | undefined;

  if (existing) {
    return {
      id: existing.id,
      text: phraseText,
      language,
      lessonId,
      startPosition,
      endPosition,
      level: existing.level as WordLevel,
    };
  }

  const id = uuidv4();

  db.prepare(
    `INSERT INTO phrases (id, text, language, lesson_id, start_position, end_position, level)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(lesson_id, text, start_position, end_position) DO NOTHING`
  ).run(id, phraseText, language, lessonId, startPosition, endPosition, 1);

  return {
    id,
    text: phraseText,
    language,
    lessonId,
    startPosition,
    endPosition,
    level: 1 as WordLevel,
  };
}

/**
 * Get all phrases for a given lesson.
 */
export function getPhrasesByLesson(lessonId: string): Phrase[] {
  const db = getDatabase();

  const rows = db
    .prepare(
      `SELECT id, text, language, lesson_id, start_position, end_position, level
       FROM phrases WHERE lesson_id = ?`
    )
    .all(lessonId) as {
    id: string;
    text: string;
    language: string;
    lesson_id: string;
    start_position: number;
    end_position: number;
    level: number;
  }[];

  return rows.map((row) => ({
    id: row.id,
    text: row.text,
    language: row.language as TargetLanguage,
    lessonId: row.lesson_id,
    startPosition: row.start_position,
    endPosition: row.end_position,
    level: row.level as WordLevel,
  }));
}

/**
 * Update the mastery level of a phrase.
 */
export function updatePhraseLevel(phraseId: string, level: WordLevel): Phrase {
  const db = getDatabase();

  const result = db
    .prepare(`UPDATE phrases SET level = ? WHERE id = ?`)
    .run(level, phraseId);

  if (result.changes === 0) {
    throw new Error(`Phrase not found: ${phraseId}`);
  }

  const row = db
    .prepare(
      `SELECT id, text, language, lesson_id, start_position, end_position, level
       FROM phrases WHERE id = ?`
    )
    .get(phraseId) as {
    id: string;
    text: string;
    language: string;
    lesson_id: string;
    start_position: number;
    end_position: number;
    level: number;
  };

  return {
    id: row.id,
    text: row.text,
    language: row.language as TargetLanguage,
    lessonId: row.lesson_id,
    startPosition: row.start_position,
    endPosition: row.end_position,
    level: row.level as WordLevel,
  };
}

/**
 * Delete a phrase by id.
 */
export function deletePhrase(phraseId: string): void {
  const db = getDatabase();

  const result = db.prepare(`DELETE FROM phrases WHERE id = ?`).run(phraseId);

  if (result.changes === 0) {
    throw new Error(`Phrase not found: ${phraseId}`);
  }
}
