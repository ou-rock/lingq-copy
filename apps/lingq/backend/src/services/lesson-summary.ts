import { createHash } from 'node:crypto';
import { getDatabase } from '../db/database';
import { normalizeLessonText, refreshCatalog } from '../db/lesson-catalog';
import { getBatchClosureSummaries } from './closure-service';
import { countAwaitingSeeds } from './seed-service';
import type { LessonFilters } from './lesson-service';
import type { LessonClosureSummary, MaterialLevel, MaterialSource, TargetLanguage } from '../types';

export const CLOSURE_STAGE_FILTERS = ['all', 'unread', 'closed', 'stage1', 'stage2', 'stage3', 'revisit'] as const;
export type ClosureStageFilter = (typeof CLOSURE_STAGE_FILTERS)[number];

export class LessonCursorError extends Error {
  constructor(public readonly status: 400 | 409, message: string) { super(message); }
}

interface SummaryRequest extends LessonFilters {
  language?: TargetLanguage;
  sort?: 'date' | 'progress';
  closureStage?: ClosureStageFilter;
  folderId?: string;
  cursor?: string;
  limit?: number;
}

interface Cursor {
  scope: string; revision: number; date: string; seq: number; progress: number;
}

function readCursor(encoded: string): Cursor {
  try {
    if (encoded.length > 1024) throw new Error();
    const c = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (typeof c.scope !== 'string' || !Number.isSafeInteger(c.revision) || typeof c.date !== 'string'
      || !Number.isSafeInteger(c.seq) || !Number.isFinite(c.progress)) throw new Error();
    return c;
  } catch { throw new LessonCursorError(400, '翻页参数无效'); }
}

const progressSql = '(CASE WHEN c.total > 0 THEN CAST(c.known AS REAL) / c.total * 100 ELSE 0 END)';
const sourceSql = "COALESCE(l.source_kind, CASE WHEN NULLIF(TRIM(l.source_url),'') IS NOT NULL THEN 'web' ELSE 'unknown' END)";
const levelSql = "COALESCE(l.cefr_level,'unknown')";
interface SummaryRow {
  id: string; title: string; language: TargetLanguage; importedAt: string;
  source: MaterialSource; level: MaterialLevel; sourceUrl: string | null; audioUrl: string | null;
  lastReadAt: string | null; folderId: string | null;
  knownWords: number; totalWords: number; progress: number; seq: number;
}

export function listLessonSummaries(userId: string, options: SummaryRequest = {}) {
  const db = getDatabase();
  const limit = options.limit ?? 24;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new LessonCursorError(400, '每页数量应在 1 至 100 之间');
  const needle = normalizeLessonText(options.q ?? '');
  const byProgress = options.sort === 'progress';
  const closureStage = options.closureStage && options.closureStage !== 'all' ? options.closureStage : undefined;
  const scope = createHash('sha256').update(JSON.stringify([userId, options.language, options.source,
    options.level, needle, byProgress, closureStage, options.folderId])).digest('base64url');
  const cursor = options.cursor ? readCursor(options.cursor) : null;
  // Companion count for the bookshelf banner (SEED-REQ-13): one aggregated
  // query per request, never N+1 per lesson row.
  const awaitingSeeds = countAwaitingSeeds(db, userId);
  return db.transaction(() => {
    refreshCatalog(db, userId);
    const revision = (db.prepare('SELECT revision FROM lesson_catalog_revision WHERE owner=?').pluck().get(userId) as number) ?? 0;
    if (cursor && (cursor.scope !== scope || cursor.revision !== revision))
      throw new LessonCursorError(409, '列表已更新，请重新加载第一页');
    const where = ['c.user_id=@userId'];
    const params: Record<string, string | number> = { userId, take: limit + 1 };
    if (options.language) { where.push('c.language=@language'); params.language = options.language; }
    if (options.source) { where.push(sourceSql + '=@source'); params.source = options.source; }
    if (options.level) { where.push(levelSql + '=@level'); params.level = options.level; }
    if (options.folderId === 'unfiled') { where.push('l.folder_id IS NULL'); }
    else if (options.folderId) { where.push('l.folder_id=@folderId'); params.folderId = options.folderId; }
    if (needle) { where.push('(instr(c.title_key,@q)>0 OR instr(c.content_key,@q)>0)'); params.q = needle; }

    if (closureStage === 'unread') {
      where.push("NOT EXISTS (SELECT 1 FROM lesson_closures lc WHERE lc.lesson_id = c.lesson_id AND COALESCE(lc.user_id,'') = COALESCE(c.user_id,''))");
    } else if (closureStage === 'closed') {
      where.push("EXISTS (SELECT 1 FROM lesson_closures lc WHERE lc.lesson_id = c.lesson_id AND COALESCE(lc.user_id,'') = COALESCE(c.user_id,''))");
    } else if (closureStage === 'stage1' || closureStage === 'stage2' || closureStage === 'stage3') {
      params.targetStage = closureStage === 'stage1' ? 1 : closureStage === 'stage2' ? 2 : 3;
      where.push("(SELECT lc.stage FROM lesson_closures lc WHERE lc.lesson_id = c.lesson_id AND COALESCE(lc.user_id,'') = COALESCE(c.user_id,'') ORDER BY lc.closed_at DESC, lc.id DESC LIMIT 1) = @targetStage");
    } else if (closureStage === 'revisit') {
      where.push("(SELECT lc.stage FROM lesson_closures lc WHERE lc.lesson_id = c.lesson_id AND COALESCE(lc.user_id,'') = COALESCE(c.user_id,'') ORDER BY lc.closed_at DESC, lc.id DESC LIMIT 1) IN (1, 2)");
    }

    if (cursor) {
      params.date = cursor.date;
      params.seq = cursor.seq;
      if (byProgress) {
        where.push(`(${progressSql}, c.imported_at, c.seq) < (@progress, @date, @seq)`);
        params.progress = cursor.progress;
      } else where.push('(c.imported_at, c.seq) < (@date, @seq)');
    }

    const sqlBase = `SELECT c.lesson_id AS id, l.title, c.language, c.imported_at AS importedAt,
      ${sourceSql} AS source, ${levelSql} AS level, l.source_url AS sourceUrl, l.audio_url AS audioUrl,
      l.last_read_at AS lastReadAt, l.folder_id AS folderId,
      c.total AS totalWords, c.known AS knownWords, ${progressSql} AS progress, c.seq
      FROM lesson_catalog c JOIN lessons l ON l.id=c.lesson_id
      WHERE ${where.join(' AND ')}
      ORDER BY ${byProgress ? progressSql + ' DESC,' : ''} c.imported_at DESC, c.seq DESC`;

    let rows: SummaryRow[];
    let closureMap: Map<string, LessonClosureSummary>;
    let hasMore: boolean;

    if (closureStage === 'revisit') {
      const candidates = db.prepare(sqlBase).all(params) as SummaryRow[];
      closureMap = getBatchClosureSummaries(db, userId, candidates.map((r) => r.id));
      const ready = candidates.filter((r) => closureMap.get(r.id)?.revisitReady);
      hasMore = ready.length > limit;
      rows = ready.slice(0, limit);
    } else {
      rows = db.prepare(`${sqlBase} LIMIT @take`).all(params) as SummaryRow[];
      hasMore = rows.length > limit;
      if (hasMore) rows.pop();
      closureMap = getBatchClosureSummaries(db, userId, rows.map((r) => r.id));
    }

    const tail = rows[rows.length - 1];
    const nextCursor = hasMore ? Buffer.from(JSON.stringify({ scope, revision, date: tail.importedAt,
      seq: tail.seq, progress: tail.progress } satisfies Cursor)).toString('base64url') : null;
    return {
      items: rows.map(({ seq, sourceUrl, audioUrl, lastReadAt, folderId, ...lesson }) => {
        const closure = closureMap.get(lesson.id);
        return {
          ...lesson,
          sourceUrl: sourceUrl || undefined,
          audioUrl: audioUrl || undefined,
          lastReadAt: lastReadAt || undefined,
          folderId: folderId || undefined,
          // SEED-REQ-13: companion count for the bookshelf banner. Emitted only
          // when non-zero so the legacy "exactly the summary fields" contract
          // (NFR-04) keeps its exact shape for learners with no companions.
          ...(awaitingSeeds > 0 ? { awaitingSeeds } : {}),
          ...(closure ? { closure } : {}),
        };
      }),
      nextCursor,
    };
  })();
}

export interface RecentLesson {
  id: string; title: string; language: TargetLanguage; lastReadAt: string;
  source: MaterialSource; sourceUrl?: string; progress: number;
}

/** Recently-read lessons (last_read_at DESC), for the reader's "继续阅读/最近" row. */
export function getRecentLessons(userId: string, limit = 8): RecentLesson[] {
  const db = getDatabase();
  const take = Number.isInteger(limit) ? Math.max(1, Math.min(50, limit)) : 8;
  const rows = db.prepare(
    `SELECT c.lesson_id AS id, l.title, c.language, l.last_read_at AS lastReadAt,
            ${sourceSql} AS source, l.source_url AS sourceUrl, ${progressSql} AS progress
       FROM lesson_catalog c JOIN lessons l ON l.id = c.lesson_id
       WHERE c.user_id = @userId AND l.last_read_at IS NOT NULL
       ORDER BY l.last_read_at DESC LIMIT @take`
  ).all({ userId, take }) as RecentLesson[];
  return rows.map((r) => ({ ...r, sourceUrl: r.sourceUrl || undefined }));
}

export function countLessonsByLanguage(userId: string): Record<string, number> {
  const rows = getDatabase().prepare('SELECT language, count(*) AS n FROM lesson_catalog WHERE user_id=? GROUP BY language')
    .all(userId) as {language: string; n: number}[];
  return Object.fromEntries(rows.map(row => [row.language, row.n]));
}
