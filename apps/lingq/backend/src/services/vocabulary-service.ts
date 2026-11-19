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
export function getWordStatus(
  text: string,
  language: TargetLanguage,
  userId?: string
): WordStatus | null {
  const db = getDatabase();
  let query = 'SELECT text, language, level, created_at, updated_at FROM words WHERE text = ? AND language = ?';
  const params: any[] = [text, language];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(query).get(...params) as {
    text: string;
    language: string;
    level: number;
    created_at: string;
    updated_at: string;
  } | undefined;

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

export function updateWordStatus(
  text: string,
  language: TargetLanguage,
  level: WordLevel,
  userId?: string
): WordStatus {
  if (isPunctuationOnly(text)) {
    return { text, language, level, createdAt: '', updatedAt: '' };
  }

  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const u = userId || null;
  const existing = db.prepare(
    'SELECT id FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')'
  ).get(text, language, u) as { id: number } | undefined;

  if (existing) {
    db.prepare('UPDATE words SET level = ?, updated_at = ? WHERE id = ?').run(level, now, existing.id);
  } else {
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(u, text, language, level, now, now);
  }

  if (level === 2 || level === 3) {
    ensureReviewRecord(text, language, level, userId);
  }

  return getWordStatus(text, language, userId)!;
}

export function addDefinition(
  text: string,
  language: TargetLanguage,
  definition: string,
  userId?: string
): void {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const u = userId || null;
  const existing = db.prepare(
    'SELECT id FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')'
  ).get(text, language, u);

  if (!existing) {
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)'
    ).run(u, text, language, now, now);
  }

  db.prepare(`
    INSERT INTO word_definitions (user_id, word_text, language, definition, is_immersion, created_at)
    VALUES (?, ?, ?, ?, 0, ?)
  `).run(u, text, language, definition, now);

  let updateSql = 'UPDATE words SET level = 2, updated_at = ? WHERE text = ? AND language = ? AND level = 1';
  const updateParams: any[] = [now, text, language];
  if (userId) {
    updateSql += ' AND user_id = ?';
    updateParams.push(userId);
  }
  db.prepare(updateSql).run(...updateParams);

  const current = getWordStatus(text, language, userId);
  if (current && (current.level === 2 || current.level === 3)) {
    ensureReviewRecord(text, language, current.level, userId);
  }
}


export function getDefinitions(text: string, language: TargetLanguage, userId?: string): string[] {
  const db = getDatabase();
  let query = 'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ?';
  const params: any[] = [text, language];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const rows = db.prepare(query).all(...params) as { definition: string }[];
  return rows.map((r) => r.definition);
}

export function getWordsForLesson(lessonId: string, userId?: string): WordStatus[] {
  const db = getDatabase();

  let query = `
    SELECT DISTINCT w.text, w.language, w.level, w.created_at, w.updated_at
    FROM lesson_tokens lt
    JOIN words w ON lt.text = w.text
    JOIN lessons l ON lt.lesson_id = l.id AND w.language = l.language
    WHERE lt.lesson_id = ?
  `;
  const params: any[] = [lessonId];

  if (userId) {
    query += ' AND w.user_id = ? AND l.user_id = ?';
    params.push(userId, userId);
  }

  const rows = db.prepare(query).all(...params) as {
    text: string;
    language: string;
    level: number;
    created_at: string;
    updated_at: string;
  }[];

  return rows.map((row) => ({
    text: row.text,
    language: row.language as TargetLanguage,
    level: row.level as WordLevel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));
}

export function markAsKnown(text: string, language: TargetLanguage, userId?: string): WordStatus {
  return updateWordStatus(text, language, 4, userId);
}

