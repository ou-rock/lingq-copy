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
  "/js/views/vocab.js",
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

self.addEventListener('fetch', (event) => {
  const req = event.request;
  let url;
  try {
    url = new URL(req.url);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return; // 外部资源（YouTube/字体）不走缓存
  // 只拦截 GET；例外：/api/tts 的 POST 也缓存（响应由请求体哈希寻址，可安全复用）
  if (req.method !== 'GET' && !(req.method === 'POST' && isAudioRequest(url))) return;

  // 音频：cache-first（TTS 按 模型|语言|语速|文本 哈希寻址，内容不变）
  if (isAudioRequest(url)) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const hit = await cache.match(req);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok) cache.put(req, res.clone());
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
