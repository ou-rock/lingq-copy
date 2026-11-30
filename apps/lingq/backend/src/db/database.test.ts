import { describe, it, expect, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from './database';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Database initialization', () => {
  let dbPath: string;

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) {
        fs.rmdirSync(dir);
      }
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
    expect(tableNames).toContain('seed_journal');
    expect(tableNames).toContain('aha_events');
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
    expect(indexNames).toContain('idx_seed_journal_user');
    expect(indexNames).toContain('idx_aha_events_user_time');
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
      "INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)"
    ).run('lesson-1', 'Test Lesson', 'japanese', 'こんにちは世界');

    const lesson = db.prepare("SELECT * FROM lessons WHERE id = ?").get('lesson-1') as any;
    expect(lesson.title).toBe('Test Lesson');
    expect(lesson.language).toBe('japanese');
    expect(lesson.content).toBe('こんにちは世界');
    expect(lesson.imported_at).toBeDefined();
  });

  it('should enforce UNIQUE constraint on words(text, language)', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    db.prepare(
      "INSERT INTO words (text, language) VALUES (?, ?)"
    ).run('hello', 'german');

    expect(() => {
      db.prepare(
        "INSERT INTO words (text, language) VALUES (?, ?)"
      ).run('hello', 'german');
    }).toThrow();
  });

  it('should cascade delete lesson_tokens when lesson is deleted', () => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    db.prepare(
      "INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)"
    ).run('lesson-del', 'Delete Test', 'italian', 'ciao');

    db.prepare(
      "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
    ).run('lesson-del', 'ciao', 0, 0);

    const before = db.prepare(
      "SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?"
    ).get('lesson-del') as any;
    expect(before.count).toBe(1);

    db.prepare("DELETE FROM lessons WHERE id = ?").run('lesson-del');

    const after = db.prepare(
      "SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?"
    ).get('lesson-del') as any;
    expect(after.count).toBe(0);
  });
});
