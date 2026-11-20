// PWA 测试：manifest 合法性、Service Worker 外壳清单与真实文件一致（防漂移）、
// 图标有效性、index.html 接线完整。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');

const read = (p) => fs.readFileSync(path.join(PUBLIC, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(PUBLIC, p));

// URL 路径 → 磁盘路径（'/data/x' 与 '/shared/x' 由服务端从 shared/ 提供）
function diskPath(urlPath) {
  if (urlPath === '/' || urlPath === '/index.html') return path.join(PUBLIC, 'index.html');
  if (urlPath.startsWith('/data/')) return path.join(ROOT, 'shared', urlPath.slice('/data/'.length));
  if (urlPath.startsWith('/shared/')) return path.join(ROOT, 'shared', urlPath.slice('/shared/'.length));
  return path.join(PUBLIC, urlPath);
}

test('manifest：字段完整且图标文件存在', () => {
  const manifest = JSON.parse(read('manifest.webmanifest'));
  assert.ok(manifest.name && manifest.short_name, '应有名称');
  assert.equal(manifest.start_url, '/');
  assert.equal(manifest.scope, '/');
  assert.equal(manifest.display, 'standalone');
  assert.ok(manifest.background_color && manifest.theme_color, '应有主题色');
  assert.ok(manifest.description, '应有描述');

  const sizes = manifest.icons.map((i) => i.sizes);
  assert.ok(sizes.includes('192x192'), '应有 192 图标');
  assert.ok(sizes.includes('512x512'), '应有 512 图标');
  assert.ok(manifest.icons.some((i) => i.purpose === 'maskable'), '应有 maskable 图标');
  for (const icon of manifest.icons) {
    assert.ok(exists(icon.src.replace(/^\//, '')), `图标文件缺失: ${icon.src}`);
  }
  assert.ok(Array.isArray(manifest.shortcuts) && manifest.shortcuts.length >= 2, '应提供快捷入口');
});

test('图标：合法 PNG 且尺寸与 manifest 声明一致', () => {
  const expected = { 'icons/icon-192.png': 192, 'icons/icon-512.png': 512, 'icons/apple-touch-icon.png': 180 };
  for (const [file, size] of Object.entries(expected)) {
    const buf = fs.readFileSync(path.join(PUBLIC, file));
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${file} 不是合法 PNG`);
    const width = buf.readUInt32BE(16);
    const height = buf.readUInt32BE(20);
    assert.equal(width, size, `${file} 宽度应为 ${size}`);
    assert.equal(height, size, `${file} 高度应为 ${size}`);
  }
});

test('Service Worker：外壳清单与真实文件一一对应（防漂移）', () => {
  const src = read('sw.js');
  const m = src.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/);
  assert.ok(m, 'sw.js 应定义 SHELL_ASSETS 字面量');
  const shell = JSON.parse(m[1]);
  assert.ok(Array.isArray(shell) && shell.length >= 20, '外壳清单过小');

  for (const asset of shell) {
    assert.ok(fs.existsSync(diskPath(asset)), `外壳资源缺失: ${asset}`);
  }

  // public/js 下每个模块都必须在外壳清单中（漏一个就会离线白屏）
  const jsFiles = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const rel = path.relative(PUBLIC, path.join(dir, entry.name));
      if (entry.isDirectory()) walk(path.join(dir, entry.name));
      else if (entry.name.endsWith('.js')) jsFiles.push(`/${rel.split(path.sep).join('/')}`);
    }
  };
  walk(path.join(PUBLIC, 'js'));
  const missing = jsFiles.filter((f) => !shell.includes(f));
  assert.deepEqual(missing, [], '以下前端模块未加入离线外壳');

  // 外壳清单不得有重复项（BUG-R24-02：曾出现 vocab.js / video.js 各重复一遍，
  // include 校验查不出来，但说明清单是手工维护的，重复即漂移信号）
  const dupes = shell.filter((v, i) => shell.indexOf(v) !== i);
  assert.deepEqual([...new Set(dupes)], [], '离线外壳清单存在重复项');
});

test('Service Worker：缓存策略覆盖音频/导航/静态资源', () => {
  const src = read('sw.js');
  assert.ok(src.includes("/api/tts"), '应缓存 TTS 音频（Audio Companion）');
  assert.ok(src.includes("req.mode === 'navigate'"), '导航请求应有离线回退');
  assert.ok(src.includes("caches.match('/index.html')"), '应能回退到应用外壳');
  assert.ok(src.includes('skipWaiting') && src.includes('clients.claim'), '应支持立即激活新版本');
  assert.ok(/req\.method === 'POST' && isAudioRequest/.test(src), 'POST /api/tts 也应缓存（跟读播放走 POST）');
});

// 在模拟的 Service Worker 全局作用域里真正执行 sw.js，验证缓存行为。
// 注意：fake cache 必须**复刻真实 Cache API 的约束**——put/add/addAll 只接受 GET 键，
// 对 POST 抛 TypeError（BUG-R24-01 就是因为旧 fake 来者不拒才漏掉了真机上的静默失效）。
function loadServiceWorker({ network } = {}) {
  const listeners = {};
  const store = new Map(); // key -> Response
  const deleted = [];
  const networkCalls = [];

  const keyOf = (k) => (typeof k === 'string' ? k : k.url);
  const methodOf = (k) => (typeof k === 'string' ? 'GET' : (k.method || 'GET'));

  const openCache = (name) => ({
    match: async (req) => store.get(keyOf(req)) || null,
    put: async (req, res) => {
      if (methodOf(req) !== 'GET') {
        throw new TypeError(`Request method '${methodOf(req)}' is unsupported`);
      }
      store.set(keyOf(req), res);
    },
    addAll: async (urls) => { for (const u of urls) store.set(u, new Response('shell')); },
  });

  const sandbox = {
    console,
    URL,
    Response,
    fetch: async (req) => {
      networkCalls.push(req.url);
      if (network) return network(req);
      return new Response('network', { status: 200 });
    },
    caches: {
      keys: async () => ['immerso-shell-v1', 'immerso-audio-v1', 'stale-cache'],
      open: async (name) => openCache(name),
      delete: async (name) => { deleted.push(name); return true; },
      match: async (req) => store.get(typeof req === 'string' ? req : req.url) || null,
    },
    self: {
      addEventListener: (type, fn) => { (listeners[type] = listeners[type] || []).push(fn); },
      skipWaiting: () => {},
      clients: { claim: () => {} },
      location: { origin: 'http://localhost' },
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(read('sw.js'), sandbox);

  const emit = async (type, event) => {
    for (const fn of listeners[type] || []) await fn(event);
    return event;
  };

  return { emit, store, deleted, networkCalls, hooks: sandbox.self };
}

test('Service Worker 行为：安装预缓存、激活清理旧缓存', async () => {
  const sw = loadServiceWorker();
  const installEvent = { waitUntil: (p) => p };
  await sw.emit('install', installEvent);
  await installEvent.waitUntil(Promise.resolve());

  const shell = JSON.parse(read('sw.js').match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)[1]);
  for (const asset of shell) {
    assert.ok(sw.store.has(asset), `安装后应缓存 ${asset}`);
  }

  const activateEvent = { waitUntil: (p) => p };
  await sw.emit('activate', activateEvent);
  await activateEvent.waitUntil(Promise.resolve());
  assert.deepEqual(sw.deleted, ['stale-cache'], '应清理非当前版本的旧缓存');
});

test('Service Worker 行为：TTS 音频 cache-first（离线可播放）', async () => {
  const audio = new Response('audio-bytes', { status: 200 });
  const sw = loadServiceWorker({
    network: async () => { throw new Error('offline'); },
  });

  // 预置一条音频缓存：键必须是 sw 派生的内容寻址 GET 键（POST 原请求不能作键，
  // 真实 Cache API 会抛 TypeError——这正是 BUG-R24-01）。
  const ttsReq = { method: 'POST', url: 'http://localhost/api/tts', mode: 'no-cors' };
  const audioKey = await sw.hooks.__audioCacheKey(ttsReq, new URL(ttsReq.url));
  sw.store.set(audioKey, audio);

  const event = { request: ttsReq, respondWith: (p) => { event._res = p; } };
  await sw.emit('fetch', event);
  const res = await event._res;
  assert.equal(await res.text(), 'audio-bytes', '命中的音频缓存应直接返回');
  assert.equal(sw.networkCalls.length, 0, '命中缓存时不应发起网络请求');

  // 未命中时应回源，并把响应写进**内容寻址 GET 键**（而非 POST 原请求）
  const sw2 = loadServiceWorker({ network: async () => new Response('fresh-audio', { status: 200 }) });
  const post2 = { method: 'POST', url: 'http://localhost/api/tts', mode: 'no-cors' };
  const key2 = await sw2.hooks.__audioCacheKey(post2, new URL(post2.url));
  const ev2 = { request: post2, respondWith: (p) => { ev2._res = p; } };
  await sw2.emit('fetch', ev2);
  const res2 = await ev2._res;
  assert.equal(await res2.text(), 'fresh-audio');
  assert.ok(sw2.store.has(key2), '回源后应按内容寻址 GET 键写入音频缓存');
  assert.ok(!sw2.store.has(post2.url), '不得以 POST 原请求为键（真机会抛 TypeError）');

  // GET 的 /api/tts 同样走同一条缓存分支
  const sw3 = loadServiceWorker({ network: async () => new Response('get-audio', { status: 200 }) });
  const get3 = { method: 'GET', url: 'http://localhost/api/tts?x=1', mode: 'no-cors' };
  const ev3 = { request: get3, respondWith: (p) => { ev3._res = p; } };
  await sw3.emit('fetch', ev3);
  assert.equal(await (await ev3._res).text(), 'get-audio');
  assert.equal(await sw3.store.get(await sw3.hooks.__audioCacheKey(get3, new URL(get3.url))).text(), 'get-audio');
});

test('Service Worker 行为：导航请求离线回退到应用外壳', async () => {
  const sw = loadServiceWorker({ network: async () => { throw new Error('offline'); } });
  sw.store.set('/index.html', new Response('<html>shell</html>', { status: 200 }));

  const event = {
    request: { method: 'GET', url: 'http://localhost/#/lesson/ja/ja-u1-l1', mode: 'navigate' },
    respondWith: (p) => { event._res = p; },
  };
  await sw.emit('fetch', event);
  const res = await event._res;
  assert.equal(await res.text(), '<html>shell</html>', '断网导航应回退到应用外壳');
});

test('Service Worker 行为：外部请求不拦截', async () => {
  const sw = loadServiceWorker();
  const event = {
    request: { method: 'GET', url: 'https://www.youtube.com/embed/abc', mode: 'no-cors' },
    respondWith: (p) => { event._res = p; },
  };
  await sw.emit('fetch', event);
  assert.equal(event._res, undefined, '跨域请求不应被 Service Worker 处理');
});

test('index.html：manifest / 图标 / SW 注册接线完整', () => {  const html = read('index.html');
  assert.ok(html.includes('rel="manifest" href="/manifest.webmanifest"'), '应引用 manifest');
  assert.ok(html.includes('name="theme-color"'), '应声明 theme-color');
  assert.ok(html.includes('rel="apple-touch-icon"'), '应提供 apple-touch-icon');
  assert.ok(html.includes("navigator.serviceWorker.register('/sw.js')"), '应注册 Service Worker');
});

test('服务端可访问 PWA 资源（外壳清单逐项 200）', async () => {
  process.env.PROGRESS_STORE_PATH = path.join(ROOT, '..', 'immerso-pwa-test-progress.json');
  const { createApp } = await import('../server/index.js');
  const server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const src = read('sw.js');
    const shell = JSON.parse(src.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)[1]);
    for (const asset of shell) {
      const res = await fetch(`${base}${asset}`);
      assert.equal(res.status, 200, `${asset} 应可访问（HTTP ${res.status}）`);
    }
    const sw = await fetch(`${base}/sw.js`);
    assert.match(sw.headers.get('content-type'), /javascript/, 'sw.js 应以 JS MIME 提供');
    const manifest = await fetch(`${base}/manifest.webmanifest`);
    assert.match(manifest.headers.get('content-type'), /manifest/, 'manifest 应以 webapp manifest MIME 提供');
  } finally {
    server.close();
    fs.rmSync(process.env.PROGRESS_STORE_PATH, { force: true });
    delete process.env.PROGRESS_STORE_PATH;
  }
});
