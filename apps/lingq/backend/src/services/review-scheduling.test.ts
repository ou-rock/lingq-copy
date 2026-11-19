import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import { getDueCards, getQueueSize } from './review-service';
import { updateWordStatus, addDefinition } from './vocabulary-service';
import { createPhrase } from './phrase-service';
import { importText } from './import-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

/**
 * Regression tests for defects found during the browser-based functional audit.
 * Each of these passed unit-level checks before but failed end to end, because
 * the fault sat in the seam between two correct halves.
 */

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-sched-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Review scheduling is wired into vocabulary promotion', () => {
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

  it('creates a review record when a word is set to level 2', () => {
    updateWordStatus('lernen', 'german', 2);

    const db = getDatabase();
    const record = db
      .prepare('SELECT next_review_date FROM review_records WHERE word_text = ? AND language = ?')
      .get('lernen', 'german') as { next_review_date: string | null } | undefined;

    expect(record).toBeDefined();
    expect(record!.next_review_date).not.toBeNull();
  });

  it('creates a review record when a definition promotes a word to level 2', () => {
    addDefinition('Haus', 'german', 'house');

    const db = getDatabase();
    const record = db
      .prepare('SELECT next_review_date FROM review_records WHERE word_text = ? AND language = ?')
      .get('Haus', 'german') as { next_review_date: string | null } | undefined;

    expect(record).toBeDefined();
    expect(record!.next_review_date).not.toBeNull();
  });

  it('does not schedule words outside the flashcard range', () => {
    updateWordStatus('bekannt', 'german', 4);

    const db = getDatabase();
    const record = db
      .prepare('SELECT id FROM review_records WHERE word_text = ? AND language = ?')
      .get('bekannt', 'german');

    expect(record).toBeUndefined();
  });

  it('surfaces a scheduled word once its review date has passed', () => {
    updateWordStatus('warten', 'german', 2);

    // Pull the due date into the past to simulate the interval elapsing.
    const db = getDatabase();
    db.prepare(
      "UPDATE review_records SET next_review_date = datetime('now', '-1 day') WHERE word_text = ?"
    ).run('warten');

    expect(getQueueSize('german')).toBe(1);
    expect(getDueCards('german').map((c) => c.word)).toContain('warten');
  });
});

describe('Phrase storage rejects duplicate spans', () => {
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

  it('returns the existing phrase instead of inserting a second row', () => {
    const lesson = importText('Guten Morgen Herr Schneider', 'german', 'Phrase Test');

    const first = createPhrase(lesson.id, 0, 1, 'german');
    const second = createPhrase(lesson.id, 0, 1, 'german');

    expect(second.id).toBe(first.id);

    const db = getDatabase();
    const count = db
      .prepare('SELECT COUNT(*) AS n FROM phrases WHERE lesson_id = ?')
      .get(lesson.id) as { n: number };

    expect(count.n).toBe(1);
  });
});
