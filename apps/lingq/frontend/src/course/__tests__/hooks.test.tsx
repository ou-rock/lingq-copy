// @vitest-environment jsdom
// hooks.ts 单测（design W7）：useSyncExternalStore 订阅/取消/快照稳定性/乐观更新可见性。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

const COURSES = [{ id: 'ja', name: '日语', speechLang: 'ja-JP', units: [] }];
const PROGRESS = {
  lessons: {}, phrases: [], review: {}, videoSessions: [],
  stats: { streak: 2, xp: 7, dailyGoal: 3, todayCount: 1 },
  settings: { speechRate: 0.9 },
};

// 同一 registry 里取 store 与 hooks——resetModules 之后分别 import 会得到两个 store 实例。
async function freshModules() {
  vi.resetModules();
  const store = await import('../store/store');
  const hooks = await import('../store/hooks');
  return { store, hooks };
}

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  // React 18 要求显式声明 act 环境，否则每次 act 都告警且批量更新语义不保证
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const text = () => container.textContent || '';

describe('useCourseState', () => {
  it('初始渲染 + store 变化驱动重渲染（订阅生效）', async () => {
    const { store, hooks } = await freshModules();
    function Probe() {
      const s = hooks.useCourseState();
      return <span>{`ready=${s.ready} due=${s.dueCount} rate=${s.settings.speechRate}`}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    expect(text()).toBe('ready=false due=null rate=0.75');

    await act(async () => { store.setDueCount(4); });
    expect(text()).toBe('ready=false due=4 rate=0.75');
  });

  it('卸载后取消订阅：store 再变化不触发渲染（无 setState-on-unmounted 警告）', async () => {
    const { store, hooks } = await freshModules();
    let renders = 0;
    function Probe() {
      renders += 1;
      const due = hooks.useDueCount();
      return <span>{due}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    expect(renders).toBe(1);
    await act(async () => { root.unmount(); });
    await act(async () => { store.setDueCount(9); });
    expect(renders).toBe(1); // 卸载后不再渲染
  });
});

describe('选择器钩子：快照引用稳定，不虚假重渲染', () => {
  it('useSettings 只在 settings 切片变化时重渲染', async () => {
    const { store, hooks } = await freshModules();
    let renders = 0;
    function Probe() {
      renders += 1;
      const rate = hooks.useSettings().speechRate;
      return <span>{rate}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    expect(renders).toBe(1);

    await act(async () => { store.setDueCount(1); }); // 无关切片变化
    expect(renders).toBe(1);

    await act(async () => { store.updateSettings({ speechRate: 1.5 }); });
    expect(renders).toBe(2);
    expect(text()).toBe('1.5');
  });

  it('useStats 无进度时兜底引用稳定', async () => {
    const { store, hooks } = await freshModules();
    const seen: unknown[] = [];
    function Probe() {
      const s = hooks.useStats();
      seen.push(s);
      return <span>{s.streak}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    await act(async () => { store.setDueCount(1); }); // 不涉进度
    expect(seen.length).toBe(1);
    expect(seen[0]).toEqual({ streak: 0, xp: 0, dailyGoal: 1, todayCount: 0 });
  });
});

describe('useProgress / initState', () => {
  it('initState 完成后 ready 与统计上屏', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => json({ progress: PROGRESS })));
    const { store, hooks } = await freshModules();
    function Probe() {
      const s = hooks.useCourseState();
      const stats = hooks.useStats();
      return <span>{`ready=${s.ready} xp=${stats.xp} courses=${s.courses.length}`}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    await act(async () => { await store.initState(COURSES); });
    expect(text()).toBe('ready=true xp=7 courses=1');
  });
});

describe('updateSettings 乐观更新对 UI 立即可见', () => {
  it('POST 未 resolve 前新值已上屏；回包后服务端值覆盖', async () => {
    let resolvePost: (r: Response) => void = () => {};
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { resolvePost = resolve; })));
    const { store, hooks } = await freshModules();
    function Probe() {
      const settings = hooks.useSettings();
      return <span>{`${settings.tone}/${settings.kanaMode}`}</span>;
    }
    await act(async () => { root.render(<Probe />); });
    expect(text()).toBe('neutral/standard');

    let settled = false;
    await act(async () => {
      store.updateSettings({ tone: 'polite' }).then(() => { settled = true; });
      await Promise.resolve(); // 让乐观 set 先跑完
    });
    expect(text()).toBe('polite/standard'); // 乐观值已可见
    expect(settled).toBe(false);

    await act(async () => {
      resolvePost(json({ progress: { ...PROGRESS, settings: { tone: 'polite', kanaMode: 'furigana' } } }));
      await Promise.resolve();
    });
    expect(settled).toBe(true);
    expect(text()).toBe('polite/furigana'); // 服务端回包覆盖
  });
});
