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
  language: TargetLanguage,
  userId?: string
): Phrase {
  const db = getDatabase();

  if (userId) {
    const lesson = db.prepare('SELECT id FROM lessons WHERE id = ? AND user_id = ?').get(lessonId, userId);
    if (!lesson) {
      throw new Error(`Lesson not found: ${lessonId}`);
    }
  }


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

  const usesSpaces = language === 'german' || language === 'italian' || language === 'korean';
  const separator = usesSpaces ? ' ' : '';
  const phraseText = tokens.map((t) => t.text).join(separator);

  let checkSql = `SELECT id, level FROM phrases WHERE lesson_id = ? AND text = ? AND start_position = ? AND end_position = ?`;
  const checkParams: any[] = [lessonId, phraseText, startPosition, endPosition];
  if (userId) {
    checkSql += ' AND user_id = ?';
    checkParams.push(userId);
  }

  const existing = db.prepare(checkSql).get(...checkParams) as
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
    `INSERT INTO phrases (id, user_id, text, language, lesson_id, start_position, end_position, level)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(lesson_id, text, start_position, end_position) DO NOTHING`
  ).run(id, userId || null, phraseText, language, lessonId, startPosition, endPosition, 1);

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

export function getPhrasesByLesson(lessonId: string, userId?: string): Phrase[] {
  const db = getDatabase();

  let query = `SELECT id, text, language, lesson_id, start_position, end_position, level FROM phrases WHERE lesson_id = ?`;
  const params: any[] = [lessonId];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const rows = db.prepare(query).all(...params) as {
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

export function updatePhraseLevel(phraseId: string, level: WordLevel, userId?: string): Phrase {
  const db = getDatabase();

  let updateSql = `UPDATE phrases SET level = ? WHERE id = ?`;
  const updateParams: any[] = [level, phraseId];
  if (userId) {
    updateSql += ' AND user_id = ?';
    updateParams.push(userId);
  }

  const result = db.prepare(updateSql).run(...updateParams);

  if (result.changes === 0) {
    throw new Error(`Phrase not found: ${phraseId}`);
  }

  let getSql = `SELECT id, text, language, lesson_id, start_position, end_position, level FROM phrases WHERE id = ?`;
  const getParams: any[] = [phraseId];
  if (userId) {
    getSql += ' AND user_id = ?';
    getParams.push(userId);
  }

  const row = db.prepare(getSql).get(...getParams) as {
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

export function deletePhrase(phraseId: string, userId?: string): void {
  const db = getDatabase();

  let deleteSql = `DELETE FROM phrases WHERE id = ?`;
  const deleteParams: any[] = [phraseId];
  if (userId) {
    deleteSql += ' AND user_id = ?';
    deleteParams.push(userId);
  }

  const result = db.prepare(deleteSql).run(...deleteParams);

  if (result.changes === 0) {
    throw new Error(`Phrase not found: ${phraseId}`);
  }
}

