import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import {
  processReview,
  calculateNextReviewDate,
  getFlashcardQueue,
  getDueCards,
  getQueueSize,
} from './review-service';
import { updateWordStatus } from './vocabulary-service';
import { REVIEW_INTERVALS, WordLevel } from '../types';
import path from 'path';
import fs from 'fs';
import os from 'os';
import request from 'supertest';
import app from '../server';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-review-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Review Service - processReview', () => {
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

  describe('Two consecutive "remembered" → level +1', () => {
    it('should increase level from 2 to 3 after two consecutive remembered', () => {
      updateWordStatus('lernen', 'german', 2);
      processReview('lernen', 'german', 'remembered');
      processReview('lernen', 'german', 'remembered');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('lernen', 'german') as { level: number };
      expect(word.level).toBe(3);
    });

    it('should increase level from 1 to 2 after two consecutive remembered', () => {
      updateWordStatus('neu', 'german', 1);
      processReview('neu', 'german', 'remembered');
      processReview('neu', 'german', 'remembered');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('neu', 'german') as { level: number };
      expect(word.level).toBe(2);
    });

    it('should increase level from 3 to 4 after two consecutive remembered', () => {
      updateWordStatus('gut', 'german', 3);
      processReview('gut', 'german', 'remembered');
      processReview('gut', 'german', 'remembered');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('gut', 'german') as { level: number };
      expect(word.level).toBe(4);
    });

    it('syncs fluency_stage across review promotions/demotions and clears seed_priority at level >= 4', () => {
      const db = getDatabase();
      updateWordStatus('stufen', 'german', 2);
      db.prepare("UPDATE words SET seed_priority = 1.0 WHERE text = 'stufen' AND language = 'german'").run();

      // 2 -> 3 (fluent)
      processReview('stufen', 'german', 'remembered');
      processReview('stufen', 'german', 'remembered');
      let row = db.prepare("SELECT level, fluency_stage, seed_priority FROM words WHERE text = 'stufen'").get() as any;
      expect(row).toEqual({ level: 3, fluency_stage: 'fluent', seed_priority: 1 });

      // 3 -> 4 (active + seed_priority = 0)
      processReview('stufen', 'german', 'remembered');
      processReview('stufen', 'german', 'remembered');
      row = db.prepare("SELECT level, fluency_stage, seed_priority FROM words WHERE text = 'stufen'").get() as any;
      expect(row).toEqual({ level: 4, fluency_stage: 'active', seed_priority: 0 });

      // 4 -> 3 -> 2 (demotion syncs fluency_stage back to fluent / recognizable)
      processReview('stufen', 'german', 'forgotten');
      processReview('stufen', 'german', 'forgotten');
      row = db.prepare("SELECT level, fluency_stage FROM words WHERE text = 'stufen'").get() as any;
      expect(row).toEqual({ level: 3, fluency_stage: 'fluent' });

      processReview('stufen', 'german', 'forgotten');
      processReview('stufen', 'german', 'forgotten');
      row = db.prepare("SELECT level, fluency_stage FROM words WHERE text = 'stufen'").get() as any;
      expect(row).toEqual({ level: 2, fluency_stage: 'recognizable' });
    });
  });

  describe('Two consecutive forgotten answers keep active cards in the learning range', () => {
    it('should decrease level from 3 to 2 after two consecutive forgotten', () => {
      updateWordStatus('schwer', 'german', 3);
      processReview('schwer', 'german', 'forgotten');
      processReview('schwer', 'german', 'forgotten');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('schwer', 'german') as { level: number };
      expect(word.level).toBe(2);
    });

    it('keeps a repeatedly forgotten learning word scheduled after reopening the database', () => {
      updateWordStatus('vergessen', 'german', 2);
      processReview('vergessen', 'german', 'forgotten');
      processReview('vergessen', 'german', 'forgotten');

      updateWordStatus('new', 'german', 1);
      closeDatabase();
      const db = getDatabase(dbPath);
      expect(getFlashcardQueue('german').map(card => card.word)).toEqual(['vergessen']);
      expect(getQueueSize('german')).toBe(0);
      db.prepare("UPDATE review_records SET next_review_date = '2000-01-01' WHERE word_text = 'vergessen'").run();
      expect(getDueCards('german').map(card => [card.word, card.level])).toEqual([['vergessen', 2]]);
    });

    it('counts a retried submission for the same due card only once', () => {
      updateWordStatus('noch', 'german', 2);
      const db = getDatabase();
      db.prepare("UPDATE review_records SET next_review_date = '2000-01-01' WHERE word_text = 'noch'").run();
      const [card] = getDueCards('german');
      processReview('noch', 'german', 'remembered', undefined, card.nextReviewDate);
      processReview('noch', 'german', 'remembered', undefined, card.nextReviewDate);
      expect(getFlashcardQueue('german')[0].level).toBe(2);
      expect(db.prepare("SELECT consecutive_correct FROM review_records WHERE word_text = 'noch'").get())
        .toEqual({ consecutive_correct: 1 });
      closeDatabase();
      getDatabase(dbPath);
      expect(processReview('noch', 'german', 'remembered', undefined, card.nextReviewDate)).toBe('duplicate');
      expect(processReview('noch', 'german', 'forgotten', undefined, card.nextReviewDate)).toBe('stale');
      expect(processReview('noch', 'german', 'remembered', undefined, 'not-the-card-date')).toBe('stale');
    });

    it('should decrease level from 4 to 3 after two consecutive forgotten', () => {
      updateWordStatus('vergessen2', 'german', 4);
      processReview('vergessen2', 'german', 'forgotten');
      processReview('vergessen2', 'german', 'forgotten');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('vergessen2', 'german') as { level: number };
      expect(word.level).toBe(3);
    });
  });

  describe('Level 1 with 2× forgotten → stays at Level 1 (floor)', () => {
    it('should stay at Level 1 when already at floor and two consecutive forgotten', () => {
      updateWordStatus('hard', 'german', 1);
      processReview('hard', 'german', 'forgotten');
      processReview('hard', 'german', 'forgotten');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('hard', 'german') as { level: number };
      expect(word.level).toBe(1);
    });
  });

  describe('Mixed results → level unchanged', () => {
    it('should not change level when forgotten then remembered', () => {
      updateWordStatus('混合', 'japanese', 2);
      processReview('混合', 'japanese', 'forgotten');
      processReview('混合', 'japanese', 'remembered');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('混合', 'japanese') as { level: number };
      expect(word.level).toBe(2);
    });

    it('should not change level when remembered then forgotten', () => {
      updateWordStatus('迷う', 'japanese', 3);
      processReview('迷う', 'japanese', 'remembered');
      processReview('迷う', 'japanese', 'forgotten');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('迷う', 'japanese') as { level: number };
      expect(word.level).toBe(3);
    });
  });

  describe('Level 4 with 2× remembered → stays at Level 4, removed from queue', () => {
    it('should stay at Level 4 and set next_review_date to NULL when already at max level', () => {
      updateWordStatus('master', 'german', 4);
      processReview('master', 'german', 'remembered');
      processReview('master', 'german', 'remembered');

      const db = getDatabase();
      const word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('master', 'german') as { level: number };
      expect(word.level).toBe(4);

      const record = db.prepare('SELECT next_review_date FROM review_records WHERE word_text = ? AND language = ?').get('master', 'german') as { next_review_date: string | null };
      expect(record.next_review_date).toBeNull();
    });
  });

  describe('Consecutive counters reset after level change', () => {
    it('should reset consecutive_correct to 0 after level increase', () => {
      updateWordStatus('reset1', 'german', 2);
      processReview('reset1', 'german', 'remembered');
      processReview('reset1', 'german', 'remembered');
      // Level is now 3, counters should be reset

      const db = getDatabase();
      const record = db.prepare('SELECT consecutive_correct, consecutive_wrong FROM review_records WHERE word_text = ? AND language = ?').get('reset1', 'german') as { consecutive_correct: number; consecutive_wrong: number };
      expect(record.consecutive_correct).toBe(0);
      expect(record.consecutive_wrong).toBe(0);
    });

    it('should reset consecutive_wrong to 0 after level decrease', () => {
      updateWordStatus('reset2', 'german', 3);
      processReview('reset2', 'german', 'forgotten');
      processReview('reset2', 'german', 'forgotten');
      // Level is now 2, counters should be reset

      const db = getDatabase();
      const record = db.prepare('SELECT consecutive_correct, consecutive_wrong FROM review_records WHERE word_text = ? AND language = ?').get('reset2', 'german') as { consecutive_correct: number; consecutive_wrong: number };
      expect(record.consecutive_correct).toBe(0);
      expect(record.consecutive_wrong).toBe(0);
    });

    it('should allow level increase again after counters are reset', () => {
      updateWordStatus('multi', 'german', 1);
      // First pair: 2× remembered → level 1→2
      processReview('multi', 'german', 'remembered');
      processReview('multi', 'german', 'remembered');

      const db = getDatabase();
      let word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('multi', 'german') as { level: number };
      expect(word.level).toBe(2);

      // Second pair: 2× remembered → level 2→3
      processReview('multi', 'german', 'remembered');
      processReview('multi', 'german', 'remembered');

      word = db.prepare('SELECT level FROM words WHERE text = ? AND language = ?').get('multi', 'german') as { level: number };
      expect(word.level).toBe(3);
    });
  });

  describe('next_review_date is updated correctly after review', () => {
    it('should set next_review_date based on current level after first review', () => {
      updateWordStatus('next1', 'german', 2);
      processReview('next1', 'german', 'remembered');

      const db = getDatabase();
      const record = db.prepare('SELECT next_review_date FROM review_records WHERE word_text = ? AND language = ?').get('next1', 'german') as { next_review_date: string };
      expect(record.next_review_date).toBeDefined();
      expect(record.next_review_date).not.toBeNull();
    });

    it('should update next_review_date based on new level after level change', () => {
      updateWordStatus('next2', 'german', 2);
      processReview('next2', 'german', 'remembered');
      processReview('next2', 'german', 'remembered');
      // Level is now 3, next_review_date should be based on level 3 (7 days)

      const db = getDatabase();
      const record = db.prepare('SELECT next_review_date FROM review_records WHERE word_text = ? AND language = ?').get('next2', 'german') as { next_review_date: string };
      expect(record.next_review_date).toBeDefined();

      // Verify the interval matches level 3 (7 days)
      const now = new Date();
      const nextDate = new Date(record.next_review_date);
      const diffDays = Math.round((nextDate.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
      // Should be approximately 7 days (allow 1 day tolerance for timing)
      expect(diffDays).toBeGreaterThanOrEqual(6);
      expect(diffDays).toBeLessThanOrEqual(7);
    });

    it('should update last_reviewed_at timestamp', () => {
      updateWordStatus('next3', 'german', 2);
      processReview('next3', 'german', 'remembered');

      const db = getDatabase();
      const record = db.prepare('SELECT last_reviewed_at FROM review_records WHERE word_text = ? AND language = ?').get('next3', 'german') as { last_reviewed_at: string };
      expect(record.last_reviewed_at).toBeDefined();
      expect(record.last_reviewed_at).not.toBeNull();
    });
  });

  describe('calculateNextReviewDate', () => {
    it('should calculate correct interval for Level 1 (1 day)', () => {
      const baseDate = new Date('2024-01-01T00:00:00Z');
      const result = calculateNextReviewDate(1, baseDate);
      expect(result).toBe('2024-01-02 00:00:00');
    });

    it('should calculate correct interval for Level 2 (3 days)', () => {
      const baseDate = new Date('2024-01-01T00:00:00Z');
      const result = calculateNextReviewDate(2, baseDate);
      expect(result).toBe('2024-01-04 00:00:00');
    });

    it('should calculate correct interval for Level 3 (7 days)', () => {
      const baseDate = new Date('2024-01-01T00:00:00Z');
      const result = calculateNextReviewDate(3, baseDate);
      expect(result).toBe('2024-01-08 00:00:00');
    });

    it('should calculate correct interval for Level 4 (15 days)', () => {
      const baseDate = new Date('2024-01-01T00:00:00Z');
      const result = calculateNextReviewDate(4, baseDate);
      expect(result).toBe('2024-01-16 00:00:00');
    });
  });

  it('counts due review records by word owner, language and level, including duplicate reviews', () => {
    const db = getDatabase();
    db.exec(`
      INSERT INTO words (user_id, text, language, level) VALUES
        ('a', 'da', 'german', 2), ('b', 'da', 'german', 4), (NULL, 'da', 'german', 3),
        ('a', 'da', 'italian', 3), ('b', 'privat', 'german', 3), ('a', 'neu', 'german', 1),
        ('a', 'später', 'german', 2), ('a', 'offen', 'german', 3);
      INSERT INTO review_records (user_id, word_text, language, next_review_date) VALUES
        ('a', 'da', 'german', '2000-01-01'), ('a', 'da', 'german', '2000-01-02'),
        ('b', 'da', 'german', '2000-01-01'), (NULL, 'da', 'german', '2000-01-01'),
        ('a', 'da', 'italian', '2000-01-01'), ('b', 'privat', 'german', '2000-01-01'),
        ('a', 'privat', 'german', '2000-01-01'), ('a', 'neu', 'german', '2000-01-01'),
        ('a', 'später', 'german', '2099-01-01'), ('a', 'offen', 'german', NULL);
    `);
    for (const [user, language, expected] of [
      ['a', 'german', 2], ['b', 'german', 1], ['a', 'italian', 1], ['b', 'italian', 0],
      [undefined, 'german', 4], ['', 'german', 4],
    ] as const) {
      expect(getQueueSize(language, user)).toBe(expected);
      expect(getDueCards(language, user)).toHaveLength(expected);
    }
  });

  describe('getFlashcardQueue', () => {
    it('lets the learner find and restore a previously reviewed new word only by searching', async () => {
      const browser = request.agent(app);
      const account = await browser.post('/api/auth/register-first-admin')
        .send({ username: 'learner', password: 'password123' }).expect(201);
      const userId = account.body.user.id;
      updateWordStatus('alt', 'german', 2, userId);
      processReview('alt', 'german', 'forgotten', userId);
      updateWordStatus('alt', 'german', 1, userId);
      updateWordStatus('alter', 'german', 1, userId);

      const path = '/api/vocabulary/german';
      expect((await browser.get(path)).body.total).toBe(0);
      expect((await browser.get(path).query({ filter: 'review', search: 'alt' })).body.total).toBe(0);
      const found = (await browser.get(path).query({ search: 'alt' }).expect(200)).body;
      expect(found.total).toBe(1);
      expect(found.words.map((w: { text: string }) => w.text)).toEqual(['alt']);
      expect(getFlashcardQueue('german', userId)).toEqual([]);
      getDatabase().prepare('UPDATE review_records SET next_review_date = NULL WHERE word_text = ?').run('alt');
      await browser.put('/api/words/alt/status').send({ level: 2, language: 'german' }).expect(200);
      const restored = getFlashcardQueue('german', userId);
      expect(restored.map(c => c.word)).toEqual(['alt']);
      expect(restored[0].nextReviewDate).toMatch(/^\d{4}-/);

      getDatabase().prepare("UPDATE review_records SET next_review_date = '2000-01-01' WHERE user_id = ?").run(userId);
      const due = (await browser.get('/api/review/german').expect(200)).body;
      const grading = { result: 'remembered', language: 'german', dueAt: due[0].nextReviewDate };
      await browser.post('/api/review/alt/result').send(grading).expect(200);
      await browser.post('/api/review/alt/result').send(grading).expect(200);
      await browser.post('/api/review/alt/result').send({ ...grading, result: 'forgotten' }).expect(409);
      expect(getFlashcardQueue('german', userId)[0].level).toBe(2);
      expect((await browser.get('/api/review/german').expect(200)).body).toEqual([]);
    }, 30_000);

    it('should only include Level 2 and Level 3 words', () => {
      updateWordStatus('l1', 'german', 1);
      updateWordStatus('l2', 'german', 2);
      updateWordStatus('l3', 'german', 3);
      updateWordStatus('l4', 'german', 4);

      const queue = getFlashcardQueue('german');
      const words = queue.map(f => f.word);
      expect(words).toContain('l2');
      expect(words).toContain('l3');
      expect(words).not.toContain('l1');
      expect(words).not.toContain('l4');
    });

    it('should return empty array when no Level 2/3 words exist', () => {
      updateWordStatus('only1', 'japanese', 1);
      updateWordStatus('only4', 'japanese', 4);

      const queue = getFlashcardQueue('japanese');
      expect(queue).toHaveLength(0);
    });
  });
});
