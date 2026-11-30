import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import { importText } from './import-service';
import { listLessons, getLesson, deleteLesson, getLessonWithTokens } from './lesson-service';
import { updateWordStatus } from './vocabulary-service';
import { getLessonProgress } from './statistics-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-lesson-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Lesson Service', () => {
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

  describe('listLessons', () => {
    it('uses each learner’s own word levels when the same lesson text is shared', () => {
      const first = importText('Haus, Tor!', 'german', 'First', 'learner-a');
      const second = importText('Haus, Tor!', 'german', 'Second', 'learner-b');
      updateWordStatus('Haus', 'german', 4, 'learner-a');
      updateWordStatus('Haus', 'german', 4, 'learner-b');
      updateWordStatus('Tor', 'german', 4, 'learner-b');
      expect(listLessons('german', 'date', 'learner-a')[0].progress).toBe(50);
      expect(getLessonProgress(first.id, 'learner-a').progress).toBe(50);
      expect(listLessons('german', 'date', 'learner-b')[0].progress).toBe(100);
      expect(getLessonProgress(second.id, 'learner-b').progress).toBe(100);
    });

    it('counts only learnable tokens in course and statistics progress, including existing lessons', () => {
      const lesson = importText('Haus, Tor! Haus.', 'german', 'Wörter');
      const punctuation = importText('...！', 'german', 'Zeichen');
      const db = getDatabase();
      db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, 1000, 0)')
        .run(lesson.id, '5kg');
      updateWordStatus('Haus', 'german', 4);
      function check(id: string, knownWords: number, totalWords: number, progress: number) {
        const expected = { knownWords, totalWords, progress };
        expect(listLessons().find(item => item.id === id)).toMatchObject(expected);
        expect(getLessonProgress(id)).toMatchObject(expected);
      }
      check(lesson.id, 1, 2, 50);
      updateWordStatus('Tor', 'german', 4);
      check(lesson.id, 2, 2, 100);
      check(punctuation.id, 0, 0, 0);
    });

    it('should return empty array when no lessons exist', () => {
      const lessons = listLessons();
      expect(lessons).toEqual([]);
    });

    it('should return all lessons with progress info', () => {
      importText('Hello world', 'german', 'Lesson 1');
      importText('Buongiorno mondo', 'italian', 'Lesson 2');

      const lessons = listLessons();
      expect(lessons).toHaveLength(2);
      expect(lessons[0].totalWords).toBeGreaterThan(0);
      expect(lessons[0].progress).toBeDefined();
    });

    it('should filter by language', () => {
      importText('Hello world', 'german', 'German Lesson');
      importText('Buongiorno mondo', 'italian', 'Italian Lesson');

      const germanLessons = listLessons('german');
      expect(germanLessons).toHaveLength(1);
      expect(germanLessons[0].title).toBe('German Lesson');
      expect(germanLessons[0].language).toBe('german');

      const italianLessons = listLessons('italian');
      expect(italianLessons).toHaveLength(1);
      expect(italianLessons[0].title).toBe('Italian Lesson');
    });

    it('should sort by date descending by default', () => {
      const db = getDatabase();
      // Insert lessons with explicit timestamps
      db.prepare(
        'INSERT INTO lessons (id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?)'
      ).run('id-1', 'Older Lesson', 'german', 'Hello', '2024-01-01 10:00:00');
      db.prepare(
        'INSERT INTO lessons (id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?)'
      ).run('id-2', 'Newer Lesson', 'german', 'World', '2024-06-01 10:00:00');

      const lessons = listLessons(undefined, 'date');
      expect(lessons[0].title).toBe('Newer Lesson');
      expect(lessons[1].title).toBe('Older Lesson');
    });

    it('should sort by progress descending when requested', () => {
      // Create two lessons
      const lesson1 = importText('Hello world test words', 'german', 'Low Progress');
      const lesson2 = importText('Guten Tag', 'german', 'High Progress');

      // Mark all words in lesson2 as known (Level 4)
      updateWordStatus('Guten', 'german', 4);
      updateWordStatus('Tag', 'german', 4);

      const lessons = listLessons(undefined, 'progress');
      // High Progress lesson should be first (higher known percentage)
      expect(lessons[0].title).toBe('High Progress');
      expect(lessons[0].progress).toBeGreaterThan(lessons[1].progress);
    });

    it('should calculate progress as a 0-100 percentage of known words', () => {
      const lesson = importText('Hello world test', 'german', 'Progress Test');

      // Initially all words are Level 1, so progress = 0
      let lessons = listLessons();
      expect(lessons[0].progress).toBe(0);
      expect(lessons[0].knownWords).toBe(0);
      expect(lessons[0].totalWords).toBe(3); // Hello, world, test

      // Mark one word as Level 4
      updateWordStatus('Hello', 'german', 4);
      lessons = listLessons();
      expect(lessons[0].knownWords).toBe(1);
      // Progress is a 0-100 percentage, matching GET /api/stats/lessons/:id
      expect(lessons[0].progress).toBeCloseTo((1 / 3) * 100);
    });
  });

  describe('getLesson', () => {
    it('should return null for non-existent lesson', () => {
      const lesson = getLesson('non-existent-id');
      expect(lesson).toBeNull();
    });

    it('should return lesson by ID', () => {
      const created = importText('Hello world', 'german', 'My Lesson');
      const lesson = getLesson(created.id);

      expect(lesson).not.toBeNull();
      expect(lesson!.id).toBe(created.id);
      expect(lesson!.title).toBe('My Lesson');
      expect(lesson!.language).toBe('german');
      expect(lesson!.content).toBe('Hello world');
      expect(lesson!.importedAt).toBeDefined();
    });
  });

  describe('deleteLesson', () => {
    it('should return false when lesson does not exist', () => {
      const result = deleteLesson('non-existent-id');
      expect(result).toBe(false);
    });

    it('should delete lesson and its tokens', () => {
      const lesson = importText('Hello world', 'german', 'To Delete');
      const db = getDatabase();

      // Verify tokens exist
      const tokensBefore = db.prepare(
        'SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?'
      ).get(lesson.id) as { count: number };
      expect(tokensBefore.count).toBeGreaterThan(0);

      // Delete lesson
      const result = deleteLesson(lesson.id);
      expect(result).toBe(true);

      // Verify lesson is gone
      expect(getLesson(lesson.id)).toBeNull();

      // Verify tokens are gone (CASCADE)
      const tokensAfter = db.prepare(
        'SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?'
      ).get(lesson.id) as { count: number };
      expect(tokensAfter.count).toBe(0);
    });

    it('should preserve word statuses after deletion', () => {
      const lesson = importText('Hello world', 'german', 'To Delete');
      const db = getDatabase();

      // Update a word to Level 3
      updateWordStatus('Hello', 'german', 3);

      // Delete lesson
      deleteLesson(lesson.id);

      // Word status should still exist
      const word = db.prepare(
        'SELECT level FROM words WHERE text = ? AND language = ?'
      ).get('Hello', 'german') as { level: number } | undefined;
      expect(word).toBeDefined();
      expect(word!.level).toBe(3);
    });

    it('should preserve word definitions after deletion', () => {
      const lesson = importText('Hello world', 'german', 'To Delete');
      const db = getDatabase();
      const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

      // Add a definition
      db.prepare(
        'INSERT INTO word_definitions (word_text, language, definition, is_immersion, created_at) VALUES (?, ?, ?, 0, ?)'
      ).run('Hello', 'german', 'Hallo', now);

      // Delete lesson
      deleteLesson(lesson.id);

      // Definition should still exist
      const def = db.prepare(
        'SELECT definition FROM word_definitions WHERE word_text = ? AND language = ?'
      ).get('Hello', 'german') as { definition: string } | undefined;
      expect(def).toBeDefined();
      expect(def!.definition).toBe('Hallo');
    });
  });

  describe('getLessonWithTokens', () => {
    it('should return null for non-existent lesson', () => {
      const result = getLessonWithTokens('non-existent-id');
      expect(result).toBeNull();
    });

    it('should return lesson with its tokens', () => {
      const created = importText('Hello world test', 'german', 'Token Lesson');
      const result = getLessonWithTokens(created.id);

      expect(result).not.toBeNull();
      expect(result!.id).toBe(created.id);
      expect(result!.title).toBe('Token Lesson');
      expect(result!.language).toBe('german');
      expect(result!.content).toBe('Hello world test');
      expect(result!.tokens).toHaveLength(3);
      expect(result!.tokens[0].text).toBe('Hello');
      expect(result!.tokens[1].text).toBe('world');
      expect(result!.tokens[2].text).toBe('test');
    });

    it('should return tokens ordered by position', () => {
      const created = importText('one two three four', 'german', 'Order Test');
      const result = getLessonWithTokens(created.id);

      expect(result!.tokens).toHaveLength(4);
      for (let i = 1; i < result!.tokens.length; i++) {
        expect(result!.tokens[i].position).toBeGreaterThan(result!.tokens[i - 1].position);
      }
    });

    it('should include sentenceIndex in tokens', () => {
      const created = importText('Hello world. New sentence.', 'german', 'Sentence Test');
      const result = getLessonWithTokens(created.id);

      expect(result!.tokens.length).toBeGreaterThan(0);
      // Tokens should have sentenceIndex defined
      for (const token of result!.tokens) {
        expect(token.sentenceIndex).toBeDefined();
        expect(typeof token.sentenceIndex).toBe('number');
      }
    });
  });
});
