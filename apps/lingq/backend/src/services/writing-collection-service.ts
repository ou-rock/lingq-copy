import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import type { FeedbackDimension, WritingCollectionItem } from '../types/writing';
import type { TargetLanguage } from '../types';
import { getWritingRecord } from './writing-record-service';

interface CollectionRow {
  id: string; source_record_id: string; language: TargetLanguage; expression: string;
  dimension: FeedbackDimension; created_at: string;
}

function mapItem(row: CollectionRow): WritingCollectionItem {
  return {
    id: row.id, sourceRecordId: row.source_record_id, language: row.language,
    expression: row.expression, dimension: row.dimension, createdAt: row.created_at,
  };
}

export function addWritingCollectionItem(
  userId: string, sourceRecordId: string, language: TargetLanguage,
  expression: string, dimension: FeedbackDimension,
): WritingCollectionItem {
  const sourceRecord = getWritingRecord(sourceRecordId, userId);
  if (!sourceRecord) {
    throw Object.assign(new Error('来源练习记录未找到'), { status: 404 });
  }
  if (sourceRecord.language !== language) {
    throw Object.assign(new Error('收藏语言必须与来源练习一致'), { status: 400 });
  }
  const db = getDatabase();
  const id = uuidv4();
  try {
    db.prepare(`INSERT INTO writing_collection
      (id, user_id, source_record_id, language, expression, dimension)
      VALUES (?, ?, ?, ?, ?, ?)`)
      .run(id, userId, sourceRecordId, language, expression, dimension);
  } catch (error: unknown) {
    if (String((error as Error).message).includes('UNIQUE')) {
      throw Object.assign(new Error('该表达已收藏'), { status: 409 });
    }
    throw error;
  }
  return getWritingCollectionItem(id, userId)!;
}

export function getWritingCollectionItem(id: string, userId: string): WritingCollectionItem | null {
  const row = getDatabase().prepare(`SELECT id, source_record_id, language, expression, dimension, created_at
    FROM writing_collection WHERE id = ? AND user_id = ?`).get(id, userId) as CollectionRow | undefined;
  return row ? mapItem(row) : null;
}

export function listWritingCollectionItems(userId: string, language: TargetLanguage): WritingCollectionItem[] {
  return (getDatabase().prepare(`SELECT id, source_record_id, language, expression, dimension, created_at
    FROM writing_collection WHERE user_id = ? AND language = ? ORDER BY created_at DESC`)
    .all(userId, language) as CollectionRow[]).map(mapItem);
}

export function deleteWritingCollectionItem(id: string, userId: string): boolean {
  return getDatabase().prepare('DELETE FROM writing_collection WHERE id = ? AND user_id = ?').run(id, userId).changes > 0;
}
