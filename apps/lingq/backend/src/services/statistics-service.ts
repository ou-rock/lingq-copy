import { getDatabase } from '../db/database';
import { TargetLanguage, LessonProgress, VocabDistribution } from '../types';
import { calculateLessonProgress } from './lesson-service';
import { computeAhaMetrics, type AhaMetrics, type AhaMetricsWindow } from './seed-service';

/**
 * Statistics Service - Provides learning progress and vocabulary statistics.
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4
 */

/**
 * Get the count of known words (Level 4) for a given language.
 * Returns 0 if no words exist for the language.
 */
export function getKnownWordsCount(language: TargetLanguage, userId?: string): number {
  const db = getDatabase();
  let query = 'SELECT COUNT(*) as count FROM words WHERE language = ? AND level = 4';
  const params: any[] = [language];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  const row = db.prepare(query).get(...params) as { count: number };
  return row.count;
}

export function getLessonProgress(lessonId: string, userId?: string): LessonProgress {
  const db = getDatabase();

  let lessonQuery = 'SELECT id, title, language FROM lessons WHERE id = ?';
  const lessonParams: any[] = [lessonId];
  if (userId) {
    lessonQuery += ' AND user_id = ?';
    lessonParams.push(userId);
  }

  const lesson = db.prepare(lessonQuery).get(...lessonParams) as
    | { id: string; title: string; language: string }
    | undefined;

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

  return {
    lessonId: lesson.id,
    title: lesson.title,
    language: lesson.language as TargetLanguage,
    ...calculateLessonProgress(lesson.id, lesson.language, userId),
  };
}

export function getVocabularyDistribution(
  language: TargetLanguage,
  userId?: string
): VocabDistribution {
  const db = getDatabase();

  let query = 'SELECT level, COUNT(*) as count FROM words WHERE language = ?';
  const params: any[] = [language];

  if (userId) {
    query += ' AND user_id = ?';
    params.push(userId);
  }

  query += ' GROUP BY level';

  const rows = db.prepare(query).all(...params) as { level: number; count: number }[];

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

  distribution.total =
    distribution.level1 + distribution.level2 + distribution.level3 + distribution.level4;

  return distribution;
}

/**
 * Seed companion / aha-loop metrics (PRD §11; SEED-REQ-06 / SEED-REQ-23).
 * Pure aggregation over aha_events / seed_journal / lesson_closures, isolated
 * per learner with COALESCE(user_id,'').
 */
export function getAhaMetrics(userId?: string, window: AhaMetricsWindow = {}): AhaMetrics {
  const db = getDatabase();
  return computeAhaMetrics(db, { ...window, userId: userId ?? null });
}

