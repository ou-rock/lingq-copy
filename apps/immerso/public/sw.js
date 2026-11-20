// 沉浸语 Service Worker：离线应用外壳 + 音频离线缓存（Audio Companion 轻量版）。
// 策略：
//   静态资源（js/css/课程数据/图标）  → cache-first（版本化外壳缓存）
//   导航请求（SPA）                  → network-first，失败回退到缓存的 index.html
//   /api/*                           → network-first，失败回退缓存（离线只读）
//   /api/tts 音频                    → cache-first（内容哈希寻址，可安全长期缓存）
// SHELL_ASSETS 保持为可 JSON.parse 的字面量，tests/pwa.test.js 会校验它与真实文件一致。
const SHELL_VERSION = 'immerso-shell-v1';
const AUDIO_CACHE = 'immerso-audio-v1';

const SHELL_ASSETS = [
  "/",
  "/index.html",
  "/css/style.css",
  "/js/app.js",
  "/js/api.js",
  "/js/audio-pack.js",
  "/js/components.js",
  "/js/speech.js",
  "/js/store.js",
  "/js/vad.js",
  "/js/views/vocab.js",
  "/js/views/course.js",
  "/js/views/dashboard.js",
  "/js/views/lesson.js",
  "/js/views/library.js",
  "/js/views/phrasebook.js",
  "/js/views/review.js",
  "/js/views/roleplay.js",
  "/js/views/settings.js",
  "/js/views/stories.js",
  "/js/views/video.js",
  "/data/courses.json",
  "/data/dialogues.json",
  "/data/vocab-bank.json",
  "/shared/difficulty.js",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_VERSION)
      .then((cache) => cache.addAll(SHELL_ASSETS))
      .catch((err) => console.warn('[sw] 外壳预缓存部分失败', err))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(
        keys.filter((k) => k !== SHELL_VERSION && k !== AUDIO_CACHE).map((k) => caches.delete(k)),
      ))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

function isAudioRequest(url) {
  return url.pathname.startsWith('/api/tts');
}

// 音频缓存键：Cache API 的 put/add/addAll **只接受 GET 作为键**，对 POST 调用会抛
// `TypeError: Request method 'POST' is unsupported`。而 /api/tts 走的是 POST，
// 直接用原请求作键意味着「永远写不进去」（BUG-R24-01：离线音频静默失效 +
// 未处理的 Promise 拒绝）。因此按「URL + 请求体内容」派生一个内容寻址的 GET 键来
// 存取——语义上仍等价于"同一段发音请求复用同一份音频"，且与服务端
// sha1(模型|语言|语速|音色|文本) 磁盘缓存同口径。
async function audioCacheKey(req, url) {
  let body = '';
  try {
    if (typeof req.clone === 'function' && typeof req.text === 'function') {
      body = await req.clone().text();
    }
  } catch { /* 请求体不可读（或测试里的裸对象）时退化为仅按 URL 寻址 */ }
  const raw = `${url.pathname}${url.search}|${body}`;
  let h = 5381;
  for (let i = 0; i < raw.length; i++) h = ((h * 33) ^ raw.charCodeAt(i)) >>> 0;
  return `${url.origin}${url.pathname}?__sw=${h.toString(36)}`;
}

// 供 tests/pwa.test.js 计算同一个缓存键（生产环境无调用方，仅测试钩子）。
self.__audioCacheKey = audioCacheKey;

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return; // 外部资源（YouTube/字体）不走缓存
  // 只拦截 GET；例外：/api/tts 的 POST 也缓存（响应由请求体内容哈希寻址，可安全复用）
  if (req.method !== 'GET' && !(req.method === 'POST' && isAudioRequest(url))) return;

  // 音频：cache-first（键为内容寻址的 GET URL，见 audioCacheKey）
  if (isAudioRequest(url)) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const key = await audioCacheKey(req, url);
        const hit = await cache.match(key);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) {
          try { await cache.put(key, res.clone()); } catch { /* 配额/隐私模式不致命 */ }
        }
        return res;
      }).catch(() => new Response('', { status: 504 })),
    );
    return;
  }

  // 导航：network-first，离线回退到应用外壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(() => caches.match('/index.html').then((r) => r || Response.error())),
    );
    return;
  }

  // 其他同源资源：cache-first， Miss 时回源并写入缓存
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic') {
          const copy = res.clone();
          caches.open(SHELL_VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match('/index.html'));
    }),
  );
});
