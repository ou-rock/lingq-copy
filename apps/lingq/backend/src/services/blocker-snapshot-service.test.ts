import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext } from '../middleware/auth';
import { createSession, createUser } from './auth-service';
import { importText } from './import-service';
import { addDefinition, updateWordStatus } from './vocabulary-service';
import { commitLessonClosure } from './closure-service';
import closureRouter from '../routes/closure';

const {
  mockJudgeComprehension,
  mockJudgeArticleImpact,
  mockInCooldown,
  mockKeyPresent,
} = vi.hoisted(() => ({
  mockJudgeComprehension: vi.fn(),
  mockJudgeArticleImpact: vi.fn(),
  mockInCooldown: vi.fn(() => false),
  mockKeyPresent: vi.fn(() => true),
}));

vi.mock('../course/comprehension', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../course/comprehension')>();
  return {
    ...actual,
    judgeComprehension: mockJudgeComprehension,
    judgeArticleImpact: mockJudgeArticleImpact,
    inCooldown: mockInCooldown,
  };
});

vi.mock('../course/typesafe', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../course/typesafe')>();
  return {
    ...actual,
    keyPresent: mockKeyPresent,
  };
});

import {
  CURRENT_ALGO_VERSION,
  CURRENT_RULE_VERSION,
  applyCalibration,
  computeDeltaRequirement,
  computeEffectiveBias,
  drainBlockerQueue,
  getLessonBlockers,
  getOrInitVocabState,
  getUnifiedFocusBlockers,
  onLessonClosed,
  onWordStateChanged,
  processNextBlockerJob,
  requestManualBlockerRecompute,
  resolveSuppressionLevel,
  resolveWordLevelFromMaps,
  hasPendingBlockerJobs,
  resumePendingBlockerJobs,
} from './blocker-snapshot-service';

describe('resolveSuppressionLevel (blocker suppression path)', () => {
  const exact = new Map([['gehen', 4]]);
  const lower = new Map([['gehen', 4]]);

  it('does not suppress capitalized Gehen when only lowercase gehen is known', () => {
    expect(resolveSuppressionLevel(exact, lower, 'Gehen')).toBe(0);
  });

  it('matches exact word', () => {
    expect(resolveSuppressionLevel(exact, lower, 'gehen')).toBe(4);
  });

  it('still uses case-insensitive fallback for baseForm', () => {
    expect(resolveSuppressionLevel(exact, lower, 'ging', 'Gehen')).toBe(4);
  });
});

describe('resolveWordLevelFromMaps (evaluation path)', () => {
  const exact = new Map([['bank', 1]]);
  const lower = new Map([['bank', 1]]);

  it('falls back case-insensitively so BANK matches bank', () => {
    expect(resolveWordLevelFromMaps(exact, lower, 'BANK')).toBe(1);
  });
});

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api', closureRouter);
  return app;
}

describe('Blocker Snapshot Service & Queue', () => {
  let tmpDir: string;
  let user: { id: string; cookie: string };
  let prevCalibrationPath: string | undefined;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-blocker-snap-'));
    prevCalibrationPath = process.env.CALIBRATION_PATH;
    process.env.CALIBRATION_PATH = path.join(tmpDir, 'calibration.jsonl');
    delete process.env.BLOCKER_DELTA_RATIO;
    delete process.env.BLOCKER_DELTA_MIN_WORDS;
    delete process.env.BLOCKER_DELTA_MAX_WORDS;
    delete process.env.BLOCKER_FALLBACK_CLOSURES;
    delete process.env.BLOCKER_FALLBACK_MASTERED;

    getDatabase(path.join(tmpDir, 'test.db'));
    const u = createUser('snap_user', 'password123', 'member');
    user = { id: u.id, cookie: `lingq_session=${createSession(u.id)}` };

    mockInCooldown.mockReturnValue(false);
    mockKeyPresent.mockReturnValue(true);
    mockJudgeComprehension.mockReset();
    mockJudgeArticleImpact.mockReset();

    mockJudgeComprehension.mockImplementation(async (input) => {
      const verdicts: Record<string, any> = {};
      for (const item of input.items) {
        const isHigh = item.surface === 'Haus' || item.surface === 'Buch';
        verdicts[item.key] = {
          understands: isHigh ? 0.85 : 0.3,
          vocabCoverage: isHigh ? 0.85 : 0.3,
          effort: isHigh ? 'light' : 'intensive',
          effortConfidence: 0.9,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-test',
        };
      }
      return {
        available: true,
        error: null,
        verdicts,
        knownTruncated: false,
        knownSent: 0,
        knownRelevant: 0,
        model: 'jev-test',
      };
    });

    mockJudgeArticleImpact.mockImplementation(async (input) => {
      const verdicts: Record<string, any> = {};
      for (const item of input.items) {
        const isBlocker = item.surface === 'Garten' || item.surface === 'Schlüssel';
        verdicts[item.key] = {
          impact: isBlocker ? 0.85 : 0.25,
          source: 'jev',
        };
      }
      return { available: true, verdicts };
    });
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (prevCalibrationPath === undefined) delete process.env.CALIBRATION_PATH;
    else process.env.CALIBRATION_PATH = prevCalibrationPath;
  });

  it('returns immediate heuristic fallback on cold start, computes via worker, and serves frozen cache on subsequent reads', async () => {
    const lesson = importText(
      'Der Garten hat einen Schlüssel. Das Haus und das Buch sind alt.',
      'german',
      'Garten und Schlüssel',
      user.id,
    );

    const cold = getLessonBlockers(lesson.id, user.id);
    expect(cold.status).toBe('heuristic_fallback');
    expect(cold.source).toBe('heuristic');
    expect(cold.recomputing).toBe(true);
    expect(cold.computedAt).toBeNull();
    expect(mockJudgeComprehension).not.toHaveBeenCalled();

    const jobRes = await processNextBlockerJob();
    expect(jobRes.processed).toBe(true);
    expect(jobRes.status).toBe('done');
    expect(mockJudgeComprehension).toHaveBeenCalled();
    expect(mockJudgeArticleImpact).toHaveBeenCalled();

    const callsAfterCompute = mockJudgeComprehension.mock.calls.length;
    const warm = getLessonBlockers(lesson.id, user.id);
    expect(warm.status).toBe('ready');
    expect(warm.source).toBe('jev');
    expect(warm.recomputing).toBe(false);
    expect(warm.computedAt).toBeTruthy();
    expect(warm.blockers.map((b) => b.word).sort()).toEqual(['Garten', 'Schlüssel']);
    expect(mockJudgeComprehension.mock.calls.length).toBe(callsAfterCompute);
  });

  it('resumePendingBlockerJobs reports pending jobs and is a safe no-op under vitest', () => {
    const db = getDatabase();
    expect(hasPendingBlockerJobs(db)).toBe(false);
    expect(resumePendingBlockerJobs(db)).toBe(false);
    importText('Der Garten hat einen Schlüssel.', 'german', 'Garten', user.id);
    getLessonBlockers(db.prepare('SELECT id FROM lessons LIMIT 1').pluck().get() as string, user.id);
    expect(hasPendingBlockerJobs(db)).toBe(true);
    expect(resumePendingBlockerJobs(db)).toBe(true);
  });

  it('applies Layer-1 suppression for L4/L5 while keeping L2/L3 frozen without recompute', async () => {
    const lesson = importText(
      'Der Garten hat einen Schlüssel. Das Haus ist groß.',
      'german',
      'Garten und Schlüssel',
      user.id,
    );
    getLessonBlockers(lesson.id, user.id);
    await drainBlockerQueue();
    const callsBefore = mockJudgeComprehension.mock.calls.length;

    // L2/L3 keeps word frozen in blockers
    updateWordStatus('Garten', 'german', 2, user.id, lesson.id);
    let snap = getLessonBlockers(lesson.id, user.id);
    expect(snap.blockers.map((b) => b.word)).toContain('Garten');
    expect(snap.recomputing).toBe(false);

    // L4 suppresses word immediately on read without triggering recompute
    updateWordStatus('Garten', 'german', 4, user.id, lesson.id);
    snap = getLessonBlockers(lesson.id, user.id);
    expect(snap.blockers.map((b) => b.word)).not.toContain('Garten');
    expect(snap.blockers.map((b) => b.word)).toContain('Schlüssel');
    expect(snap.recomputing).toBe(false);
    expect(mockJudgeComprehension.mock.calls.length).toBe(callsBefore);
  });

  it('triggers delta recompute at 12% clamped [6, 20] only on L4/L5 mastery, ignoring L1->L2 definition saves', () => {
    expect(computeDeltaRequirement(4)).toBe(4);
    expect(computeDeltaRequirement(40)).toBe(6);
    expect(computeDeltaRequirement(150)).toBe(18);
    expect(computeDeltaRequirement(300)).toBe(20);
  });

  it('queues delta_trigger after >=6 newly mastered words on a ~45-word lesson, ignoring addDefinition', async () => {
    const words = Array.from({ length: 45 }, (_, i) => `Wort${i}`).join(' ');
    const lesson = importText(words, 'german', 'Wort0', user.id);
    getLessonBlockers(lesson.id, user.id);
    await drainBlockerQueue();

    // 10 definition saves (L1 -> L2) must NOT trigger delta recompute
    for (let i = 0; i < 10; i++) {
      addDefinition(`Wort${i}`, 'german', `meaning ${i}`, user.id, lesson.id);
    }
    expect(getLessonBlockers(lesson.id, user.id).recomputing).toBe(false);

    // Mastering 5 words (< 6) must NOT trigger
    for (let i = 10; i < 15; i++) {
      updateWordStatus(`Wort${i}`, 'german', 4, user.id, lesson.id);
    }
    expect(getLessonBlockers(lesson.id, user.id).recomputing).toBe(false);

    // Mastering the 6th word reaches ceil(45*0.12)=6 -> triggers delta recompute
    updateWordStatus('Wort15', 'german', 4, user.id, lesson.id);
    const afterSixth = getLessonBlockers(lesson.id, user.id);
    expect(afterSixth.recomputing).toBe(true);

    const db = getDatabase();
    const q = db.prepare('SELECT priority, reason FROM blocker_recompute_queue WHERE lesson_id = ?').get(lesson.id) as {
      priority: number;
      reason: string;
    };
    expect(q.priority).toBe(70);
    expect(q.reason).toBe('delta_trigger');
  });

  it('triggers dual fallback at 10 closures or 100 newly mastered words, capped at 20 active stale lessons', async () => {
    const lessonIds: string[] = [];
    for (let i = 0; i < 24; i++) {
      const l = importText(`Apfel${i} Birne${i} Garten`, 'german', `L${i}`, user.id);
      lessonIds.push(l.id);
    }
    // Clear initial unread_backfill queue so fallback test is clean
    const db = getDatabase();
    db.prepare('DELETE FROM blocker_recompute_queue').run();

    for (let i = 0; i < 9; i++) {
      onLessonClosed(db, { userId: user.id, language: 'german' });
    }
    expect(db.prepare('SELECT COUNT(*) AS cnt FROM blocker_recompute_queue').get()).toEqual({ cnt: 0 });

    // 10th closure fires fallback batch capped at 20 active lessons and resets counter
    onLessonClosed(db, { userId: user.id, language: 'german' });
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM blocker_recompute_queue WHERE reason = 'fallback_closure'").get()).toEqual({
      cnt: 20,
    });
    const stateAfterClosure = getOrInitVocabState(db, user.id, 'german');
    expect(stateAfterClosure.closures_since_fallback).toBe(0);
    expect(stateAfterClosure.mastered_since_fallback).toBe(0);

    // Now test 100-word mastery fallback
    db.prepare('DELETE FROM blocker_recompute_queue').run();
    for (let i = 0; i < 99; i++) {
      onWordStateChanged(db, {
        userId: user.id,
        language: 'german',
        word: `BulkWord${i}`,
        prevLevel: 1,
        nextLevel: 4,
      });
    }
    expect(db.prepare('SELECT COUNT(*) AS cnt FROM blocker_recompute_queue').get()).toEqual({ cnt: 0 });
    onWordStateChanged(db, {
      userId: user.id,
      language: 'german',
      word: 'BulkWord99',
      prevLevel: 1,
      nextLevel: 4,
    });
    expect(db.prepare("SELECT COUNT(*) AS cnt FROM blocker_recompute_queue WHERE reason = 'fallback_vocab'").get()).toEqual({
      cnt: 20,
    });
  });

  it('handles algo_version upgrade via background queue and rule_version upgrade synchronously at 0 Jev calls', async () => {
    const lesson = importText('Der Garten hat einen Schlüssel.', 'german', 'Garten', user.id);
    getLessonBlockers(lesson.id, user.id);
    await drainBlockerQueue();
    const callsBefore = mockJudgeComprehension.mock.calls.length;

    const db = getDatabase();
    // Simulate older rule_version -> re-derives at 0 Jev calls
    db.prepare('UPDATE lesson_blocker_snapshots SET rule_version = ? WHERE lesson_id = ?').run('rule-v0', lesson.id);
    const ruleUpgraded = getLessonBlockers(lesson.id, user.id);
    expect(ruleUpgraded.ruleVersion).toBe(CURRENT_RULE_VERSION);
    expect(ruleUpgraded.recomputing).toBe(false);
    expect(mockJudgeComprehension.mock.calls.length).toBe(callsBefore);

    // Simulate older algo_version -> serves old snapshot immediately & queues recompute
    db.prepare('UPDATE lesson_blocker_snapshots SET algo_version = ? WHERE lesson_id = ?').run('blocker-v0', lesson.id);
    const algoStale = getLessonBlockers(lesson.id, user.id);
    expect(algoStale.status).toBe('ready');
    expect(algoStale.algoVersion).toBe('blocker-v0');
    expect(algoStale.recomputing).toBe(true);

    await drainBlockerQueue();
    const algoUpgraded = getLessonBlockers(lesson.id, user.id);
    expect(algoUpgraded.algoVersion).toBe(CURRENT_ALGO_VERSION);
    expect(algoUpgraded.recomputing).toBe(false);
  });

  it('never overwrites an existing Jev snapshot with heuristic fallback when Jev degrades', async () => {
    const lesson = importText('Der Garten hat einen Schlüssel.', 'german', 'Garten', user.id);
    getLessonBlockers(lesson.id, user.id);
    await drainBlockerQueue();

    const before = getLessonBlockers(lesson.id, user.id);
    expect(before.source).toBe('jev');
    expect(before.blockers.map((b) => b.word)).toContain('Garten');

    // Simulate Jev outage on manual recompute
    mockKeyPresent.mockReturnValue(false);
    mockJudgeComprehension.mockImplementationOnce(async (input) => {
      const verdicts: Record<string, any> = {};
      for (const item of input.items) {
        verdicts[item.key] = {
          understands: 0.15,
          vocabCoverage: 0.15,
          effort: 'intensive',
          effortConfidence: 0,
          effortProbabilities: {},
          source: 'heuristic',
        };
      }
      return {
        available: false,
        error: 'TypeSafe API Key 未配置',
        verdicts,
        knownTruncated: false,
        knownSent: 0,
        knownRelevant: 0,
      };
    });

    requestManualBlockerRecompute(lesson.id, user.id);
    const jobRes = await processNextBlockerJob();
    expect(jobRes.status).toBe('guardrail_kept_existing');

    const after = getLessonBlockers(lesson.id, user.id);
    expect(after.source).toBe('jev');
    expect(after.computedAt).toBe(before.computedAt);
  });

  it('learns per-user calibration bias passively with 20-sample linear ramp and +-0.20 clamp', async () => {
    const lesson = importText('Der Garten hat ein Haus und einen Schlüssel.', 'german', 'Garten', user.id);
    getLessonBlockers(lesson.id, user.id);
    await drainBlockerQueue();

    const db = getDatabase();
    // Direct L4 without lookup on low-predicted word 'Garten' (understands=0.3 -> residual -0.7) -> negative bias
    updateWordStatus('Garten', 'german', 4, user.id, lesson.id);
    let state = getOrInitVocabState(db, user.id, 'german');
    expect(state.calibration_samples).toBe(1);
    expect(state.jev_bias).toBeLessThan(0);

    // Definition save on high-predicted word 'Haus' (understands=0.85 -> residual +0.85) -> shifts bias positive
    const prevBias = state.jev_bias;
    addDefinition('Haus', 'german', 'house', user.id, lesson.id);
    state = getOrInitVocabState(db, user.id, 'german');
    expect(state.calibration_samples).toBe(2);
    expect(state.jev_bias).toBeGreaterThan(prevBias);

    // Ramp & clamp verification
    expect(computeEffectiveBias(-0.35, 10)).toBe(-0.1); // -0.20 clamped * (10/20)
    expect(computeEffectiveBias(0.35, 30)).toBe(0.2);
    expect(applyCalibration(0.55, -0.1)).toBe(0.65);
    expect(applyCalibration(0.55, 0.2)).toBe(0.35);
  });

  it('projects cached Jev snapshot onto unified focus-blockers pages and preserves HTTP routes', async () => {
    const lesson = importText('Der Garten ist schön. Das Haus ist alt.', 'german', 'Garten', user.id);
    const app = makeApp();

    // Cold start via HTTP
    const coldRes = await request(app)
      .get(`/api/lessons/${lesson.id}/blockers`)
      .set('Cookie', user.cookie);
    expect(coldRes.status).toBe(200);
    expect(coldRes.body.status).toBe('heuristic_fallback');
    expect(coldRes.body.recomputing).toBe(true);

    await drainBlockerQueue();

    // Unified focus-blockers projects cached Jev snapshot onto pages
    const unified = getUnifiedFocusBlockers(lesson.id, user.id, 16, { enqueueIfNeeded: false });
    expect(unified.source).toBe('jev');
    expect(unified.allBlockers).toEqual(['Garten']);
    expect(unified.pages[0].blockers).toEqual(['Garten']);

    // Manual recompute HTTP endpoint
    const manualRes = await request(app)
      .post(`/api/lessons/${lesson.id}/blockers/recompute`)
      .set('Cookie', user.cookie);
    expect(manualRes.status).toBe(200);
    expect(manualRes.body).toEqual({ queued: true, recomputing: true });
  });

  it('increments closure fallback counter when commitLessonClosure runs', () => {
    const lesson = importText('Der Garten ist schön.', 'german', 'Garten', user.id);
    commitLessonClosure(lesson.id, user.id, {
      stage: 1,
      selfRating: 'gist',
      trajectory: { visitedPages: [0], lookedUpWords: [], translatedSentences: [] },
    });
    const state = getOrInitVocabState(getDatabase(), user.id, 'german');
    expect(state.closures_since_fallback).toBe(1);
  });
});
