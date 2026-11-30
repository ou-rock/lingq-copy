// @vitest-environment node
// store.ts 移植单测（design W7）：订阅/取消、initState 合并、setProgress 防御、
// updateSettings 乐观更新、选择器口径与旧 store.js 一致。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const COURSES = [
  {
    id: 'ja', name: '日语', speechLang: 'ja-JP',
    units: [
      { title: 'U1', lessons: [{ id: 'l1', title: 'L1', screens: [] }, { id: 'l2', title: 'L2', screens: [] }] },
      { title: 'U2', lessons: [{ id: 'l3', title: 'L3', screens: [] }] },
    ],
  },
  { id: 'de', name: '德语', speechLang: 'de-DE', units: [] },
];

const PROGRESS = {
  lessons: { l1: { score: 88 } },
  phrases: [],
  review: {},
  videoSessions: [],
  stats: { streak: 3, xp: 120, dailyGoal: 2, todayCount: 1 },
  settings: { speechRate: 1.2, difficulty: 'hard' },
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

async function freshStore() {
  vi.resetModules();
  return import('../store/store');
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

describe('订阅 / 取消', () => {
  it('订阅后每次 set 都通知；取消后不再通知', async () => {
    const store = await freshStore();
    let calls = 0;
    const unsubscribe = store.subscribe(() => { calls += 1; });
    store.setDueCount(3);
    store.setDueCount(5);
    expect(calls).toBe(2);
    unsubscribe();
    store.setDueCount(7);
    expect(calls).toBe(2);
    expect(store.getState().dueCount).toBe(7);
  });

  it('onStateChange 与 subscribe 同一语义（旧导出名保留）', async () => {
    const store = await freshStore();
    let calls = 0;
    const off = store.onStateChange(() => { calls += 1; });
    store.setDueCount(1);
    off();
    store.setDueCount(2);
    expect(calls).toBe(1);
  });

  it('未变化的切片保持引用（useSyncExternalStore 快照稳定性前提）', async () => {
    const store = await freshStore();
    const before = store.getState();
    const settingsRef = before.settings;
    const progressRef = before.progress;
    store.setDueCount(1);
    const after = store.getState();
    expect(after).not.toBe(before); // 整树换新
    expect(after.settings).toBe(settingsRef); // 未变化切片不换
    expect(after.progress).toBe(progressRef);
  });
});

describe('initState', () => {
  it('拉取进度并按 progress.settings 覆盖默认设置', async () => {
    fetchMock.mockResolvedValue(json({ progress: PROGRESS }));
    const store = await freshStore();
    await store.initState(COURSES);
    const s = store.getState();
    expect(s.courses.map((c) => c.id)).toEqual(['ja', 'de']);
    expect(s.progress?.stats.xp).toBe(120);
    expect(s.ready).toBe(true);
    expect(s.settings.speechRate).toBe(1.2); // 覆盖
    expect(s.settings.difficulty).toBe('hard'); // 覆盖
    expect(s.settings.hints).toBe(true); // 默认保留
    expect(s.settings.tone).toBe('neutral'); // 默认保留
  });

  it('进度为 null 时保留默认设置', async () => {
    fetchMock.mockResolvedValue(json({ progress: null }));
    const store = await freshStore();
    await store.initState(COURSES);
    expect(store.getState().settings).toEqual(store.DEFAULT_SETTINGS);
  });
});

describe('setProgress / updateSettings', () => {
  it('setProgress(null) 是防御性空操作', async () => {
    const store = await freshStore();
    const before = store.getState();
    store.setProgress(null);
    expect(store.getState()).toBe(before);
  });

  it('setProgress 合并 settings 并通知', async () => {
    fetchMock.mockResolvedValue(json({ progress: PROGRESS }));
    const store = await freshStore();
    let calls = 0;
    store.subscribe(() => { calls += 1; });
    store.setProgress(PROGRESS);
    expect(calls).toBe(1);
    expect(store.getState().settings.speechRate).toBe(1.2);
  });

  it('updateSettings：先乐观 emit，再 POST，回包再合并', async () => {
    const order: string[] = [];
    fetchMock.mockImplementation(async (_url: string, opts: RequestInit) => {
      order.push('post');
      expect(JSON.parse(String(opts.body))).toEqual({ tone: 'polite' });
      return json({ progress: { ...PROGRESS, settings: { ...PROGRESS.settings, tone: 'polite', kanaMode: 'furigana' } } });
    });
    const store = await freshStore();
    store.subscribe(() => { order.push('emit'); });
    const promise = store.updateSettings({ tone: 'polite' });
    // POST 未resolve前乐观值已生效
    expect(store.getState().settings.tone).toBe('polite');
    await promise;
    expect(order).toEqual(['emit', 'post', 'emit']);
    // 回包里的服务端设置（kanaMode）覆盖本地
    expect(store.getState().settings.kanaMode).toBe('furigana');
  });

  it('updateSettings：POST 失败（返回 null）时保留乐观值', async () => {
    fetchMock.mockResolvedValue(json({}, 500));
    const store = await freshStore();
    await store.updateSettings({ speechRate: 2 });
    expect(store.getState().settings.speechRate).toBe(2);
  });
});

describe('选择器口径（与旧 store.js 一致）', () => {
  it('lessonDone / lessonScore / courseProgress / stats', async () => {
    fetchMock.mockResolvedValue(json({ progress: PROGRESS }));
    const store = await freshStore();
    await store.initState(COURSES);
    expect(store.lessonDone('l1')).toBe(true);
    expect(store.lessonDone('l2')).toBe(false);
    expect(store.lessonScore('l1')).toBe(88);
    expect(store.lessonScore('l2')).toBeNull();
    expect(store.courseProgress('ja')).toEqual({ done: 1, total: 3, pct: 33 });
    expect(store.courseProgress('fr')).toEqual({ done: 0, total: 0, pct: 0 });
    expect(store.stats().xp).toBe(120);
  });

  it('无进度时 stats 回落默认值', async () => {
    const store = await freshStore();
    expect(store.stats()).toEqual({ streak: 0, xp: 0, dailyGoal: 1, todayCount: 0 });
  });
});
