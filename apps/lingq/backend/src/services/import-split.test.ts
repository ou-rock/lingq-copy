/**
 * Long-import splitting.
 *
 * Imports are split below the rewrite input cap so 认知极简 can process any
 * resulting lesson in full — previously a 12k-character subtitle file became
 * one lesson whose second half was silently never rewritten.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import {
  splitTextIntoChunks,
  createLessons,
  importTextParts,
  MAX_LESSON_CHARS,
} from './import-service';
import { getDatabase, closeDatabase } from '../db/database';

describe('splitTextIntoChunks', () => {
  it('leaves short text as a single chunk', () => {
    expect(splitTextIntoChunks('kurz')).toEqual(['kurz']);
  });

  it('never exceeds the limit', () => {
    const text = Array.from({ length: 400 }, (_, i) => `Satz nummer ${i}.`).join('\n');
    const chunks = splitTextIntoChunks(text, 200);
    for (const c of chunks) {
      expect(c.length).toBeLessThanOrEqual(200);
    }
    expect(chunks.length).toBeGreaterThan(1);
  });

  it('loses no content', () => {
    const lines = Array.from({ length: 200 }, (_, i) => `line ${i}`);
    const chunks = splitTextIntoChunks(lines.join('\n'), 150);
    const rejoined = chunks.join('\n').replace(/\n+/g, '\n');
    for (const line of lines) {
      expect(rejoined).toContain(line);
    }
  });

  it('prefers paragraph boundaries', () => {
    const a = 'A'.repeat(80);
    const b = 'B'.repeat(80);
    const chunks = splitTextIntoChunks(`${a}\n\n${b}`, 100);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toBe(a);
    expect(chunks[1]).toBe(b);
  });

  it('breaks a long single line on sentence endings', () => {
    // One line, no paragraph breaks — must fall back to sentence splitting.
    const line = '今日はいい天気です。明日も晴れます。明後日は雨が降ります。'.repeat(6);
    const chunks = splitTextIntoChunks(line, 120);
    expect(chunks.length).toBeGreaterThan(1);
    // Sentences stay intact: no chunk starts mid-sentence with a terminator.
    for (const c of chunks) {
      expect(c.startsWith('。')).toBe(false);
    }
  });

  it('hard-splits a single sentence longer than the cap', () => {
    // No boundary exists, so the cap still has to be respected.
    const chunks = splitTextIntoChunks('x'.repeat(500), 100);
    expect(chunks.length).toBeGreaterThan(1);
    for (const c of chunks) expect(c.length).toBeLessThanOrEqual(100);
  });

  it('normalizes CRLF so Windows files split the same way', () => {
    const chunks = splitTextIntoChunks('a\r\n\r\nb', 100);
    expect(chunks).toEqual(['a\n\nb']);
  });

  it('produces no empty chunks', () => {
    const chunks = splitTextIntoChunks('a\n\n\n\n\nb'.repeat(80), 100);
    for (const c of chunks) expect(c.trim().length).toBeGreaterThan(0);
  });
});

describe('createLessons', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-split-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  it('creates one lesson for short text and keeps the exact title', () => {
    const lessons = createLessons('Ein kurzer Text.', 'german', 'Mein Titel');
    expect(lessons).toHaveLength(1);
    expect(lessons[0].title).toBe('Mein Titel');
  });

  it('splits long text into numbered parts', () => {
    const long = Array.from({ length: 900 }, (_, i) => `Satz ${i} hier.`).join('\n');
    expect(long.length).toBeGreaterThan(MAX_LESSON_CHARS);

    const lessons = createLessons(long, 'german', 'Langer Text');
    expect(lessons.length).toBeGreaterThan(1);
    const n = lessons.length;
    expect(lessons[0].title).toBe(`Langer Text (1/${n})`);
    expect(lessons[n - 1].title).toBe(`Langer Text (${n}/${n})`);
  });

  it('keeps every part under the rewrite input cap', () => {
    const long = Array.from({ length: 900 }, (_, i) => `Satz ${i} hier.`).join('\n');
    for (const l of createLessons(long, 'german', 'T')) {
      // rewrite-service truncates above 6000; parts must stay clear of it.
      expect(l.content.length).toBeLessThanOrEqual(MAX_LESSON_CHARS);
    }
  });

  it('persists every part as its own lesson row', () => {
    const long = Array.from({ length: 900 }, (_, i) => `Satz ${i} hier.`).join('\n');
    const lessons = createLessons(long, 'german', 'T');
    const count = getDatabase().prepare('SELECT COUNT(*) c FROM lessons').get() as { c: number };
    expect(count.c).toBe(lessons.length);
  });

  it('importTextParts reports all parts', () => {
    const long = Array.from({ length: 900 }, (_, i) => `Satz ${i} hier.`).join('\n');
    const parts = importTextParts(long, 'german', 'T');
    expect(parts.length).toBeGreaterThan(1);
  });

  it('rejects empty text', () => {
    expect(() => importTextParts('   ', 'german')).toThrow(/为空/);
  });
});
