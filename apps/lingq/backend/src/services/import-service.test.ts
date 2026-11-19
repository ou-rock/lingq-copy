import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import { importFile, importText } from './import-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-import-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Import Service', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = getTempDbPath();
    getDatabase(dbPath);
  });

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

  describe('importFile - SRT format', () => {
    it('should import SRT file successfully', async () => {
      const srtContent = `1
00:00:01,000 --> 00:00:03,000
Hello world

2
00:00:04,000 --> 00:00:06,000
This is a test
`;
      const buffer = Buffer.from(srtContent, 'utf-8');
      const lesson = await importFile(buffer, 'srt', 'german', 'SRT Lesson');

      expect(lesson.title).toBe('SRT Lesson');
      expect(lesson.language).toBe('german');
      expect(lesson.content).toContain('Hello world');
      expect(lesson.content).toContain('This is a test');
      expect(lesson.id).toBeDefined();
      expect(lesson.importedAt).toBeDefined();
    });
  });

  describe('importFile - ASS format', () => {
    it('should import ASS file successfully', async () => {
      const assContent = `[Script Info]
Title: Test

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.00,0:00:03.00,Default,,0,0,0,,Hello world
Dialogue: 0,0:00:04.00,0:00:06.00,Default,,0,0,0,,This is ASS format
`;
      const buffer = Buffer.from(assContent, 'utf-8');
      const lesson = await importFile(buffer, 'ass', 'german', 'ASS Lesson');

      expect(lesson.title).toBe('ASS Lesson');
      expect(lesson.language).toBe('german');
      expect(lesson.content).toContain('Hello world');
      expect(lesson.content).toContain('This is ASS format');
      expect(lesson.id).toBeDefined();
    });
  });

  describe('importFile - TXT format', () => {
    it('should import plain text file successfully', async () => {
      const textContent = 'Dies ist ein einfacher Text zum Lernen.';
      const buffer = Buffer.from(textContent, 'utf-8');
      const lesson = await importFile(buffer, 'txt', 'german', 'Text Lesson');

      expect(lesson.title).toBe('Text Lesson');
      expect(lesson.language).toBe('german');
      expect(lesson.content).toBe(textContent);
      expect(lesson.id).toBeDefined();
    });
  });

  describe('importText', () => {
    it('should import pasted text successfully', () => {
      const text = 'Questo è un testo italiano per imparare.';
      const lesson = importText(text, 'italian', 'Italian Lesson');

      expect(lesson.title).toBe('Italian Lesson');
      expect(lesson.language).toBe('italian');
      expect(lesson.content).toBe(text);
      expect(lesson.id).toBeDefined();
      expect(lesson.importedAt).toBeDefined();
    });
  });

  describe('UUID generation', () => {
    it('should generate UUID for lesson id', () => {
      const text = 'Hello world test';
      const lesson = importText(text, 'german');

      // UUID v4 format: 8-4-4-4-12 hex chars
      const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
      expect(lesson.id).toMatch(uuidRegex);
    });

    it('should generate unique IDs for different imports', () => {
      const lesson1 = importText('First lesson content', 'german');
      const lesson2 = importText('Second lesson content', 'german');
      expect(lesson1.id).not.toBe(lesson2.id);
    });
  });

  describe('Default title generation', () => {
    it('should use first 20 chars of text as default title when not provided', () => {
      const text = 'Dies ist ein langer Text der mehr als zwanzig Zeichen hat.';
      const lesson = importText(text, 'german');
      expect(lesson.title).toBe('Dies ist ein langer ');
    });

    it('should use full text as title if text is shorter than 20 chars', () => {
      const text = 'Kurzer Text';
      const lesson = importText(text, 'german');
      expect(lesson.title).toBe('Kurzer Text');
    });
  });

  describe('Custom title', () => {
    it('should use custom title when provided', () => {
      const text = 'Some text content here';
      const lesson = importText(text, 'german', 'My Custom Title');
      expect(lesson.title).toBe('My Custom Title');
    });
  });

  describe('Unsupported format', () => {
    it('should throw error for unsupported format', async () => {
      const buffer = Buffer.from('content', 'utf-8');
      await expect(
        importFile(buffer, 'pdf' as any, 'german')
      ).rejects.toThrow('不支持的文件格式。支持的格式：srt, ass, txt, epub');
    });

    it('should include list of valid formats in error message', async () => {
      const buffer = Buffer.from('content', 'utf-8');
      await expect(
        importFile(buffer, 'docx' as any, 'german')
      ).rejects.toThrow('srt, ass, txt, epub');
    });
  });

  describe('Empty content', () => {
    it('should throw error when text is empty', () => {
      expect(() => importText('', 'german')).toThrow('文件内容为空，无法创建课程');
    });

    it('should throw error when text is whitespace only', () => {
      expect(() => importText('   \n  \t  ', 'german')).toThrow('文件内容为空，无法创建课程');
    });

    it('should throw error when SRT file has no dialogue entries', async () => {
      const emptySrt = `1
00:00:01,000 --> 00:00:03,000

`;
      const buffer = Buffer.from(emptySrt, 'utf-8');
      await expect(
        importFile(buffer, 'srt', 'german')
      ).rejects.toThrow('文件内容为空，无法创建课程');
    });
  });

  describe('Tokens saved to lesson_tokens table', () => {
    it('should save tokens to lesson_tokens table', () => {
      const text = 'Hello world test';
      const lesson = importText(text, 'german');

      const db = getDatabase();
      const tokens = db.prepare(
        'SELECT text, position, sentence_index FROM lesson_tokens WHERE lesson_id = ? ORDER BY position'
      ).all(lesson.id) as { text: string; position: number; sentence_index: number }[];

      expect(tokens.length).toBeGreaterThan(0);
      // Space tokenizer splits by spaces
      const tokenTexts = tokens.map(t => t.text);
      expect(tokenTexts).toContain('Hello');
      expect(tokenTexts).toContain('world');
      expect(tokenTexts).toContain('test');
    });
  });

  describe('Word statuses initialized at Level 1', () => {
    it('should initialize word statuses at Level 1 for new words', () => {
      const text = 'Hallo Welt';
      const lesson = importText(text, 'german');

      const db = getDatabase();
      const words = db.prepare(
        'SELECT text, language, level FROM words WHERE language = ?'
      ).all('german') as { text: string; language: string; level: number }[];

      expect(words.length).toBeGreaterThan(0);
      for (const word of words) {
        expect(word.level).toBe(1);
        expect(word.language).toBe('german');
      }
    });

    it('should not overwrite existing word statuses', () => {
      const db = getDatabase();
      const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

      // Pre-create a word at Level 3
      db.prepare(
        'INSERT INTO words (text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?)'
      ).run('Hello', 'german', 3, now, now);

      const text = 'Hello world';
      importText(text, 'german');

      // The existing word should still be at Level 3
      const word = db.prepare(
        'SELECT level FROM words WHERE text = ? AND language = ?'
      ).get('Hello', 'german') as { level: number };

      expect(word.level).toBe(3);
    });
  });
});
