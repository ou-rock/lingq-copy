// 课程成绩写入的入参校验回归测试（Round 8 · BUG-R8-01）：
// POST /api/progress/lesson 必须拒绝不存在的课程/课程 ID。
// 修复前线上 progress.json 里堆积了 en-u1-l1 这类孤儿条目（课程表只有 ja/de），
// 统计、导出、多设备合并都会被污染。注意只校验本入口——
// /api/progress/import 是数据恢复通道，需保持宽松以兼容历史快照。
// 迁移前在 apps/immerso/tests/progress-validation.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts 在 import 期快照运行期路径，env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-progress-validation-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

let app: Express;

beforeAll(async () => {
  const { createCourseApp } = await import('./app');
  app = createCourseApp();
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['PROGRESS_STORE_PATH', 'STEPFUN_CONFIG_PATH', 'LIBRARY_CACHE_DIR', 'TTS_CACHE_DIR', 'IMMERSO_DATA_DIR']) {
    delete process.env[k];
  }
});

const post = (body: unknown) => request(app).post('/api/progress/lesson').send(body);

const getProgress = async () => (await request(app).get('/api/progress')).body.progress;
const getLessons = async () => (await getProgress()).lessons;

describe('课程成绩提交确认', () => {
  it('重试已保存的成绩不会重复计算经验或学习次数', async () => {
    const attempt = { lessonId: 'de-u1-l1', courseId: 'de', score: 80, submissionId: 'lesson-attempt' };
    expect((await post(attempt)).status).toBe(200);
    expect((await post({ ...attempt, score: 90, submissionId: 'next-lesson-attempt' })).status).toBe(200);
    const after = await getProgress();
    const retry = await post(attempt);
    expect(retry.body.progress).toEqual(after);
  });

  it('失败的写入保持进度不变，恢复后可用同一个提交 ID 重试', async () => {
    const before = await getProgress();
    const attempt = { lessonId: 'de-u1-l1', courseId: 'de', score: 95, submissionId: 'retry-after-storage-failure' };
    const rename = fs.renameSync;
    const failure = vi.spyOn(fs, 'renameSync').mockImplementation((from, to) => {
      if (to === process.env.PROGRESS_STORE_PATH) throw new Error('test: progress store unavailable');
      return rename(from, to);
    });
    try {
      expect((await post(attempt)).status).toBe(500);
      expect(await getProgress()).toEqual(before);
    } finally {
      failure.mockRestore();
    }
    const retry = await post(attempt);
    expect(retry.status).toBe(200);
    expect(retry.body.progress.lessons[attempt.lessonId].score).toBe(95);
    expect(retry.body.progress.stats.xp).toBe(before.stats.xp + 10);
  });

  it('保留视频词的来源及提交凭据，且课程队列按语言筛选', async () => {
    const original = await getProgress();
    const item = { id: 'course-retry-video' };
    const legacy = { id: 'course-video-legacy' };
    original.review[item.id] = { source: 'video', text: 'Wiederholung', courseId: 'de', due: 0 };
    original.review[legacy.id] = { source: 'video', text: 'Video', due: 0 };
    expect((await request(app).post('/api/progress/import').send({ progress: original, strategy: 'replace' })).status).toBe(200);

    const attempt = { item, correct: false, rating: 'again', submissionId: 'review-attempt' };
    const submit = (body: typeof attempt) => request(app).post('/api/progress/review').send(body);
    const first = await submit(attempt);
    expect(first.status).toBe(200);
    expect(first.body.progress.review[item.id]).toMatchObject({
      source: 'video', text: 'Wiederholung', courseId: 'de', reps: 1,
    });
    const second = await submit({ ...attempt, correct: true, rating: 'good', submissionId: 'next-review-attempt' });
    const retry = await submit(attempt);
    expect(retry.body.progress).toEqual(second.body.progress);

    const clock = vi.spyOn(Date, 'now').mockReturnValue(retry.body.progress.review[item.id].due + 1);
    try {
      const due = async (courseId?: string) => {
        const res = await request(app).get('/api/review/due').query(courseId ? { courseId } : {});
        expect(res.status).toBe(200);
        return res.body.items.map((row: { id: string }) => row.id);
      };
      expect(await due()).toEqual(expect.arrayContaining([item.id, legacy.id]));
      expect(await due('de')).toContain(item.id);
      expect(await due('de')).not.toContain(legacy.id);
      expect(await due('ja')).not.toContain(item.id);
    } finally {
      clock.mockRestore();
    }
  });
});

describe('course API：课程成绩入参校验（BUG-R8-01）', () => {
  it('真实课程 ID 正常写入', async () => {
    const res = await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 80 });
    expect(res.status).toBe(200);
    expect(res.body.progress.lessons['ja-u1-l1'].score).toBe(80);
  });

  it('成绩保留历史最高分（既有语义不回退）', async () => {
    await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 95 });
    const res = await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 60 });
    expect(res.status).toBe(200);
    expect(res.body.progress.lessons['ja-u1-l1'].score).toBe(95);
  });

  it('不存在的课程 ID 返回 404 且不写入', async () => {
    const before = await getLessons();
    const res = await post({ lessonId: 'en-u1-l1', courseId: 'en', score: 90 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('LESSON_NOT_FOUND');
    const after = await getLessons();
    expect(after['en-u1-l1']).toBeUndefined();
    expect(Object.keys(after)).toEqual(Object.keys(before));
  });

  it('课程 ID 真实但课程不存在同样拒绝', async () => {
    const res = await post({ lessonId: 'ja-u999-l999', courseId: 'ja', score: 90 });
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('LESSON_NOT_FOUND');
  });

  it('缺参数仍返回 400（既有行为不回退）', async () => {
    expect((await post({ lessonId: 'ja-u1-l1' })).status).toBe(400);
    expect((await post({})).status).toBe(400);
  });

  it('成绩被 clamp 到 0-100', async () => {
    const res = await post({ lessonId: 'ja-u2-l1', courseId: 'ja', score: 250 });
    expect(res.status).toBe(200);
    expect(res.body.progress.lessons['ja-u2-l1'].score).toBe(100);
  });
});
