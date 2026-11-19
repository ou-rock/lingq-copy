import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import { getKnownWordsCount, getLessonProgress, getVocabularyDistribution } from './statistics-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

/**
 * Statistics Service Tests
 * Validates: Requirements 5.1, 5.2, 5.3, 5.4
 */

let dbPath: string;

beforeEach(() => {
  // Use a unique temp database for each test
  dbPath = path.join(os.tmpdir(), `test-stats-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
  getDatabase(dbPath);
});

afterEach(() => {
  closeDatabase();
  if (fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
  }
});

describe('getKnownWordsCount', () => {
  it('returns 0 when no words exist for the language', () => {
    const count = getKnownWordsCount('cantonese');
    expect(count).toBe(0);
  });

  it('returns 0 when words exist but none are Level 4', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('hello', 'german', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('world', 'german', 2);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('foo', 'german', 3);

    const count = getKnownWordsCount('german');
    expect(count).toBe(0);
  });

  it('counts only Level 4 words for the specified language', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('hund', 'german', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('katze', 'german', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('haus', 'german', 3);
    // Different language - should not be counted
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('ciao', 'italian', 4);

    const count = getKnownWordsCount('german');
    expect(count).toBe(2);
  });
});

describe('getLessonProgress', () => {
  it('returns 0 progress for non-existent lesson', () => {
    const progress = getLessonProgress('non-existent');
    expect(progress.totalWords).toBe(0);
    expect(progress.knownWords).toBe(0);
    expect(progress.progress).toBe(0);
  });

  it('returns 0 progress for a lesson with no tokens', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)').run(
      'lesson-1', 'Test Lesson', 'german', 'some content'
    );

    const progress = getLessonProgress('lesson-1');
    expect(progress.lessonId).toBe('lesson-1');
    expect(progress.title).toBe('Test Lesson');
    expect(progress.language).toBe('german');
    expect(progress.totalWords).toBe(0);
    expect(progress.knownWords).toBe(0);
    expect(progress.progress).toBe(0);
  });

  it('calculates correct progress when some words are known', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)').run(
      'lesson-1', 'German Lesson', 'german', 'Hund Katze Haus Baum'
    );
    // Insert 4 unique tokens
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'hund', 0, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'katze', 1, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'haus', 2, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'baum', 3, 0);

    // Mark 2 words as known (Level 4)
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('hund', 'german', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('katze', 'german', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('haus', 'german', 2);

    const progress = getLessonProgress('lesson-1');
    expect(progress.totalWords).toBe(4);
    expect(progress.knownWords).toBe(2);
    expect(progress.progress).toBe(50);
  });

  it('handles duplicate tokens correctly (counts unique words)', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)').run(
      'lesson-1', 'Repeat Lesson', 'german', 'hund hund katze'
    );
    // Insert duplicate tokens
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'hund', 0, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'hund', 1, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'katze', 2, 0);

    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('hund', 'german', 4);

    const progress = getLessonProgress('lesson-1');
    // 2 unique words: hund, katze
    expect(progress.totalWords).toBe(2);
    expect(progress.knownWords).toBe(1);
    expect(progress.progress).toBe(50);
  });

  it('returns 100% progress when all words are known', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO lessons (id, title, language, content) VALUES (?, ?, ?, ?)').run(
      'lesson-1', 'All Known', 'italian', 'ciao mondo'
    );
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'ciao', 0, 0);
    db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)').run('lesson-1', 'mondo', 1, 0);

    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('ciao', 'italian', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('mondo', 'italian', 4);

    const progress = getLessonProgress('lesson-1');
    expect(progress.totalWords).toBe(2);
    expect(progress.knownWords).toBe(2);
    expect(progress.progress).toBe(100);
  });
});

describe('getVocabularyDistribution', () => {
  it('returns all zeros when no words exist for the language', () => {
    const dist = getVocabularyDistribution('japanese');
    expect(dist.level1).toBe(0);
    expect(dist.level2).toBe(0);
    expect(dist.level3).toBe(0);
    expect(dist.level4).toBe(0);
    expect(dist.total).toBe(0);
  });

  it('correctly counts words at each level', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('a', 'cantonese', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('b', 'cantonese', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('c', 'cantonese', 2);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('d', 'cantonese', 3);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('e', 'cantonese', 3);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('f', 'cantonese', 3);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('g', 'cantonese', 4);

    const dist = getVocabularyDistribution('cantonese');
    expect(dist.level1).toBe(2);
    expect(dist.level2).toBe(1);
    expect(dist.level3).toBe(3);
    expect(dist.level4).toBe(1);
    expect(dist.total).toBe(7);
  });

  it('distribution total equals sum of all levels', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('x', 'german', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('y', 'german', 4);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('z', 'german', 2);

    const dist = getVocabularyDistribution('german');
    expect(dist.total).toBe(dist.level1 + dist.level2 + dist.level3 + dist.level4);
    expect(dist.total).toBe(3);
  });

  it('only counts words for the specified language', () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('a', 'german', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('b', 'italian', 1);
    db.prepare('INSERT INTO words (text, language, level) VALUES (?, ?, ?)').run('c', 'german', 2);

    const dist = getVocabularyDistribution('german');
    expect(dist.level1).toBe(1);
    expect(dist.level2).toBe(1);
    expect(dist.total).toBe(2);
  });
});
