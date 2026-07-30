/**
 * Lesson Management Service - CRUD operations for lessons.
 * Handles listing, retrieval, deletion, and filtering/sorting of lessons.
 * Deletion preserves word statuses and definitions (only removes lesson row and lesson_tokens).
 * Validates: Requirements 6.1, 6.2, 6.3, 6.4
 */

import { getDatabase } from '../db/database';
import { Lesson, TargetLanguage, Token } from '../types';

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

/**
 * List all lessons, optionally filtered by language and sorted.
 * - 'date' sorts by imported_at descending (newest first)
 * - 'progress' sorts by known-words-percentage descending (most progress first)
 *
 * Progress = unique Level 4 words / total unique words, as a 0-100 percentage.
 * The unit matches the statistics endpoint so the frontend can render either
 * response without rescaling.
 */
export function listLessons(language?: TargetLanguage, sortBy?: SortBy): LessonWithProgress[] {
  const db = getDatabase();

  // Base query to fetch lessons
  let query = 'SELECT id, title, language, content, imported_at FROM lessons';
  const params: string[] = [];

  if (language) {
    query += ' WHERE language = ?';
    params.push(language);
  }

  // Always order by imported_at desc as default; progress sorting done in-memory
  query += ' ORDER BY imported_at DESC';

  const rows = db.prepare(query).all(...params) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
  }[];

  // Calculate progress for each lesson
  const lessons: LessonWithProgress[] = rows.map((row) => {
    const { totalWords, knownWords } = calculateLessonProgress(row.id, row.language);
    const progress = totalWords === 0 ? 0 : (knownWords / totalWords) * 100;

    return {
      id: row.id,
      title: row.title,
      language: row.language as TargetLanguage,
      content: row.content,
      importedAt: row.imported_at,
      totalWords,
      knownWords,
      progress,
    };
  });

  // Sort by progress if requested
  if (sortBy === 'progress') {
    lessons.sort((a, b) => b.progress - a.progress);
  }
  // 'date' sorting is already handled by SQL ORDER BY imported_at DESC

  return lessons;
}

/**
 * Get a single lesson by ID.
 * Returns null if the lesson does not exist.
 */
export function getLesson(id: string): Lesson | null {
  const db = getDatabase();
  const row = db.prepare(
    'SELECT id, title, language, content, imported_at FROM lessons WHERE id = ?'
  ).get(id) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
  } | undefined;

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    title: row.title,
    language: row.language as TargetLanguage,
    content: row.content,
    importedAt: row.imported_at,
  };
}

/**
 * Delete a lesson by ID.
 * Removes the lesson row and its lesson_tokens (via CASCADE).
 * Does NOT delete entries from words, word_definitions, or word_contexts tables,
 * preserving all learned vocabulary data.
 *
 * Note: word_contexts has ON DELETE CASCADE for lesson_id FK, so those rows
 * will be automatically removed. However, the words and word_definitions
 * tables are NOT affected by lesson deletion.
 *
 * Returns true if a lesson was actually deleted, false if not found.
 */
export function deleteLesson(id: string): boolean {
  const db = getDatabase();

  // The lessons table has ON DELETE CASCADE for lesson_tokens,
  // so deleting the lesson automatically removes its tokens.
  // words and word_definitions are preserved (no cascade from lesson deletion).
  const result = db.prepare('DELETE FROM lessons WHERE id = ?').run(id);

  return result.changes > 0;
}

/**
 * Get a lesson with its tokenized content for the reader view.
 * Returns null if the lesson does not exist.
 */
export function getLessonWithTokens(id: string): LessonWithTokens | null {
  const db = getDatabase();

  const lessonRow = db.prepare(
    'SELECT id, title, language, content, imported_at FROM lessons WHERE id = ?'
  ).get(id) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
  } | undefined;

  if (!lessonRow) {
    return null;
  }

  const tokenRows = db.prepare(
    'SELECT text, position, sentence_index, reading, part_of_speech, base_form FROM lesson_tokens WHERE lesson_id = ? ORDER BY position ASC'
  ).all(id) as { text: string; position: number; sentence_index: number; reading: string | null; part_of_speech: string | null; base_form: string | null }[];

  const tokens: Token[] = tokenRows.map((row) => ({
    text: row.text,
    position: row.position,
    sentenceIndex: row.sentence_index,
    ...(row.reading ? { reading: row.reading } : {}),
    ...(row.part_of_speech ? { partOfSpeech: row.part_of_speech } : {}),
    ...(row.base_form ? { baseForm: row.base_form } : {}),
  }));

  return {
    id: lessonRow.id,
    title: lessonRow.title,
    language: lessonRow.language as TargetLanguage,
    content: lessonRow.content,
    importedAt: lessonRow.imported_at,
    tokens,
  };
}

/**
 * Calculate lesson progress: count unique words at Level 4 vs total unique words.
 * Uses lesson_tokens to find which words belong to the lesson, and
 * joins with the words table to check their levels.
 */
function calculateLessonProgress(lessonId: string, language: string): { totalWords: number; knownWords: number } {
  const db = getDatabase();

  // Get total unique token texts in the lesson
  const totalRow = db.prepare(`
    SELECT COUNT(DISTINCT text) as total
    FROM lesson_tokens
    WHERE lesson_id = ?
  `).get(lessonId) as { total: number };

  // Get count of unique tokens in the lesson that are Level 4
  const knownRow = db.prepare(`
    SELECT COUNT(DISTINCT lt.text) as known
    FROM lesson_tokens lt
    JOIN words w ON lt.text = w.text AND w.language = ?
    WHERE lt.lesson_id = ? AND w.level = 4
  `).get(language, lessonId) as { known: number };

  return {
    totalWords: totalRow.total,
    knownWords: knownRow.known,
  };
}
