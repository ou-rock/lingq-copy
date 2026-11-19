import { getDatabase } from '../db/database';
import { WRITING_DIMENSIONS, type FeedbackDimension } from '../types/writing';
import type { TargetLanguage } from '../types';

export interface WritingStatistics {
  wordCount: number;
  dimensionDistribution: Record<FeedbackDimension, number>;
  trend: Array<{ date: string; draftCount: number; errorDensity: number }>;
}

export function getWritingStatistics(userId: string, language: TargetLanguage): WritingStatistics {
  const db = getDatabase();
  const words = db.prepare(`SELECT COALESCE(SUM(length(draft)), 0) AS total
    FROM writing_records WHERE user_id = ? AND language = ?`).get(userId, language) as { total: number };
  const distribution = Object.fromEntries(WRITING_DIMENSIONS.map((dimension) => [dimension, 0])) as Record<FeedbackDimension, number>;
  const rows = db.prepare(`SELECT fi.dimension, COUNT(*) AS count FROM writing_feedback_items fi
    JOIN writing_records r ON r.id = fi.record_id WHERE r.user_id = ? AND r.language = ? GROUP BY fi.dimension`)
    .all(userId, language) as Array<{ dimension: FeedbackDimension; count: number }>;
  rows.forEach((row) => { distribution[row.dimension] = row.count; });
  const trend = db.prepare(`SELECT substr(r.created_at, 1, 10) AS date, COUNT(DISTINCT r.id) AS drafts,
    COUNT(fi.id) AS feedback_count FROM writing_records r LEFT JOIN writing_feedback_items fi ON fi.record_id = r.id
    WHERE r.user_id = ? AND r.language = ? GROUP BY substr(r.created_at, 1, 10) ORDER BY date ASC`)
    .all(userId, language) as Array<{ date: string; drafts: number; feedback_count: number }>;
  return { wordCount: words.total, dimensionDistribution: distribution,
    trend: trend.map((row) => ({ date: row.date, draftCount: row.drafts, errorDensity: row.drafts ? row.feedback_count / row.drafts : 0 })) };
}
