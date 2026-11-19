import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase } from '../db/database';
import { addWritingCollectionItem, listWritingCollectionItems } from './writing-collection-service';
import { createWritingRecord, deleteWritingRecord, getWritingRecord, listWritingRecords } from './writing-record-service';
import { getWritingStatistics } from './writing-statistics-service';
import { checkAiRateLimit, recordAiUsage, reserveAiRateLimit, cancelAiRateLimitReservation, resetAiRateLimitsForTests } from './rate-limit-service';
import { locateSourceFragment, parseWritingFeedback } from './writing-feedback-service';

const feedback = { feedback: [{ dimension: 'DIM-COLLOCATION' as const, sourceFragment: 'mache eine Entscheidung', sourceStart: 4, sourceEnd: 27, suggestion: 'treffe eine Entscheidung', explanation: '这是固定搭配。' }] };

describe('writing persistence and safety invariants', () => {
  let directory: string;
  const userA = '11111111-1111-4111-8111-111111111111';
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-writing-'));
    const db = getDatabase(path.join(directory, 'test.db'));
    db.prepare(`INSERT INTO users (id, username, password_hash, role, status) VALUES (?, ?, ?, 'member', 'active')`).run(userA, 'writing-test-user', 'test-hash');
    resetAiRateLimitsForTests();
  });
  afterEach(() => { closeDatabase(); fs.rmSync(directory, { recursive: true, force: true }); });

  it('stores feedback, enforces ownership, cascades deletion, and calculates live statistics', () => {
    const record = createWritingRecord(userA, 'proposed', 'german', 'Ich mache eine Entscheidung.', feedback);
    expect(getWritingRecord(record.id, 'user-b')).toBeNull();
    expect(listWritingRecords(userA, 'german')).toHaveLength(1);
    const item = addWritingCollectionItem(userA, record.id, 'german', 'eine Entscheidung treffen', 'DIM-COLLOCATION');
    expect(listWritingCollectionItems('user-b', 'german')).toEqual([]);
    expect(item.expression).toContain('Entscheidung');
    expect(getWritingStatistics(userA, 'german').dimensionDistribution['DIM-COLLOCATION']).toBe(1);
    expect(deleteWritingRecord(record.id, userA)).toBe(true);
    expect(getDatabase().prepare('SELECT COUNT(*) AS n FROM writing_feedback_items').get()).toMatchObject({ n: 0 });
    expect(listWritingCollectionItems(userA, 'german')).toEqual([]);
  });

  it('rejects a collection language that does not match the owned source record', () => {
    const record = createWritingRecord(userA, 'proposed', 'german', 'Ich lerne heute.', feedback);
    expect(() => addWritingCollectionItem(userA, record.id, 'japanese', '自然な表現', 'DIM-COLLOCATION'))
      .toThrow('收藏语言必须与来源练习一致');
  });

  it('persists the daily AI quota after the SQLite connection is reopened', () => {
    const databasePath = path.join(directory, 'test.db');
    recordAiUsage(userA, 'writing-feedback');
    closeDatabase();
    const reopened = getDatabase(databasePath);
    expect(reopened.prepare(`SELECT request_count FROM daily_ai_quota WHERE user_id = ? AND endpoint_key = ?`)
      .get(userA, 'writing-feedback')).toMatchObject({ request_count: 1 });
  });

  it('PBT-02/PBT-03/PBT-07/PBT-08: strict JSON round-trips and normalized source locations are safe', () => {
    const text = fc.stringOf(fc.constantFrom('a', 'b', ' ', '你', '好', '。'), { minLength: 1, maxLength: 40 }).filter((value) => value.trim().length > 0);
    fc.assert(fc.property(text, (fragment) => {
      const raw = JSON.stringify({ feedback: [{ dimension: 'DIM-ORDER', sourceFragment: fragment, suggestion: '建议', explanation: '中文说明' }] });
      const parsed = parseWritingFeedback(raw);
      expect(parsed[0].sourceFragment).toBe(fragment.trim());
      expect(parseWritingFeedback('{"feedback":[]}')).toEqual([]);
      const draft = `前缀 ${fragment} 后缀`;
      const located = locateSourceFragment(draft, fragment);
      expect(located).not.toBeNull();
      expect(draft.slice(located!.start, located!.end)).toContain(fragment.trim());
    }), { seed: 20260807, numRuns: 100 });
  });

  it('reserves concurrent AI slots without charging failed attempts', () => {
    for (let index = 0; index < 8; index++) expect(reserveAiRateLimit(userA, 'writing-feedback').allowed).toBe(true);
    const blocked = reserveAiRateLimit(userA, 'writing-feedback');
    expect(blocked).toMatchObject({ allowed: false, retryAfterSeconds: 60 });
    cancelAiRateLimitReservation(userA, 'writing-feedback');
    expect(reserveAiRateLimit(userA, 'writing-feedback').allowed).toBe(true);
  });

  it('PBT-03/PBT-07/PBT-08: quota counters remain non-negative and reject after configured sequence', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 12 }), (count) => {
      resetAiRateLimitsForTests();
      getDatabase().prepare('DELETE FROM daily_ai_quota').run();
      for (let index = 0; index < count; index++) recordAiUsage(userA, 'writing-feedback', index * 61_000);
      const row = getDatabase().prepare('SELECT COALESCE(SUM(request_count), 0) AS n FROM daily_ai_quota').get() as { n: number };
      expect(row.n).toBe(count);
      expect(checkAiRateLimit(userA, 'writing-feedback').retryAfterSeconds).toBeGreaterThanOrEqual(0);
    }), { seed: 20260807, numRuns: 50 });
  });
});
