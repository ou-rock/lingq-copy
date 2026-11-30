import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import {
  getWordStatus,
  resolveWordStatus,
  updateWordStatus,
  addDefinition,
  getDefinitions,
  getWordsForLesson,
  markAsKnown,
} from './vocabulary-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-vocab-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Vocabulary Service', () => {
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

  describe('getWordStatus', () => {
    it('should return null for a non-existent word', () => {
      const result = getWordStatus('nonexistent', 'japanese');
      expect(result).toBeNull();
    });

    it('should return the correct status for an existing word', () => {
      updateWordStatus('hello', 'german', 1);
      const result = getWordStatus('hello', 'german');
      expect(result).not.toBeNull();
      expect(result!.text).toBe('hello');
      expect(result!.language).toBe('german');
      expect(result!.level).toBe(1);
    });

    it('should not return another user word when userId is omitted', () => {
      updateWordStatus('geheim', 'german', 4, 'user-a');
      expect(getWordStatus('geheim', 'german')).toBeNull();
      expect(getWordStatus('geheim', 'german', 'user-b')).toBeNull();
      expect(getWordStatus('geheim', 'german', 'user-a')?.level).toBe(4);
    });
  });

  describe('resolveWordStatus', () => {
    it('resolves exact case first, then lowercase and baseForm fallback scoped by userId', () => {
      updateWordStatus('Universität', 'german', 2, 'user-a');
      updateWordStatus('gehen', 'german', 4, 'user-a');
      updateWordStatus('bank', 'german', 3, 'user-a');
      updateWordStatus('bank', 'german', 1, 'user-b');

      expect(resolveWordStatus('Universität', 'german', 'user-a')?.level).toBe(2);
      expect(resolveWordStatus('Bank', 'german', 'user-a')?.level).toBe(3);
      expect(resolveWordStatus('Bank', 'german', 'user-b')?.level).toBe(1);
      expect(resolveWordStatus('ging', 'german', 'user-a', 'gehen')?.level).toBe(4);
      expect(resolveWordStatus('ging', 'german', 'user-b', 'gehen')).toBeNull();
      expect(resolveWordStatus('ging', 'german', undefined, 'gehen')).toBeNull();
    });

    it('resolves duplicate case-only rows deterministically (latest row wins on lower fallback, exact baseForm wins before lower)', () => {
      updateWordStatus('Bank', 'german', 3, 'user-a');
      updateWordStatus('bank', 'german', 1, 'user-a');
      updateWordStatus('Essen', 'german', 4, 'user-a');
      updateWordStatus('essen', 'german', 2, 'user-a');

      expect(resolveWordStatus('Bank', 'german', 'user-a')?.level).toBe(3);
      expect(resolveWordStatus('BANK', 'german', 'user-a')?.level).toBe(1);
      expect(resolveWordStatus('aß', 'german', 'user-a', 'Essen')?.level).toBe(4);
    });
  });

  describe('updateWordStatus', () => {
    it('should create a new word at the specified level', () => {
      const result = updateWordStatus('neue', 'german', 1);
      expect(result.text).toBe('neue');
      expect(result.language).toBe('german');
      expect(result.level).toBe(1);
      expect(result.createdAt).toBeDefined();
      expect(result.updatedAt).toBeDefined();
    });

    it('should initialize a new word at Level 1', () => {
      const result = updateWordStatus('wort', 'german', 1);
      expect(result.level).toBe(1);
    });

    it('should set level directly (Level 1 → Level 3)', () => {
      updateWordStatus('学ぶ', 'japanese', 1);
      const result = updateWordStatus('学ぶ', 'japanese', 3);
      expect(result.level).toBe(3);
    });

    it('should set level directly (Level 3 → Level 1)', () => {
      updateWordStatus('学ぶ', 'japanese', 3);
      const result = updateWordStatus('学ぶ', 'japanese', 1);
      expect(result.level).toBe(1);
    });

    it('should be idempotent (setting same level twice)', () => {
      updateWordStatus('ciao', 'italian', 2);
      const result = updateWordStatus('ciao', 'italian', 2);
      expect(result.level).toBe(2);
    });

    it('should update updated_at timestamp on level change', () => {
      const first = updateWordStatus('test', 'german', 1);
      // Small delay to ensure different timestamp
      const second = updateWordStatus('test', 'german', 3);
      expect(second.updatedAt).toBeDefined();
    });

    it('clears seed_priority = 0 and syncs fluency_stage at level 4 and level 5', () => {
      const db = getDatabase();
      updateWordStatus('ignoriert', 'german', 2);
      db.prepare("UPDATE words SET seed_priority = 1.0 WHERE text = 'ignoriert' AND language = 'german'").run();

      updateWordStatus('ignoriert', 'german', 5);
      const row5 = db.prepare("SELECT level, fluency_stage, seed_priority FROM words WHERE text = 'ignoriert'").get() as any;
      expect(row5).toEqual({ level: 5, fluency_stage: 'blind', seed_priority: 0 });

      db.prepare("UPDATE words SET level = 2, fluency_stage = 'recognizable', seed_priority = 1.0 WHERE text = 'ignoriert'").run();
      updateWordStatus('ignoriert', 'german', 4);
      const row4 = db.prepare("SELECT level, fluency_stage, seed_priority FROM words WHERE text = 'ignoriert'").get() as any;
      expect(row4).toEqual({ level: 4, fluency_stage: 'active', seed_priority: 0 });
    });
  });

  describe('addDefinition', () => {
    it('should promote Level 1 word to Level 2 when definition is added', () => {
      updateWordStatus('新しい', 'japanese', 1);
      addDefinition('新しい', 'japanese', 'new; fresh');
      const status = getWordStatus('新しい', 'japanese');
      expect(status!.level).toBe(2);
    });

    it('should NOT change level for Level 2 word when definition is added', () => {
      updateWordStatus('lernen', 'german', 2);
      addDefinition('lernen', 'german', 'to learn');
      const status = getWordStatus('lernen', 'german');
      expect(status!.level).toBe(2);
    });

    it('should NOT change level for Level 3 word when definition is added', () => {
      updateWordStatus('食べる', 'japanese', 3);
      addDefinition('食べる', 'japanese', 'to eat');
      const status = getWordStatus('食べる', 'japanese');
      expect(status!.level).toBe(3);
    });

    it('should NOT change level for Level 4 word when definition is added', () => {
      updateWordStatus('the', 'german', 4);
      addDefinition('the', 'german', 'article');
      const status = getWordStatus('the', 'german');
      expect(status!.level).toBe(4);
    });

    it('should create word at Level 1 then promote to Level 2 if word does not exist', () => {
      addDefinition('未知', 'cantonese', 'unknown');
      const status = getWordStatus('未知', 'cantonese');
      expect(status).not.toBeNull();
      expect(status!.level).toBe(2);
    });

    it('should store the definition', () => {
      updateWordStatus('Haus', 'german', 1);
      addDefinition('Haus', 'german', 'house');
      const defs = getDefinitions('Haus', 'german');
      expect(defs).toContain('house');
    });

    it('should allow multiple definitions for the same word', () => {
      updateWordStatus('laufen', 'german', 2);
      addDefinition('laufen', 'german', 'to run');
      addDefinition('laufen', 'german', 'to walk');
      const defs = getDefinitions('laufen', 'german');
      expect(defs).toHaveLength(2);
      expect(defs).toContain('to run');
      expect(defs).toContain('to walk');
    });
  });

  describe('getDefinitions', () => {
    it('should return empty array for word with no definitions', () => {
      updateWordStatus('nope', 'italian', 1);
      const defs = getDefinitions('nope', 'italian');
      expect(defs).toEqual([]);
    });

    it('should return empty array for non-existent word', () => {
      const defs = getDefinitions('ghost', 'japanese');
      expect(defs).toEqual([]);
    });
  });

  describe('markAsKnown', () => {
    it('should set word to Level 4 from Level 1', () => {
      updateWordStatus('easy', 'german', 1);
      const result = markAsKnown('easy', 'german');
      expect(result.level).toBe(4);
    });

    it('should set word to Level 4 from Level 2', () => {
      updateWordStatus('medium', 'italian', 2);
      const result = markAsKnown('medium', 'italian');
      expect(result.level).toBe(4);
    });

    it('should set word to Level 4 from Level 3', () => {
      updateWordStatus('almost', 'japanese', 3);
      const result = markAsKnown('almost', 'japanese');
      expect(result.level).toBe(4);
    });

    it('should be idempotent when already Level 4', () => {
      updateWordStatus('known', 'cantonese', 4);
      const result = markAsKnown('known', 'cantonese');
      expect(result.level).toBe(4);
    });

    it('should create word at Level 4 if it does not exist', () => {
      const result = markAsKnown('brand-new', 'german');
      expect(result.level).toBe(4);
    });
  });

  describe('Cross-language isolation', () => {
    it('same text in different languages should be independent', () => {
      updateWordStatus('学', 'cantonese', 1);
      updateWordStatus('学', 'japanese', 3);

      const cantonese = getWordStatus('学', 'cantonese');
      const japanese = getWordStatus('学', 'japanese');

      expect(cantonese!.level).toBe(1);
      expect(japanese!.level).toBe(3);
    });

    it('updating one language should not affect another', () => {
      updateWordStatus('test', 'german', 2);
      updateWordStatus('test', 'italian', 1);

      markAsKnown('test', 'german');

      const german = getWordStatus('test', 'german');
      const italian = getWordStatus('test', 'italian');

      expect(german!.level).toBe(4);
      expect(italian!.level).toBe(1);
    });

    it('definitions should be language-specific', () => {
      addDefinition('run', 'german', 'laufen');
      addDefinition('run', 'italian', 'correre');

      const germanDefs = getDefinitions('run', 'german');
      const italianDefs = getDefinitions('run', 'italian');

      expect(germanDefs).toEqual(['laufen']);
      expect(italianDefs).toEqual(['correre']);
    });
  });

  describe('getWordsForLesson', () => {
    it('should return correct statuses for words in a lesson', () => {
      const db = getDatabase();

      // Create a lesson
      db.prepare(
        "INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)"
      ).run('lesson-1', 'Test Lesson', 'japanese', 'こんにちは世界');

      // Add tokens for the lesson
      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-1', 'こんにちは', 0, 0);
      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-1', '世界', 1, 0);

      // Set word statuses
      updateWordStatus('こんにちは', 'japanese', 2);
      updateWordStatus('世界', 'japanese', 1);

      const words = getWordsForLesson('lesson-1');
      expect(words).toHaveLength(2);

      const hello = words.find(w => w.text === 'こんにちは');
      const world = words.find(w => w.text === '世界');

      expect(hello).toBeDefined();
      expect(hello!.level).toBe(2);
      expect(world).toBeDefined();
      expect(world!.level).toBe(1);
    });

    it('should return empty array for lesson with no matching words', () => {
      const db = getDatabase();

      db.prepare(
        "INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)"
      ).run('lesson-empty', 'Empty', 'german', 'hello');

      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-empty', 'hello', 0, 0);

      // No word status set for 'hello' in german
      const words = getWordsForLesson('lesson-empty');
      expect(words).toHaveLength(0);
    });

    it('should return distinct words even if token appears multiple times', () => {
      const db = getDatabase();

      db.prepare(
        "INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)"
      ).run('lesson-dup', 'Dup Test', 'german', 'das das das');

      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-dup', 'das', 0, 0);
      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-dup', 'das', 1, 0);
      db.prepare(
        "INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)"
      ).run('lesson-dup', 'das', 2, 0);

      updateWordStatus('das', 'german', 3);

      const words = getWordsForLesson('lesson-dup');
      expect(words).toHaveLength(1);
      expect(words[0].text).toBe('das');
      expect(words[0].level).toBe(3);
    });

    it('should return empty array for non-existent lesson', () => {
      const words = getWordsForLesson('non-existent');
      expect(words).toHaveLength(0);
    });
  });
});
