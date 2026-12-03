// @vitest-environment node
// api.ts 移植单测（design W6）：缓存与回退、五个 POST 失败语义、库/频道/词库端点。
// 另守两条移植不变量：源码无 /course 前缀字样；请求路径与迁移前逐字一致。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import { signedCatalog } from './catalog-fixture';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const API_SOURCE = path.resolve(__dirname, '..', 'api', 'api.ts');

const COURSES = [
  {
    id: 'ja', flag: '🇯🇵', name: '日语', nativeName: '日本語', tagline: 't', accent: '#f472b6', speechLang: 'ja-JP',
    units: [
      { title: 'U1', lessons: [{ id: 'ja-u1-l1', title: 'L1', screens: [{ type: 'intro', text: 'こんにちは' }] }] },
      { title: 'U2', lessons: [{ id: 'ja-u2-l1', title: 'L2', screens: [] }] },
    ],
    stories: [],
  },
  { id: 'de', flag: '🇩🇪', name: '德语', speechLang: 'de-DE', units: [], stories: [] },
];

const PROGRESS = {
  lessons: {}, phrases: [], review: {}, videoSessions: [],
  stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 },
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

// 每测fresh模块：coursesCache 是模块级单例，必须重置
async function freshApi() {
  vi.resetModules();
  return import('../api/api');
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('fetchCourses：优先走后端，失败回退静态数据，且带缓存', () => {
  it('后端返回 courses 后写入缓存，第二次不再发请求', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/catalog/manifest.json');
      return json(signedCatalog(COURSES));
    });
    const api = await freshApi();
    const first = await api.fetchCourses();
    const second = await api.fetchCourses();
    expect(first.map((c) => c.id)).toEqual(['ja', 'de']);
    expect(second).toBe(first); // 同一份缓存引用
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('离线冷启动时尝试已下载的静态课程；两处都缺失时解释恢复方式', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch')).mockResolvedValueOnce(json(signedCatalog(COURSES)));
    expect(await (await freshApi()).fetchCourses()).toEqual(COURSES);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual(['/api/catalog/manifest.json', '/data/catalog/manifest.json']);
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect((await freshApi()).fetchCourses()).rejects.toThrow(/联网.*课程/);
  });

  it('后端无 courses 字段时回退 /data/catalog/manifest.json', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u === '/api/catalog/manifest.json') return json({});
      if (u === '/data/catalog/manifest.json') return json(signedCatalog(COURSES));
      throw new Error(`unexpected ${u}`);
    });
    const api = await freshApi();
    const courses = await api.fetchCourses();
    expect(courses.map((c) => c.id)).toEqual(['ja', 'de']);
    expect(fetchMock.mock.calls.map((c) => String(c[0]))).toEqual(['/api/catalog/manifest.json', '/data/catalog/manifest.json']);
  });

  it('后端无目录且静态资源缺失时提示恢复方式', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u === '/api/catalog/manifest.json') return json({}); // 无 courses 字段 → 走静态回退
      throw new Error('offline');
    });
    const api = await freshApi();
    await expect(api.fetchCourses()).rejects.toThrow(/联网.*课程/);
  });
  it('无 SW 的首次访问丢弃篡改的 API 清单，并独立校验静态清单', async () => {
    const damaged = { ...signedCatalog(COURSES), courses: [] };
    fetchMock.mockResolvedValueOnce(json(damaged)).mockResolvedValueOnce(json(signedCatalog(COURSES)));
    expect(await (await freshApi()).fetchCourses()).toEqual(COURSES);
    fetchMock.mockResolvedValueOnce(json(damaged)).mockResolvedValueOnce(json({ courses: COURSES }));
    await expect((await freshApi()).fetchCourses()).rejects.toThrow(/联网/);
  });
});

describe('fetchCourse / nextLesson', () => {
  it('按 id 查找，缺失返回 null', async () => {
    fetchMock.mockResolvedValue(json(signedCatalog(COURSES)));
    const api = await freshApi();
    expect((await api.fetchCourse('de'))?.name).toBe('德语');
    expect(await api.fetchCourse('fr')).toBeNull();
  });

  it('nextLesson 跨单元取下一课，末课返回 null', async () => {
    fetchMock.mockResolvedValue(json(signedCatalog(COURSES)));
    const api = await freshApi();
    const ja = await api.fetchCourse('ja');
    expect(api.nextLesson(ja!, 'ja-u1-l1')?.lesson.id).toBe('ja-u2-l1');
    expect(api.nextLesson(ja!, 'ja-u2-l1')).toBeNull();
  });
});

describe('fetchProgress / fetchDueItems', () => {
  it('progress 请求失败回落 { progress: null }', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/progress');
      return json({}, 500);
    });
    const api = await freshApi();
    await expect(api.fetchProgress()).resolves.toEqual({ progress: null });
  });

  it('due 带 courseId 查询参数，失败时返回未知状态', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/review/due?courseId=ja');
      return json({}, 500);
    });
    const api = await freshApi();
    await expect(api.fetchDueItems('ja')).resolves.toBeNull();
  });

  it('due 无参时请求裸路径', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/review/due');
      return json({ items: [{ id: 'ja:x', courseId: 'ja', text: 'x' }] });
    });
    const api = await freshApi();
    expect(await api.fetchDueItems()).toHaveLength(1);
  });
});

describe('五个 POST 失败语义：成功取 progress，任何失败返回 null（不抛出）', () => {
  const posts: [string, (api: Awaited<ReturnType<typeof freshApi>>) => Promise<unknown>, unknown][] = [
    ['postLessonResult', (api) => api.postLessonResult('ja-u1-l1', 'ja', 90), { lessonId: 'ja-u1-l1', courseId: 'ja', score: 90 }],
    ['postPhrase', (api) => api.postPhrase('add', { text: 'x' }), { action: 'add', phrase: { text: 'x' } }],
    ['postReview', (api) => api.postReview({ id: 'i', text: 't' }, true, 'good'), { item: { id: 'i', text: 't' }, correct: true, rating: 'good' }],
    ['postSettings', (api) => api.postSettings({ speechRate: 1 }), { speechRate: 1 }],
    ['postVideoSession', (api) => api.postVideoSession({ videoId: 'v', courseId: 'ja', words: [], initialCoverage: 0, targetCoverage: 0, rewatchCompleted: true }), { videoId: 'v', courseId: 'ja', words: [], initialCoverage: 0, targetCoverage: 0, rewatchCompleted: true }],
  ];
  const URLS = [
    '/api/progress/lesson', '/api/progress/phrase', '/api/progress/review',
    '/api/progress/settings', '/api/progress/video-session',
  ];

  it.each(posts)('%s：POST 成功返回服务端 progress', async (name, call, body) => {
    const url = URLS[posts.findIndex((p) => p[0] === name)];
    fetchMock.mockImplementation(async (u: string, opts: RequestInit) => {
      expect(String(u)).toBe(url);
      expect(opts.method).toBe('POST');
      expect(JSON.parse(String(opts.body))).toEqual(body);
      return json({ progress: { ...PROGRESS, stats: { ...PROGRESS.stats, xp: 42 } } });
    });
    const api = await freshApi();
    expect(await call(api)).toMatchObject({ stats: { xp: 42 } });
  });

  it.each(posts)('%s：网络异常返回 null', async (_name, call) => {
    fetchMock.mockRejectedValue(new Error('offline'));
    const api = await freshApi();
    expect(await call(api)).toBeNull();
  });

  it.each(posts)('%s：HTTP 非 2xx 返回 null', async (_name, call) => {
    fetchMock.mockResolvedValue(json({ error: 'boom' }, 500));
    const api = await freshApi();
    expect(await call(api)).toBeNull();
  });

  it('加入词库复习时向后端传只加入意图', async () => {
    const api = await freshApi();
    const item = { id: 'ja:空', text: '空' };
    fetchMock.mockResolvedValueOnce(json({ progress: { review: {} } }));
    await api.enqueueReview(item);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ item, correct: true, enqueueOnly: true });
  });

  it('postReview 不传 rating 时体里没有 rating 键', async () => {
    fetchMock.mockImplementation(async (_u: string, opts: RequestInit) => {
      expect(JSON.parse(String(opts.body))).toEqual({ item: { id: 'i' }, correct: false });
      return json({ progress: PROGRESS });
    });
    const api = await freshApi();
    await api.postReview({ id: 'i' }, false);
  });
});

describe('语料库 / 频道 / 词库端点', () => {
  it('fetchLibrarySearch 透传参数，失败带 error 文案', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/library/search?q=%E3%81%82&courseId=ja&limit=5&captionsOnly=1');
      return json({ videos: [{ videoId: 'v1' }], total: 1, withTarget: 1 });
    });
    const api = await freshApi();
    const data = await api.fetchLibrarySearch('あ', 'ja', { limit: 5 });
    expect(data.videos?.[0].videoId).toBe('v1');

    fetchMock.mockImplementation(async () => json({ error: 'no key' }, 502));
    await expect(api.fetchLibrarySearch('あ')).rejects.toThrow('no key');
  });

  it('fetchTranscript / fetchLibraryPlan 失败文案各自独立', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toContain('/api/library/transcript?video=v1&courseId=ja');
      return json({ error: '字幕炸了' }, 500);
    });
    const api = await freshApi();
    await expect(api.fetchTranscript('v1')).rejects.toThrow('字幕炸了');

    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toContain('/api/library/plan?video=v1&courseId=de');
      return json({ error: '计划炸了' }, 500);
    });
    await expect(api.fetchLibraryPlan('v1', 'de')).rejects.toThrow('计划炸了');
  });

  it('fetchChannel / fetchChannelLatest 走免费接口并抛错', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/library/channel?input=%40EasyGerman');
      return json({ channelId: 'UC123' });
    });
    const api = await freshApi();
    expect((await api.fetchChannel('@EasyGerman')).channelId).toBe('UC123');

    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/library/channel/latest?channel=UC123&limit=12');
      return json({ videos: [] });
    });
    expect((await api.fetchChannelLatest('UC123')).videos).toEqual([]);

    fetchMock.mockImplementation(async () => json({ error: 'nope' }, 400));
    await expect(api.fetchChannelLatest('UC123')).rejects.toThrow('nope');
  });

  it('fetchVocabBank 读静态词库，非 200 抛错', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/data/vocab-bank.json');
      return json({ domains: {}, languages: {} });
    });
    const api = await freshApi();
    await api.fetchVocabBank();

    fetchMock.mockImplementation(async () => json({}, 404));
    await expect(api.fetchVocabBank()).rejects.toThrow('词汇库加载失败（HTTP 404）');
  });

  it('postLibraryTest 原样返回响应体', async () => {
    fetchMock.mockImplementation(async (_u: string, opts: RequestInit) => {
      expect(opts.method).toBe('POST');
      return json({ ok: true, message: '通了' });
    });
    const api = await freshApi();
    expect(await api.postLibraryTest()).toEqual({ ok: true, message: '通了' });
  });

  it('课程包导入 / 覆盖 / 删除走对应接口', async () => {
    const pack = { kind: 'langrock-course-pack', version: 1 };
    fetchMock.mockImplementation(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      if (u === '/api/library/imported-packs') return json({ packs: [{ videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'Bite Size Japanese', sentenceCount: 2, learnPath: '#/library/learn/SmxSCZzV7j0/ja' }] });
      if (u === '/api/library/import-pack') {
        expect(opts.method).toBe('POST');
        return json({ error: '该课程已导入', code: 'PACK_EXISTS', title: 'Bite Size Japanese' }, 409);
      }
      if (u === '/api/library/import-pack?overwrite=1') {
        expect(opts.method).toBe('POST');
        return json({ ok: true, overwritten: true, videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'Bite Size Japanese', sentenceCount: 2, learnPath: '#/library/learn/SmxSCZzV7j0/ja' });
      }
      if (u === '/api/library/imported-pack?video=SmxSCZzV7j0&courseId=ja' && opts.method === 'DELETE') {
        return json({ ok: true, videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'Bite Size Japanese', sentenceCount: 2, learnPath: '#/library/learn/SmxSCZzV7j0/ja' });
      }
      throw new Error(`unexpected ${u} ${opts.method}`);
    });
    const api = await freshApi();
    expect((await api.fetchImportedPacks())[0].videoId).toBe('SmxSCZzV7j0');
    await expect(api.importCoursePack(pack)).rejects.toMatchObject({ code: 'PACK_EXISTS', title: 'Bite Size Japanese' });
    expect((await api.importCoursePack(pack, { overwrite: true })).overwritten).toBe(true);
    expect((await api.deleteImportedPack('SmxSCZzV7j0', 'ja')).ok).toBe(true);
  });

  it('fetchLibraryPlan 仅在明确选择时带 recompute', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      expect(String(url)).toBe('/api/library/plan?video=v1&courseId=de&recompute=1');
      return json({ pack: { source: 'pack-recomputed' }, analysis: { keyWords: [] } });
    });
    const api = await freshApi();
    expect((await api.fetchLibraryPlan('v1', 'de', { recompute: true })).pack?.source).toBe('pack-recomputed');
  });
});

describe('移植不变量', () => {
  it('api.ts 源码不含 course 网关前缀字样（前缀由 course.html 挂载适配器负责）', () => {
    const src = fs.readFileSync(API_SOURCE, 'utf8');
    // 注意不能用裸 '/course' 断言：'/api/courses'、'/data/courses.json' 都合法。
    // 要禁的是挂载前缀形态（'/course' + '/' 或引号包裹的 '/course'）。
    expect(src).not.toMatch(/['"`]\/course(\/|['"`])/);
    expect(src).not.toContain("'/course'");
  });
});
