import { AsyncLocalStorage } from 'node:async_hooks';
import type Database from 'better-sqlite3';
import type { Lesson } from '../types';

export interface ImportReceipt {
  owner: string;
  key: string;
  signature: string;
}

export const importRequest = new AsyncLocalStorage<ImportReceipt>();

const differentInput = '导入请求标识已用于其他内容';
const deletedParts = '该次导入的课程已被删除';

// Worker errors are reconstructed by Node in the receiving thread.
export function isImportConflict(error: unknown): boolean {
  return error instanceof Error && (error.message === differentInput || error.message === deletedParts);
}

export function replayImport(db: Database.Database, receipt: ImportReceipt): Lesson[] | undefined {
  const previous = db.prepare(`SELECT signature, lesson_ids FROM material_import_receipts
    WHERE owner = ? AND request_key = ?`).get(receipt.owner, receipt.key) as
    { signature: string; lesson_ids: string } | undefined;
  if (!previous) return;
  if (previous.signature !== receipt.signature) throw new Error(differentInput);
  const lessons = db.prepare(`SELECT l.id, title, language, content, imported_at AS importedAt,
    source_kind AS source, cefr_level AS level, source_url AS sourceUrl, audio_url AS audioUrl
    FROM json_each(?) ids JOIN lessons l ON l.id = ids.value
    WHERE coalesce(l.user_id, '') = ? ORDER BY ids.key`).all(previous.lesson_ids, receipt.owner) as Lesson[];
  if (lessons.length !== JSON.parse(previous.lesson_ids).length) throw new Error(deletedParts);
  return lessons.map(lesson => ({ ...lesson, sourceUrl: lesson.sourceUrl || undefined, audioUrl: lesson.audioUrl || undefined }));
}

export function saveWithReceipt(db: Database.Database, receipt: ImportReceipt | undefined, save: () => Lesson[]): Lesson[] {
  return db.transaction(() => {
    if (receipt) {
      const previous = replayImport(db, receipt);
      if (previous) return previous;
    }
    const lessons = save();
    if (receipt) db.prepare('INSERT INTO material_import_receipts(owner, request_key, signature, lesson_ids) VALUES (?, ?, ?, ?)')
      .run(receipt.owner, receipt.key, receipt.signature, JSON.stringify(lessons.map(l => l.id)));
    return lessons;
  }).immediate();
}
