import { joinExampleSentence } from '../shared/token-classify';
import { getDatabase } from '../db/database';
import { FluencyStage, TargetLanguage, WordLevel, WordStatus } from '../types';
import { isPunctuationOnly } from './import-service';
import { ensureReviewRecord } from './review-service';
import { reconcileSeedStateAfterMastered } from './seed-service';
import { onWordStateChanged } from './blocker-snapshot-service';

export function levelToFluencyStage(level: WordLevel): FluencyStage {
  if (level === 4) return 'active';
  if (level === 3) return 'fluent';
  if (level === 2) return 'recognizable';
  return 'blind';
}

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
  const u = userId || null;
  const query = "SELECT text, language, level, created_at, updated_at FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')";
  const row = db.prepare(query).get(text, language, u) as {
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

/**
 * Resolve word status with exact-case, lowercase, and baseForm fallback
 * (used by single-word comprehension to match batch readerLevel resolution).
 */
export function resolveWordStatus(
  text: string,
  language: TargetLanguage,
  userId?: string,
  baseForm?: string
): WordStatus | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const exact = getWordStatus(trimmed, language, userId);
  if (exact) return exact;

  const db = getDatabase();
  const u = userId || null;
  const mapRow = (row: {
    text: string;
    language: string;
    level: number;
    created_at: string;
    updated_at: string;
  } | undefined): WordStatus | null => (row ? {
    text: row.text,
    language: row.language as TargetLanguage,
    level: row.level as WordLevel,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  } : null);

  const lowerSql = "SELECT text, language, level, created_at, updated_at FROM words WHERE LOWER(text) = LOWER(?) AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '') ORDER BY id DESC LIMIT 1";
  const lowerRow = mapRow(db.prepare(lowerSql).get(trimmed, language, u) as any);
  if (lowerRow) return lowerRow;

  const cleanBase = baseForm?.trim();
  if (cleanBase && cleanBase !== '*' && cleanBase.toLowerCase() !== trimmed.toLowerCase()) {
    const exactBase = getWordStatus(cleanBase, language, userId);
    if (exactBase) return exactBase;
    return mapRow(db.prepare(lowerSql).get(cleanBase, language, u) as any);
  }

  return null;
}

export function updateWordStatus(
  text: string,
  language: TargetLanguage,
  level: WordLevel,
  userId?: string,
  originLessonId?: string
): WordStatus {
  if (isPunctuationOnly(text)) {
    return { text, language, level, createdAt: '', updatedAt: '' };
  }

  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const u = userId || null;
  const existing = db.prepare(
    'SELECT id, level FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')'
  ).get(text, language, u) as { id: number; level: number } | undefined;
  const prevLevel = existing?.level ?? 0;

  const fluency = levelToFluencyStage(level);
  if (existing) {
    if (level >= 4) {
      db.prepare('UPDATE words SET level = ?, fluency_stage = ?, seed_priority = 0, updated_at = ? WHERE id = ?')
        .run(level, fluency, now, existing.id);
      // Seed pool reconciliation (SEED-REQ-10): a mastered word leaves the
      // companion pool with the same semantics as a capture.
      reconcileSeedStateAfterMastered(db, { word: text, language, userId });
    } else {
      db.prepare('UPDATE words SET level = ?, fluency_stage = ?, updated_at = ? WHERE id = ?')
        .run(level, fluency, now, existing.id);
    }
  } else {
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, fluency_stage, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)'
    ).run(u, text, language, level, fluency, now, now);
  }

  if (level === 2 || level === 3) {
    ensureReviewRecord(text, language, level, userId);
  }

  try {
    onWordStateChanged(db, {
      userId,
      language,
      word: text,
      prevLevel,
      nextLevel: level,
      originLessonId,
    });
  } catch {
    // Non-blocking snapshot version / calibration hook
  }

  return getWordStatus(text, language, userId)!;
}

/** Persist an example only when its token is present in the learner's own lesson. */
export function rememberWordContext(word: string, language: TargetLanguage, userId: string, origin?: { lessonId: string; position: number }): void {
  if (!origin || typeof origin.lessonId !== 'string' || !Number.isSafeInteger(origin.position)) return;
  const db = getDatabase();
  const tokens = db.prepare(`
    SELECT t.text FROM lesson_tokens t
    WHERE t.lesson_id = ? AND t.sentence_index = (
      SELECT selected.sentence_index FROM lessons l
      JOIN lesson_tokens selected ON selected.lesson_id = l.id
      WHERE l.id = ? AND l.user_id = ? AND l.language = ? AND selected.position = ? AND selected.text = ?
    ) ORDER BY t.position
  `).all(origin.lessonId, origin.lessonId, userId, language, origin.position, word) as { text: string }[];
  if (!tokens.length) return;
  const sentence = joinExampleSentence(tokens, language);
  const latest = db.prepare(`
    SELECT lesson_id, sentence FROM word_contexts
    WHERE user_id = ? AND word_text = ? AND language = ? ORDER BY id DESC LIMIT 1
  `).get(userId, word, language) as {lesson_id: string; sentence: string} | undefined;
  if (latest?.lesson_id === origin.lessonId && latest.sentence === sentence) return;

  // Review uses insertion order. Move a reselected example to the end in the
  // enclosing transaction, preserving its original date and the other examples.
  const existing = latest && db.prepare(`
    DELETE FROM word_contexts WHERE user_id = ? AND word_text = ? AND language = ? AND lesson_id = ? AND sentence = ?
    RETURNING created_at
  `).get(userId, word, language, origin.lessonId, sentence) as {created_at: string} | undefined;
  db.prepare(`
    INSERT INTO word_contexts (user_id, word_text, language, lesson_id, sentence, created_at)
    VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')))
  `).run(userId, word, language, origin.lessonId, sentence, existing?.created_at ?? null);
}

export function addDefinition(
  text: string,
  language: TargetLanguage,
  definition: string,
  userId?: string,
  originLessonId?: string
): void {
  const db = getDatabase();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const u = userId || null;
  const existing = db.prepare(
    'SELECT id, level FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')'
  ).get(text, language, u) as { id: number; level: number } | undefined;
  const prevLevel = existing?.level ?? 1;

  if (!existing) {
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)'
    ).run(u, text, language, now, now);
  }

  // The "use this definition" button is a high-repeat path; re-submitting the
  // same definition must not pollute the word bank with duplicate rows.
  const duplicateDefinition = db.prepare(
    'SELECT id FROM word_definitions WHERE word_text = ? AND language = ? AND definition = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')'
  ).get(text, language, definition, u);

  if (!duplicateDefinition) {
    db.prepare(`
      INSERT INTO word_definitions (user_id, word_text, language, definition, is_immersion, created_at)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(u, text, language, definition, now);
  }

  let updateSql = "UPDATE words SET level = 2, fluency_stage = 'recognizable', updated_at = ? WHERE text = ? AND language = ? AND level = 1";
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

  try {
    onWordStateChanged(db, {
      userId,
      language,
      word: text,
      prevLevel,
      nextLevel: current?.level ?? 2,
      originLessonId,
      fromDefinition: true,
    });
  } catch {
    // Non-blocking snapshot version / calibration hook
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

export function markAsKnown(text: string, language: TargetLanguage, userId?: string, originLessonId?: string): WordStatus {
  return updateWordStatus(text, language, 4, userId, originLessonId);
}

