import { getDatabase } from '../db/database';
import { TargetLanguage, LessonProgress, VocabDistribution } from '../types';

/**
 * Statistics Service - Provides learning progress and vocabulary statistics.
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4
 */

/**
 * Get the count of known words (Level 4) for a given language.
 * Returns 0 if no words exist for the language.
 */
export function getKnownWordsCount(language: TargetLanguage): number {
  const db = getDatabase();
  const row = db.prepare(
    'SELECT COUNT(*) as count FROM words WHERE language = ? AND level = 4'
  ).get(language) as { count: number };

  return row.count;
}

/**
 * Get lesson progress: percentage of known words (Level 4) out of total unique words in the lesson.
 * Returns progress with totalWords, knownWords, and progress percentage.
 * If a lesson has no tokens, totalWords is 0 and progress is 0.
 */
export function getLessonProgress(lessonId: string): LessonProgress {
  const db = getDatabase();

  // Get lesson metadata
  const lesson = db.prepare(
    'SELECT id, title, language FROM lessons WHERE id = ?'
  ).get(lessonId) as { id: string; title: string; language: string } | undefined;

  if (!lesson) {
    return {
      lessonId,
      title: '',
      language: 'cantonese' as TargetLanguage,
      totalWords: 0,
      knownWords: 0,
      progress: 0,
    };
  }

  // Count total unique words in the lesson
  const totalRow = db.prepare(
    'SELECT COUNT(DISTINCT text) as count FROM lesson_tokens WHERE lesson_id = ?'
  ).get(lessonId) as { count: number };

  const totalWords = totalRow.count;

  if (totalWords === 0) {
    return {
      lessonId: lesson.id,
      title: lesson.title,
      language: lesson.language as TargetLanguage,
      totalWords: 0,
      knownWords: 0,
      progress: 0,
    };
  }

  // Count unique words in the lesson that are at Level 4 (known)
  const knownRow = db.prepare(`
    SELECT COUNT(DISTINCT lt.text) as count
    FROM lesson_tokens lt
    JOIN words w ON lt.text = w.text AND w.language = ?
    WHERE lt.lesson_id = ? AND w.level = 4
  `).get(lesson.language, lessonId) as { count: number };

  const knownWords = knownRow.count;
  const progress = (knownWords / totalWords) * 100;

  return {
    lessonId: lesson.id,
    title: lesson.title,
    language: lesson.language as TargetLanguage,
    totalWords,
    knownWords,
    progress,
  };
}

/**
 * Get vocabulary distribution across levels for a given language.
 * Returns counts of words at each level (1, 2, 3, 4) and the total.
 * Returns all zeros if no words exist for the language.
 */
export function getVocabularyDistribution(language: TargetLanguage): VocabDistribution {
  const db = getDatabase();

  const rows = db.prepare(
    'SELECT level, COUNT(*) as count FROM words WHERE language = ? GROUP BY level'
  ).all(language) as { level: number; count: number }[];

  const distribution: VocabDistribution = {
    level1: 0,
    level2: 0,
    level3: 0,
    level4: 0,
    total: 0,
  };

  for (const row of rows) {
    switch (row.level) {
      case 1:
        distribution.level1 = row.count;
        break;
      case 2:
        distribution.level2 = row.count;
        break;
      case 3:
        distribution.level3 = row.count;
        break;
      case 4:
        distribution.level4 = row.count;
        break;
    }
  }

  distribution.total = distribution.level1 + distribution.level2 + distribution.level3 + distribution.level4;

  return distribution;
}
