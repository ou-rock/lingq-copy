import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import type {
  ExerciseMode, FeedbackItem, FeedbackResult, PromptContext, WritingRecord,
} from '../types/writing';
import type { TargetLanguage } from '../types';

type RecordRow = {
  id: string; user_id: string; mode: ExerciseMode; language: TargetLanguage;
  draft: string; prompt_context: string | null; created_at: string;
};
type FeedbackRow = {
  id: string; dimension: FeedbackItem['dimension']; source_fragment: string;
  source_start: number | null; source_end: number | null; suggestion: string;
  explanation: string;
};

function parseContext(value: string | null): PromptContext | null {
  if (!value) return null;
  try { return JSON.parse(value) as PromptContext; } catch { return null; }
}

function mapFeedback(row: FeedbackRow): FeedbackItem {
  return {
    id: row.id, dimension: row.dimension, sourceFragment: row.source_fragment,
    sourceStart: row.source_start, sourceEnd: row.source_end,
    suggestion: row.suggestion, explanation: row.explanation,
  };
}

function feedbackForRecord(recordId: string): FeedbackItem[] {
  const db = getDatabase();
  return (db.prepare(`SELECT id, dimension, source_fragment, source_start, source_end,
    suggestion, explanation FROM writing_feedback_items WHERE record_id = ? ORDER BY created_at ASC`)
    .all(recordId) as FeedbackRow[]).map(mapFeedback);
}

function mapRecord(row: RecordRow): WritingRecord {
  return {
    id: row.id, userId: row.user_id, mode: row.mode, language: row.language,
    draft: row.draft, promptContext: parseContext(row.prompt_context),
    feedback: feedbackForRecord(row.id), createdAt: row.created_at,
  };
}

export function createWritingRecord(
  userId: string, mode: ExerciseMode, language: TargetLanguage, draft: string,
  feedback: FeedbackResult, promptContext: PromptContext | null = null,
): WritingRecord {
  const db = getDatabase();
  const id = uuidv4();
  const create = db.transaction(() => {
    db.prepare(`INSERT INTO writing_records (id, user_id, mode, language, draft, prompt_context)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, userId, mode, language, draft, promptContext ? JSON.stringify(promptContext) : null);
    const insert = db.prepare(`INSERT INTO writing_feedback_items
      (id, record_id, dimension, source_fragment, source_start, source_end, suggestion, explanation)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`);
    for (const item of feedback.feedback) {
      insert.run(uuidv4(), id, item.dimension, item.sourceFragment, item.sourceStart,
        item.sourceEnd, item.suggestion, item.explanation);
    }
  });
  create();
  return getWritingRecord(id, userId)!;
}

export function getWritingRecord(id: string, userId: string): WritingRecord | null {
  const row = getDatabase().prepare(`SELECT id, user_id, mode, language, draft, prompt_context, created_at
    FROM writing_records WHERE id = ? AND user_id = ?`).get(id, userId) as RecordRow | undefined;
  return row ? mapRecord(row) : null;
}

export function listWritingRecords(userId: string, language: TargetLanguage): WritingRecord[] {
  return (getDatabase().prepare(`SELECT id, user_id, mode, language, draft, prompt_context, created_at
    FROM writing_records WHERE user_id = ? AND language = ? ORDER BY created_at DESC`).all(userId, language) as RecordRow[]).map(mapRecord);
}

export function deleteWritingRecord(id: string, userId: string): boolean {
  return getDatabase().prepare('DELETE FROM writing_records WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}

export function deleteWritingRecords(ids: string[], userId: string): number {
  if (ids.length === 0) return 0;
  const placeholders = ids.map(() => '?').join(', ');
  return getDatabase().prepare(`DELETE FROM writing_records WHERE user_id = ? AND id IN (${placeholders})`).run(userId, ...ids).changes;
}
