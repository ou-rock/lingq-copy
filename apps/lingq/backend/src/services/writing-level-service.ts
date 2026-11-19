import { getDatabase } from '../db/database';
import type { TargetLanguage } from '../types';
import type { WritingLevel } from '../types/writing';

export function getWritingLevel(userId: string, language: TargetLanguage): WritingLevel {
  const db = getDatabase();
  const knownWordCount = (db.prepare(`SELECT COUNT(*) AS count FROM words
    WHERE user_id = ? AND language = ? AND level >= 3`).get(userId, language) as { count: number }).count;
  const lessonCount = (db.prepare(`SELECT COUNT(*) AS count FROM lessons
    WHERE user_id = ? AND language = ?`).get(userId, language) as { count: number }).count;
  const score = knownWordCount + lessonCount * 20;
  return { knownWordCount, lessonCount, recommendedDifficulty: score >= 500 ? 'advanced' : score >= 100 ? 'developing' : 'starter' };
}
