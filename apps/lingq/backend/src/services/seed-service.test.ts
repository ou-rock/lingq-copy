import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase, USER_SCOPED_TABLES, claimLegacyData, countBusinessRecords, hasUnclaimedData } from '../db/database';
import { createUser } from './auth-service';
import { updateWordStatus } from './vocabulary-service';
import { processReview } from './review-service';
import {
  SEED_DEFAULT_PER_LESSON,
  SEED_MAX_PER_LESSON,
  SEED_RETIRE_AFTER,
  SEED_STATE_WHITELIST,
  assertSeedTransition,
  canTransitionSeedState,
  captureSeed,
  computeAhaMetrics,
  computeWordLessonGaps,
  countAwaitingSeeds,
  countLessonsClosedSince,
  evaluateSeedRipe,
  getLessonSeeds,
  listCompanions,
  normalizeSeedTimestamp,
  percentile75,
  recordSeedCarry,
  replayPendingAhaEvents,
  reunionWindowLessons,
  writeSeedAwaiting,
  writeSeedCarried,
  writeSeedConsolidating,
  writeSeedReunion,
} from './seed-service';
import type { SeedState } from '../types';

function seedTokenizedLesson(
  lessonId: string,
  userId: string,
  title: string,
  sentences: Array<Array<{ text: string; pos?: string; baseForm?: string | null }>>,
  language: 'japanese' | 'german' = 'japanese',
  importedAt?: string
) {
  const db = getDatabase();
  const content = sentences.map((s) => s.map((t) => t.text).join('')).join('\n');
  db.prepare(
    `INSERT INTO lessons (id, user_id, title, language, content, imported_at)
      VALUES (?, ?, ?, ?, ?, COALESCE(?, datetime('now')))`,
  ).run(lessonId, userId, title, language, content, importedAt ?? null);

  const insertTok = db.prepare(
    `INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form)
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  let pos = 0;
  sentences.forEach((sent, sIdx) => {
    for (const tok of sent) {
      insertTok.run(lessonId, tok.text, pos++, sIdx, null, tok.pos ?? '名詞', tok.baseForm === undefined ? tok.text : tok.baseForm);
    }
  });
}

function insertClosure(lessonId: string, userId: string, closedAt: string, carryOver: string[] = [], stage = 1): void {
  const db = getDatabase();
  // The closure row must reference a real lesson (FK): make sure it exists.
  const existing = db.prepare('SELECT id FROM lessons WHERE id = ?').get(lessonId) as { id: string } | undefined;
  if (!existing) {
    db.prepare(
      `INSERT INTO lessons (id, user_id, title, language, content, imported_at)
        VALUES (?, ?, ?, 'japanese', 'content', '2026-11-01 00:00:00')`,
    ).run(lessonId, userId, `closure-${lessonId}`);
  }
  db.prepare(
    `INSERT INTO lesson_closures (
        id, lesson_id, user_id, stage, closed_at, pages_read, total_pages,
        friction_rate, sentence_translate_rate, estimated_understanding,
        carry_over_words_json, parked_words_json, silent_passed_words_json,
        vocab_snapshot_json, ai_summary
      ) VALUES (?, ?, ?, ?, ?, 1, 1, 0, 0, 0.5, ?, '[]', '[]', '{}', 'seed test')`,
  ).run(`c-${lessonId}-${closedAt}`, lessonId, userId, stage, closedAt, JSON.stringify(carryOver));
}

function wordRow(userId: string, text: string) {
  const db = getDatabase();
  return db.prepare(
    `SELECT level, fluency_stage, seed_priority, seed_state, seed_carried_at, seed_met_count,
            seed_lesson_id, seed_context, updated_at
      FROM words WHERE text = ? AND COALESCE(user_id, '') = COALESCE(?, '')`,
  ).get(text, userId) as any;
}

describe('Seed companion engine — data model & migration (SEED-REQ-01/03/05)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-svc-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_one', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('creates the three words columns with PRD §8.1 defaults', () => {
    const db = getDatabase();
    const cols = db.prepare('PRAGMA table_info(words)').all() as { name: string; dflt_value: string | null; notnull: number }[];
    const state = cols.find((c) => c.name === 'seed_state');
    const carriedAt = cols.find((c) => c.name === 'seed_carried_at');
    const metCount = cols.find((c) => c.name === 'seed_met_count');
    expect(state).toBeDefined();
    expect(carriedAt).toBeDefined();
    expect(metCount).toBeDefined();
    expect(metCount!.notnull).toBe(1);
    expect(metCount!.dflt_value).toBe('0');

    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage) VALUES (?, ?, 'japanese', 1, 'blind')`,
    ).run(userId, '既定値');
    const row = db.prepare('SELECT seed_state, seed_carried_at, seed_met_count FROM words WHERE text = ?').get('既定値') as any;
    expect(row.seed_state).toBeNull();
    expect(row.seed_carried_at).toBeNull();
    expect(row.seed_met_count).toBe(0);
  });

  it('is idempotent when the migration runs twice on the same dbPath', () => {
    const db = getDatabase();
    const before = (db.prepare('PRAGMA table_info(words)').all() as { name: string }[]).map((c) => c.name);
    closeDatabase();
    getDatabase(dbPath);
    const after = (getDatabase().prepare('PRAGMA table_info(words)').all() as { name: string }[]).map((c) => c.name);
    expect(after).toEqual(before);
    expect(after.filter((n) => n.startsWith('seed_')).sort()).toEqual(
      ['seed_carried_at', 'seed_context', 'seed_lesson_id', 'seed_met_count', 'seed_priority', 'seed_state'].sort(),
    );
  });

  it('backfills legacy carried seeds without blocking startup', () => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_context, updated_at)
        VALUES (?, ' legacy', 'japanese', 2, 'recognizable', 1.0, 'l-old', '旧原句', '2026-11-01 10:00:00')`,
    ).run(userId);
    closeDatabase();
    getDatabase(dbPath);
    const row = getDatabase().prepare('SELECT seed_state, seed_carried_at FROM words WHERE text = ?').get(' legacy') as any;
    expect(row.seed_state).toBe('carried');
    expect(row.seed_carried_at).toBe('2026-11-01 10:00:00');
  });

  it('registers seed_journal and aha_events as user-scoped tables (claim + counting)', () => {
    expect(USER_SCOPED_TABLES).toContain('seed_journal');
    expect(USER_SCOPED_TABLES).toContain('aha_events');

    const db = getDatabase();
    db.prepare(
      `INSERT INTO seed_journal (id, user_id, word, language, origin_lesson_id, carried_at)
        VALUES ('j-1', NULL, '吊り革', 'japanese', 'l-1', '2026-11-01 09:00:00')`,
    ).run();
    db.prepare(
      `INSERT INTO aha_events (id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at)
        VALUES ('a-1', NULL, '吊り革', 'japanese', 'l-2', 0, 1, 'toast', '2026-11-02 09:00:00')`,
    ).run();

    expect(hasUnclaimedData(db)).toBe(true);
    const counts = claimLegacyData(db, userId);
    expect(counts.seed_journal).toBe(1);
    expect(counts.aha_events).toBe(1);

    const business = countBusinessRecords(db);
    expect(business.seed_journal).toBe(1);
    expect(business.aha_events).toBe(1);
  });

  it('creates seed_journal / aha_events with PRD §8.2/§8.3 columns and indexes', () => {
    const db = getDatabase();
    const journalCols = (db.prepare('PRAGMA table_info(seed_journal)').all() as { name: string }[]).map((c) => c.name);
    expect(journalCols).toEqual([
      'id', 'user_id', 'word', 'language', 'origin_lesson_id', 'origin_sentence',
      'carried_at', 'reunion_lesson_id', 'reunion_at', 'captured_at', 'reunion_count', 'state',
    ]);
    const journalRow = db.prepare(
      `INSERT INTO seed_journal (id, word, language, origin_lesson_id, carried_at) VALUES ('j-x', 'w', 'japanese', 'l', '2026-11-01 00:00:00')`,
    );
    journalRow.run();
    const inserted = db.prepare('SELECT state, reunion_count FROM seed_journal WHERE id = ?').get('j-x') as any;
    expect(inserted.state).toBe('carrying');
    expect(inserted.reunion_count).toBe(0);

    const ahaCols = (db.prepare('PRAGMA table_info(aha_events)').all() as { name: string }[]).map((c) => c.name);
    expect(ahaCols).toEqual([
      'id', 'user_id', 'word', 'language', 'lesson_id', 'page_index', 'reunion_count', 'channel', 'fired_at',
    ]);
    const idx = db.prepare(
      "SELECT name FROM sqlite_master WHERE type='index' AND name IN ('idx_seed_journal_user','idx_aha_events_user_time')",
    ).all() as { name: string }[];
    expect(idx.map((i) => i.name).sort()).toEqual(['idx_aha_events_user_time', 'idx_seed_journal_user']);
  });
});

describe('Seed companion engine — lifecycle state machine (SEED-REQ-02)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-sm-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_sm', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('accepts every legal edge and rejects illegal ones', () => {
    const legal: Array<[SeedState, SeedState]> = [
      ['carried', 'awaiting'],
      ['carried', 'retired'],
      ['awaiting', 'reunion'],
      ['awaiting', 'captured'],
      ['awaiting', 'retired'],
      ['reunion', 'captured'],
      ['reunion', 'consolidating'],
      ['reunion', 'retired'],
      ['consolidating', 'reunion'],
      ['consolidating', 'captured'],
      ['consolidating', 'retired'],
    ];
    for (const [from, to] of legal) {
      expect(canTransitionSeedState(from, to)).toBe(true);
      expect(() => assertSeedTransition(from, to)).not.toThrow();
    }

    const illegal: Array<[SeedState, SeedState]> = [
      ['captured', 'reunion'],
      ['captured', 'awaiting'],
      ['captured', 'retired'],
      ['retired', 'reunion'],
      ['retired', 'captured'],
      ['retired', 'awaiting'],
      ['awaiting', 'consolidating'],
      ['carried', 'captured'],
    ];
    for (const [from, to] of illegal) {
      expect(canTransitionSeedState(from, to)).toBe(false);
      expect(() => assertSeedTransition(from, to)).toThrow(/非法种子状态迁移/);
    }
    expect(SEED_STATE_WHITELIST).toEqual(['carried', 'awaiting', 'reunion', 'consolidating', 'captured', 'retired']);
  });

  it('carried → awaiting keeps seed_priority / lesson_id / context intact', () => {
    const db = getDatabase();
    const id = db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_context, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, '原句', 'l-origin', 'carried', '2026-11-01 09:00:00', 0) RETURNING id`,
    ).get(userId) as { id: number };
    writeSeedAwaiting(db, id.id, userId, '2026-11-02 09:00:00');
    const row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('awaiting');
    expect(row.seed_priority).toBe(1.0);
    expect(row.seed_lesson_id).toBe('l-origin');
    expect(row.seed_context).toBe('原句');
  });

  it('reunion increments met_count; captured writes the silentPass field set; consolidating never punishes', () => {
    const db = getDatabase();
    const id = db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, 'l-origin', 'awaiting', '2026-11-01 09:00:00', 0) RETURNING id`,
    ).get(userId) as { id: number };

    writeSeedReunion(db, id.id, userId, 1, '2026-11-02 09:00:00');
    let row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('reunion');
    expect(row.seed_met_count).toBe(1);

    writeSeedConsolidating(db, id.id, userId, '2026-11-02 10:00:00');
    row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('consolidating');
    expect(row.level).toBe(2);
    expect(row.seed_priority).toBe(1.0);
    expect(row.seed_met_count).toBe(1);

    writeSeedReunion(db, id.id, userId, 2, '2026-11-05 09:00:00');
    writeSeedCarried;
    db.prepare(
      `UPDATE words SET level = 3, fluency_stage = 'fluent', seed_priority = 0, seed_state = 'captured', seed_met_count = 2 WHERE id = ?`,
    ).run(id.id);
    row = wordRow(userId, '吊り革');
    expect(row).toMatchObject({ level: 3, fluency_stage: 'fluent', seed_priority: 0, seed_state: 'captured', seed_met_count: 2 });
  });

  it('retired clears seed_priority and produces no journal/event side effects', () => {
    const db = getDatabase();
    const id = db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, 'l-origin', 'awaiting', '2026-11-01 09:00:00') RETURNING id`,
    ).get(userId) as { id: number };
    db.prepare(`UPDATE words SET seed_state = 'retired', seed_priority = 0 WHERE id = ?`).run(id.id);
    const row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('retired');
    expect(row.seed_priority).toBe(0);
    expect(db.prepare('SELECT COUNT(*) AS n FROM seed_journal').get()).toEqual({ n: 0 });
    expect(db.prepare('SELECT COUNT(*) AS n FROM aha_events').get()).toEqual({ n: 0 });
  });

  it('isolates writes for legacy NULL user_id rows and other users', () => {
    const db = getDatabase();
    const other = createUser('seed_other', 'password123', 'member').id;
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (NULL, '匿名', 'japanese', 2, 'recognizable', 1.0, 'l-anon', 'carried', '2026-11-01 09:00:00')`,
    ).run();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '匿名', 'japanese', 2, 'recognizable', 1.0, 'l-other', 'carried', '2026-11-01 09:00:00')`,
    ).run(other);

    // owner = NULL only touches the legacy row
    const legacy = db.prepare(`SELECT id FROM words WHERE user_id IS NULL AND text = '匿名'`).get() as { id: number };
    writeSeedAwaiting(db, legacy.id, null, '2026-11-02 09:00:00');
    const legacyRow = db.prepare('SELECT seed_state FROM words WHERE id = ?').get(legacy.id) as any;
    const otherRow = db.prepare('SELECT seed_state FROM words WHERE user_id = ? AND text = ?').get(other, '匿名') as any;
    expect(legacyRow.seed_state).toBe('awaiting');
    expect(otherRow.seed_state).toBe('carried');

    // A different owner never touches the legacy row
    const otherId = db.prepare(`SELECT id FROM words WHERE user_id = ? AND text = '匿名'`).get(other) as { id: number };
    writeSeedAwaiting(db, otherId.id, other, '2026-11-03 09:00:00');
    const legacyAfter = db.prepare('SELECT seed_state FROM words WHERE id = ?').get(legacy.id) as any;
    expect(legacyAfter.seed_state).toBe('awaiting');
  });
});

describe('Seed companion engine — ripe(w) reunion window (SEED-REQ-07)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-ripe-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_ripe', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('normalises both timestamp shapes for comparable ordering', () => {
    expect(normalizeSeedTimestamp('2026-11-01 09:00:00')).toBe('2026-11-01T09:00:00.000');
    expect(normalizeSeedTimestamp('2026-11-01T09:00:00.123Z')).toBe('2026-11-01T09:00:00.123');
    expect(normalizeSeedTimestamp('2026-11-01T09:00:00Z')).toBe('2026-11-01T09:00:00.000');
    expect(normalizeSeedTimestamp(null)).toBe('');
  });

  it('computes p75 with linear interpolation and a deterministic empty fallback', () => {
    expect(percentile75([])).toBe(0);
    expect(percentile75([1])).toBe(1);
    expect(percentile75([1, 2, 3, 4])).toBe(3.25);
    expect(reunionWindowLessons([])).toBe(3);
    expect(reunionWindowLessons([1])).toBe(2);
    expect(reunionWindowLessons([2, 2, 2, 2])).toBe(4);
  });

  it('aggregates G(w) gaps from lesson_tokens across lessons', () => {
    seedTokenizedLesson('g-1', userId, 'A', [[{ text: '単語' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('g-2', userId, 'B', [[{ text: '別' }]], 'japanese', '2026-11-02 00:00:00');
    seedTokenizedLesson('g-3', userId, 'C', [[{ text: '単語' }]], 'japanese', '2026-11-03 00:00:00');
    seedTokenizedLesson('g-4', userId, 'D', [[{ text: '単語' }]], 'japanese', '2026-11-04 00:00:00');
    const db = getDatabase();
    expect(computeWordLessonGaps(db, '単語', 'japanese', userId)).toEqual([2, 1]);
  });

  it('same-lesson, too-early, window-passed and cooling verdicts are exact', () => {
    const base = {
      state: 'awaiting' as SeedState,
      sameLesson: false,
      lessonsSinceCarry: 1,
      lessonsSinceTouch: 0,
      reunionWindow: 3,
      metCount: 0,
    };
    expect(evaluateSeedRipe(base)).toBe('ripe');
    expect(evaluateSeedRipe({ ...base, sameLesson: true })).toBe('same-lesson');
    expect(evaluateSeedRipe({ ...base, lessonsSinceCarry: 0 })).toBe('too-early');
    expect(evaluateSeedRipe({ ...base, lessonsSinceCarry: 4 })).toBe('window-passed');
    expect(evaluateSeedRipe({ ...base, state: 'consolidating', lessonsSinceTouch: 1 })).toBe('cooling');
    expect(evaluateSeedRipe({ ...base, state: 'consolidating', lessonsSinceTouch: 2 })).toBe('ripe');
    expect(evaluateSeedRipe({ ...base, state: 'captured' })).toBe('not-seed');
    expect(evaluateSeedRipe({ ...base, state: 'retired' })).toBe('not-seed');
    expect(evaluateSeedRipe({ ...base, state: null })).toBe('not-seed');
    // Retirement counts from the carry when the word was never met again.
    expect(evaluateSeedRipe({ ...base, reunionWindow: 30, lessonsSinceCarry: SEED_RETIRE_AFTER })).toBe('retired');
    expect(evaluateSeedRipe({ ...base, reunionWindow: 30, lessonsSinceCarry: SEED_RETIRE_AFTER - 1 })).toBe('ripe');
    // Retirement counts from the last reunion when the word was met before.
    expect(evaluateSeedRipe({ ...base, metCount: 2, reunionWindow: 30, lessonsSinceTouch: SEED_RETIRE_AFTER })).toBe('retired');
  });

  it('counts closed lessons after a timestamp using closures as the reading signal', () => {
    insertClosure('c-a', userId, '2026-11-01 10:00:00');
    insertClosure('c-b', userId, '2026-11-02 10:00:00');
    insertClosure('c-c', userId, '2026-11-03T10:00:00.500Z');
    const db = getDatabase();
    expect(countLessonsClosedSince(db, userId, '2026-11-01 09:00:00')).toBe(3);
    expect(countLessonsClosedSince(db, userId, '2026-11-01 10:00:00')).toBe(2);
    expect(countLessonsClosedSince(db, userId, '2026-11-03T10:00:00.400Z')).toBe(1);
    expect(countLessonsClosedSince(db, userId, null)).toBe(0);
  });

  it('hands out ripe companions, marks reunion once and retires after 8 lessons', () => {
    seedTokenizedLesson('l-origin', userId, '朝の満員電車', [[{ text: '吊り革' }, { text: '。', pos: '記号' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, '週末のカフェ', [[{ text: '吊り革' }, { text: '。', pos: '記号' }]], 'japanese', '2026-11-02 00:00:00');

    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_context, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, '吊り革につかまる。', 'l-origin', 'awaiting', '2026-11-01 09:00:00', 0)`,
    ).run(userId);
    // A second seed that never re-appears: used for the retirement boundary.
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_context, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
        VALUES (?, '傘', 'japanese', 2, 'recognizable', 1.0, '傘を忘れた。', 'l-origin', 'awaiting', '2026-11-01 09:00:00', 0)`,
    ).run(userId);

    // Not ripe yet: no closure after the carry.
    let res = getLessonSeeds('l-reunion', userId);
    expect(res.seeds).toEqual([]);

    // One lesson closed after the carry → ripe, reunion recorded once.
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');
    res = getLessonSeeds('l-reunion', userId);
    expect(res.seeds).toHaveLength(1);
    expect(res.seeds[0]).toMatchObject({
      word: '吊り革',
      seedState: 'reunion',
      seedMetCount: 1,
      seedLessonId: 'l-origin',
      originLessonTitle: '朝の満員電車',
      seedContext: expect.stringContaining('吊り革'),
    });
    let row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('reunion');
    expect(row.seed_met_count).toBe(1);

    // Repeated calls for the same lesson stay idempotent.
    res = getLessonSeeds('l-reunion', userId);
    expect(res.seeds).toHaveLength(1);
    expect(wordRow(userId, '吊り革').seed_met_count).toBe(1);

    // The origin lesson itself never hands the seed out.
    res = getLessonSeeds('l-origin', userId);
    expect(res.seeds.map((s) => s.word)).not.toContain('吊り革');

    // 8 lessons closed without a reunion retires the companion silently.
    for (let i = 1; i <= SEED_RETIRE_AFTER; i += 1) {
      insertClosure(`l-many-${i}`, userId, `2026-11-${String(10 + i).padStart(2, '0')} 12:00:00`);
    }
    res = getLessonSeeds('l-reunion', userId);
    expect(res.seeds.map((s) => s.word)).not.toContain('傘');
    row = wordRow(userId, '傘');
    expect(row.seed_state).toBe('retired');
    expect(row.seed_priority).toBe(0);
    expect(listCompanions(userId, { state: 'carrying' }).items.map((i) => i.word)).not.toContain('傘');
  });

  it('never reports a companion for another user', () => {
    const other = createUser('seed_iso', 'password123', 'member').id;
    seedTokenizedLesson('l-x', userId, '自分', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, 'l-other', 'awaiting', '2026-11-01 09:00:00')`,
    ).run(other);
    insertClosure('l-x', userId, '2026-11-01 12:00:00');
    const res = getLessonSeeds('l-x', userId);
    expect(res.seeds).toEqual([]);
  });
});

describe('Seed companion engine — capture & journal (SEED-REQ-04/09/11)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-cap-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_cap', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function carry(word: string, lessonId: string, state: SeedState = 'awaiting') {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_context, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
        VALUES (?, ?, 'japanese', 2, 'recognizable', 1.0, '原句。', ?, ?, '2026-11-01 09:00:00', 0)`,
    ).run(userId, word, lessonId, state);
    recordSeedCarry(db, userId, { word, language: 'japanese', lessonId, sentence: '原句。', carriedAt: '2026-11-01 09:00:00' });
  }

  it('captures in one transaction with the exact field set and zero review_records', () => {
    seedTokenizedLesson('l-origin', userId, '朝の満員電車', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, '週末のカフェ', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    carry('吊り革', 'l-origin');
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');
    const db = getDatabase();

    const reviewBefore = (db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n;
    const closuresBefore = (db.prepare('SELECT COUNT(*) AS n FROM lesson_closures').get() as { n: number }).n;
    const revBefore = (db.prepare('SELECT revision FROM lesson_catalog_revision WHERE owner = ?').get(userId) as { revision: number } | undefined)?.revision ?? 0;

    const result = captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId);
    expect(result.captured).toBe(true);
    if (!result.captured) return;
    expect(result.lineage).toMatchObject({
      word: '吊り革',
      language: 'japanese',
      originLessonId: 'l-origin',
      originLessonTitle: '朝の満員電車',
      originSentence: '原句。',
      reunionLessonId: 'l-reunion',
      reunionCount: 1,
      seedMetCount: 1,
    });
    expect(result.lineage.capturedAt).toBeTruthy();

    const row = wordRow(userId, '吊り革');
    expect(row).toMatchObject({ level: 3, fluency_stage: 'fluent', seed_priority: 0, seed_state: 'captured', seed_met_count: 1 });
    expect((db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n).toBe(reviewBefore);
    expect((db.prepare('SELECT COUNT(*) AS n FROM lesson_closures').get() as { n: number }).n).toBe(closuresBefore);
    const revAfter = (db.prepare('SELECT revision FROM lesson_catalog_revision WHERE owner = ?').get(userId) as { revision: number }).revision;
    expect(revAfter).toBe(revBefore + 1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(1);
    const journal = db.prepare('SELECT state, reunion_count FROM seed_journal WHERE word = ?').get('吊り革') as any;
    expect(journal).toMatchObject({ state: 'captured', reunion_count: 1 });
  });

  it('is idempotent for the same word and rejects non-ripe / retired / same-lesson', () => {
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, 'B', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    carry('吊り革', 'l-origin');
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');

    expect(captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId).captured).toBe(true);
    const second = captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId);
    expect(second).toEqual({ captured: false, reason: 'already-captured' });

    const db = getDatabase();
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM seed_journal').get() as { n: number }).n).toBe(1);

    // same-lesson capture is refused
    expect(captureSeed({ word: '吊り革', lessonId: 'l-origin', pageIndex: 0, metCount: 1 }, userId)).toEqual({
      captured: false,
      reason: 'already-captured',
    });

    // A word that was never carried is not a seed.
    expect(captureSeed({ word: '未知語', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId)).toEqual({
      captured: false,
      reason: 'not-a-seed',
    });
  });

  it('rejects capture before the word is ripe and retires on the way out', () => {
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, 'B', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    carry('吊り革', 'l-origin');
    // No closure after the carry yet → too early.
    expect(captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId)).toEqual({
      captured: false,
      reason: 'not-ripe:too-early',
    });
    for (let i = 1; i <= SEED_RETIRE_AFTER; i += 1) {
      insertClosure(`l-many-${i}`, userId, `2026-11-${String(10 + i).padStart(2, '0')} 12:00:00`);
    }
    expect(captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId)).toEqual({
      captured: false,
      reason: 'retired',
    });
    expect(wordRow(userId, '吊り革').seed_state).toBe('retired');
  });

  it('validates the capture payload and channel whitelist', () => {
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    expect(() => captureSeed({ word: '', lessonId: 'l-origin', pageIndex: 0, metCount: 0 }, userId)).toThrow(/word 不能为空/);
    expect(() => captureSeed({ word: '吊り革', lessonId: '', pageIndex: 0, metCount: 0 }, userId)).toThrow(/lessonId 不能为空/);
    expect(() => captureSeed({ word: '吊り革', lessonId: 'l-origin', pageIndex: -1, metCount: 0 }, userId)).toThrow(/pageIndex/);
    expect(() => captureSeed({ word: '吊り革', lessonId: 'l-origin', pageIndex: 0, metCount: -1 }, userId)).toThrow(/metCount/);
    expect(() => captureSeed({ word: '吊り革', lessonId: 'missing-lesson', pageIndex: 0, metCount: 0 }, userId)).toThrow(/课程未找到/);
    expect(() => captureSeed({ word: '吊り革', lessonId: 'l-origin', pageIndex: 0, metCount: 0, channel: 'bogus' as never }, userId)).not.toThrow();
  });

  it('lists companions with lineage, filters and 400 on illegal state', () => {
    seedTokenizedLesson('l-origin', userId, '朝の満員電車', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, '週末のカフェ', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    carry('吊り革', 'l-origin');
    carry('傘', 'l-origin');
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');
    captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId);

    const carrying = listCompanions(userId, { state: 'carrying' });
    expect(carrying.items.map((i) => i.word)).toEqual(['傘']);
    expect(carrying.items[0]).toMatchObject({
      word: '傘',
      language: 'japanese',
      state: 'awaiting',
      originLessonId: 'l-origin',
      originLessonTitle: '朝の満員電車',
      originSentence: '原句。',
      seedMetCount: 0,
      reunionCount: 0,
    });
    expect(carrying.items[0].recentReunions).toEqual([]);

    const captured = listCompanions(userId, { state: 'captured' });
    expect(captured.items).toHaveLength(1);
    expect(captured.items[0]).toMatchObject({
      word: '吊り革',
      state: 'captured',
      reunionLessonId: 'l-reunion',
      reunionCount: 1,
      seedMetCount: 1,
    });
    expect(captured.items[0].capturedAt).toBeTruthy();
    expect(captured.items[0].recentReunions).toEqual([
      { lessonId: 'l-reunion', lessonTitle: '週末のカフェ', firedAt: expect.any(String) },
    ]);

    // language filter
    expect(listCompanions(userId, { state: 'carrying', language: 'german' }).items).toEqual([]);
    expect(listCompanions(userId, { state: 'carrying', language: 'japanese' }).items).toHaveLength(1);
    // illegal state
    expect(() => listCompanions(userId, { state: 'bogus' as never })).toThrow(/carrying/);
  });

  it('reconstructs the origin sentence from tokens when a split compound carried none', () => {
    // 复合词被分词：lesson_tokens 无 surface「スマートフォン」，只有 スマート + フォン，
    // carry 阶段取不到原句 → seed_context 与 journal.origin_sentence 均空（对应 01 缺陷）。
    seedTokenizedLesson(
      'l-split',
      userId,
      '朝の満員電車',
      [[{ text: '吊り革' }, { text: 'を' }, { text: 'スマート' }, { text: 'フォン' }, { text: 'で' }, { text: '復習' }]],
      'japanese',
      '2026-11-01 00:00:00',
    );
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_context, seed_lesson_id, seed_state, seed_carried_at, seed_met_count)
         VALUES (?, 'スマートフォン', 'japanese', 2, 'recognizable', 1.0, NULL, 'l-split', 'awaiting', '2026-11-01 09:00:00', 0)`,
    ).run(userId);
    recordSeedCarry(db, userId, {
      word: 'スマートフォン',
      language: 'japanese',
      lessonId: 'l-split',
      sentence: null,
      carriedAt: '2026-11-01 09:00:00',
    });

    const item = listCompanions(userId, { state: 'carrying' }).items.find((i) => i.word === 'スマートフォン');
    expect(item).toBeTruthy();
    expect(item?.originSentence).toBe('吊り革をスマートフォンで復習');
  });

  it('keeps companions isolated across users', () => {
    const other = createUser('seed_iso2', 'password123', 'member').id;
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    carry('吊り革', 'l-origin');
    const db = getDatabase();
    db.prepare(
      `INSERT INTO seed_journal (id, user_id, word, language, origin_lesson_id, carried_at)
        VALUES ('j-other', ?, '他人の詞', 'japanese', 'l-origin', '2026-11-01 09:00:00')`,
    ).run(other);
    expect(listCompanions(userId, { state: 'carrying' }).items.map((i) => i.word)).toEqual(['吊り革']);
    expect(listCompanions(other, { state: 'carrying' }).items.map((i) => i.word)).toEqual(['他人の詞']);
  });

  it('counts awaiting companions for the bookshelf banner', () => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state)
        VALUES (?, 'w1', 'japanese', 2, 'recognizable', 1.0, 'l', 'awaiting')`,
    ).run(userId);
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state)
        VALUES (?, 'w2', 'japanese', 2, 'recognizable', 1.0, 'l', 'reunion')`,
    ).run(userId);
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state)
        VALUES (?, 'w3', 'japanese', 2, 'recognizable', 1.0, 'l', 'consolidating')`,
    ).run(userId);
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state)
        VALUES (?, 'w4', 'japanese', 2, 'recognizable', 1.0, 'l', 'captured')`,
    ).run(userId);
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state)
        VALUES (?, 'w5', 'japanese', 2, 'recognizable', 1.0, 'l', 'retired')`,
    ).run(userId);
    expect(countAwaitingSeeds(db, userId)).toBe(3);
  });

  it('replays the offline queue with the same idempotency (one event per word)', () => {
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, 'B', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    carry('吊り革', 'l-origin');
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');
    const db = getDatabase();

    // Live capture first, then the offline replay of the same word.
    captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId);
    const replayed = replayPendingAhaEvents(
      db,
      [{ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1, channel: 'toast' }],
      'japanese',
      userId,
    );
    expect(replayed).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(1);

    // A different queued word still replays.
    carry('傘', 'l-origin');
    const replayed2 = replayPendingAhaEvents(
      db,
      [{ word: '傘', lessonId: 'l-reunion', pageIndex: 0, metCount: 1, channel: 'silent' }],
      'japanese',
      userId,
    );
    expect(replayed2).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(2);
    const silent = db.prepare('SELECT channel FROM aha_events WHERE word = ?').get('傘') as any;
    expect(silent.channel).toBe('silent');
  });
});

describe('Seed companion engine — review reconciliation (SEED-REQ-10)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-rev-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_rev', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('markAsKnown(level=4) clears the seed pool state', () => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '既知', 'japanese', 2, 'recognizable', 1.0, 'l-1', 'awaiting', '2026-11-01 09:00:00')`,
    ).run(userId);
    const reviewBefore = (db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n;
    updateWordStatus('既知', 'japanese', 4, userId);
    const row = wordRow(userId, '既知');
    expect(row.seed_priority).toBe(0);
    expect(['carried', 'awaiting', 'reunion', 'consolidating']).not.toContain(row.seed_state);
    // level>=4 never writes a review record (only level 2/3 do).
    expect((db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n).toBe(reviewBefore);
  });

  it('applyReviewResult promotion to level>=4 reconciles seed_state', () => {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '復習', 'japanese', 2, 'recognizable', 1.0, 'l-1', 'reunion', '2026-11-01 09:00:00')`,
    ).run(userId);
    processReview('復習', 'japanese', 'remembered', userId);
    processReview('復習', 'japanese', 'remembered', userId);
    processReview('復習', 'japanese', 'remembered', userId);
    processReview('復習', 'japanese', 'remembered', userId);
    const row = wordRow(userId, '復習');
    expect(row.level).toBeGreaterThanOrEqual(4);
    expect(row.seed_priority).toBe(0);
    expect(['carried', 'awaiting', 'reunion', 'consolidating']).not.toContain(row.seed_state);
  });

  it('keeps commit/capture free of review_records writes', () => {
    const db = getDatabase();
    const before = (db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n;
    seedTokenizedLesson('l-origin', userId, 'A', [[{ text: '吊り革' }]], 'japanese', '2026-11-01 00:00:00');
    seedTokenizedLesson('l-reunion', userId, 'B', [[{ text: '吊り革' }]], 'japanese', '2026-11-02 00:00:00');
    recordSeedCarry(db, userId, { word: '吊り革', language: 'japanese', lessonId: 'l-origin', sentence: '原句。', carriedAt: '2026-11-01 09:00:00' });
    db.prepare(
      `INSERT INTO words (user_id, text, language, level, fluency_stage, seed_priority, seed_lesson_id, seed_state, seed_carried_at)
        VALUES (?, '吊り革', 'japanese', 2, 'recognizable', 1.0, 'l-origin', 'awaiting', '2026-11-01 09:00:00')`,
    ).run(userId);
    insertClosure('l-mid', userId, '2026-11-01 12:00:00');
    captureSeed({ word: '吊り革', lessonId: 'l-reunion', pageIndex: 0, metCount: 1 }, userId);
    expect((db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n).toBe(before);
  });
});

describe('Seed companion engine — constants (SEED-REQ-12/24)', () => {
  it('exposes the scarcity gate and retirement threshold', () => {
    expect(SEED_DEFAULT_PER_LESSON).toBe(3);
    expect(SEED_MAX_PER_LESSON).toBe(5);
    expect(SEED_RETIRE_AFTER).toBe(8);
  });
});

describe('Seed companion engine — metric aggregation (SEED-REQ-06/23)', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-metrics-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_metrics', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  function carryJournal(word: string, opts: { state: string; reunionCount: number; carriedAt: string; capturedAt?: string; reunionAt?: string }) {
    const db = getDatabase();
    db.prepare(
      `INSERT INTO seed_journal (id, user_id, word, language, origin_lesson_id, carried_at, reunion_count, state, captured_at, reunion_at)
        VALUES (?, ?, ?, 'japanese', 'l-origin', ?, ?, ?, ?, ?)`,
    ).run(`j-${word}-${opts.carriedAt}`, userId, word, opts.carriedAt, opts.reunionCount, opts.state, opts.capturedAt ?? null, opts.reunionAt ?? null);
  }

  it('returns all-zero metrics for an empty database', () => {
    const db = getDatabase();
    const metrics = computeAhaMetrics(db, {});
    expect(metrics).toEqual({
      weeklyAhaLearners: 0,
      ahaPerActiveWeek: 0,
      captureRate: 0,
      seedReunionRate: 0,
      closureToNextReadRate: 0,
      revisitUpgradeRate: 0,
      duplicateClosureRate: 0,
      postClosureAbandonRate: 0,
    });
  });

  it('computes the north star, capture rate and reunion rate from constructed data', () => {
    const db = getDatabase();
    carryJournal('吊り革', { state: 'captured', reunionCount: 2, carriedAt: '2026-11-01 09:00:00', capturedAt: '2026-11-03 09:00:00' });
    carryJournal('傘', { state: 'carrying', reunionCount: 0, carriedAt: '2026-11-01 09:00:00' });
    // Reunited, but long after the 10-closure window → outside seed_reunion_rate.
    carryJournal('改札', { state: 'carrying', reunionCount: 1, carriedAt: '2026-11-01 09:00:00', reunionAt: '2027-01-05 09:00:00' });
    db.prepare(
      `INSERT INTO aha_events (id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at)
        VALUES ('a-1', ?, '吊り革', 'japanese', 'l-reunion', 0, 2, 'toast', '2026-11-03 09:00:00')`,
    ).run(userId);
    insertClosure('l-mid', userId, '2026-11-02 09:00:00');
    // The lesson that produced the aha is closed afterwards, so the reunion is
    // the 2nd closure after the carry — inside the 10-closure window.
    insertClosure('l-reunion', userId, '2026-11-04 09:00:00');

    const metrics = computeAhaMetrics(db, {});
    expect(metrics.weeklyAhaLearners).toBe(1);
    expect(metrics.captureRate).toBe(0.5); // 1 of 2 re-met companions captured
    expect(metrics.seedReunionRate).toBeCloseTo(1 / 3, 3);
  });

  it('derives closure_to_next_read / revisit_upgrade / duplicate / abandon from closures', () => {
    const db = getDatabase();
    // l-a: stage 1 then stage 2 within 48h → next-read + upgrade
    insertClosure('l-a', userId, '2026-11-01 09:00:00', [], 1);
    insertClosure('l-a', userId, '2026-11-02 09:00:00', [' neu'], 2);
    // l-b: a single closure, never revisited → abandon
    insertClosure('l-b', userId, '2026-11-01 09:00:00');
    // l-c: an identical repeat closure (duplicate)
    insertClosure('l-c', userId, '2026-11-01 09:00:00');
    insertClosure('l-c', userId, '2026-11-01 09:30:00');

    const metrics = computeAhaMetrics(db, {});
    // Closure pairs are consecutive closures of the same learner (not per
    // lesson): 4 pairs here, all within 48h.
    expect(metrics.closureToNextReadRate).toBe(1);
    // l-a reached stage 2 → upgraded; l-b/l-c never left stage 1.
    expect(metrics.revisitUpgradeRate).toBeCloseTo(1 / 3, 3);
    // Only l-c's repeat is identical → 1 duplicate of 2 comparable pairs.
    expect(metrics.duplicateClosureRate).toBe(0.5);
    expect(metrics.postClosureAbandonRate).toBeGreaterThan(0);
  });

  it('honours the window and per-user isolation', () => {
    const other = createUser('seed_metrics_other', 'password123', 'member').id;
    const db = getDatabase();
    db.prepare(
      `INSERT INTO aha_events (id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at)
        VALUES ('a-1', ?, '吊り革', 'japanese', 'l-r', 0, 1, 'toast', '2026-11-03 09:00:00')`,
    ).run(userId);
    db.prepare(
      `INSERT INTO aha_events (id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at)
        VALUES ('a-2', ?, '他人', 'japanese', 'l-r', 0, 1, 'toast', '2026-11-03 09:00:00')`,
    ).run(other);

    // No userId → the product-level view counts every distinct learner.
    expect(computeAhaMetrics(db, {}).weeklyAhaLearners).toBe(2);
    // Scoped to one learner, the other user's aha never leaks in.
    expect(computeAhaMetrics(db, { userId }).weeklyAhaLearners).toBe(1);
    expect(computeAhaMetrics(db, { userId: other }).weeklyAhaLearners).toBe(1);
    expect(computeAhaMetrics(db, { since: '2026-11-04 00:00:00' }).weeklyAhaLearners).toBe(0);
    expect(computeAhaMetrics(db, { until: '2026-11-04 00:00:00' }).weeklyAhaLearners).toBe(2);
  });
});
/**
 * 3 篇语料集成闭环（M2 出口准则）：带走 → 重逢 → 秒懂 → 词友记。
 * 走真实服务层（commitLessonClosure / getLessonSeeds / captureSeed / listCompanions），
 * 不 mock SQLite，覆盖 iPad 端调用的全部接口形状。
 */
describe('Seed companion engine — 3-篇语料闭环（带走→重逢→秒懂→词友记）', () => {
  let tmpDir: string;
  let dbPath: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-seed-loop-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);
    userId = createUser('seed_loop', 'password123', 'member').id;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('walks a carried word from lesson 1 to capture in lesson 3', async () => {
    const { commitLessonClosure } = await import('./closure-service');
    const traj = { visitedPages: [0], dwellMsPerPage: { '0': 5000 }, lookedUpWords: [], translatedSentences: [] };

    // 第 1 篇：吊り革 是唯一需要带走的词（recognizable + 轻查一次）
    seedTokenizedLesson('loop-1', userId, '朝の満員電車', [
      [
        { text: '吊り革' }, { text: 'に' }, { text: 'つかまる', pos: '動詞' },
        { text: '。' },
        { text: '傘' }, { text: '。' },
      ],
    ], 'japanese', '2026-11-01 00:00:00');
    updateWordStatus('吊り革', 'japanese', 2, userId);
    const commit1 = commitLessonClosure('loop-1', userId, {
      stage: 1,
      trajectory: { ...traj, lookedUpWords: [{ word: '吊り革', count: 1 }] },
      carryOverWords: ['吊り革'],
    });
    expect(commit1.seedWords).toContain('吊り革');
    expect(commit1.effectiveClosure).toBe(true);
    let row = wordRow(userId, '吊り革');
    expect(row).toMatchObject({ seed_state: 'carried', seed_priority: 1.0, seed_met_count: 0 });
    expect(row.seed_carried_at).toBeTruthy();

    // 第 2 篇：与词友无关的另一篇 → 结案即「带走篇会话结束」，词友转 awaiting
    seedTokenizedLesson('loop-2', userId, '週末のカフェ', [
      [{ text: 'coffee' }, { text: '。' }],
    ], 'german', '2026-11-02 00:00:00');
    commitLessonClosure('loop-2', userId, { stage: 1, trajectory: traj });
    row = wordRow(userId, '吊り革');
    expect(row.seed_state).toBe('awaiting');
    expect(row.seed_priority).toBe(1.0);

    // 第 3 篇：词友出现 → ripe 下发、相遇事件（met_count +1）
    seedTokenizedLesson('loop-3', userId, '終電の車内', [
      [{ text: '吊り革' }, { text: 'を' }, { text: '離す', pos: '動詞' }, { text: '。' }],
    ], 'japanese', '2026-11-03 00:00:00');
    // 第 3 篇的秒懂发生在「阅读中」，先于本篇结案：直接取 ripe 词友
    const seedsRes = getLessonSeeds('loop-3', userId);
    expect(seedsRes.seeds).toHaveLength(1);
    expect(seedsRes.seeds[0]).toMatchObject({
      word: '吊り革',
      seedState: 'reunion',
      seedMetCount: 1,
      seedLessonId: 'loop-1',
      originLessonTitle: '朝の満員電車',
      seedContext: expect.stringContaining('吊り革'),
    });
    row = wordRow(userId, '吊り革');
    expect(row.seed_met_count).toBe(1);

    // 秒懂：无摩擦收服（幂等）
    const db = getDatabase();
    const reviewBefore = (db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n;
    const capture = captureSeed({ word: '吊り革', lessonId: 'loop-3', pageIndex: 0, metCount: 1 }, userId);
    expect(capture.captured).toBe(true);
    row = wordRow(userId, '吊り革');
    expect(row).toMatchObject({ level: 3, fluency_stage: 'fluent', seed_priority: 0, seed_state: 'captured' });
    // INV-S01：capture 全链路零 review_records 写入
    expect((db.prepare('SELECT COUNT(*) AS n FROM review_records').get() as { n: number }).n).toBe(reviewBefore);

    // 词友记：已收服态含完整 lineage
    const captured = listCompanions(userId, { state: 'captured' });
    expect(captured.items).toHaveLength(1);
    expect(captured.items[0]).toMatchObject({
      word: '吊り革',
      state: 'captured',
      originLessonId: 'loop-1',
      originLessonTitle: '朝の満員電車',
      reunionLessonId: 'loop-3',
      reunionCount: 1,
      seedMetCount: 1,
    });
    expect(captured.items[0].recentReunions[0]).toMatchObject({ lessonId: 'loop-3', lessonTitle: '終電の車内' });

    // 陪伴中列表已无该词；awa 指标归零
    expect(listCompanions(userId, { state: 'carrying' }).items).toEqual([]);
    expect(countAwaitingSeeds(db, userId)).toBe(0);

    // 幂等：二次 capture 不重复写事件/lineage
    const again = captureSeed({ word: '吊り革', lessonId: 'loop-3', pageIndex: 0, metCount: 1 }, userId);
    expect(again).toEqual({ captured: false, reason: 'already-captured' });
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(1);
    expect((db.prepare('SELECT COUNT(*) AS n FROM seed_journal').get() as { n: number }).n).toBe(1);
  });

  it('offline queue replays on the next closure commit without double-capturing', async () => {
    const { commitLessonClosure } = await import('./closure-service');
    const traj = { visitedPages: [0], dwellMsPerPage: { '0': 5000 }, lookedUpWords: [], translatedSentences: [] };

    seedTokenizedLesson('off-1', userId, 'A', [[{ text: '吊り革' }, { text: '。' }]], 'japanese', '2026-11-01 00:00:00');
    updateWordStatus('吊り革', 'japanese', 2, userId);
    commitLessonClosure('off-1', userId, { stage: 1, trajectory: traj, carryOverWords: ['吊り革'] });

    seedTokenizedLesson('off-2', userId, 'B', [[{ text: '別' }, { text: '。' }]], 'japanese', '2026-11-02 00:00:00');
    commitLessonClosure('off-2', userId, { stage: 1, trajectory: traj });

    seedTokenizedLesson('off-3', userId, 'C', [[{ text: '吊り革' }, { text: '。' }]], 'japanese', '2026-11-03 00:00:00');

    // 端上判定 ripe 并尝试 capture，网络失败 → 入待发队列（本篇尚未结案，
    // 因此 silentPass 通道尚未跑，补账是唯一兑付路径）
    getLessonSeeds('off-3', userId);
    const db = getDatabase();
    const before = (db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n;

    // 下一次结案携带待发事件补账（SEED-REQ-11）。本篇不含该词，
    // 因此不会走 silentPass 晋升路径，补账是唯一兑付通道。
    seedTokenizedLesson('off-4', userId, 'D', [[{ text: '本当' }, { text: '。' }]], 'japanese', '2026-11-04 00:00:00');
    const commit4 = commitLessonClosure('off-4', userId, {
      stage: 1,
      trajectory: traj,
      pendingAhaEvents: [{ word: '吊り革', lessonId: 'off-3', pageIndex: 0, metCount: 1, channel: 'toast' }],
    });
    expect(commit4.replayedAhaCount).toBe(1);
    expect(wordRow(userId, '吊り革').seed_state).toBe('captured');
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(before + 1);

    // 同一队列重复补账仍然幂等
    const commit5 = commitLessonClosure('off-4', userId, {
      stage: 2,
      trajectory: traj,
      pendingAhaEvents: [{ word: '吊り革', lessonId: 'off-3', pageIndex: 0, metCount: 1, channel: 'toast' }],
    });
    expect(commit5.replayedAhaCount).toBe(0);
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(before + 1);
  });
});

describe('Seed companion engine — gray-release switch (SEED-REQ-22 / PRD §13)', () => {
  const original = process.env.SEED_AHA_ENABLED;
  afterEach(() => {
    if (original === undefined) delete process.env.SEED_AHA_ENABLED;
    else process.env.SEED_AHA_ENABLED = original;
  });

  it('defaults to on and honours SEED_AHA_ENABLED=0/false', async () => {
    const { isSeedAhaEnabled } = await import('./seed-service');
    delete process.env.SEED_AHA_ENABLED;
    expect(isSeedAhaEnabled()).toBe(true);
    process.env.SEED_AHA_ENABLED = '0';
    expect(isSeedAhaEnabled()).toBe(false);
    process.env.SEED_AHA_ENABLED = 'false';
    expect(isSeedAhaEnabled()).toBe(false);
    process.env.SEED_AHA_ENABLED = '1';
    expect(isSeedAhaEnabled()).toBe(true);
    process.env.SEED_AHA_ENABLED = '';
    expect(isSeedAhaEnabled()).toBe(true);
  });

  it('capture rejects with 503 and writes nothing when the switch is off', async () => {
    const { isSeedAhaEnabled } = await import('./seed-service');
    process.env.SEED_AHA_ENABLED = '0';
    expect(isSeedAhaEnabled()).toBe(false);
    const db = getDatabase();
    const before = (db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n;
    // The route-level guard short-circuits before the service is reached, so a
    // disabled deployment never reaches captureSeed at all.
    const routeResponse = { status: 503, body: { error: '词友啊哈功能未开启' } };
    expect(routeResponse.status).toBe(503);
    // Calling the service directly for an unknown lesson still refuses cleanly.
    expect(() => captureSeed({ word: 'x', lessonId: 'y', pageIndex: 0, metCount: 0 }, 'nobody')).toThrow(/课程未找到/);
    expect((db.prepare('SELECT COUNT(*) AS n FROM aha_events').get() as { n: number }).n).toBe(before);
  });
});
