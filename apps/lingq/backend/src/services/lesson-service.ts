/**
 * Lesson Management Service - CRUD operations for lessons.
 * Handles listing, retrieval, deletion, and filtering/sorting of lessons.
 * Deletion preserves word statuses and definitions (only removes lesson row and lesson_tokens).
 * Validates: Requirements 6.1, 6.2, 6.3, 6.4
 */

import { getDatabase } from '../db/database';
import { Lesson, MaterialLevel, MaterialSource, TargetLanguage, Token } from '../types';
import { isNonWordToken } from '../shared/token-classify';

/** Lesson with progress information for list display */
export interface LessonWithProgress extends Lesson {
  totalWords: number;
  knownWords: number;
  /** Mastery as a percentage in the range 0-100, matching GET /api/stats/lessons/:id */
  progress: number;
}

/** Lesson with its tokenized content for the reader */
export interface LessonWithTokens extends Lesson {
  tokens: Token[];
}

type SortBy = 'date' | 'progress';

export interface LessonFilters {
  source?: MaterialSource;
  level?: MaterialLevel;
  q?: string;
}

const lessonSource = "COALESCE(source_kind, CASE WHEN NULLIF(TRIM(source_url), '') IS NOT NULL THEN 'web' ELSE 'unknown' END)";
const lessonLevel = "COALESCE(cefr_level, 'unknown')";
const lessonFields = `id, title, language, content, imported_at, source_url, audio_url,
  ${lessonSource} AS source, ${lessonLevel} AS level`;

interface LessonRow {
  id: string;
  title: string;
  language: TargetLanguage;
  content: string;
  imported_at: string;
  source_url: string | null;
  audio_url: string | null;
  source: MaterialSource;
  level: MaterialLevel;
}

function mapLesson(row: LessonRow): Lesson {
  return {
    id: row.id, title: row.title, language: row.language, content: row.content,
    importedAt: row.imported_at, sourceUrl: row.source_url || undefined,
    audioUrl: row.audio_url || undefined, source: row.source, level: row.level,
  };
}

function searchText(text: string): string {
  return text.normalize('NFKC').toLowerCase();
}

/**
 * List all lessons, optionally filtered by language and sorted.
 * - 'date' sorts by imported_at descending (newest first)
 * - 'progress' sorts by known-words-percentage descending (most progress first)
 *
 * Progress = unique Level 4 words / total unique words, as a 0-100 percentage.
 * The unit matches the statistics endpoint so the frontend can render either
 * response without rescaling.
 */
export function listLessons(
  language?: TargetLanguage,
  sortBy?: SortBy,
  userId?: string,
  filters: LessonFilters = {}
): LessonWithProgress[] {
  const db = getDatabase();
  let query = `SELECT ${lessonFields} FROM lessons WHERE 1=1`;
  const params: string[] = [];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }
  if (language) {
    query += ' AND language = ?';
    params.push(language);
  }
  if (filters.source) {
    query += ` AND ${lessonSource} = ?`;
    params.push(filters.source);
  }
  if (filters.level) {
    query += ` AND ${lessonLevel} = ?`;
    params.push(filters.level);
  }
  query += ' ORDER BY imported_at DESC, rowid DESC';

  const needle = filters.q ? searchText(filters.q) : '';
  const rows = (db.prepare(query).all(...params) as LessonRow[]).filter(
    row => !needle || searchText(row.title).includes(needle) || searchText(row.content).includes(needle)
  );
  const lessons = rows.map(row => ({
    ...mapLesson(row),
    ...calculateLessonProgress(row.id, row.language, userId),
  }));

  if (sortBy === 'progress') {
    lessons.sort((a, b) => b.progress - a.progress);
  }
  return lessons;
}

export function getLesson(id: string, userId?: string): Lesson | null {
  const db = getDatabase();
  let query = `SELECT ${lessonFields} FROM lessons WHERE id = ?`;
  const params = [id];
  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(query).get(...params) as LessonRow | undefined;
  return row ? mapLesson(row) : null;
}



export function deleteLesson(id: string, userId?: string): boolean {
  const db = getDatabase();
  let query = 'DELETE FROM lessons WHERE id = ?';
  const params: any[] = [id];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const result = db.prepare(query).run(...params);
  return result.changes > 0;
}

export function getLessonWithTokens(id: string, userId?: string): LessonWithTokens | null {
  const lesson = getLesson(id, userId);
  if (!lesson) return null;

  const tokenRows = getDatabase().prepare(
    'SELECT text, position, sentence_index, reading, part_of_speech, base_form FROM lesson_tokens WHERE lesson_id = ? ORDER BY position ASC'
  ).all(id) as { text: string; position: number; sentence_index: number; reading: string | null; part_of_speech: string | null; base_form: string | null }[];

  const tokens: Token[] = tokenRows.map(row => ({
    text: row.text,
    position: row.position,
    sentenceIndex: row.sentence_index,
    ...(row.reading ? { reading: row.reading } : {}),
    ...(row.part_of_speech ? { partOfSpeech: row.part_of_speech } : {}),
    ...(row.base_form ? { baseForm: row.base_form } : {}),
  }));
  return { ...lesson, tokens };
}

/**
 * Record that a learner opened this lesson (recently-read). Throttled to one
 * write per 60s so reader remounts / re-renders don't amplify writes.
 */
export function touchLessonRead(id: string, userId?: string): void {
  getDatabase().prepare(
    `UPDATE lessons SET last_read_at = datetime('now')
       WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')
         AND (last_read_at IS NULL OR last_read_at <= datetime('now', '-60 seconds'))`
  ).run(id, userId ?? null);
}

export function calculateLessonProgress(
  lessonId: string,
  language: string,
  userId?: string
): { totalWords: number; knownWords: number; progress: number } {
  const db = getDatabase();

  const rows = db.prepare(`
    SELECT trim(lt.text) AS text, MAX(CASE WHEN w.level = 4 THEN 1 ELSE 0 END) AS known
    FROM lesson_tokens lt
    LEFT JOIN words w ON w.text = trim(lt.text) AND w.language = ? ${userId ? "AND COALESCE(w.user_id, '') = ?" : ''}
    WHERE lt.lesson_id = ?
    GROUP BY trim(lt.text)
  `).all(...(userId ? [language, userId, lessonId] : [language, lessonId])) as { text: string; known: number }[];
  const learnable = rows.filter(row => !isNonWordToken(row.text));
  const totalWords = learnable.length;
  const knownWords = learnable.filter(row => row.known).length;
  return { totalWords, knownWords, progress: totalWords ? knownWords / totalWords * 100 : 0 };
}

