/**
 * Phrase Service — manages phrase creation and lifecycle.
 * A phrase is formed by selecting consecutive tokens in a lesson.
 * Validates: Requirements 3.7
 */

import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import type { Phrase, WordLevel, TargetLanguage } from '../types';
import { extractGrammarPatterns, type GrammarToken } from '../course/lib/grammar-patterns';
import { recordGrammarExposure } from '../course/lib/learner-profile';

function reportPhraseGrammarFriction(
  db: ReturnType<typeof getDatabase>,
  lessonId: string,
  startPosition: number,
  endPosition: number,
  language: TargetLanguage,
  userId?: string,
): void {
  if (process.env.VITEST && !process.env.LEARNER_PROFILE_PATH && !process.env.IMMERSO_DATA_DIR) return;
  const courseLang = language === 'japanese' ? 'ja' : language === 'german' ? 'de' : null;
  if (!courseLang) return;
  try {
    const rows = db.prepare(
      `SELECT text, part_of_speech, base_form FROM lesson_tokens
       WHERE lesson_id = ? AND position >= ? AND position <= ?
       ORDER BY position ASC`,
    ).all(lessonId, startPosition, endPosition) as Array<{
      text: string;
      part_of_speech: string | null;
      base_form: string | null;
    }>;
    if (!rows.length) return;
    const contentRows = rows.filter((r) => {
      const txt = String(r.text || '').trim();
      if (!txt || /^[\s\p{P}\p{S}]+$/u.test(txt)) return false;
      if (courseLang === 'ja') {
        const pos = String(r.part_of_speech || '');
        if (pos) return pos === '名詞' || pos === '動詞' || pos === '形容詞' || pos === '形状詞';
        return /[\u4e00-\u9fff\u30a0-\u30ff]/.test(txt);
      }
      return txt.length >= 3 && /[a-zA-ZäöüÄÖÜß]/.test(txt);
    });
    if (!contentRows.length) return;
    const knownSql = userId
      ? 'SELECT text FROM words WHERE language = ? AND level >= 4 AND (user_id = ? OR user_id IS NULL)'
      : 'SELECT text FROM words WHERE language = ? AND level >= 4';
    const knownRows = (userId
      ? db.prepare(knownSql).all(language, userId)
      : db.prepare(knownSql).all(language)) as Array<{ text: string }>;
    const knownSet = new Set(knownRows.map((k) => String(k.text || '').toLowerCase()));
    // 只有句内全部内容词均已 level>=4 仍框选查义，才构成高纯度非词汇（语法/习语）卡壳信号（§14.3 A）
    const allContentKnown = contentRows.every((r) => {
      const s = String(r.text || '').toLowerCase();
      const b = String(r.base_form || '').toLowerCase();
      return knownSet.has(s) || (!!b && knownSet.has(b));
    });
    if (!allContentKnown) return;
    const tokens: GrammarToken[] = rows.map((r) => {
      const base = r.base_form || r.text;
      return {
        surface: r.text,
        key: base.toLowerCase(),
        pos: r.part_of_speech || '',
        posDetail: '',
        base,
      };
    });
    const patterns = extractGrammarPatterns([tokens], courseLang);
    if (patterns.length) {
      recordGrammarExposure(
        courseLang,
        patterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
        { friction: true },
      );
    }
  } catch { /* 旁路观测绝不影响短语创建主链路 */ }
}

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

  reportPhraseGrammarFriction(db, lessonId, startPosition, endPosition, language, userId);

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

