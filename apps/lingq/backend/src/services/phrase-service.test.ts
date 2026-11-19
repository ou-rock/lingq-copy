import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import {
  createPhrase,
  getPhrasesByLesson,
  updatePhraseLevel,
  deletePhrase,
} from './phrase-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-phrase-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Phrase Service', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);

    // Insert a test lesson
    db.prepare(
      `INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)`
    ).run('lesson-1', 'Test Lesson', 'japanese', 'こんにちは世界です');

    // Insert tokens for the lesson
    const insertToken = db.prepare(
      `INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)`
    );
    insertToken.run('lesson-1', 'こんにちは', 0, 0);
    insertToken.run('lesson-1', '世界', 1, 0);
    insertToken.run('lesson-1', 'です', 2, 0);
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

  describe('createPhrase', () => {
    it('should create a phrase from consecutive tokens', () => {
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');

      expect(phrase.id).toBeDefined();
      expect(phrase.text).toBe('こんにちは世界');
      expect(phrase.language).toBe('japanese');
      expect(phrase.lessonId).toBe('lesson-1');
      expect(phrase.startPosition).toBe(0);
      expect(phrase.endPosition).toBe(1);
      expect(phrase.level).toBe(1);
    });

    it('should create a phrase from a single token', () => {
      const phrase = createPhrase('lesson-1', 1, 1, 'japanese');

      expect(phrase.text).toBe('世界');
      expect(phrase.startPosition).toBe(1);
      expect(phrase.endPosition).toBe(1);
    });

    it('should create a phrase from all tokens', () => {
      const phrase = createPhrase('lesson-1', 0, 2, 'japanese');

      expect(phrase.text).toBe('こんにちは世界です');
    });

    it('should throw when no tokens exist in range', () => {
      expect(() => createPhrase('lesson-1', 10, 20, 'japanese')).toThrow(
        /No tokens found/
      );
    });

    it('should generate a unique UUID for the phrase id', () => {
      const phrase1 = createPhrase('lesson-1', 0, 1, 'japanese');
      // Need to close and re-open to create a second phrase (singleton pattern)
      const phrase2 = createPhrase('lesson-1', 1, 2, 'japanese');

      expect(phrase1.id).not.toBe(phrase2.id);
      // UUID v4 format check
      expect(phrase1.id).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      );
    });

    it('should store phrase with independent level starting at Level 1', () => {
      const db = getDatabase(dbPath);

      // Insert a word with Level 4 (known)
      db.prepare(
        `INSERT INTO words (text, language, level) VALUES (?, ?, ?)`
      ).run('こんにちは', 'japanese', 4);

      // Create a phrase that includes this word — phrase level should be independent
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');
      expect(phrase.level).toBe(1);

      // Verify the word is still at its own level
      const word = db
        .prepare(`SELECT level FROM words WHERE text = ? AND language = ?`)
        .get('こんにちは', 'japanese') as { level: number };
      expect(word.level).toBe(4);
    });
  });

  describe('getPhrasesByLesson', () => {
    it('should return all phrases for a lesson', () => {
      createPhrase('lesson-1', 0, 1, 'japanese');
      createPhrase('lesson-1', 1, 2, 'japanese');

      const phrases = getPhrasesByLesson('lesson-1');

      expect(phrases).toHaveLength(2);
      expect(phrases[0].lessonId).toBe('lesson-1');
      expect(phrases[1].lessonId).toBe('lesson-1');
    });

    it('should return empty array when no phrases exist', () => {
      const phrases = getPhrasesByLesson('lesson-1');
      expect(phrases).toEqual([]);
    });

    it('should not return phrases from other lessons', () => {
      const db = getDatabase(dbPath);

      // Create another lesson with tokens
      db.prepare(
        `INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)`
      ).run('lesson-2', 'Another Lesson', 'japanese', 'テスト');
      db.prepare(
        `INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)`
      ).run('lesson-2', 'テスト', 0, 0);

      createPhrase('lesson-1', 0, 1, 'japanese');
      createPhrase('lesson-2', 0, 0, 'japanese');

      const phrasesLesson1 = getPhrasesByLesson('lesson-1');
      const phrasesLesson2 = getPhrasesByLesson('lesson-2');

      expect(phrasesLesson1).toHaveLength(1);
      expect(phrasesLesson1[0].text).toBe('こんにちは世界');

      expect(phrasesLesson2).toHaveLength(1);
      expect(phrasesLesson2[0].text).toBe('テスト');
    });
  });

  describe('updatePhraseLevel', () => {
    it('should update phrase mastery level', () => {
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');

      const updated = updatePhraseLevel(phrase.id, 3);

      expect(updated.id).toBe(phrase.id);
      expect(updated.level).toBe(3);
      expect(updated.text).toBe('こんにちは世界');
    });

    it('should allow setting level to any valid WordLevel', () => {
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');

      const l2 = updatePhraseLevel(phrase.id, 2);
      expect(l2.level).toBe(2);

      const l4 = updatePhraseLevel(phrase.id, 4);
      expect(l4.level).toBe(4);

      const l1 = updatePhraseLevel(phrase.id, 1);
      expect(l1.level).toBe(1);
    });

    it('should throw when phrase does not exist', () => {
      expect(() => updatePhraseLevel('non-existent-id', 2)).toThrow(
        /Phrase not found/
      );
    });
  });

  describe('deletePhrase', () => {
    it('should delete an existing phrase', () => {
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');

      deletePhrase(phrase.id);

      const phrases = getPhrasesByLesson('lesson-1');
      expect(phrases).toHaveLength(0);
    });

    it('should throw when phrase does not exist', () => {
      expect(() => deletePhrase('non-existent-id')).toThrow(
        /Phrase not found/
      );
    });

    it('should only delete the specified phrase', () => {
      const phrase1 = createPhrase('lesson-1', 0, 1, 'japanese');
      const phrase2 = createPhrase('lesson-1', 1, 2, 'japanese');

      deletePhrase(phrase1.id);

      const phrases = getPhrasesByLesson('lesson-1');
      expect(phrases).toHaveLength(1);
      expect(phrases[0].id).toBe(phrase2.id);
    });
  });

  describe('Phrase has independent level from individual word tokens', () => {
    it('phrase level is independent from word levels in vocabulary', () => {
      const db = getDatabase(dbPath);

      // Create words at various levels
      db.prepare(
        `INSERT INTO words (text, language, level) VALUES (?, ?, ?)`
      ).run('こんにちは', 'japanese', 3);
      db.prepare(
        `INSERT INTO words (text, language, level) VALUES (?, ?, ?)`
      ).run('世界', 'japanese', 4);

      // Create phrase from those tokens — should start at Level 1
      const phrase = createPhrase('lesson-1', 0, 1, 'japanese');
      expect(phrase.level).toBe(1);

      // Update phrase level — should not affect individual word levels
      updatePhraseLevel(phrase.id, 3);

      const word1 = db
        .prepare(`SELECT level FROM words WHERE text = ? AND language = ?`)
        .get('こんにちは', 'japanese') as { level: number };
      const word2 = db
        .prepare(`SELECT level FROM words WHERE text = ? AND language = ?`)
        .get('世界', 'japanese') as { level: number };

      expect(word1.level).toBe(3); // unchanged
      expect(word2.level).toBe(4); // unchanged
    });
  });
});
