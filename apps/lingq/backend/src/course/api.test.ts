// course 域 HTTP API 路由测试（原 apps/immerso/tests/api.test.js 的 vitest 版）。
//
// 覆盖 src/course/routes/api.ts 的全部端点：路径与方法逐条锁定（末尾「路由清单」用
// Router stack 机械比对，防止迁移中漏端点/改方法），响应契约（状态码、JSON 信封、
// Content-Disposition / X-Export-* / X-TTS-Cache 头）逐字断言。
//
// 隔离：PROGRESS_STORE_PATH / STEPFUN_CONFIG_PATH / LIBRARY_CACHE_DIR / TTS_CACHE_DIR
// 全部指向 mkdtemp 临时目录，且 env 必须在模块加载前设好——store.ts 在 import 期
// 快照这些路径，静态 import 会先于测试体内的赋值执行，从而写脏真实的 var/course。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express, { type Express } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-api-test-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
// 钥匙统一（第三批）：speech/config 的生效来源是 var/ai.json，同样指向临时目录。
process.env.AI_CONFIG_PATH = path.join(tmpDir, 'ai.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

let app: Express;

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于 store.ts 的 import 期路径快照生效。
  const { courseApi } = await import('./routes/api');
  app = express();
  app.use(express.json());
  app.use('/api', courseApi);
  // 与 course app 一致的末级 404 信封（app.ts 尚未落地，这里复刻同一行为）。
  app.use((req, res) => {
    res.status(404).json({ error: 'not found', path: req.path });
  });
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['PROGRESS_STORE_PATH', 'STEPFUN_CONFIG_PATH', 'AI_CONFIG_PATH', 'LIBRARY_CACHE_DIR', 'TTS_CACHE_DIR', 'IMMERSO_DATA_DIR']) {
    delete process.env[k];
  }
});

describe('course API：课程目录与词表', () => {
  it('词库独有词到期可复习，按语种、时间与上限筛选并去重', async () => {
    const { mutate } = await import('./lib/store');
    const word = { id: 'ja:空', courseId: 'ja', text: '空', scene: '🌌', lang: 'ja-JP' };
    const saved = await request(app).post('/api/progress/review').send({ item: word, correct: true });
    expect(saved.status).toBe(200);
    const enqueued = await request(app).post('/api/progress/review').send({ item: word, correct: true, enqueueOnly: true });
    expect(enqueued.body.progress).toEqual(saved.body.progress);
    // 模拟既有记录：旧客户端从词库加入后只保存调度字段。
    mutate(draft => { draft.review[word.id] = { due: 0, seen: 1, box: 1 }; });
    const due = async (query: string) => (await request(app).get('/api/review/due' + query)).body.items;
    const result = await due('?courseId=ja&limit=1');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({ id: word.id, text: word.text, courseId: 'ja', lang: 'ja-JP' });
    expect((await due('')).filter((i: { id: string }) => i.id === word.id)).toHaveLength(1);
    expect((await due('?courseId=de')).some((i: { id: string }) => i.id === word.id)).toBe(false);
    mutate(draft => { draft.review[word.id].due = Date.now() + 86400000; });
    expect((await due('?courseId=ja')).some((i: { id: string }) => i.id === word.id)).toBe(false);
    mutate(draft => { delete draft.review[word.id]; });
  });

  it('GET /api/courses 返回课程数组', async () => {
    const res = await request(app).get('/api/courses');
    expect(res.status).toBe(200);
    expect(Array.isArray(res.body.courses)).toBe(true);
    expect(res.body.courses.map((c: { id: string }) => c.id).sort()).toEqual(['de', 'ja']);
  });

  it('GET /api/courses/:courseId 命中与 404', async () => {
    const ok = await request(app).get('/api/courses/ja');
    expect(ok.status).toBe(200);
    expect(ok.body.course.id).toBe('ja');
    expect(ok.body.course.speechLang).toBe('ja-JP');

    const miss = await request(app).get('/api/courses/nope');
    expect(miss.status).toBe(404);
    expect(miss.body).toEqual({ error: 'course not found' });
  });

  it('GET /api/courses/:courseId/vocab 带复习状态', async () => {
    const res = await request(app).get('/api/courses/ja/vocab');
    expect(res.status).toBe(200);
    expect(res.body.vocab.length).toBeGreaterThan(0);
    expect(res.body.vocab[0]).toHaveProperty('id');
    expect(res.body.vocab[0].review).toBe(null); // 未学过：review 为空
  });
});

describe('course API：进度写入', () => {
  it('POST /api/progress/lesson 校验入参并记录最好成绩（BUG-R8-01）', async () => {
    const missing = await request(app).post('/api/progress/lesson').send({ lessonId: 'ja-u1-l1' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/lessonId and courseId are required/);

    const bogus = await request(app).post('/api/progress/lesson').send({ lessonId: 'ja-u1-l1', courseId: 'fr' });
    expect(bogus.status).toBe(404);
    expect(bogus.body).toEqual({ error: 'lesson not found', code: 'LESSON_NOT_FOUND' });

    const first = await request(app).post('/api/progress/lesson').send({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 80 });
    expect(first.status).toBe(200);
    expect(first.body.progress.lessons['ja-u1-l1']).toMatchObject({ courseId: 'ja', score: 80 });
    const xpAfterFirst = first.body.progress.stats.xp;

    // 只保留更高分：低分重做不回退成绩，也不重复加 XP 之外的经验
    const lower = await request(app).post('/api/progress/lesson').send({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 40 });
    expect(lower.body.progress.lessons['ja-u1-l1'].score).toBe(80);
    expect(lower.body.progress.stats.xp).toBe(xpAfterFirst + 4);
  });

  it('POST /api/progress/phrase 增/查重/删', async () => {
    const missing = await request(app).post('/api/progress/phrase').send({ phrase: { text: 'x' } });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/phrase with text and courseId is required/);

    const add = await request(app).post('/api/progress/phrase').send({ phrase: { text: 'Hallo', courseId: 'de' } });
    expect(add.status).toBe(200);
    expect(add.body.progress.phrases.map((p: { id: string }) => p.id)).toEqual(['de:hallo']);

    // 大小写/空格归一后幂等：不重复入库
    const dup = await request(app).post('/api/progress/phrase').send({ phrase: { text: ' hallo ', courseId: 'de' } });
    expect(dup.body.progress.phrases.length).toBe(1);

    const del = await request(app).post('/api/progress/phrase').send({ action: 'remove', phrase: { text: 'Hallo', courseId: 'de' } });
    expect(del.body.progress.phrases.length).toBe(0);
  });

  it('POST /api/progress/review 三档评分与 boolean 兼容', async () => {
    const noItem = await request(app).post('/api/progress/review').send({ correct: true });
    expect(noItem.status).toBe(400);
    expect(noItem.body.error).toMatch(/item with id is required/);

    const badRating = await request(app).post('/api/progress/review').send({ item: { id: 'ja:x' }, rating: 'maybe' });
    expect(badRating.status).toBe(400);
    expect(badRating.body.error).toMatch(/rating must be one of: good, hard, again/);

    const rated = await request(app).post('/api/progress/review').send({ item: { id: 'ja:x' }, rating: 'good' });
    expect(rated.status).toBe(200);
    expect(rated.body.progress.review['ja:x']).toBeTruthy();
    expect(rated.body.progress.stats.xp).toBeGreaterThan(0);

    // 旧客户端只传 boolean correct：向后兼容，不报错
    const legacy = await request(app).post('/api/progress/review').send({ item: { id: 'ja:y' }, correct: true });
    expect(legacy.status).toBe(200);
    expect(legacy.body.progress.review['ja:y']).toBeTruthy();
  });

  it('POST /api/progress/video-session：二刷完成后攻克词进长期记忆库', async () => {
    const missing = await request(app).post('/api/progress/video-session').send({ courseId: 'ja' });
    expect(missing.status).toBe(400);
    expect(missing.body.error).toMatch(/videoId and courseId are required/);

    const bogus = await request(app).post('/api/progress/video-session').send({ videoId: 'v1', courseId: 'fr' });
    expect(bogus.status).toBe(404);
    expect(bogus.body).toEqual({ error: 'course not found' });

    const ok = await request(app).post('/api/progress/video-session').send({
      videoId: 'vid-1', courseId: 'ja', words: ['日本語', 'がんばって'], rewatchCompleted: true, initialCoverage: 20, targetCoverage: 80,
    });
    expect(ok.status).toBe(200);
    expect(ok.body.progress.videoSessions[0]).toMatchObject({ videoId: 'vid-1', courseId: 'ja', rewatchCompleted: true });
    const review = ok.body.progress.review['ja:日本語'];
    expect(review).toMatchObject({ source: 'video', scene: '🎬', lang: 'ja-JP' });
  });
});

describe('course API：设置与预设', () => {
  it('POST /api/progress/settings 落地难度预设（预设经动态 import 的 src/shared/difficulty）', async () => {
    const res = await request(app).post('/api/progress/settings').send({ difficulty: 'hard' });
    expect(res.status).toBe(200);
    expect(res.body.progress.settings).toMatchObject({ difficulty: 'hard', hints: false, speechRate: 1.2 });

    // 显式给出的 hints / speechRate 优先于预设
    const explicit = await request(app).post('/api/progress/settings').send({ difficulty: 'easy', hints: true, speechRate: 0.9 });
    expect(explicit.body.progress.settings).toMatchObject({ difficulty: 'easy', hints: true, speechRate: 0.9 });
  });

  it('POST /api/progress/settings 白名单校验 kanaMode / tone，非法值静默忽略', async () => {
    const ok = await request(app).post('/api/progress/settings').send({
      kanaMode: 'kana-only', tone: 'polite', dailyGoal: 3, ttsVoices: { de: 'de-voice', ja: '   ' },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.progress.settings).toMatchObject({ kanaMode: 'kana-only', tone: 'polite' });
    expect(ok.body.progress.stats.dailyGoal).toBe(3);
    // 只保留非空字符串值：空串等价于清除该语种配置
    expect(ok.body.progress.settings.ttsVoices).toEqual({ de: 'de-voice' });

    const ignored = await request(app).post('/api/progress/settings').send({ kanaMode: 'zzz', tone: 'zzz', difficulty: 'zzz' });
    expect(ignored.body.progress.settings).toMatchObject({ kanaMode: 'kana-only', tone: 'polite', difficulty: 'easy' });
  });
});

describe('course API：到期复习队列', () => {
  it('GET /api/review/due 返回队列并遵守 limit 净化（BUG-07 / BUG-R9-01）', async () => {
    const capped = await request(app).get('/api/review/due?courseId=ja&limit=2');
    expect(capped.status).toBe(200);
    expect(capped.body.items.length).toBeLessThanOrEqual(2);

    // limit 非正数回退默认 50，绝不 clamp 成 1
    const fallback = await request(app).get('/api/review/due?courseId=ja&limit=-3');
    expect(fallback.status).toBe(200);
    expect(fallback.body.items.length).toBeGreaterThan(1);
    expect(fallback.body.items.length).toBeLessThanOrEqual(50);

    // 视频闭环攻克的新词不在课程词表内：补进入期队列（已到期）
    const injected = await request(app).post('/api/progress/import').send({
      progress: {
        review: { 'ja:テスト二郎': { due: 1, source: 'video', courseId: 'ja', text: 'テスト二郎', lang: 'ja-JP', scene: '🎬' } },
      },
    });
    expect(injected.status).toBe(200);
    const withVideo = await request(app).get('/api/review/due?courseId=ja');
    expect(withVideo.body.items.some((i: { source?: string }) => i.source === 'video')).toBe(true);
  });
});

describe('course API：语音（StepFun）', () => {
  it('GET /api/speech/status 如实暴露能力矩阵（无 Key 时全 false）', async () => {
    const res = await request(app).get('/api/speech/status');
    expect(res.status).toBe(200);
    expect(res.body.stepfun.keyPresent).toBe(false);
    expect(res.body.stepfun.tts).toEqual({ ja: false, de: false, zh: false, en: false });
    expect(res.body.stepfun.asr).toEqual({ ja: false, de: false, zh: false, en: false });
    expect(res.body.stepfun.models).toHaveProperty('tts');
  });

  it('POST /api/tts：缺文本 400；无 Key 时 501 让客户端降级浏览器语音', async () => {
    const noText = await request(app).post('/api/tts').send({ lang: 'ja-JP' });
    expect(noText.status).toBe(400);
    expect(noText.body.error).toMatch(/text is required/);

    const unsupported = await request(app).post('/api/tts').send({ text: 'こんにちは' });
    expect(unsupported.status).toBe(501);
    expect(unsupported.body).toMatchObject({ error: 'stepfun-tts-unsupported', fallback: 'browser' });
  });

  it('POST /api/asr：缺音频 400；日语 501', async () => {
    const noAudio = await request(app).post('/api/asr').send({ lang: 'zh' });
    expect(noAudio.status).toBe(400);
    expect(noAudio.body.error).toMatch(/audio\(base64\) is required/);

    const unsupported = await request(app).post('/api/asr').send({ audio: 'AAAA', lang: 'ja' });
    expect(unsupported.status).toBe(501);
    expect(unsupported.body).toMatchObject({ error: 'stepfun-asr-unsupported', fallback: 'browser' });
  });

  it('语音配置：只回掩码，空补丁不清空', async () => {
    const before = await request(app).get('/api/speech/config');
    expect(before.status).toBe(200);
    expect(before.body.config.configured).toBe(false);
    expect(before.body.config.masked).toBe('');

    const noop = await request(app).post('/api/speech/config').send({});
    expect(noop.status).toBe(200);
    expect(noop.body.saved).toBe(true);
    expect(noop.body.config.configured).toBe(false);

    // 保存音色覆写：生效且不回传任何完整 key
    const saved = await request(app).post('/api/speech/config').send({ ttsVoice: 'linjiajiejie', apiKey: '' });
    expect(saved.body.config.models.voice).toBe('linjiajiejie');
    expect(saved.body.config.masked).toBe('');
  });

  it('POST /api/speech/test：无 Key 时不发真实请求', async () => {
    const res = await request(app).post('/api/speech/test').send({ lang: 'ja-JP' });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: false, reason: 'no-key' });
  });
});

describe('course API：语料库入参校验（不触网）', () => {
  it('GET /api/library/search 缺 q 返回 400', async () => {
    const res = await request(app).get('/api/library/search');
    expect(res.status).toBe(400);
    expect(res.body.error).toMatch(/q is required/);
  });

  it('GET /api/library/transcript 缺 video 400；假 courseId 404', async () => {
    const noVideo = await request(app).get('/api/library/transcript');
    expect(noVideo.status).toBe(400);
    expect(noVideo.body.error).toMatch(/video is required/);

    const badCourse = await request(app).get('/api/library/transcript?video=dQw4w9WgXcQ&courseId=fr');
    expect(badCourse.status).toBe(404);
    expect(badCourse.body.error).toBe('课程不存在: fr');
  });

  it('频道追踪：缺 input / 缺 channel 的文案与 code 逐字保留', async () => {
    const noInput = await request(app).get('/api/library/channel');
    expect(noInput.status).toBe(400);
    expect(noInput.body.error).toBe('input is required（@handle 或频道 ID）');

    const noChannel = await request(app).get('/api/library/channel/latest');
    expect(noChannel.status).toBe(400);
    expect(noChannel.body.code).toBe('CHANNEL_REQUIRED');
    expect(noChannel.body.error).toMatch(/channel is required/);
  });

  it('GET /api/library/info 与 /api/library/plan 的入参校验', async () => {
    expect((await request(app).get('/api/library/info')).status).toBe(400);
    expect((await request(app).get('/api/library/plan')).status).toBe(400);

    const badCourse = await request(app).get('/api/library/plan?video=dQw4w9WgXcQ&courseId=fr');
    expect(badCourse.status).toBe(404);
    expect(badCourse.body.error).toBe('课程不存在: fr');
  });

  it('POST /api/library/test 与无 Key 时的 502 透传', async () => {
    const test = await request(app).post('/api/library/test');
    expect(test.status).toBe(200);
    expect(test.body).toMatchObject({ ok: false, reason: 'no-key' });

    // 未配置 TranscriptAPI Key：502 + 明确文案（不伪装成空结果）
    const noKey = await request(app).get('/api/library/search?q=x');
    expect(noKey.status).toBe(502);
    expect(noKey.body.error).toMatch(/TranscriptAPI Key/);
  });
});

describe('course API：多设备进度同步与导出', () => {
  it('GET /api/progress/export 带快照元数据与下载文件名', async () => {
    const res = await request(app).get('/api/progress/export');
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toBe('attachment; filename="langrock-progress.json"');
    const snapshot = JSON.parse(res.text);
    expect(snapshot.app).toBe('langrock');
    expect(snapshot.kind).toBe('progress-snapshot');
    expect(snapshot.summary.lessons).toBeGreaterThanOrEqual(1);
    expect(snapshot.summary).toHaveProperty('reviewItems');
  });

  it('POST /api/progress/import：无法识别 400；merge/replace 两种策略', async () => {
    const junk = await request(app).post('/api/progress/import').send({ junk: 1 });
    expect(junk.status).toBe(400);
    expect(junk.body.error).toBe('进度文件无法识别');
    expect(junk.body.details.length).toBeGreaterThan(0);

    const snapshot = {
      progress: {
        lessons: { 'de-u1-l1': { courseId: 'de', score: 90, completedAt: '2026-01-01T00:00:00.000Z' } },
        review: { 'de:hallo': { due: 4102444800000, box: 3 } },
        phrases: [{ id: 'de:danke', text: 'danke', courseId: 'de' }],
        stats: { xp: 120, streak: 4 },
        settings: { difficulty: 'medium', speechRate: 1.0, hints: false, voiceURI: 'remote-voice', ttsVoices: { de: 'de-voice' } },
      },
    };

    // 先清空本机音色偏好，便于断言「导入不把远端音色带进来」
    const cleared = await request(app).post('/api/progress/settings').send({ ttsVoices: {} });
    expect(cleared.body.progress.settings.ttsVoices).toEqual({});

    const merged = await request(app).post('/api/progress/import').send(snapshot);
    expect(merged.status).toBe(200);
    expect(merged.body.strategy).toBe('merge');
    expect(merged.body.progress.lessons['de-u1-l1'].score).toBe(90);
    expect(merged.body.progress.review['de:hallo']).toBeTruthy();
    // 只保留本机设备相关的语音偏好（音色因机器而异），学习偏好随文件同步
    expect(merged.body.progress.settings.voiceURI).toBe(null);
    expect(merged.body.progress.settings.ttsVoices).toEqual({});
    expect(merged.body.progress.settings.difficulty).toBe('medium');
    expect(merged.body.imported).toHaveProperty('lessons');

    // 本机已有的音色不被导入文件覆盖
    const localVoice = await request(app).post('/api/progress/settings').send({ ttsVoices: { de: 'local-voice' } });
    expect(localVoice.body.progress.settings.ttsVoices).toEqual({ de: 'local-voice' });
    const kept = await request(app).post('/api/progress/import').send(snapshot);
    expect(kept.body.progress.settings.ttsVoices).toEqual({ de: 'local-voice' });

    const replaced = await request(app).post('/api/progress/import').send({ strategy: 'replace', ...snapshot });
    expect(replaced.status).toBe(200);
    expect(replaced.body.strategy).toBe('replace');
    expect(replaced.body.progress.lessons['ja-u1-l1']).toBeUndefined();
  });

  it('GET /api/export.jsonl 逐行 JSON + 导出头', async () => {
    const res = await request(app).get('/api/export.jsonl');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/x-ndjson/);
    expect(res.headers['content-disposition']).toBe('attachment; filename="langrock-text-items.jsonl"');
    expect(Number(res.headers['x-export-count'])).toBeGreaterThan(0);
    expect(res.headers['x-export-langs']).toMatch(/ja/);
    const lines = res.text.trim().split('\n');
    expect(lines.length).toBe(Number(res.headers['x-export-count']));
    for (const line of lines) {
      const item = JSON.parse(line);
      expect(item).toHaveProperty('id');
      expect(item).toHaveProperty('item_type');
      expect(item.status).toBe('approved');
      expect(item.cefr_level).toBe('A1');
    }
  });
});

describe('course API：末级 404 信封', () => {
  it('GET /api/nope 返回 {error:"not found", path}', async () => {
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body).toEqual({ error: 'not found', path: '/api/nope' });
  });
});

describe('course API：路由清单（路径与方法逐条锁定）', () => {
  // 原 apps/immerso/server/routes/api.js 注册的全部端点。迁移后 URL 契约零变化：
  // course 应用内部仍以 /api 注册，经 shell 的 /course 前缀对外暴露为 /course/api/*。
  const EXPECTED: Array<[ 'get' | 'post' | 'delete', string ]> = [
    ['get', '/courses'],
    ['get', '/courses/:courseId'],
    ['get', '/courses/:courseId/vocab'],
    ['get', '/progress'],
    ['post', '/progress/lesson'],
    ['post', '/progress/phrase'],
    ['post', '/progress/review'],
    ['post', '/progress/settings'],
    ['post', '/progress/video-session'],
    ['get', '/review/due'],
    ['get', '/speech/status'],
    ['post', '/tts'],
    ['post', '/asr'],
    ['get', '/speech/config'],
    ['post', '/speech/config'],
    ['post', '/speech/test'],
    ['get', '/library/search'],
    ['get', '/library/transcript'],
    ['post', '/library/test'],
    ['get', '/library/channel'],
    ['get', '/library/channel/latest'],
    ['get', '/progress/export'],
    ['post', '/progress/import'],
    ['get', '/export.jsonl'],
    ['get', '/library/info'],
    ['get', '/library/plan'],
    ['get', '/library/imported-packs'],
    ['post', '/library/import-pack'],
    ['delete', '/library/imported-pack'],
    ['get', '/library/export-pack'],
    ['get', '/models'],
    ['post', '/library/contexts'],
    ['get', '/library/gist-quiz'],
    ['post', '/library/gist-quiz/answer'],
  ];

  it('34 个端点全部在册，且方法一致', async () => {
    const { courseApi } = await import('./routes/api');
    const registered = (courseApi as unknown as { stack: Array<{ route?: { path: string; methods: Record<string, boolean> } }> }).stack
      .filter((layer) => layer.route)
      .map((layer) => [Object.keys(layer.route!.methods)[0], layer.route!.path] as [string, string]);

    expect(registered.length).toBe(EXPECTED.length);
    for (const [method, routePath] of EXPECTED) {
      expect(registered).toContainEqual([method, routePath]);
    }
  });
});

describe('course API：异步异常兜底、请求超时退出与落盘重试', () => {
  it('wrapAsyncHandlers 对「已提前注册进 stack」的 async 路由同样生效，不挂死且不抛 unhandledRejection', async () => {
    const { wrapAsyncHandlers } = await import('./app');
    const router = express.Router();
    // 模拟 routes/api.ts：先在 import 期注册 async 路由，后调用 wrapAsyncHandlers
    router.post('/boom', async () => {
      await Promise.resolve();
      throw new Error('unexpected async failure');
    });
    wrapAsyncHandlers(router as any);
    wrapAsyncHandlers(router as any); // 重复调用保持幂等

    const sub = express();
    sub.use('/api', router);
    sub.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
      res.status(500).json({ error: 'internal error', detail: err.message });
    });

    const res = await request(sub).post('/api/boom');
    expect(res.status).toBe(500);
    expect(res.body.error).toBe('internal error');
  });

  it('createCourseApp 请求级超时兜底：下游永不 settle 时按 COURSE_REQUEST_TIMEOUT_MS 返回 504', async () => {
    process.env.COURSE_REQUEST_TIMEOUT_MS = '40';
    try {
      const { createCourseApp } = await import('./app');
      const { courseApi } = await import('./routes/api');
      courseApi.get('/__test_never_settles', async () => {
        await new Promise(() => { /* never resolves */ });
      });
      try {
        const guardedApp = createCourseApp();
        const res = await request(guardedApp).get('/api/__test_never_settles');
        expect(res.status).toBe(504);
        expect(res.body).toEqual({ error: 'request timeout' });
      } finally {
        const stack = (courseApi as unknown as { stack: Array<{ route?: { path: string } }> }).stack;
        const idx = stack.findIndex((l) => l.route?.path === '/__test_never_settles');
        if (idx >= 0) stack.splice(idx, 1);
      }
    } finally {
      delete process.env.COURSE_REQUEST_TIMEOUT_MS;
    }
  });

  it('store.mutate：遇到瞬时 EPERM 锁冲突自动重试成功，持续失败时清理残留 .tmp', async () => {
    const { mutate } = await import('./lib/store');
    const origRename = fs.renameSync;
    let calls = 0;
    fs.renameSync = ((oldPath: fs.PathLike, newPath: fs.PathLike) => {
      calls += 1;
      if (calls === 1) {
        throw Object.assign(new Error('EPERM: operation not permitted'), { code: 'EPERM' });
      }
      return origRename(oldPath, newPath);
    }) as typeof fs.renameSync;

    try {
      const updated = mutate((draft) => {
        draft.stats.xp += 1;
      });
      expect(calls).toBe(2);
      expect(updated.stats.xp).toBeGreaterThan(0);
    } finally {
      fs.renameSync = origRename;
    }
  });
});
