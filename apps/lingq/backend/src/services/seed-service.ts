/**
 * Seed companion engine (词友陪伴与啊哈时刻).
 *
 * Implements the PRD §3.1 lifecycle state machine, the PRD §3.2 reunion window
 * `ripe(w)`, the idempotent `POST /seeds/capture` transaction, the companion
 * journal (lineage) queries and the aha event stream.
 *
 * Hard invariants honoured here (SRS §2):
 *  - INV-S01: zero `review_records` writes on every carry/reunion/capture path.
 *  - INV-S02: `lesson_closures` is never UPDATEd; lineage lives only in
 *    `seed_journal` / `aha_events`.
 *  - INV-S03: every read/write isolates rows with `COALESCE(user_id,'')`.
 *  - INV-S06: both fluent promotion paths (closure silentPass isSeedHit and
 *    capture) emit the same field set, via the writers in this module.
 */

import { v4 as uuidv4 } from 'uuid';
import { getDatabase, type Database } from '../db/database';
import {
  AHA_CHANNELS,
  SEED_CARRYING_STATES,
  isAhaChannel,
  isSeedState,
  type AhaChannel,
  type CompanionItem,
  type LessonSeedItem,
  type PendingAhaEvent,
  type SeedCaptureResponse,
  type SeedLineage,
  type SeedState,
} from '../types';
import type { FluencyStage, TargetLanguage } from '../types';

/** Default companions carried per lesson (PRD §9 / SEED-REQ-12). */
export const SEED_DEFAULT_PER_LESSON = 3;
/** Hard cap per lesson (unchanged from the baseline). */
export const SEED_MAX_PER_LESSON = 5;
/** Silent retirement threshold, in closed lessons (PRD §3.2 / SEED-REQ-24). */
export const SEED_RETIRE_AFTER = 8;
/** Consolidating cooldown, in closed lessons (PRD §3.2 / SEED-REQ-07). */
export const SEED_CONSOLIDATING_COOLDOWN_LESSONS = 2;
/** Upper bound multiplier for the reunion window: `p75(G(w)) * 2`. */
export const SEED_REUNION_WINDOW_MULTIPLIER = 2;
/** Deterministic fallback window when `G(w)` is empty (PRD §3.2 / SEED-REQ-07 AC4). */
export const SEED_DEFAULT_WINDOW_LESSONS = 3;
/** Freshly captured words are promoted to this level/stage. */
const CAPTURE_LEVEL = 3;
const CAPTURE_FLUENCY_STAGE: FluencyStage = 'fluent';

export const SEED_STATE_WHITELIST: readonly SeedState[] = [
  'carried',
  'awaiting',
  'reunion',
  'consolidating',
  'captured',
  'retired',
];

/** Legal lifecycle edges (SRS §3.4). Anything else is rejected loudly. */
const LEGAL_SEED_TRANSITIONS: Record<SeedState, readonly SeedState[]> = {
  carried: ['awaiting', 'retired'],
  awaiting: ['reunion', 'captured', 'retired'],
  reunion: ['captured', 'consolidating', 'retired'],
  consolidating: ['reunion', 'captured', 'retired'],
  captured: [],
  retired: [],
};

export function canTransitionSeedState(from: SeedState | null, to: SeedState): boolean {
  if (!from) return to === 'carried';
  return (LEGAL_SEED_TRANSITIONS[from] || []).includes(to);
}

export function assertSeedTransition(from: SeedState | null, to: SeedState): void {
  if (!canTransitionSeedState(from, to)) {
    throw new Error(`非法种子状态迁移: ${from ?? '(none)'} → ${to}`);
  }
}

/**
 * Normalise a persisted timestamp to a lexicographically comparable
 * `YYYY-MM-DDTHH:MM:SS.mmm` form. `words.updated_at` is written by SQLite's
 * `datetime('now')` (space separated, second precision) while closure
 * `closed_at` may be ISO with milliseconds, so raw string comparison across
 * the two shapes is unreliable.
 */
export function normalizeSeedTimestamp(value: string | null | undefined): string {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  let s = raw.replace(' ', 'T');
  if (s.endsWith('Z')) s = s.slice(0, -1);
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?$/.exec(s);
  if (!m) return s;
  const ms = (m[5] || '000').padEnd(3, '0').slice(0, 3);
  return `${m[1]}T${m[2]}:${m[3]}:${m[4]}.${ms}`;
}

/** 75th percentile with linear interpolation (deterministic for a given input). */
export function percentile75(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const pos = 0.75 * (sorted.length - 1);
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (pos - lo) * (sorted[hi] - sorted[lo]);
}

/**
 * `G(w)`: the word's cross-lesson appearance gaps, aggregated from
 * `lesson_tokens`. Lessons are ordered by `imported_at` (then id) and the gap
 * is the distance between two consecutive appearances in that sequence.
 */
export function computeWordLessonGaps(
  db: Database,
  word: string,
  language: TargetLanguage,
  owner: string | null
): number[] {
  const lessonRows = db.prepare(
    `SELECT l.id AS id
     FROM lesson_tokens t
     JOIN lessons l ON l.id = t.lesson_id
     WHERE t.text = ? AND COALESCE(l.user_id, '') = COALESCE(?, '')
     GROUP BY l.id
     ORDER BY l.imported_at ASC, l.id ASC`
  ).all(word, owner) as { id: string }[];

  if (lessonRows.length === 0) return [];

  const allLessons = db.prepare(
    `SELECT id FROM lessons
     WHERE COALESCE(user_id, '') = COALESCE(?, '')
     ORDER BY imported_at ASC, id ASC`
  ).all(owner) as { id: string }[];
  const position = new Map<string, number>();
  allLessons.forEach((row, index) => position.set(row.id, index));

  const indexes = lessonRows
    .map((row) => position.get(row.id))
    .filter((n): n is number => typeof n === 'number')
    .sort((a, b) => a - b);

  const gaps: number[] = [];
  for (let i = 1; i < indexes.length; i += 1) {
    gaps.push(indexes[i] - indexes[i - 1]);
  }
  return gaps;
}

/** Reunion window upper bound in lessons: `p75(G(w)) * 2`, with a safe default. */
export function reunionWindowLessons(gaps: number[]): number {
  if (gaps.length === 0) return SEED_DEFAULT_WINDOW_LESSONS;
  return Math.max(1, Math.floor(percentile75(gaps) * SEED_REUNION_WINDOW_MULTIPLIER));
}

/**
 * Number of lessons the learner has closed after `since` (closures are the
 * only durable reading signal — SRS §4.1).
 */
export function countLessonsClosedSince(
  db: Database,
  owner: string | null,
  since: string | null | undefined
): number {
  const sinceNorm = normalizeSeedTimestamp(since);
  if (!sinceNorm) return 0;
  const rows = db.prepare(
    `SELECT closed_at FROM lesson_closures
     WHERE COALESCE(user_id, '') = COALESCE(?, '')
     ORDER BY closed_at DESC`
  ).all(owner) as { closed_at: string }[];
  let count = 0;
  for (const row of rows) {
    if (normalizeSeedTimestamp(row.closed_at) > sinceNorm) count += 1;
  }
  return count;
}

export interface SeedRipeInput {
  state: SeedState | null;
  /** `seed_lesson_id === currentLessonId` (same-lesson encounters never count). */
  sameLesson: boolean;
  /** Closed lessons after `seed_carried_at`. */
  lessonsSinceCarry: number;
  /** Closed lessons after the last reunion/consolidating write (`updated_at`). */
  lessonsSinceTouch: number;
  reunionWindow: number;
  metCount: number;
  retireAfter?: number;
  cooldownLessons?: number;
}

export type SeedRipeVerdict =
  | 'ripe'
  | 'not-seed'
  | 'same-lesson'
  | 'too-early'
  | 'window-passed'
  | 'cooling'
  | 'retired';

/** Pure `ripe(w)` evaluation (PRD §3.2, SEED-REQ-07). */
export function evaluateSeedRipe(input: SeedRipeInput): SeedRipeVerdict {
  const retireAfter = input.retireAfter ?? SEED_RETIRE_AFTER;
  const cooldown = input.cooldownLessons ?? SEED_CONSOLIDATING_COOLDOWN_LESSONS;
  const { state } = input;

  if (!state || state === 'captured' || state === 'retired') return 'not-seed';
  if (input.sameLesson) return 'same-lesson';
  if (input.lessonsSinceCarry < 1) return 'too-early';

  const lessonsSinceMeeting = input.metCount > 0 ? input.lessonsSinceTouch : input.lessonsSinceCarry;
  if (lessonsSinceMeeting >= retireAfter) return 'retired';

  if (state === 'consolidating' && input.lessonsSinceTouch < cooldown) return 'cooling';
  if (input.lessonsSinceCarry > input.reunionWindow) return 'window-passed';
  return 'ripe';
}

interface SeedWordRow {
  id: number;
  text: string;
  language: TargetLanguage;
  level: number;
  fluency_stage: string | null;
  seed_priority: number | null;
  seed_context: string | null;
  seed_lesson_id: string | null;
  seed_state: string | null;
  seed_carried_at: string | null;
  seed_met_count: number | null;
  updated_at: string;
}

const SEED_WORD_COLUMNS = `id, text, language, level, fluency_stage, seed_priority, seed_context,
   seed_lesson_id, seed_state, seed_carried_at, seed_met_count, updated_at`;

function normalizeSeedState(value: string | null): SeedState | null {
  return isSeedState(value) ? value : null;
}

export function findSeedWord(
  db: Database,
  word: string,
  language: TargetLanguage,
  owner: string | null
): SeedWordRow | undefined {
  const clean = String(word || '').trim();
  if (!clean) return undefined;
  return db.prepare(
    `SELECT ${SEED_WORD_COLUMNS} FROM words
     WHERE text = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).get(clean, language, owner) as SeedWordRow | undefined;
}

function sqlTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace('Z', '').replace(/\..*$/, '');
}

function nowSql(): string {
  return sqlTimestamp(Date.now());
}

// ─── Unified persistence writers (SEED-REQ-02) ───────────────────────────────
// Every lifecycle write funnels through these so the silentPass promotion path
// in closure-service and the capture path emit an identical field set.

/** `carried`: closure picked the word up as a companion. */
export function writeSeedCarried(
  db: Database,
  wordId: number,
  owner: string | null,
  opts: { level: number; fluencyStage: FluencyStage; sentence: string | null; lessonId: string; carriedAt: string }
): void {
  db.prepare(
    `UPDATE words SET level = ?, fluency_stage = ?, seed_priority = 1.0, seed_context = ?,
      seed_lesson_id = ?, seed_state = 'carried', seed_carried_at = ?, seed_met_count = 0,
      updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(opts.level, opts.fluencyStage, opts.sentence, opts.lessonId, opts.carriedAt, opts.carriedAt, wordId, owner);
}

/** `awaiting`: the origin lesson's reading session ended (≥1 lesson later). */
export function writeSeedAwaiting(db: Database, wordId: number, owner: string | null, now = nowSql()): void {
  db.prepare(
    `UPDATE words SET seed_state = 'awaiting', updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(now, wordId, owner);
}

/** `reunion`: the companion showed up in another lesson (met count +1). */
export function writeSeedReunion(
  db: Database,
  wordId: number,
  owner: string | null,
  metCount: number,
  now = nowSql()
): void {
  db.prepare(
    `UPDATE words SET seed_state = 'reunion', seed_met_count = ?, updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(metCount, now, wordId, owner);
}

/** `consolidating`: the word was looked up during a reunion (no punishment). */
export function writeSeedConsolidating(db: Database, wordId: number, owner: string | null, now = nowSql()): void {
  db.prepare(
    `UPDATE words SET seed_state = 'consolidating', updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(now, wordId, owner);
}

/** `captured`: fluent promotion — identical field set to the silentPass path. */
export function writeSeedCaptured(
  db: Database,
  wordId: number,
  owner: string | null,
  metCount: number,
  now = nowSql()
): void {
  db.prepare(
    `UPDATE words SET level = ?, fluency_stage = ?, seed_priority = 0, seed_state = 'captured',
      seed_met_count = ?, updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(CAPTURE_LEVEL, CAPTURE_FLUENCY_STAGE, metCount, now, wordId, owner);
}

/** `retired`: silent exit from the seed pool (INV-S08: no notification). */
export function writeSeedRetired(db: Database, wordId: number, owner: string | null, now = nowSql()): void {
  db.prepare(
    `UPDATE words SET seed_state = 'retired', seed_priority = 0, updated_at = ?
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).run(now, wordId, owner);
}

/** INSERT companion-journal row for a freshly carried word (idempotent). */
export function recordSeedCarry(
  db: Database,
  owner: string | null,
  opts: { word: string; language: TargetLanguage; lessonId: string; sentence: string | null; carriedAt: string }
): void {
  const existing = db.prepare(
    `SELECT id FROM seed_journal
     WHERE word = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '') LIMIT 1`
  ).get(opts.word, opts.language, owner) as { id: string } | undefined;
  if (existing) return;
  db.prepare(
    `INSERT INTO seed_journal (
       id, user_id, word, language, origin_lesson_id, origin_sentence, carried_at,
       reunion_lesson_id, reunion_at, captured_at, reunion_count, state
     ) VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, 0, 'carrying')`
  ).run(
    uuidv4(),
    owner,
    opts.word,
    opts.language,
    opts.lessonId,
    opts.sentence,
    opts.carriedAt
  );
}

/**
 * Reconcile the seed pool when a review path masters a word (SEED-REQ-10):
 * `vocabulary-service.updateWordStatus` / `review-service.applyReviewResult`
 * clear `seed_priority` at level ≥ 4; the lifecycle state must follow or the
 * pool and the word bank drift apart.
 */
export function reconcileSeedStateAfterMastered(
  db: Database,
  opts: { word: string; language: TargetLanguage; userId?: string | null }
): void {
  const owner = opts.userId ?? null;
  db.prepare(
    `UPDATE words SET seed_state = 'captured', seed_priority = 0, updated_at = ?
      WHERE text = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')
        AND (seed_state IS NULL OR seed_state IN ('carried', 'awaiting', 'reunion', 'consolidating'))`
  ).run(nowSql(), opts.word, opts.language, owner);
}

/**
 * Lazy `carried → awaiting` transition: the origin lesson's reading session is
 * over once the learner is reading/closing a different lesson (SRS §3.4).
 */
export function markSeedsAwaitingForOtherLessons(
  db: Database,
  owner: string | null,
  currentLessonId: string
): number {
  const rows = db.prepare(
    `SELECT id FROM words
      WHERE COALESCE(user_id, '') = COALESCE(?, '') AND seed_state = 'carried'
        AND seed_lesson_id IS NOT NULL AND seed_lesson_id <> ?`
  ).all(owner, currentLessonId) as { id: number }[];
  const now = nowSql();
  for (const row of rows) {
    writeSeedAwaiting(db, row.id, owner, now);
  }
  return rows.length;
}

export interface LessonSeedCandidate {
  row: SeedWordRow;
  verdict: SeedRipeVerdict;
  lessonsSinceCarry: number;
  lessonsSinceTouch: number;
  reunionWindow: number;
  metCount: number;
}

/**
 * Evaluate every candidate companion for a lesson without touching the database
 * beyond word-level reads (NFR-01: no `previewLessonClosure` recompute).
 */
export function evaluateLessonSeedCandidates(
  db: Database,
  lessonId: string,
  owner: string | null,
  language: TargetLanguage,
  lessonTokens: string[]
): { candidates: LessonSeedCandidate[]; tokenSet: Set<string> } {
  const tokenSet = new Set(lessonTokens);
  const rows = db.prepare(
    `SELECT ${SEED_WORD_COLUMNS} FROM words
      WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ?
        AND seed_priority > 0
        AND (seed_state IS NULL OR seed_state IN ('carried', 'awaiting', 'reunion', 'consolidating'))
        AND seed_lesson_id IS NOT NULL AND seed_lesson_id <> ?`
  ).all(owner, language, lessonId) as SeedWordRow[];

  const candidates: LessonSeedCandidate[] = [];
  for (const row of rows) {
    const gaps = computeWordLessonGaps(db, row.text, language, owner);
    const lessonsSinceCarry = countLessonsClosedSince(db, owner, row.seed_carried_at);
    const lessonsSinceTouch = countLessonsClosedSince(db, owner, row.updated_at);
    const verdict = evaluateSeedRipe({
      state: normalizeSeedState(row.seed_state),
      sameLesson: row.seed_lesson_id === lessonId,
      lessonsSinceCarry,
      lessonsSinceTouch,
      reunionWindow: reunionWindowLessons(gaps),
      metCount: Number(row.seed_met_count ?? 0),
    });
    candidates.push({
      row,
      verdict,
      lessonsSinceCarry,
      lessonsSinceTouch,
      reunionWindow: reunionWindowLessons(gaps),
      metCount: Number(row.seed_met_count ?? 0),
    });
  }
  return { candidates, tokenSet };
}

function lessonTitle(db: Database, lessonId: string | null): string | null {
  if (!lessonId) return null;
  const row = db.prepare('SELECT title FROM lessons WHERE id = ?').get(lessonId) as { title: string } | undefined;
  return row?.title ?? null;
}

/**
 * GET /lessons/:id/seeds — hand out this lesson's ripe companions.
 *
 * Side effect (by design, SRS §3.4 "相遇事件"): a companion that is genuinely
 * present in this lesson's tokens moves `awaiting/consolidating → reunion` once
 * and its `seed_met_count` is incremented. Repeated calls for the same lesson
 * are idempotent because the transition only fires from a non-reunion state.
 */
export function getLessonSeeds(lessonId: string, userId?: string): { lessonId: string; seeds: LessonSeedItem[] } {
  const db = getDatabase();
  const lesson = db.prepare(
    `SELECT id, user_id, title, language FROM lessons
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).get(lessonId, userId ?? null) as
    | { id: string; user_id: string | null; title: string; language: TargetLanguage }
    | undefined;
  if (!lesson) {
    const err = new Error('课程未找到') as Error & { status?: number };
    err.status = 404;
    throw err;
  }
  const owner = lesson.user_id ?? userId ?? null;
  markSeedsAwaitingForOtherLessons(db, owner, lesson.id);

  const tokenRows = db.prepare(
    'SELECT DISTINCT text FROM lesson_tokens WHERE lesson_id = ?'
  ).all(lessonId) as { text: string }[];
  const tokenSet = new Set(tokenRows.map((r) => r.text.trim()));

  const { candidates } = evaluateLessonSeedCandidates(
    db,
    lesson.id,
    owner,
    lesson.language,
    [...tokenSet]
  );

  const seeds: LessonSeedItem[] = [];
  const now = nowSql();
  const retiredIds: number[] = [];
  for (const candidate of candidates) {
    if (candidate.verdict === 'retired') {
      retiredIds.push(candidate.row.id);
      continue;
    }
    if (candidate.verdict !== 'ripe') continue;
    if (!tokenSet.has(candidate.row.text)) continue;

    const prevState = normalizeSeedState(candidate.row.seed_state);
    if (prevState !== 'reunion') {
      assertSeedTransition(prevState, 'reunion');
      writeSeedReunion(db, candidate.row.id, owner, candidate.metCount + 1, now);
    }
    seeds.push({
      word: candidate.row.text,
      seedState: 'reunion',
      seedCarriedAt: candidate.row.seed_carried_at ?? now,
      seedMetCount: candidate.metCount + 1,
      ...(candidate.row.seed_context ? { seedContext: candidate.row.seed_context } : {}),
      seedLessonId: candidate.row.seed_lesson_id as string,
      ...(lessonTitle(db, candidate.row.seed_lesson_id)
        ? { originLessonTitle: lessonTitle(db, candidate.row.seed_lesson_id) as string }
        : {}),
    });
  }

  // Silent retirement (INV-S08): no notification, no deduction.
  for (const id of retiredIds) {
    writeSeedRetired(db, id, owner, now);
  }

  seeds.sort((a, b) => b.seedMetCount - a.seedMetCount || a.word.localeCompare(b.word));
  return { lessonId: lesson.id, seeds };
}

/**
 * 从结识篇词元重建该词所在句（兜底）：复合词被分词（如 スマートフォン → スマート + フォン）
 * 时，carry 阶段取不到对应 token 的原句，导致词友记原句为空。此处按「连接后包含该词」重建。
 */
function lessonSentenceForWord(
  db: Database,
  lessonId: string | null,
  word: string,
  language: string
): string | null {
  if (!lessonId || !word) return null;
  const toks = db
    .prepare(
      'SELECT text, sentence_index FROM lesson_tokens WHERE lesson_id = ? ORDER BY sentence_index, position'
    )
    .all(lessonId) as { text: string; sentence_index: number }[];
  if (!toks.length) return null;
  const bySentence = new Map<number, string[]>();
  for (const t of toks) {
    const arr = bySentence.get(t.sentence_index) || [];
    arr.push(t.text);
    bySentence.set(t.sentence_index, arr);
  }
  const joiner = language === 'japanese' || language === 'chinese' ? '' : ' ';
  for (const parts of bySentence.values()) {
    const joined = parts.join(joiner);
    if (joined.includes(word)) return joined;
  }
  return null;
}

function buildLineage(
  db: Database,
  row: SeedWordRow,
  owner: string | null
): SeedLineage {
  const journal = db.prepare(
    `SELECT origin_lesson_id, origin_sentence, carried_at, reunion_lesson_id, reunion_at,
            captured_at, reunion_count
      FROM seed_journal
      WHERE word = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')
      ORDER BY carried_at DESC LIMIT 1`
  ).get(row.text, row.language, owner) as
    | {
        origin_lesson_id: string;
        origin_sentence: string | null;
        carried_at: string;
        reunion_lesson_id: string | null;
        reunion_at: string | null;
        captured_at: string | null;
        reunion_count: number;
      }
    | undefined;

  return {
    word: row.text,
    language: row.language,
    originLessonId: journal?.origin_lesson_id ?? row.seed_lesson_id ?? '',
    originLessonTitle: lessonTitle(db, journal?.origin_lesson_id ?? row.seed_lesson_id),
    originSentence:
      journal?.origin_sentence ??
      row.seed_context ??
      lessonSentenceForWord(db, journal?.origin_lesson_id ?? row.seed_lesson_id, row.text, row.language),
    carriedAt: journal?.carried_at ?? row.seed_carried_at ?? '',
    reunionLessonId: journal?.reunion_lesson_id ?? null,
    reunionAt: journal?.reunion_at ?? null,
    capturedAt: journal?.captured_at ?? null,
    reunionCount: journal?.reunion_count ?? 0,
    seedMetCount: Number(row.seed_met_count ?? 0),
  };
}

/**
 * POST /seeds/capture — idempotent instant capture (SEED-REQ-09).
 *
 * Single transaction: fluent promotion + journal lineage + aha event + catalog
 * revision bump. Zero `review_records` writes, zero `lesson_closures` writes.
 */
export function captureSeed(
  input: {
    word: string;
    lessonId: string;
    pageIndex: number;
    metCount: number;
    channel?: AhaChannel;
  },
  userId?: string
): SeedCaptureResponse {
  const word = String(input.word || '').trim();
  const lessonId = String(input.lessonId || '').trim();
  if (!word) throw new SeedServiceError(400, 'word 不能为空');
  if (!lessonId) throw new SeedServiceError(400, 'lessonId 不能为空');
  if (!Number.isInteger(input.pageIndex) || input.pageIndex < 0) {
    throw new SeedServiceError(400, 'pageIndex 必须是非负整数');
  }
  if (!Number.isInteger(input.metCount) || input.metCount < 0) {
    throw new SeedServiceError(400, 'metCount 必须是非负整数');
  }
  const channel: AhaChannel = isAhaChannel(input.channel) ? (input.channel as AhaChannel) : 'toast';

  const db = getDatabase();
  const lesson = db.prepare(
    `SELECT id, user_id, title, language FROM lessons
      WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  ).get(lessonId, userId ?? null) as
    | { id: string; user_id: string | null; title: string; language: TargetLanguage }
    | undefined;
  if (!lesson) throw new SeedServiceError(404, '课程未找到');
  const owner = lesson.user_id ?? userId ?? null;

  const row = findSeedWord(db, word, lesson.language, owner);
  if (!row) return { captured: false, reason: 'not-a-seed' };

  const state = normalizeSeedState(row.seed_state);
  if (state === 'captured') return { captured: false, reason: 'already-captured' };
  if (state === 'retired') return { captured: false, reason: 'retired' };
  if (row.seed_lesson_id === lesson.id) return { captured: false, reason: 'same-lesson' };

  const gaps = computeWordLessonGaps(db, row.text, lesson.language, owner);
  const lessonsSinceCarry = countLessonsClosedSince(db, owner, row.seed_carried_at);
  const lessonsSinceTouch = countLessonsClosedSince(db, owner, row.updated_at);
  const verdict = evaluateSeedRipe({
    state,
    sameLesson: row.seed_lesson_id === lesson.id,
    lessonsSinceCarry,
    lessonsSinceTouch,
    reunionWindow: reunionWindowLessons(gaps),
    metCount: Number(row.seed_met_count ?? 0),
  });
  if (verdict === 'retired') {
    writeSeedRetired(db, row.id, owner);
    return { captured: false, reason: 'retired' };
  }
  if (verdict !== 'ripe') {
    return { captured: false, reason: verdict === 'not-seed' ? 'not-a-seed' : `not-ripe:${verdict}` };
  }

  const now = nowSql();
  const nowIso = new Date().toISOString();
  // `awaiting`/`consolidating` direct capture first walks through `reunion`
  // so the met count and the journal stay consistent (SEED-REQ-02 AC6).
  const finalMetCount = state === 'reunion'
    ? Number(row.seed_met_count ?? 0)
    : Number(row.seed_met_count ?? 0) + 1;

  const lineage = db.transaction(() => {
    if (state !== 'reunion') {
      assertSeedTransition(state, 'reunion');
      writeSeedReunion(db, row.id, owner, finalMetCount, now);
    }
    assertSeedTransition(state === 'reunion' ? 'reunion' : state, 'captured');
    writeSeedCaptured(db, row.id, owner, finalMetCount, now);

    const journal = db.prepare(
      `SELECT id, reunion_count FROM seed_journal
        WHERE word = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')
        ORDER BY carried_at DESC LIMIT 1`
    ).get(row.text, lesson.language, owner) as { id: string; reunion_count: number } | undefined;

    let journalId = journal?.id;
    if (!journalId) {
      journalId = uuidv4();
      db.prepare(
        `INSERT INTO seed_journal (
           id, user_id, word, language, origin_lesson_id, origin_sentence, carried_at,
           reunion_lesson_id, reunion_at, captured_at, reunion_count, state
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'captured')`
      ).run(
        journalId,
        owner,
        row.text,
        lesson.language,
        row.seed_lesson_id ?? lesson.id,
        row.seed_context,
        row.seed_carried_at ?? now,
        lesson.id,
        nowIso,
        nowIso,
        finalMetCount
      );
    } else {
      db.prepare(
        `UPDATE seed_journal SET state = 'captured', reunion_lesson_id = ?, reunion_at = ?,
           captured_at = ?, reunion_count = ? WHERE id = ?`
      ).run(lesson.id, nowIso, nowIso, finalMetCount, journalId);
    }

    db.prepare(
      `INSERT INTO aha_events (
         id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(uuidv4(), owner, row.text, lesson.language, lesson.id, input.pageIndex, finalMetCount, channel, nowIso);

    // Bookshelf summary cursors must invalidate: awaitingSeeds just changed.
    db.prepare(
      `INSERT INTO lesson_catalog_revision(owner, revision) VALUES(COALESCE(?, ''), 1)
        ON CONFLICT(owner) DO UPDATE SET revision = revision + 1`
    ).run(owner ?? '');

    const updated = findSeedWord(db, row.text, lesson.language, owner)!;
    return buildLineage(db, updated, owner);
  })();

  return { captured: true, lineage };
}

/**
 * Offline queue replay (SEED-REQ-11): shares the capture idempotency so a word
 * captured live and replayed offline yields exactly one aha event.
 */
export function replayPendingAhaEvents(
  db: Database,
  events: PendingAhaEvent[],
  language: TargetLanguage,
  userId?: string
): number {
  let replayed = 0;
  for (const event of events || []) {
    const word = String(event?.word || '').trim();
    if (!word) continue;
    try {
      const result = captureSeed(
        {
          word,
          lessonId: String(event.lessonId || '').trim(),
          pageIndex: Number(event.pageIndex) || 0,
          metCount: Number(event.metCount) || 0,
          channel: isAhaChannel(event.channel) ? (event.channel as AhaChannel) : 'toast',
        },
        userId
      );
      if (result.captured) replayed += 1;
    } catch {
      // Replay is best-effort: a failing event must never break the closure.
    }
    void language;
  }
  return replayed;
}

/** Companion count shown by the bookshelf banner (SEED-REQ-13). */
export function countAwaitingSeeds(db: Database, userId: string | null | undefined): number {
  const row = db.prepare(
    `SELECT COUNT(*) AS n FROM words
      WHERE COALESCE(user_id, '') = COALESCE(?, '') AND seed_priority > 0
        AND seed_state IN ('awaiting', 'reunion', 'consolidating')`
  ).get(userId ?? null) as { n: number };
  return row.n;
}

export interface ListCompanionsOptions {
  language?: string | null;
  state?: 'carrying' | 'captured';
}

/**
 * GET /seeds/companions — the companion journal (SEED-REQ-04).
 * `seed_journal` is the single source of truth for lineage; the reunion
 * sequence is derived from `aha_events` (latest 3), never recomputed from
 * `lesson_closures`.
 */
export function listCompanions(
  userId: string | undefined,
  options: ListCompanionsOptions = {}
): { items: CompanionItem[] } {
  const db = getDatabase();
  const owner = userId ?? null;
  const state = options.state ?? 'carrying';
  if (state !== 'carrying' && state !== 'captured') {
    throw new SeedServiceError(400, 'state 参数仅支持 carrying | captured');
  }

  const rows = db.prepare(
    `SELECT j.word, j.language, j.origin_lesson_id, j.origin_sentence, j.carried_at,
            j.reunion_lesson_id, j.reunion_at, j.captured_at, j.reunion_count,
            w.seed_state AS word_seed_state, w.seed_met_count AS seed_met_count
      FROM seed_journal j
      LEFT JOIN words w
        ON w.text = j.word AND w.language = j.language
        AND COALESCE(w.user_id, '') = COALESCE(j.user_id, '')
      WHERE COALESCE(j.user_id, '') = COALESCE(?, '')
        AND j.state = ?
        AND (? IS NULL OR j.language = ?)
      ORDER BY j.carried_at DESC`
  ).all(owner, state, options.language ?? null, options.language ?? null) as Array<{
    word: string;
    language: string;
    origin_lesson_id: string;
    origin_sentence: string | null;
    carried_at: string;
    reunion_lesson_id: string | null;
    reunion_at: string | null;
    captured_at: string | null;
    reunion_count: number;
    word_seed_state: string | null;
    seed_met_count: number | null;
  }>;

  const items: CompanionItem[] = [];
  for (const row of rows) {
    // Retired companions leave the "carrying" list silently (SEED-REQ-24 AC2).
    if (state === 'carrying' && normalizeSeedState(row.word_seed_state) === 'retired') continue;
    const recentReunions = db.prepare(
      `SELECT lesson_id, fired_at FROM aha_events
        WHERE word = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')
        ORDER BY fired_at DESC LIMIT 3`
    ).all(row.word, row.language, owner) as { lesson_id: string; fired_at: string }[];

    items.push({
      word: row.word,
      language: row.language,
      state: (state === 'captured'
        ? 'captured'
        : normalizeSeedState(row.word_seed_state) ?? 'awaiting') as SeedState,
      originLessonId: row.origin_lesson_id,
      originLessonTitle: lessonTitle(db, row.origin_lesson_id),
      originSentence:
        row.origin_sentence ??
        lessonSentenceForWord(db, row.origin_lesson_id, row.word, row.language),
      carriedAt: row.carried_at,
      seedMetCount: Number(row.seed_met_count ?? 0),
      reunionCount: Number(row.reunion_count ?? 0),
      ...(state === 'captured'
        ? {
            reunionLessonId: row.reunion_lesson_id,
            reunionAt: row.reunion_at,
            capturedAt: row.captured_at,
          }
        : {}),
      recentReunions: recentReunions.map((r) => ({
        lessonId: r.lesson_id,
        lessonTitle: lessonTitle(db, r.lesson_id),
        firedAt: r.fired_at,
      })),
    });
  }

  if (state === 'captured') {
    items.sort((a, b) => String(b.capturedAt ?? '').localeCompare(String(a.capturedAt ?? '')));
  }

  return { items };
}

/** Companion states that still wait for a reunion (exported for callers). */
export { SEED_CARRYING_STATES };
export { AHA_CHANNELS };

export class SeedServiceError extends Error {
  constructor(public readonly status: 400 | 404, message: string) {
    super(message);
  }
}

/**
 * Gray-release switch for the whole aha loop (SEED-REQ-22 / PRD §13).
 * Defaults to on; set `SEED_AHA_ENABLED=0` to disable every seed endpoint so
 * the feature can be rolled back without a deploy of the clients.
 */
export function isSeedAhaEnabled(): boolean {
  const raw = process.env.SEED_AHA_ENABLED;
  if (raw === undefined || raw.trim() === '') return true;
  return raw.trim() !== '0' && raw.trim().toLowerCase() !== 'false';
}

// ─── Metric aggregation (PRD §11; SEED-REQ-06 / SEED-REQ-23) ──────────────────
// Every metric is a pure function of (db, window) so it can be reproduced from a
// constructed database in tests. All reads isolate rows with COALESCE(user_id,'').

export interface AhaMetricsWindow {
  /** Inclusive lower bound (ISO or 'YYYY-MM-DD HH:MM:SS'). */
  since?: string | null;
  /** Exclusive upper bound. */
  until?: string | null;
  /** Restrict to a single learner (COALESCE isolation still applies). */
  userId?: string | null;
}

export interface AhaMetrics {
  /** North star: distinct learners with ≥1 aha inside the window. */
  weeklyAhaLearners: number;
  /** Aha events per active week (median across learners). */
  ahaPerActiveWeek: number;
  /** Share of re-met companions that were captured friction-free (40–70%). */
  captureRate: number;
  /** Share of carried companions re-met within 10 closures (≥60%). */
  seedReunionRate: number;
  /** Share of closures followed by another closure within 48h (≥55%). */
  closureToNextReadRate: number;
  /** Share of stage-1 lessons that later reached stage 2/3 (≥30%). */
  revisitUpgradeRate: number;
  /** Share of no-op repeat closures (guardrail: ≥5% is a design smell). */
  duplicateClosureRate: number;
  /** Share of closures with no follow-up within 14 days. */
  postClosureAbandonRate: number;
}

const MS_PER_DAY = 86_400_000;

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

function inWindow(value: string, since?: string | null, until?: string | null): boolean {
  const v = normalizeSeedTimestamp(value);
  if (!v) return false;
  if (since && v < normalizeSeedTimestamp(since)) return false;
  if (until && v >= normalizeSeedTimestamp(until)) return false;
  return true;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/** ISO week key (Monday-based) used for the "active week" definition. */
function isoWeekKey(timestamp: string): string {
  const normalized = normalizeSeedTimestamp(timestamp);
  const ms = Date.parse(normalized.length === 23 ? `${normalized}Z` : normalized);
  if (!Number.isFinite(ms)) return normalized.slice(0, 10);
  const d = new Date(ms);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const thursday = new Date(ms + (3 - day) * MS_PER_DAY);
  const year = thursday.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(year, 0, 4));
  const firstDay = (firstThursday.getUTCDay() + 6) % 7;
  const week1Monday = new Date(Date.UTC(year, 0, 4 - firstDay));
  const week = Math.floor((thursday.getTime() - week1Monday.getTime()) / (7 * MS_PER_DAY)) + 1;
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/**
 * PRD §11 metric aggregation over `aha_events` / `seed_journal` /
 * `lesson_closures` (SEED-REQ-06 / SEED-REQ-23).
 */
export function computeAhaMetrics(db: Database, window: AhaMetricsWindow = {}): AhaMetrics {
  const owner = window.userId ?? null;
  const { since = null, until = null } = window;
  // A missing userId means "every learner" (product-level dashboard); when it is
  // present the COALESCE isolation from INV-S03 applies.
  const ownerScope = owner === null ? '1=1' : "COALESCE(user_id, '') = COALESCE(?, '')";
  const ownerParams: unknown[] = owner === null ? [] : [owner];

  const ahaRows = db.prepare(
    `SELECT user_id, word, language, fired_at FROM aha_events
      WHERE ${ownerScope}`
  ).all(...ownerParams) as { user_id: string | null; word: string; language: string; fired_at: string }[];
  const scopedAha = ahaRows.filter((r) => inWindow(r.fired_at, since, until));

  // weekly_aha_learners: distinct learners with ≥1 aha in the window.
  const weeklyAhaLearners = new Set(scopedAha.map((r) => r.user_id ?? '')).size;

  // aha_per_active_week: per learner, aha count ÷ distinct weeks with ≥1 aha;
  // the reported value is the median across learners (PRD §11 health band).
  const perLearnerWeeks = new Map<string, { count: number; weeks: Set<string> }>();
  for (const row of scopedAha) {
    const key = row.user_id ?? '';
    const entry = perLearnerWeeks.get(key) ?? { count: 0, weeks: new Set<string>() };
    entry.count += 1;
    entry.weeks.add(isoWeekKey(row.fired_at));
    perLearnerWeeks.set(key, entry);
  }
  const perLearnerRatio = [...perLearnerWeeks.values()]
    .filter((e) => e.weeks.size > 0)
    .map((e) => e.count / e.weeks.size);
  const ahaPerActiveWeek = round3(median(perLearnerRatio));

  // capture_rate: among companions that were re-met (reunion_count > 0), the
  // share that ended captured (SRS §4.6).
  const journalRows = db.prepare(
    `SELECT user_id, word, language, reunion_count, state, carried_at, reunion_at FROM seed_journal
      WHERE ${ownerScope}`
  ).all(...ownerParams) as { user_id: string | null; word: string; language: string; reunion_count: number; state: string; carried_at: string; reunion_at: string | null }[];
  const reMet = journalRows.filter((r) => Number(r.reunion_count ?? 0) > 0);
  const captureRate = reMet.length === 0
    ? 0
    : round3(reMet.filter((r) => r.state === 'captured').length / reMet.length);

  // seed_reunion_rate: carried companions whose first reunion happened within
  // the first 10 closures after they were carried (PRD §11).
  const closureRows = db.prepare(
    `SELECT user_id, lesson_id, closed_at FROM lesson_closures
      WHERE ${ownerScope} ORDER BY closed_at ASC`
  ).all(...ownerParams) as { user_id: string | null; lesson_id: string; closed_at: string }[];
  const closuresByUser = new Map<string, string[]>();
  for (const row of closureRows) {
    const key = row.user_id ?? '';
    const list = closuresByUser.get(key) ?? [];
    list.push(normalizeSeedTimestamp(row.closed_at));
    closuresByUser.set(key, list);
  }
  const firstAhaByWord = new Map<string, string>();
  for (const row of ahaRows) {
    const key = `${row.user_id ?? ''}|${row.language}|${row.word}`;
    const prev = firstAhaByWord.get(key);
    const ts = normalizeSeedTimestamp(row.fired_at);
    if (!prev || ts < prev) firstAhaByWord.set(key, ts);
  }
  let reunionNumerator = 0;
  let reunionDenominator = 0;
  for (const row of journalRows) {
    reunionDenominator += 1;
    if (Number(row.reunion_count ?? 0) <= 0) continue;
    // Reunion timing: seed_journal.reunion_at first, else the earliest aha event.
    const reunionTs = normalizeSeedTimestamp(row.reunion_at) || firstAhaByWord.get(`${row.user_id ?? ''}|${row.language}|${row.word}`) || '';
    if (!reunionTs) continue;
    const closuresAfterCarry = (closuresByUser.get(row.user_id ?? '') ?? [])
      .filter((ts) => ts > normalizeSeedTimestamp(row.carried_at));
    // The reunion counts when it happened within the first 10 closures after carry.
    const closureIndex = closuresAfterCarry.findIndex((ts) => ts >= reunionTs);
    if (closureIndex >= 0 && closureIndex < 10) reunionNumerator += 1;
  }
  const seedReunionRate = reunionDenominator === 0
    ? 0
    : round3(reunionNumerator / reunionDenominator);

  // closure_to_next_read_rate: closures followed by another closure of the same
  // learner within 48h (SRS REQ-23 AC5 — derived from closures only).
  let nextReadNumerator = 0;
  let nextReadDenominator = 0;
  for (const [, list] of closuresByUser) {
    for (let i = 0; i < list.length - 1; i += 1) {
      nextReadDenominator += 1;
      const from = Date.parse(`${list[i]}Z`);
      const to = Date.parse(`${list[i + 1]}Z`);
      if (Number.isFinite(from) && Number.isFinite(to) && to - from <= 48 * 3600 * 1000) {
        nextReadNumerator += 1;
      }
    }
  }
  const closureToNextReadRate = nextReadDenominator === 0
    ? 0
    : round3(nextReadNumerator / nextReadDenominator);

  // revisit_upgrade_rate: lessons that ever closed at stage 1 and whose latest
  // closure reached stage 2 or 3.
  const stageByLesson = new Map<string, { everStage1: boolean; latestStage: number }>();
  for (const row of db.prepare(
    `SELECT user_id, lesson_id, stage, closed_at FROM lesson_closures
      WHERE ${ownerScope} ORDER BY closed_at ASC`
  ).all(...ownerParams) as Array<{ user_id: string | null; lesson_id: string; stage: number; closed_at: string }>) {
    const key = `${row.user_id ?? ''}|${row.lesson_id}`;
    const entry = stageByLesson.get(key) ?? { everStage1: false, latestStage: 0 };
    if (Number(row.stage) === 1) entry.everStage1 = true;
    entry.latestStage = Number(row.stage);
    stageByLesson.set(key, entry);
  }
  const stage1Lessons = [...stageByLesson.values()].filter((e) => e.everStage1);
  const revisitUpgradeRate = stage1Lessons.length === 0
    ? 0
    : round3(stage1Lessons.filter((e) => e.latestStage >= 2).length / stage1Lessons.length);

  // duplicate_closure_rate: consecutive closures of the same lesson whose
  // carry-over set, silent-pass set and understanding are all unchanged — i.e.
  // a re-submitted identical closure (PRD §6.5 "原样重复结案").
  const closureDetailRows = db.prepare(
    `SELECT user_id, lesson_id, closed_at, carry_over_words_json, silent_passed_words_json,
            estimated_understanding
      FROM lesson_closures WHERE ${ownerScope}
      ORDER BY closed_at ASC, id ASC`
  ).all(...ownerParams) as Array<{
    user_id: string | null; lesson_id: string; closed_at: string;
    carry_over_words_json: string; silent_passed_words_json: string; estimated_understanding: number;
  }>;
  const byLesson = new Map<string, typeof closureDetailRows>();
  for (const row of closureDetailRows) {
    const key = `${row.user_id ?? ''}|${row.lesson_id}`;
    byLesson.set(key, [...(byLesson.get(key) ?? []), row]);
  }
  let duplicates = 0;
  let comparable = 0;
  for (const rows of byLesson.values()) {
    for (let i = 1; i < rows.length; i += 1) {
      comparable += 1;
      const prev = rows[i - 1];
      const cur = rows[i];
      if (
        prev.carry_over_words_json === cur.carry_over_words_json &&
        prev.silent_passed_words_json === cur.silent_passed_words_json &&
        Number(prev.estimated_understanding) === Number(cur.estimated_understanding)
      ) {
        duplicates += 1;
      }
    }
  }
  const duplicateClosureRate = comparable === 0 ? 0 : round3(duplicates / comparable);

  // post_closure_abandon_rate: closures with no later closure and no later aha
  // within 14 days (SRS REQ-23 AC5).
  const latestAha = ahaRows.length > 0
    ? ahaRows.map((r) => normalizeSeedTimestamp(r.fired_at)).sort().at(-1) ?? null
    : null;
  let abandoned = 0;
  for (const [, list] of closuresByUser) {
    const last = list[list.length - 1];
    const from = Date.parse(`${last}Z`);
    if (!Number.isFinite(from)) continue;
    const deadline = from + 14 * MS_PER_DAY;
    const hasLaterAha = latestAha !== null && Date.parse(`${latestAha}Z`) > from;
    const followedUp = list.some((ts) => {
      const t = Date.parse(`${ts}Z`);
      return Number.isFinite(t) && t > from && t <= deadline;
    });
    if (!followedUp && !hasLaterAha) abandoned += 1;
  }
  const postClosureAbandonRate = closuresByUser.size === 0
    ? 0
    : round3(abandoned / closuresByUser.size);

  return {
    weeklyAhaLearners,
    ahaPerActiveWeek,
    captureRate,
    seedReunionRate,
    closureToNextReadRate,
    revisitUpgradeRate,
    duplicateClosureRate,
    postClosureAbandonRate,
  };
}
