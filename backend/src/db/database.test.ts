import { describe, it, expect, afterEach } from 'vitest';
import SqliteDatabase from 'better-sqlite3';
import {
  getDatabase,
  closeDatabase,
  claimLegacyData,
  countBusinessRecords,
  hasUnclaimedData,
  LEGACY_CLAIMABLE_TABLES,
  TTS_USER_SCOPED_TABLES,
  USER_SCOPED_TABLES,
} from './database';
import path from 'path';
import fs from 'fs';
import os from 'os';

const TTS_TABLES = [
  'tts_daily_quota',
  'tts_cost_reservations',
  'tts_cache_grants',
] as const;

const TTS_INDEXES: Record<string, readonly string[]> = {
  idx_tts_daily_quota_usage: ['usage_date', 'user_id'],
  idx_tts_cost_reservations_user_time: ['user_id', 'reserved_at_ms'],
  idx_tts_cost_reservations_active: ['state', 'expires_at_ms'],
  idx_tts_cache_grants_lookup: ['cache_id', 'user_id'],
};

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-test-'));
  return path.join(tmpDir, 'test.db');
}

function expectTtsSchema(db: ReturnType<typeof getDatabase>): void {
  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
    .all() as { name: string }[];
  expect(tables.map(({ name }) => name)).toEqual(expect.arrayContaining(TTS_TABLES));

  const indexes = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'index'")
    .all() as { name: string }[];
  expect(indexes.map(({ name }) => name)).toEqual(
    expect.arrayContaining(Object.keys(TTS_INDEXES))
  );

  for (const [index, expectedColumns] of Object.entries(TTS_INDEXES)) {
    const columns = db.pragma(`index_info(${index})`) as { seqno: number; name: string }[];
    expect(columns.sort((a, b) => a.seqno - b.seqno).map(({ name }) => name)).toEqual(
      expectedColumns
    );
  }

  const expectedPrimaryKeys: Record<(typeof TTS_TABLES)[number], readonly string[]> = {
    tts_daily_quota: ['user_id', 'usage_date'],
    tts_cost_reservations: ['id'],
    tts_cache_grants: ['user_id', 'cache_id'],
  };
  for (const table of TTS_TABLES) {
    const columns = db.pragma(`table_info(${table})`) as { name: string; pk: number }[];
    expect(
      columns
        .filter(({ pk }) => pk > 0)
        .sort((a, b) => a.pk - b.pk)
        .map(({ name }) => name)
    ).toEqual(expectedPrimaryKeys[table]);

    const foreignKeys = db.pragma(`foreign_key_list(${table})`) as {
      table: string;
      from: string;
      on_delete: string;
    }[];
    expect(foreignKeys).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ table: 'users', from: 'user_id', on_delete: 'CASCADE' }),
      ])
    );
  }

  expect(db.pragma('foreign_key_check')).toEqual([]);
  expect(db.pragma('integrity_check', { simple: true })).toBe('ok');
}

function seedLegacyDatabase(dbPath: string): void {
  const legacy = new SqliteDatabase(dbPath);
  legacy.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      role TEXT NOT NULL DEFAULT 'member',
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE lessons (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      language TEXT NOT NULL,
      content TEXT NOT NULL,
      imported_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE words (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      text TEXT NOT NULL,
      language TEXT NOT NULL,
      level INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(text, language)
    );

    CREATE TABLE settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );

    INSERT INTO lessons (id, title, language, content)
      VALUES ('legacy-lesson', 'Legacy lesson', 'german', 'Guten Tag');
    INSERT INTO words (text, language, level)
      VALUES ('Guten', 'german', 2);
    INSERT INTO settings (key, value)
      VALUES ('theme', 'dark');
  `);
  legacy.close();
}

describe('Database initialization', () => {
  let dbPath: string;

  afterEach(() => {
    closeDatabase();
    if (dbPath) {
      fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    }
  });

  it('should create database file and data directory', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);
    expect(db).toBeDefined();
    expect(fs.existsSync(dbPath)).toBe(true);
  });

  it('should enable WAL mode', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);
    const result = db.pragma('journal_mode', { simple: true });
    expect(result).toBe('wal');
  });

  it('should enable foreign keys', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);
    const result = db.pragma('foreign_keys', { simple: true });
    expect(result).toBe(1);
  });

  it('should create all required tables', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' ORDER BY name")
      .all() as { name: string }[];

    const tableNames = tables.map((t) => t.name);

    expect(tableNames).toContain('lessons');
    expect(tableNames).toContain('lesson_tokens');
    expect(tableNames).toContain('words');
    expect(tableNames).toContain('word_definitions');
    expect(tableNames).toContain('word_contexts');
    expect(tableNames).toContain('review_records');
    expect(tableNames).toContain('phrases');
    expect(tableNames).toContain('settings');
    expect(tableNames).toEqual(expect.arrayContaining(TTS_TABLES));
  });

  it('should create all required indexes', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    const indexes = db
      .prepare("SELECT name FROM sqlite_master WHERE type='index' AND name NOT LIKE 'sqlite_%' ORDER BY name")
      .all() as { name: string }[];

    const indexNames = indexes.map((i) => i.name);

    expect(indexNames).toContain('idx_words_language');
    expect(indexNames).toContain('idx_words_level');
    expect(indexNames).toContain('idx_lesson_tokens_lesson');
    expect(indexNames).toContain('idx_review_next');
    expect(indexNames).toContain('idx_word_definitions_lookup');
    expect(indexNames).toEqual(expect.arrayContaining(Object.keys(TTS_INDEXES)));
  });

  it('should return the same instance on subsequent calls', () => {
    dbPath = getTempDbPath();
    const db1 = getDatabase(dbPath);
    const db2 = getDatabase(dbPath);
    expect(db1).toBe(db2);
  });

  it('should allow basic CRUD on lessons table', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    db.prepare(
      'INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)'
    ).run('lesson-1', 'Test Lesson', 'japanese', 'こんにちは世界');

    const lesson = db.prepare('SELECT * FROM lessons WHERE id = ?').get('lesson-1') as any;
    expect(lesson.title).toBe('Test Lesson');
    expect(lesson.language).toBe('japanese');
    expect(lesson.content).toBe('こんにちは世界');
    expect(lesson.imported_at).toBeDefined();
  });

  it('should enforce UNIQUE constraint on words(text, language)', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    db.prepare('INSERT INTO words (text, language) VALUES (?, ?)').run('hello', 'german');

    expect(() => {
      db.prepare('INSERT INTO words (text, language) VALUES (?, ?)').run('hello', 'german');
    }).toThrow();
  });

  it('should cascade delete lesson_tokens when lesson is deleted', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    db.prepare(
      'INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)'
    ).run('lesson-del', 'Delete Test', 'italian', 'ciao');

    db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)'
    ).run('lesson-del', 'ciao', 0, 0);

    const before = db
      .prepare('SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?')
      .get('lesson-del') as any;
    expect(before.count).toBe(1);

    db.prepare('DELETE FROM lessons WHERE id = ?').run('lesson-del');

    const after = db
      .prepare('SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?')
      .get('lesson-del') as any;
    expect(after.count).toBe(0);
  });

  it('should migrate an empty database twice with stable TTS schema and integrity', () => {
    dbPath = getTempDbPath();

    const first = getDatabase(dbPath);
    expectTtsSchema(first);
    closeDatabase();

    const second = getDatabase(dbPath);
    expectTtsSchema(second);
  });

  it('should migrate an existing database twice without losing records or claiming TTS data', () => {
    dbPath = getTempDbPath();
    seedLegacyDatabase(dbPath);

    const first = getDatabase(dbPath);
    expectTtsSchema(first);
    expect(hasUnclaimedData(first)).toBe(true);
    expect(first.prepare('SELECT COUNT(*) AS count FROM lessons').get()).toEqual({ count: 1 });
    expect(first.prepare('SELECT COUNT(*) AS count FROM words').get()).toEqual({ count: 1 });
    expect(first.prepare('SELECT COUNT(*) AS count FROM settings').get()).toEqual({ count: 1 });

    first
      .prepare(
        `INSERT INTO users (id, username, password_hash, role, status)
         VALUES (?, ?, ?, ?, ?), (?, ?, ?, ?, ?)`
      )
      .run(
        'tts-owner',
        'tts-owner',
        'hash',
        'member',
        'active',
        'first-admin',
        'first-admin',
        'hash',
        'admin',
        'active'
      );
    first
      .prepare(
        `INSERT INTO tts_daily_quota
          (user_id, usage_date, request_count, character_count, updated_at)
         VALUES (?, ?, ?, ?, ?)`
      )
      .run('tts-owner', '2026-08-19', 2, 12, '2026-08-19T00:00:00Z');
    first
      .prepare(
        `INSERT INTO tts_cost_reservations
          (id, user_id, usage_date, character_count, reserved_at_ms, expires_at_ms, state)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run('reservation-1', 'tts-owner', '2026-08-19', 6, 1000, 2000, 'reserved');
    first
      .prepare(
        'INSERT INTO tts_cache_grants (user_id, cache_id, granted_at) VALUES (?, ?, ?)'
      )
      .run('tts-owner', '0123456789abcdef0123456789abcdef', '2026-08-19T00:00:00Z');

    const claimed = claimLegacyData(first, 'first-admin');
    expect(hasUnclaimedData(first)).toBe(false);
    for (const table of TTS_TABLES) {
      expect(claimed).not.toHaveProperty(table);
    }
    expect(
      first.prepare("SELECT user_id FROM lessons WHERE id = 'legacy-lesson'").get()
    ).toEqual({ user_id: 'first-admin' });
    for (const table of TTS_TABLES) {
      expect(first.prepare(`SELECT DISTINCT user_id FROM ${table}`).all()).toEqual([
        { user_id: 'tts-owner' },
      ]);
    }

    const beforeRerun = countBusinessRecords(first);
    closeDatabase();

    const second = getDatabase(dbPath);
    expectTtsSchema(second);
    expect(countBusinessRecords(second)).toEqual(beforeRerun);
    expect(second.prepare("SELECT title FROM lessons WHERE id = 'legacy-lesson'").get()).toEqual({
      title: 'Legacy lesson',
    });
    expect(second.prepare("SELECT text FROM words WHERE text = 'Guten'").get()).toEqual({
      text: 'Guten',
    });
    expect(second.prepare("SELECT value FROM settings WHERE key = 'theme'").get()).toEqual({
      value: 'dark',
    });
  });

  it('should enforce TTS checks, keys, ownership foreign keys, and cascading deletion', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);
    db.prepare(
      `INSERT INTO users (id, username, password_hash, role, status)
       VALUES ('user-1', 'user-1', 'hash', 'member', 'active')`
    ).run();

    expect(() =>
      db
        .prepare(
          `INSERT INTO tts_daily_quota
            (user_id, usage_date, request_count, character_count, updated_at)
           VALUES ('user-1', '2026-08-19', -1, 0, 'now')`
        )
        .run()
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO tts_cost_reservations
            (id, user_id, usage_date, character_count, reserved_at_ms, expires_at_ms, state)
           VALUES ('bad-count', 'user-1', '2026-08-19', 0, 1, 2, 'reserved')`
        )
        .run()
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO tts_cost_reservations
            (id, user_id, usage_date, character_count, reserved_at_ms, expires_at_ms, state)
           VALUES ('bad-state', 'user-1', '2026-08-19', 1, 1, 2, 'unknown')`
        )
        .run()
    ).toThrow();
    expect(() =>
      db
        .prepare(
          `INSERT INTO tts_cache_grants (user_id, cache_id, granted_at)
           VALUES ('missing-user', '0123456789abcdef0123456789abcdef', 'now')`
        )
        .run()
    ).toThrow();

    db.prepare(
      `INSERT INTO tts_daily_quota
        (user_id, usage_date, request_count, character_count, updated_at)
       VALUES ('user-1', '2026-08-19', 1, 4, 'now')`
    ).run();
    db.prepare(
      `INSERT INTO tts_cost_reservations
        (id, user_id, usage_date, character_count, reserved_at_ms, expires_at_ms, state)
       VALUES ('reservation-1', 'user-1', '2026-08-19', 4, 1, 2, 'started')`
    ).run();
    db.prepare(
      `INSERT INTO tts_cache_grants (user_id, cache_id, granted_at)
       VALUES ('user-1', '0123456789abcdef0123456789abcdef', 'now')`
    ).run();

    expect(() =>
      db
        .prepare(
          `INSERT INTO tts_cache_grants (user_id, cache_id, granted_at)
           VALUES ('user-1', '0123456789abcdef0123456789abcdef', 'later')`
        )
        .run()
    ).toThrow();

    db.prepare("DELETE FROM users WHERE id = 'user-1'").run();
    for (const table of TTS_TABLES) {
      expect(db.prepare(`SELECT COUNT(*) AS count FROM ${table}`).get()).toEqual({ count: 0 });
    }
  });

  it('should roll back additive schema creation and close the connection on migration failure', () => {
    dbPath = getTempDbPath();
    const conflicting = new SqliteDatabase(dbPath);
    conflicting.exec('CREATE TABLE idx_tts_cache_grants_lookup (sentinel TEXT)');
    conflicting.close();

    expect(() => getDatabase(dbPath)).toThrow();
    closeDatabase();

    const inspection = new SqliteDatabase(dbPath);
    const ttsTables = inspection
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name IN (?, ?, ?)`
      )
      .all(...TTS_TABLES);
    expect(ttsTables).toEqual([]);
    expect(
      inspection
        .prepare(
          "SELECT type FROM sqlite_master WHERE name = 'idx_tts_cache_grants_lookup'"
        )
        .get()
    ).toEqual({ type: 'table' });
    inspection.close();
  });

  it('should classify TTS data as user-scoped but never legacy-claimable', () => {
    expect(USER_SCOPED_TABLES).toEqual(expect.arrayContaining(TTS_USER_SCOPED_TABLES));
    for (const table of TTS_USER_SCOPED_TABLES) {
      expect(LEGACY_CLAIMABLE_TABLES).not.toContain(table);
    }
  });
});
