import { getDatabase } from '../db/database';
import type { TargetLanguage } from '../types';

export interface ListeningTimeInput {
  eventId: string;
  language: TargetLanguage;
  deltaSec: number;
}

export function recordListeningTime(userId: string, input: ListeningTimeInput): number {
  const db = getDatabase();
  db.prepare(`
    INSERT OR IGNORE INTO listening_time_events (event_id, user_id, language, seconds)
    VALUES (?, ?, ?, ?)
  `).run(input.eventId, userId, input.language, input.deltaSec);
  return getListeningSeconds(input.language, userId);
}

export function getListeningSeconds(language: TargetLanguage, userId: string): number {
  const db = getDatabase();
  const row = db.prepare(`
    SELECT COALESCE(SUM(seconds), 0) AS total
    FROM listening_time_events
    WHERE user_id = ? AND language = ?
  `).get(userId, language) as { total: number | null } | undefined;
  return Number(row?.total ?? 0);
}
