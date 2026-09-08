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
export function listLessons(
  language?: TargetLanguage,
  sortBy?: SortBy,
  userId?: string
): LessonWithProgress[] {
  const db = getDatabase();

  let query = 'SELECT id, title, language, content, imported_at, source_url, audio_url, video_id, source_channel_id, caption_track_languages FROM lessons WHERE 1=1';
  const params: any[] = [];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  if (language) {
    query += ' AND language = ?';
    params.push(language);
  }

  query += ' ORDER BY imported_at DESC';

  const rows = db.prepare(query).all(...params) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
    source_url?: string | null;
    audio_url?: string | null;
    video_id?: string | null;
    source_channel_id?: string | null;
    caption_track_languages?: string | null;
  }[];

  const lessons: LessonWithProgress[] = rows.map((row) => {
    const { totalWords, knownWords } = calculateLessonProgress(row.id, row.language, userId);
    const progress = totalWords === 0 ? 0 : (knownWords / totalWords) * 100;

    return {
      id: row.id,
      title: row.title,
      language: row.language as TargetLanguage,
      content: row.content,
      importedAt: row.imported_at,
      sourceUrl: row.source_url || undefined,
      audioUrl: row.audio_url || undefined,
      videoId: row.video_id || undefined,
      sourceChannelId: row.source_channel_id || undefined,
      captionTrackLanguages: row.caption_track_languages || undefined,
      totalWords,
      knownWords,
      progress,
    };
  });

  if (sortBy === 'progress') {
    lessons.sort((a, b) => b.progress - a.progress);
  }

  return lessons;
}

export function getLesson(id: string, userId?: string): Lesson | null {
  const db = getDatabase();

  let query = 'SELECT id, title, language, content, imported_at, source_url, audio_url, video_id, source_channel_id, caption_track_languages FROM lessons WHERE id = ?';
  const params: any[] = [id];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(query).get(...params) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
    source_url?: string | null;
    audio_url?: string | null;
    video_id?: string | null;
    source_channel_id?: string | null;
    caption_track_languages?: string | null;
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
    sourceUrl: row.source_url || undefined,
    audioUrl: row.audio_url || undefined,
    videoId: row.video_id || undefined,
    sourceChannelId: row.source_channel_id || undefined,
    captionTrackLanguages: row.caption_track_languages || undefined,
  };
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
  const db = getDatabase();
  let query = 'SELECT id, title, language, content, imported_at, translation_pairs, video_id, source_channel_id, caption_track_languages FROM lessons WHERE id = ?';
  const params: any[] = [id];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const lessonRow = db.prepare(query).get(...params) as {
    id: string;
    title: string;
    language: string;
    content: string;
    imported_at: string;
    translation_pairs: string | null;
    video_id: string | null;
    source_channel_id: string | null;
    caption_track_languages: string | null;
  } | undefined;

  if (!lessonRow) {
    return null;
  }

  const tokenRows = db.prepare(
    'SELECT text, position, sentence_index, reading, part_of_speech, base_form, start_time, end_time FROM lesson_tokens WHERE lesson_id = ? ORDER BY position ASC'
  ).all(id) as { text: string; position: number; sentence_index: number; reading: string | null; part_of_speech: string | null; base_form: string | null; start_time: number | null; end_time: number | null }[];

  const tokens: Token[] = tokenRows.map((row) => ({
    text: row.text,
    position: row.position,
    sentenceIndex: row.sentence_index,
    ...(row.reading ? { reading: row.reading } : {}),
    ...(row.part_of_speech ? { partOfSpeech: row.part_of_speech } : {}),
    ...(row.base_form ? { baseForm: row.base_form } : {}),
    ...(row.start_time != null ? { startTime: row.start_time } : {}),
    ...(row.end_time != null ? { endTime: row.end_time } : {}),
  }));

  return {
    id: lessonRow.id,
    title: lessonRow.title,
    language: lessonRow.language as TargetLanguage,
    content: lessonRow.content,
    importedAt: lessonRow.imported_at,
    translationPairs: lessonRow.translation_pairs || undefined,
    videoId: lessonRow.video_id || undefined,
    sourceChannelId: lessonRow.source_channel_id || undefined,
    captionTrackLanguages: lessonRow.caption_track_languages || undefined,
    tokens,
  };
}

function calculateLessonProgress(
  lessonId: string,
  language: string,
  userId?: string
): { totalWords: number; knownWords: number } {
  const db = getDatabase();

  const totalRow = db.prepare(`
    SELECT COUNT(DISTINCT text) as total
    FROM lesson_tokens
    WHERE lesson_id = ?
  `).get(lessonId) as { total: number };

  let knownSql = `
    SELECT COUNT(DISTINCT lt.text) as known
    FROM lesson_tokens lt
    JOIN words w ON lt.text = w.text AND w.language = ?
    WHERE lt.lesson_id = ? AND w.level = 4
  `;
  const knownParams: any[] = [language, lessonId];

  if (userId) {
    knownSql += ' AND w.user_id = ?';
    knownParams.push(userId);
  }

  const knownRow = db.prepare(knownSql).get(...knownParams) as { known: number };

  return {
    totalWords: totalRow.total,
    knownWords: knownRow.known,
  };
}

