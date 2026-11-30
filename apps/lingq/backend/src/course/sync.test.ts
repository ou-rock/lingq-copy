// 多设备进度同步测试：合并规则、校验、导出/导入往返。
// 迁移前在 apps/immerso/tests/sync.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts 在 import 期快照 PROGRESS_STORE_PATH，env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-sync-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

type MergeModule = typeof import('./lib/merge');
type StoreModule = typeof import('./lib/store');
type AppModule = typeof import('./app');

let merge: MergeModule;
let store: StoreModule;
let app: Express;

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于 store.ts 的 import 期路径快照生效。
  merge = await import('./lib/merge');
  store = await import('./lib/store');
  // 与原测试一致：整只 course 应用即为被测服务（URL 前缀仍是 /api）。
  const { createCourseApp } = await import('./app') as AppModule;
  app = createCourseApp();
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['PROGRESS_STORE_PATH', 'STEPFUN_CONFIG_PATH', 'LIBRARY_CACHE_DIR', 'TTS_CACHE_DIR', 'IMMERSO_DATA_DIR']) {
    delete process.env[k];
  }
});

const post = (body: unknown) => request(app).post('/api/progress/lesson').send(body);
const getLessons = async () => (await request(app).get('/api/progress')).body.progress.lessons;

describe('course lib/merge', () => {
  it('校验：识别合法快照，拒绝明显非法的数据', () => {
    expect(merge.validateProgressSnapshot({ lessons: { 'ja-u1-l1': { score: 80 } } }).ok).toBe(true);
    expect(merge.validateProgressSnapshot({ progress: { lessons: {} } }).ok).toBe(true);
    expect(merge.validateProgressSnapshot({ phrases: [] }).ok).toBe(true);
    expect(merge.validateProgressSnapshot(null).ok).toBe(false);
    expect(merge.validateProgressSnapshot('nope').ok).toBe(false);
    expect(merge.validateProgressSnapshot({ lessons: { a: { score: 'x' } } }).ok).toBe(false);
    expect(merge.validateProgressSnapshot({ nothing: 1 }).ok).toBe(false);
  });

  it('摘要：统计课程/复习/生词簿/会话', () => {
    const s = merge.summarizeProgress({
      lessons: { a: { score: 80 }, b: { score: 100 } },
      review: { x: { box: 4 }, y: { box: 1 } },
      phrases: [{ id: 'p1' }],
      videoSessions: [{ videoId: 'v', courseId: 'ja' }],
      stats: { xp: 30, streak: 4 },
    } as any);
    expect(s).toEqual({
      lessons: 2, avgScore: 90, phrases: 1, reviewItems: 2, mastered: 1, videoSessions: 1, xp: 30, streak: 4,
    });
  });

  it('合并：课程取更高分、复习取更先进盒位、生词簿取并集', () => {
    const current = {
      lessons: { 'ja-u1-l1': { score: 70 }, 'ja-u1-l2': { score: 90 } },
      review: { 'ja:本': { box: 3, due: 100 }, 'ja:水': { box: 1, due: 50 } },
      phrases: [{ id: 'ja:こんにちは' }],
      stats: { xp: 100, streak: 5 },
    };
    const incoming = {
      lessons: { 'ja-u1-l1': { score: 95 }, 'ja-u1-l3': { score: 60 } },
      review: { 'ja:本': { box: 1, due: 10 }, 'ja:パン': { box: 2, due: 20 } },
      phrases: [{ id: 'ja:ありがとう' }],
      stats: { xp: 40, streak: 2 },
    };
    const merged = merge.mergeProgress(current as any, incoming as any);

    expect(merged.lessons['ja-u1-l1'].score).toBe(95);
    expect(merged.lessons['ja-u1-l2'].score).toBe(90);
    expect(merged.lessons['ja-u1-l3'].score).toBe(60);
    expect((merged.review['ja:本'] as any).box).toBe(3);
    expect((merged.review['ja:パン'] as any).box).toBe(2);
    expect(merged.phrases.length).toBe(2);
    expect(merged.stats.xp).toBe(100);
    expect(merged.stats.streak).toBe(5);
  });

  it('合并：视频会话按 (videoId, courseId) 合并，完成状态取或', () => {
    const merged = merge.mergeProgress(
      { videoSessions: [{ videoId: 'v1', courseId: 'ja', rewatchCompleted: false, words: ['ja:a'] }] } as any,
      { videoSessions: [
        { videoId: 'v1', courseId: 'ja', rewatchCompleted: true, words: ['ja:a', 'ja:b'] },
        { videoId: 'v2', courseId: 'de', rewatchCompleted: false, words: [] },
      ] } as any,
    );
    expect(merged.videoSessions.length).toBe(2);
    expect(merged.videoSessions[0].rewatchCompleted).toBe(true);
    expect(merged.videoSessions[1].videoId).toBe('v2');
  });

  it('合并：replace 策略整体替换', () => {
    const merged = merge.mergeProgress(
      { lessons: { a: { score: 100 } }, review: { x: { box: 5 } } } as any,
      { lessons: { b: { score: 50 } } } as any,
      'replace',
    );
    expect(Object.keys(merged.lessons)).toEqual(['b']);
    expect(merged.review).toBeUndefined();
  });
});

describe('course 进度同步 API', () => {
  it('API：导出快照带元数据且可再次导入', async () => {
    // 先造一点进度
    await post({ lessonId: 'ja-u2-l1', courseId: 'ja', score: 77 });

    const res = await request(app).get('/api/progress/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/json/);
    expect(res.headers['content-disposition']).toMatch(/attachment/);
    const snapshot = JSON.parse(res.text);
    expect(snapshot.app).toBe('langrock');
    expect(snapshot.kind).toBe('progress-snapshot');
    expect(snapshot.exportedAt).toBeTruthy();
    expect(snapshot.summary.lessons).toBe(1);
    expect(snapshot.progress.lessons['ja-u2-l1'].score).toBe(77);

    // 清掉本机进度后再导入（整体替换）
    const replaceRes = await request(app).post('/api/progress/import').send({ ...snapshot, strategy: 'replace' });
    expect(replaceRes.status).toBe(200);
    expect(replaceRes.body.strategy).toBe('replace');
    expect(replaceRes.body.imported.lessons).toBe(1);
    expect(replaceRes.body.progress.lessons['ja-u2-l1'].score).toBe(77);
  });

  it('API：合并导入不丢本机已学内容，学习偏好同步、音色偏好保留本机', async () => {
    // 本机：ja-u1-l1 得 90 分，语速 1.2 + 日语音色
    await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 90 });
    await request(app).post('/api/progress/settings').send({ speechRate: 1.2, ttsVoices: { ja: 'local-ja-voice' } });

    // 导入一份「别的设备」的进度：同一课 60 分，另有一课 80 分
    const incoming = {
      lessons: { 'ja-u1-l1': { score: 60 }, 'de-u1-l1': { score: 80 } },
      review: { 'de:Buch': { box: 2, due: 1 } },
      settings: { speechRate: 0.75, hints: false, ttsVoices: { ja: 'file-ja-voice' } },
      stats: { xp: 5, streak: 1 },
    };
    const res = await request(app).post('/api/progress/import').send({ progress: incoming, strategy: 'merge' });
    expect(res.status).toBe(200);
    const { progress } = res.body;
    expect(progress.lessons['ja-u1-l1'].score).toBe(90);
    expect(progress.lessons['de-u1-l1'].score).toBe(80);
    expect(progress.review['de:Buch'].box).toBe(2);
    expect(progress.settings.speechRate).toBe(0.75);
    expect(progress.settings.hints).toBe(false);
    expect(progress.settings.ttsVoices.ja).toBe('local-ja-voice');
  });

  it('API：导入非法数据返回 400 且带原因', async () => {
    const res = await request(app).post('/api/progress/import').send({ hello: 'world' });
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/无法识别/);
    expect(Array.isArray(res.body.details) && res.body.details.length > 0).toBe(true);
  });

  it('数据安全：写入留 .bak，主文件丢失时可从备份恢复', async () => {
    // 制造一次写入，确认 .bak 生成
    await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 91 });
    const storePath = process.env.PROGRESS_STORE_PATH as string;
    expect(fs.existsSync(storePath + '.bak')).toBe(true);

    // 删除主文件（模拟异常挂载/误删），recoverFromBackup 应从备份恢复
    const backup = JSON.parse(fs.readFileSync(storePath + '.bak', 'utf8'));
    fs.rmSync(storePath, { force: true });
    expect(store.recoverFromBackup()).toBe(true);
    const restored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
    expect(restored).toEqual(backup);
    expect(restored.lessons['ja-u1-l1'].score).toBe(backup.lessons['ja-u1-l1'].score);

    // 主文件存在时不应覆盖（幂等保护）
    expect(store.recoverFromBackup()).toBe(false);
  });

  it('数据安全：读取重试容忍挂载瞬时抖动（不误退回默认进度）', async () => {
    const storePath = process.env.PROGRESS_STORE_PATH as string;
    // 先确保有真实数据与缓存
    await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 77 });
    const before = (await request(app).get('/api/progress')).body;
    expect(before.progress.lessons['ja-u1-l1']).toBeTruthy();

    // 模拟前两次读取失败、第三次成功：进程内缓存已有时应直接返回缓存（不读盘）
    const realStat = fs.statSync;
    let calls = 0;
    fs.statSync = ((...args: Parameters<typeof fs.statSync>) => {
      calls += 1;
      if (calls <= 2) {
        const err = new Error('ENOENT（模拟挂载抖动）') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        throw err;
      }
      return realStat(...args);
    }) as typeof fs.statSync;
    try {
      const res = await request(app).get('/api/progress');
      expect(res.body.progress.lessons['ja-u1-l1'].score).toBe(
        before.progress.lessons['ja-u1-l1'].score,
      );
    } finally {
      fs.statSync = realStat;
    }
    expect(fs.existsSync(storePath)).toBe(true);
  });

  it('F-33：多设备合并兼容 FSRS 卡与存量 Leitner 混合形态', () => {
    const NOW = 1_700_000_000_000;
    const current = {
      review: {
        // FSRS 卡（稳定度 5 天）vs 存量 Leitner（盒位 2 = 1 天）——FSRS 侧更先进，应胜出
        'ja:本': { due: NOW + 5 * 86400000, stability: 5, difficulty: 3, reps: 4, lapses: 0, state: 2, learning_steps: 0, last_review: NOW },
        'ja:水': { box: 2, due: NOW + 86400000, seen: 2, lapsed: 0 },
      },
      stats: { xp: 10, streak: 2, dailyGoal: 2 },
    };
    const incoming = {
      review: {
        'ja:本': { box: 3, due: NOW + 3 * 86400000, seen: 3, lapsed: 1 }, // 盒位 3 = 3 天 < 5 天
        'ja:パン': { due: NOW + 2 * 86400000, stability: 2, difficulty: 4, reps: 2, lapses: 0, state: 2, learning_steps: 0, last_review: NOW },
      },
      stats: { xp: 30, streak: 5, dailyGoal: 3 },
    };
    const merged = merge.mergeProgress(current as any, incoming as any);
    expect((merged.review['ja:本'] as any).stability).toBe(5);
    expect(merged.review['ja:パン']).toBeTruthy();
    expect(merged.review['ja:水']).toBeTruthy();
    expect(merged.stats.xp).toBe(30);
    // 摘要的「熟练掌握」计数走统一熟练度口径（>= 7 天）
    const sum = merge.summarizeProgress({ review: merged.review });
    expect(sum.mastered).toBe(0);
    expect(sum.reviewItems).toBe(3);
  });
});
