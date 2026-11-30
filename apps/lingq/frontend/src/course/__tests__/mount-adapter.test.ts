// @vitest-environment node
// 挂载适配器守卫（design W16）：course.html 的两段内联脚本在 vm 里真跑，
// 覆盖 /course 与 /course/ 两种入口（以及独立部署根路径的不改写形态）。
// 复刻旧 frontend-audit.mjs 的 mount-adapter 单测，并新增 L1 两处修正的验证。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COURSE_HTML = path.resolve(__dirname, '..', '..', '..', 'course.html');
const html = fs.readFileSync(COURSE_HTML, 'utf8');

// 抽出两段内联脚本（按注释锚点定位，避免误取 module 脚本）
function extractScript(anchor: string): string {
  const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  const found = scripts.find((s) => s.includes(anchor));
  if (!found) throw new Error(`course.html 找不到含「${anchor}」的内联脚本`);
  return found;
}

const ADAPTER_SRC = extractScript('挂载适配器');
const SW_SRC = extractScript('Service Worker');

/** 在假浏览器全局里跑适配器脚本，返回可观测的调用记录。 */
async function runAdapter(pathname: string) {
  const fetched: string[] = [];
  const replaced: string[] = [];
  const clickListeners: ((e: unknown) => void)[] = [];
  const registered: { url: string; options?: { scope?: string } }[] = [];
  const claimed: unknown[] = [];
  const loadListeners: (() => void)[] = [];

  const location = {
    pathname,
    search: '?x=1',
    hash: '#/lesson/ja/ja-u1-l1',
    startsWith: (p: string) => pathname.startsWith(p),
  };
  const sandbox = {
    location,
    history: {
      replaceState: (_s: unknown, _t: string, url: string) => { replaced.push(url); },
    },
    navigator: {
      serviceWorker: {
        controller: null,
        register: (url: string, options?: { scope?: string }) => {
          registered.push({ url, options });
          return Promise.resolve({ active: { postMessage: (msg: unknown) => { claimed.push(msg); } } });
        },
      },
    },
    window: {
      location,
      addEventListener: (type: string, fn: () => void) => { if (type === 'load') loadListeners.push(fn); },
      fetch: (input: string) => { fetched.push(input); return Promise.resolve(); },
    },
    document: {
      addEventListener: (type: string, fn: (e: unknown) => void) => { if (type === 'click') clickListeners.push(fn); },
    },
    console,
  };
  vm.createContext(sandbox);
  vm.runInContext(SW_SRC, sandbox); // SW 脚本含 L1 修正，先跑
  vm.runInContext(ADAPTER_SRC, sandbox);
  // SW 注册挂在 window load 上——触发它
  for (const fn of loadListeners) fn();
  // register 的 .then（claim 分支）是微任务——推进一拍再观测
  await Promise.resolve();
  return { fetched, replaced, registered, claimed, clickListeners, location, window: sandbox.window };
}

describe('挂载适配器：/course 挂载态', () => {
  it('/course（无尾斜杠）：replaceState 规范化 + fetch/锚点加前缀', async () => {
    const h = await runAdapter('/course');
    // L1 修正 1：先规范化到 /course/（search 与 hash 原样拼接）
    expect(h.replaced).toEqual(['/course/?x=1#/lesson/ja/ja-u1-l1']);
    // fetch 前缀
    h.window.fetch('/api/courses');
    h.window.fetch('/data/courses.json');
    h.window.fetch('/api/tts');
    expect(h.fetched).toEqual(['/course/api/courses', '/course/data/courses.json', '/course/api/tts']);
  });

  it('/course/（带尾斜杠）：不重复规范化，前缀照加', async () => {
    const h = await runAdapter('/course/');
    expect(h.replaced).toEqual([]); // 已规范化，不再 replaceState
    h.window.fetch('/api/progress');
    expect(h.fetched).toEqual(['/course/api/progress']);
  });

  it('绝对路径锚点点击时加前缀（导出/导入链接）', async () => {
    const h = await runAdapter('/course');
    const anchor = {
      getAttribute: (name: string) => (name === 'href' ? '/api/progress/export' : null),
      href: '/api/progress/export',
    };
    h.clickListeners[0]({ target: { closest: (sel: string) => (sel.startsWith('a[href^="/api"]') ? anchor : null) } });
    expect(anchor.href).toBe('/course/api/progress/export');
  });

  it('非 /api|/data 开头的 fetch 不改写', async () => {
    const h = await runAdapter('/course');
    h.window.fetch('/js/app.js');
    h.window.fetch('https://example.com/x');
    expect(h.fetched).toEqual(['/js/app.js', 'https://example.com/x']);
  });
});

describe('挂载适配器：独立部署（根路径）不改写', () => {
  it('/ 下 fetch 与锚点原样，SW 以根作用域注册', async () => {
    const h = await runAdapter('/');
    expect(h.replaced).toEqual([]);
    h.window.fetch('/api/courses');
    expect(h.fetched).toEqual(['/api/courses']);
    // SW 注册：无 scope 参数（独立部署）
    expect(h.registered).toEqual([{ url: '/sw.js', options: undefined }]);
    // L1 修正 2：controller 为空而 active 就绪 → claim
    expect(h.claimed).toEqual([{ type: 'claim' }]);
  });

  it('/course 挂载态：SW 以 /course/ 作用域注册', async () => {
    const h = await runAdapter('/course/');
    expect(h.registered).toEqual([{ url: '/sw.js', options: { scope: '/course/' } }]);
  });
});
