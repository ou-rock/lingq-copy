// @vitest-environment node
// sw-shell 守卫（design W16）：在模拟的 Service Worker 全局作用域里真跑 sw.js，
// 验证 install 预缓存 / activate 清理旧缓存 / TTS 音频 cache-first（内容寻址 GET 键）/
// 导航离线回退 / 外部请求不拦截 / CLAIM 消息分支。
//
// 跑的是「模板 + codegen」的产物（与 course-shell-plugin 构建期同一函数生成），
// 因此切变前后都稳定；发布态 sw.js 的清单一致性由 pwa.test.ts 守。
// 注意：fake cache 必须**复刻真实 Cache API 的约束**——put/add/addAll 只接受 GET 键，
// 对 POST 抛 TypeError（BUG-R24-01 就是因为旧 fake 来者不拒才漏掉了真机上的静默失效）。
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createHash, webcrypto } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { generateSwSource } from '../assets/sw-codegen.mjs';
import { SHELL_TAIL } from '../../../scripts/course-shell-plugin';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');
const TEMPLATE = path.join(REPO, 'apps', 'lingq', 'frontend', 'src', 'course', 'assets', 'sw.template.js');

// 与构建期同款：模板 + 资产清单 → sw.js 源码
const SHELL_ASSETS = ['/js/course-testhash.js', ...SHELL_TAIL];
const SW_SOURCE = generateSwSource(fs.readFileSync(TEMPLATE, 'utf8'), SHELL_ASSETS);

interface SwRequest {
  method?: string;
  url: string;
  mode?: string;
  text?: () => Promise<string>;
}

interface SwEvent {
  request: SwRequest;
  respondWith: (p: Promise<Response>) => void;
  _res?: Promise<Response>;
}

interface SwSelf {
  addEventListener: (type: string, fn: (event: unknown) => void) => void;
  skipWaiting: () => void;
  clients: { claim: () => void };
  location: { origin: string };
  __audioCacheKey: (req: unknown, url: URL) => Promise<string>;
}

function loadServiceWorker({ network }: { network?: (req: unknown) => Response | Promise<Response> } = {}) {
  const listeners: Record<string, ((event: unknown) => void)[]> = {};
  const store = new Map<string, Response>();
  const deleted: string[] = [];
  const networkCalls: string[] = [];
  const claimed: number[] = [];

  const keyOf = (k: unknown) => (typeof k === 'string' ? k : (k as { url: string }).url);
  const methodOf = (k: unknown) => (typeof k === 'string' ? 'GET' : ((k as { method?: string }).method || 'GET'));

  const openCache = () => ({
    keys: async () => [...store.keys()].map(k => ({ url: new URL(k, 'http://localhost').href })),
    match: async (req: unknown) => store.get(keyOf(req)) || null,
    put: async (req: unknown, res: Response) => {
      if (methodOf(req) !== 'GET') {
        throw new TypeError(`Request method '${methodOf(req)}' is unsupported`);
      }
      store.set(keyOf(req), res);
    },
    delete: async (req: unknown, options?: CacheQueryOptions) => {
      const target = new URL(keyOf(req));
      for (const key of store.keys()) {
        const candidate = new URL(key, target.origin);
        if (candidate.origin === target.origin && candidate.pathname === target.pathname &&
            (options?.ignoreSearch || candidate.search === target.search)) store.delete(key);
      }
    },
    addAll: async (urls: string[]) => { for (const u of urls) store.set(u, new Response('shell')); },
  });

  const sandbox = {
    console,
    crypto: webcrypto, TextEncoder,
    URL,
    Response,
    Headers,
    fetch: async (req: { url: string } | string) => {
      const url = typeof req === 'string' ? req : req.url;
      networkCalls.push(url);
      if (network) return network(req);
      if (url.endsWith('/catalog/manifest.json')) {
        const payload = { schema: 1, courses: [], assets: {} };
        return Response.json({ version: createHash('sha256').update(JSON.stringify(payload)).digest('hex'), ...payload });
      }
      return new Response('network', { status: 200 });
    },
    caches: {
      keys: async () => ['v2-old-shell', 'immerso-audio-v1', 'stale-cache'],
      open: async () => openCache(),
      delete: async (name: string) => { deleted.push(name); return true; },
      match: async (req: unknown) => store.get(typeof req === 'string' ? req : (req as { url: string }).url) || null,
    },
    self: {
      registration: { scope: 'http://localhost/' },
      addEventListener: (type: string, fn: (event: unknown) => void) => {
        (listeners[type] = listeners[type] || []).push(fn);
      },
      skipWaiting: () => {},
      clients: { claim: () => { claimed.push(1); } },
      location: { origin: 'http://localhost' },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(SW_SOURCE, sandbox);

  const emit = async (type: string, event: unknown) => {
    for (const fn of listeners[type] || []) await fn(event);
    return event;
  };

  return { emit, store, deleted, networkCalls, claimed, hooks: sandbox.self as unknown as SwSelf };
}

describe('sw-shell 行为', () => {
  it('安装校验目录与外壳，升级保留之前的外壳缓存', async () => {
    const sw = loadServiceWorker();
    let installed: Promise<unknown> | undefined;
    const installEvent = { waitUntil: (p: Promise<unknown>) => { installed = p; } };
    await sw.emit('install', installEvent);
    await installed;
    for (const asset of SHELL_ASSETS) {
      expect(sw.store.has(asset), `安装后应缓存 ${asset}`).toBe(true);
    }

    let activated: Promise<unknown> | undefined;
    const activateEvent = { waitUntil: (p: Promise<unknown>) => { activated = p; } };
    await sw.emit('activate', activateEvent);
    await activated;
    expect(sw.deleted).toEqual(['immerso-audio-v1']);
  });

  it('TTS 音频 cache-first：命中内容寻址键不发网络；未命中回源并按 GET 键写入', async () => {
    // 离线：预置一条音频缓存（POST 原请求不能作键，真机会抛 TypeError——BUG-R24-01）
    const sw = loadServiceWorker({ network: async () => { throw new Error('offline'); } });
    const ttsReq = { method: 'POST', url: 'http://localhost/api/tts', mode: 'no-cors', text: async () => '{"text":"あ"}' };
    const audioKey = await sw.hooks.__audioCacheKey(ttsReq, new URL(ttsReq.url));
    sw.store.set(audioKey, new Response('audio-bytes', { status: 200 }));

    const event: SwEvent = { request: ttsReq, respondWith: (p) => { event._res = p; } };
    await sw.emit('fetch', event);
    expect(await (await event._res!).text()).toBe('audio-bytes');
    expect(sw.networkCalls).toHaveLength(0);

    // 未命中：回源，并按内容寻址 GET 键写入
    const sw2 = loadServiceWorker({ network: async () => new Response('fresh-audio', { headers: { 'Cache-Control': 'public', 'X-Course-Public-Audio':'published' } }) });
    const post2 = { method: 'POST', url: 'http://localhost/api/tts', mode: 'no-cors', text: async () => '{"text":"い"}' };
    const key2 = await sw2.hooks.__audioCacheKey(post2, new URL(post2.url));
    const ev2: SwEvent = { request: post2, respondWith: (p) => { ev2._res = p; } };
    await sw2.emit('fetch', ev2);
    expect(await (await ev2._res!).text()).toBe('fresh-audio');
    expect(sw2.store.has(key2)).toBe(true);
    expect(sw2.store.has(post2.url)).toBe(false);
  });

  it('GET /api/tts 走同一条缓存分支', async () => {
    const sw = loadServiceWorker({ network: async () => new Response('get-audio', { headers: { 'Cache-Control':'public', 'X-Course-Public-Audio':'published' } }) });
    const get3 = { method: 'GET', url: 'http://localhost/api/tts?x=1', mode: 'no-cors', text: async () => '' };
    const ev3: SwEvent = { request: get3, respondWith: (p) => { ev3._res = p; } };
    await sw.emit('fetch', ev3);
    expect(await (await ev3._res!).text()).toBe('get-audio');
    expect(await sw.store.get(await sw.hooks.__audioCacheKey(get3, new URL(get3.url)))!.text()).toBe('get-audio');
  });

  it('挂载路径离线可读取外壳安装时缓存的公共静态课程', async () => {
    const sw = loadServiceWorker({ network: async () => { throw new Error('offline'); } });
    sw.store.set('/data/courses.json', Response.json({ courses: [{ id: 'ja' }] }));
    const ev: SwEvent = { request: { method: 'GET', url: 'http://localhost/course/data/courses.json' }, respondWith: (p) => { ev._res = p; } };
    await sw.emit('fetch', ev);
    expect(await (await ev._res!).json()).toEqual({ courses: [{ id: 'ja' }] });
  });

  it('导航请求离线回退到应用外壳', async () => {
    const sw = loadServiceWorker({ network: async () => { throw new Error('offline'); } });
    sw.store.set('/index.html', new Response('<html>shell</html>', { status: 200 }));
    const event: SwEvent = {
      request: { method: 'GET', url: 'http://localhost/#/lesson/ja/ja-u1-l1', mode: 'navigate' },
      respondWith: (p) => { event._res = p; },
    };
    await sw.emit('fetch', event);
    expect(await (await event._res!).text()).toBe('<html>shell</html>');
  });

  it.each(['/course/word-images/manifest.json', '/word-images/manifest.json'])(
    '在线获取新审核清单，离线复用最近版本 %s', async pathname => {
      let online = true;
      const sw = loadServiceWorker({ network: () => {
        if (!online) throw new Error('offline');
        return new Response('approved-v2');
      } });
      const url = 'http://localhost' + pathname;
      sw.store.set(url, new Response('approved-v1'));
      const event: SwEvent = { request: { url, method: 'GET' }, respondWith: p => { event._res = p; } };
      await sw.emit('fetch', event);
      expect(await (await event._res!).text()).toBe('approved-v2');
      online = false;
      await sw.emit('fetch', event);
      expect(await (await event._res!).text()).toBe('approved-v2');
    }
  );

  it.each([
    '/course/api/courses', '/course/api/courses/ja', '/course/data/courses.json',
    '/api/courses', '/api/courses/de', '/data/courses.json',
  ])('课程发布覆盖已缓存目录，断网后继续使用最新目录 %s', async pathname => {
    let online = true;
    const sw = loadServiceWorker({ network: () => {
      if (!online) throw new Error('offline');
      return new Response('catalog-v2');
    } });
    const url = 'http://localhost' + pathname;
    sw.store.set(url, new Response('catalog-v1'));
    const event: SwEvent = { request: { url, method: 'GET' }, respondWith: p => { event._res = p; } };
    await sw.emit('fetch', event);
    expect(await (await event._res!).text()).toBe('catalog-v2');
    online = false;
    await sw.emit('fetch', event);
    expect(await (await event._res!).text()).toBe('catalog-v2');
  });

  it.each(['/course/api/progress', '/course/api/progress/export', '/course/api/review/due', '/reader/api/auth/me', '/api/v1/dashboard',
    '/reader/api/tts', '/course/api/tts', '/course/api/progress/api/tts'])(
    '统一入口的个人请求跳过缓存 %s', async pathname => {
      let online = true;
      const sw = loadServiceWorker({ network: () => {
        if (!online) throw new TypeError('offline');
        return new Response('current member');
      } });
      const url = 'http://localhost' + pathname;
      sw.store.set(url, new Response('previous member'));
      const event: SwEvent = { request: { url, method: 'GET' }, respondWith: p => { event._res = p; } };
      await sw.emit('fetch', event);
      expect(await (await event._res!).text()).toBe('current member');
      online = false;
      await sw.emit('fetch', event);
      await expect(event._res!).rejects.toThrow('offline');
    }
  );

  it('私有发音 POST 即使存在先前账户的音频也只走网络；独立私有响应不写缓存', async () => {
    for (const pathname of ['/reader/api/tts', '/course/api/tts', '/api/tts']) {
      const sw = loadServiceWorker({ network: () => new Response('current voice', { headers: { 'Cache-Control':'private, no-store' } }) });
      const request = new Request('http://localhost' + pathname, { method:'POST', body:'{"text":"private test"}' });
      const key = await sw.hooks.__audioCacheKey(request, new URL(request.url));
      if (pathname !== '/api/tts') sw.store.set(key, new Response('old voice'));
      const event: SwEvent = { request, respondWith: p => { event._res = p; } };
      await sw.emit('fetch', event);
      expect(await (await event._res!).text()).toBe('current voice');
      expect(sw.networkCalls).toHaveLength(1);
      if (pathname === '/api/tts') expect(sw.store.has(key)).toBe(false);
    }
  });

  it.each([
    ['', 'lesson'], ['', 'review'], ['', 'video-session'],
  ])('评分写入使旧缓存和迟到队列失效 %s %s', async (mount, endpoint) => {
    let offline = false;
    let releaseOldQueue: (response: Response) => void = () => { throw new Error('GET has not started'); };
    const sw = loadServiceWorker({ network: (request) => {
      const { method, url } = request as SwRequest;
      if (offline) throw new TypeError('offline');
      if (method === 'POST') return Response.json({ progress: { stats: { xp: 12 } } });
      if (url.endsWith('?limit=1')) return new Promise(resolve => { releaseOldQueue = resolve; });
      if (url.includes('/review/due')) return Response.json({ items: [{ id: 'old' }] });
      return Response.json({ progress: { stats: { xp: 10 } } });
    } });
    const send = async (pathname: string, method = 'GET') => {
      const url = 'http://localhost' + mount + '/api' + pathname;
      const event: SwEvent = { request: { url, method }, respondWith: p => { event._res = p; } };
      await sw.emit('fetch', event);
      return event._res!;
    };

    const queue = ['/review/due', '/review/due?courseId=ja', '/review/due?courseId=de'];
    await send('/progress');
    for (const url of queue) await send(url);
    const delayed = send('/review/due?limit=1');
    expect((await send('/progress/' + endpoint, 'POST')).status).toBe(200);
    offline = true;
    releaseOldQueue(Response.json({ items: [{ id: 'stale' }] }));
    expect((await delayed).ok).toBe(false);
    expect(await (await send('/progress')).json()).toEqual({ progress: { stats: { xp: 12 } } });
    for (const url of [...queue, '/review/due?limit=1']) expect((await send(url)).ok).toBe(false);
  });

  it('外部请求不拦截', async () => {
    const sw = loadServiceWorker();
    const event: SwEvent = {
      request: { method: 'GET', url: 'https://www.youtube.com/embed/abc', mode: 'no-cors' },
      respondWith: (p) => { event._res = p; },
    };
    await sw.emit('fetch', event);
    expect(event._res).toBeUndefined();
  });

  it("CLAIM 消息分支：{type:'claim'} → clients.claim()（L1 第三处偏差）", async () => {
    const sw = loadServiceWorker();
    await sw.emit('message', { data: { type: 'claim' } });
    expect(sw.claimed).toEqual([1]);
    // skip-waiting 旧分支不受影响
    await sw.emit('message', { data: 'skip-waiting' });
    expect(sw.claimed).toEqual([1]);
  });
});

describe('sw codegen 与模板', () => {
  it('SHELL_VERSION 为 v2-<djb2>，随资产清单变化', () => {
    const m = SW_SOURCE.match(/const SHELL_VERSION = '([^']+)';/);
    expect(m![1]).toMatch(/^v2-[0-9a-z]+$/);
    const other = generateSwSource(fs.readFileSync(TEMPLATE, 'utf8'), ['/js/other.js', ...SHELL_TAIL]);
    expect(other.match(/const SHELL_VERSION = '([^']+)';/)![1]).not.toBe(m![1]);
  });

  it('SHELL_ASSETS 为可 JSON.parse 字面量且顺序确定（js/css 在前，固定尾部随后）', () => {
    const assets = JSON.parse(SW_SOURCE.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)![1]);
    expect(assets[0]).toBe('/js/course-testhash.js');
    expect(assets.slice(1)).toEqual(SHELL_TAIL);
    expect(assets).not.toContain('/');
  });

  it('模板不含未替换占位符', () => {
    expect(SW_SOURCE).not.toContain('__SHELL_VERSION__');
    expect(SW_SOURCE).not.toContain('__SHELL_ASSETS__');
  });
});
