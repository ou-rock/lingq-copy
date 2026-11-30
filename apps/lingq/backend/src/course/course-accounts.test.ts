import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { accountFile, withCourseOwner } from './lib/account-context';

const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-course-members-'));
beforeAll(() => {
  vi.stubEnv('PROGRESS_STORE_PATH', path.join(temporary, 'progress.json'));
  vi.stubEnv('LEARNER_PROFILE_PATH', path.join(temporary, 'profile.json'));
  vi.stubEnv('CALIBRATION_PATH', path.join(temporary, 'calibration.jsonl'));
});
afterAll(() => {
  vi.unstubAllEnvs();
  fs.rmSync(temporary, { recursive: true, force: true });
});

it('reads a new account without waiting or creating files and sees a later external save', async () => {
  const { getProgress } = await import('./lib/store');
  withCourseOwner('first-read', () => {
    const file = accountFile(path.join(temporary, 'progress.json'));
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
    try {
      getProgress().stats.xp = 99;
      expect(getProgress().stats.xp).toBe(0);
      expect(wait).not.toHaveBeenCalled();
      expect(fs.existsSync(path.dirname(file))).toBe(false);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ lessons: { saved: { courseId: 'ja', score: 84 } } }));
      const saved = getProgress();
      expect(saved.lessons.saved.score).toBe(84);
      expect(saved.stats.xp).toBe(0);
    } finally {
      wait.mockRestore();
    }
  });
});

it.each(['missing', 'corrupt'])('restores a backup after the initial empty read when the primary is %s', async (primary) => {
  const { getProgress } = await import('./lib/store');
  withCourseOwner('restore-' + primary, () => {
    const file = accountFile(path.join(temporary, 'progress.json'));
    expect(getProgress().stats.xp).toBe(0);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (primary === 'corrupt') fs.writeFileSync(file, '{');
    const backup = { lessons: { saved: { courseId: 'ja', score: 83 } } };
    fs.writeFileSync(file + '.bak', JSON.stringify(backup));
    expect(getProgress().lessons.saved.score).toBe(83);
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual(backup);
  });
});

it.each(['ENOENT', 'EBUSY'])('retries a transient %s on the first read of an existing account', async (code) => {
  const { getProgress } = await import('./lib/store');
  withCourseOwner('transient-' + code, () => {
    const file = accountFile(path.join(temporary, 'progress.json'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ lessons: { saved: { courseId: 'ja', score: 82 } } }));
    const wait = vi.spyOn(Atomics, 'wait').mockReturnValue('timed-out');
    const stat = vi.spyOn(fs, 'statSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('transient stat failure'), { code });
    });
    try {
      expect(getProgress().lessons.saved.score).toBe(82);
      expect(wait).toHaveBeenCalledTimes(1);
    } finally {
      stat.mockRestore();
      wait.mockRestore();
    }
  });
});

it('persists scores, review, settings and profile under the active identity and retains guest progress', async () => {
  const { getProgress, mutate } = await import('./lib/store');
  const { loadLearnerProfile, setDomainSelfReport } = await import('./lib/learner-profile');
  const { readCalibration, recordCalibration } = await import('./lib/calibration');
  withCourseOwner(null, () => mutate(draft => { draft.stats.xp = 21; }));
  const guestFile = fs.readFileSync(path.join(temporary, 'progress.json'), 'utf8');

  await Promise.all(['member-a', 'member-b'].map((id, index) => withCourseOwner(id, async () => {
    await Promise.resolve();
    expect(getProgress().stats.xp).toBe(0);
    if (index) return;
    mutate(draft => {
      draft.stats.xp = 9;
      draft.lessons.first = { courseId: 'ja', score: 90 };
      draft.review['ja:test'] = {};
      draft.settings.difficulty = 'hard';
    });
    setDomainSelfReport('ja', 'sport', 0.9);
    recordCalibration('ja', [{ id: 'ja:test', text: 'test', understands: 0.5 }], 'video-a');
  })));

  withCourseOwner('member-b', () => {
    expect(getProgress().lessons).toEqual({});
    expect(getProgress().review).toEqual({});
    expect(loadLearnerProfile('ja').domains).toEqual({});
    expect(readCalibration()).toEqual([]);
  });
  withCourseOwner('member-a', () => {
    expect(getProgress().lessons.first.score).toBe(90);
    expect(getProgress().review).toHaveProperty('ja:test');
    expect(getProgress().settings.difficulty).toBe('hard');
    expect(loadLearnerProfile('ja').domains.sport.selfReported).toBe(0.9);
    expect(readCalibration()).toHaveLength(1);
  });
  expect(getProgress().stats.xp).toBe(21);
  expect(fs.readFileSync(path.join(temporary, 'progress.json'), 'utf8')).toBe(guestFile);
});
