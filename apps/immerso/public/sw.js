// 沉浸语 Service Worker：离线应用外壳 + 音频离线缓存（Audio Companion 轻量版）。
// 策略：
//   静态资源（js/css/课程数据/图标）  → cache-first（版本化外壳缓存）
//   导航请求（SPA）                  → network-first，失败回退到缓存的 index.html
//   课程目录、词图清单、进度与到期队列 → network-first，断网回退到最新缓存
//   /api/tts 音频                    → cache-first（内容哈希寻址，可安全长期缓存）
//
// 本文件是 course-shell-plugin.ts 的 codegen 模板：两个占位符由构建期替换——
//   SHELL_VERSION 行 → v2-<djb2(资产清单)>（外壳版本，激活时清理旧版缓存）
//   SHELL_ASSETS 数组 → JSON 数组字面量（保持可 JSON.parse，守卫套件校验与真实产物一致）
// SHELL_ASSETS 保持为可 JSON.parse 的字面量，守卫套件校验它与真实产物一致。
const SHELL_VERSION = 'v2-1d0vn53';
const AUDIO_CACHE = 'langrock-standalone-public-audio-v2';
const learningSnapshots = new Map();

const SHELL_ASSETS = [
  "/js/course-BfuuNePn.css",
  "/js/course-ENRd0H0u.js",
  "/js/sha2-BvyLhvwn.js",
  "/index.html",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/shared/difficulty.js",
  "/js/shell-8a5cf0e098f457baba1fcaa4229d82367b8498012cf911a5ebb7ac580c16ef6a.html"
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(SHELL_VERSION)
      .then(async cache => {
        const shellDocument = SHELL_ASSETS.find(url => /^\/js\/shell-[a-f0-9]{64}\.html$/.test(url));
        await cache.addAll(shellDocument ? SHELL_ASSETS.filter(url => url !== '/index.html') : SHELL_ASSETS);
        if (shellDocument) await cache.put('/index.html', await cache.match(shellDocument));
        const manifest = await networkManifest();
        await (await catalogCache()).put(catalogBase() + 'preview', manifestResponse(manifest));
      })
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    // The preceding shell can still have open tabs. Their hashed scripts and
    // legacy full-library cache must remain available throughout migration.
    cleanLegacyPrivateSnapshots().then(() => self.clients.claim()),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
  // L1 修正（第三处偏差）：course.html 注册 SW 后发现本页未受控（controller 为空）
  // 而 SW 已激活时，postMessage({type:'claim'}) 让当前页面立即纳入控制——
  // 否则挂载态下（门户 /course 无尾斜杠进入）首屏整轮没有 SW 护航。
  if (event.data && event.data.type === 'claim') self.clients.claim();
  if (event.data?.type === 'sync-catalog') {
    event.waitUntil(syncCatalog(event.data.keepCaches === true).then(version => event.ports[0]?.postMessage({ version }),
      error => { console.warn('[sw] 离线课程待续传', error); event.ports[0]?.postMessage({ error: String(error) }); }));
  }
});

// Content-addressed files are shared between consecutive releases. Only the
// single state record below selects an installed directory; staging is invisible.
const objectReads = new Map();
let syncingCatalog;
const catalogBase = () => new URL('data/catalog/', self.registration.scope).href;
const catalogCache = () => caches.open('langrock-course-public-v1:' + self.registration.scope);
const hashPattern = /^[a-f0-9]{64}$/;
const validateDirectory = async function verifyCatalog(manifest, digest2, expectedVersion = "") {
  if (!manifest || typeof manifest !== "object") throw new Error("\u76EE\u5F55\u683C\u5F0F\u65E0\u6548");
  const { version, ...payload } = manifest;
  if (payload.schema !== 1 || !Array.isArray(payload.courses) || !payload.assets || Array.isArray(payload.assets) || typeof payload.assets !== "object" || typeof version !== "string" || !/^[a-f0-9]{64}$/.test(version) || expectedVersion && version !== expectedVersion || version !== await digest2(new TextEncoder().encode(JSON.stringify(payload)))) {
    throw new Error("\u76EE\u5F55\u6821\u9A8C\u5931\u8D25");
  }
  return manifest;
};
const legacyPublicCourses = async function previousPublicCourses(storage) {
  if (!storage) return void 0;
  for (const name of (await storage.keys()).reverse()) {
    if (!/^v2-[a-z0-9]+$/.test(name) && name !== "immerso-shell-v1") continue;
    const response = await (await storage.open(name)).match("/data/courses.json");
    if (response?.ok && !/private|no-store/i.test(response.headers.get("Cache-Control") || "")) return response;
  }
  return void 0;
};
async function cleanLegacyPrivateSnapshots() {
  for (const name of await caches.keys()) {
    if (name === 'immerso-audio-v1') { await caches.delete(name); continue; }
    if (!/^v2-|^immerso-shell-v1$/.test(name)) continue;
    const cache = await caches.open(name);
    for (const request of await cache.keys()) {
      const path = new URL(request.url).pathname;
      if (/^\/(?:course\/api|reader\/api|api\/(?:v1|bridge))\//.test(path) &&
          !/^\/course\/api\/courses(?:\/[^/]+)?\/?$/.test(path)) await cache.delete(request);
    }
  }
}
function manifestResponse(manifest) {
  return Response.json(manifest, { headers: { 'X-Course-Catalog-Version': manifest.version, ETag: '"' + manifest.version + '"' } });
}
async function sha256(bytes) {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}
async function networkManifest(version = '') {
  const res = await fetch(catalogBase() + (version ? 'versions/' + version + '.json' : 'manifest.json'), { cache: 'no-cache', credentials: 'omit' });
  if (!res.ok) throw new Error('目录 HTTP ' + res.status);
  return validateDirectory(await res.json(), sha256, version);
}
function catalogObjects(manifest) {
  const objects = new Set();
  function add(hash, ext) {
    if (!hashPattern.test(hash)) throw new Error('无效资源哈希');
    objects.add(hash + '.' + ext);
  }
  for (const course of manifest.courses) {
    for (const unit of course.units) for (const lesson of unit.lessons) add(lesson.shard, 'json');
    for (const hash of [course.audioShard, course.storiesShard, course.scenesShard]) add(hash, 'json');
  }
  for (const [alias, hash] of Object.entries(manifest.assets)) add(hash, alias.endsWith('.webp') ? 'webp' : 'json');
  return [...objects];
}
async function getObject(cache, name) {
  const url = catalogBase() + 'objects/' + name;
  const hit = await cache.match(url);
  if (hit) return hit;
  if (!objectReads.has(url)) {
    const task = (async () => {
      const res = await fetch(url, { credentials: 'omit' });
      if (!res.ok) throw new Error('资源 HTTP ' + res.status);
      const bytes = await res.arrayBuffer();
      if (await sha256(bytes) !== name.split('.')[0]) throw new Error('资源校验失败 ' + name);
      const verified = new Response(bytes, { headers: { 'Content-Type': name.endsWith('.json') ? 'application/json' : 'image/webp' } });
      await cache.put(url, verified.clone());
      return verified;
    })().finally(() => objectReads.delete(url));
    objectReads.set(url, task);
  }
  return (await objectReads.get(url)).clone();
}
async function readState(cache) {
  return (await cache.match(catalogBase() + 'state'))?.json();
}
async function readCatalog() {
  const cache = await catalogCache();
  try {
    const manifest = await networkManifest();
    const response = manifestResponse(manifest);
    await cache.put(catalogBase() + 'preview', response.clone());
    return response;
  } catch (err) {
    const state = await readState(cache);
    for (const version of [state?.active, state?.previous].filter(Boolean)) {
      const response = await cache.match(catalogBase() + 'versions/' + version + '.json');
      if (response) return response;
    }
    // If upgrading from the monolithic worker, its already-installed package
    // also contains activities for lessons the new worker has yet to stage.
    if (await legacyPublicCourses(caches)) return Response.error();
    return (await cache.match(catalogBase() + 'preview')) || Response.error();
  }
}
function syncCatalog(keepCaches = false) {
  syncingCatalog ??= installCatalog(keepCaches).finally(() => { syncingCatalog = undefined; });
  return syncingCatalog;
}
async function installCatalog(keepCaches) {
  const manifest = await networkManifest();
  const base = catalogBase();
  const cache = await catalogCache();
  const state = await readState(cache);
  if (state?.active === manifest.version) return manifest.version;
  await cache.put(base + 'preview', manifestResponse(manifest));
  const objects = catalogObjects(manifest);
  let index = 0;
  let failure;
  async function download() {
    while (!failure && index < objects.length) {
      try { await getObject(cache, objects[index++]); } catch (err) { failure = err; }
    }
  }
  await Promise.all(Array.from({ length: 6 }, download));
  if (failure) throw failure;
  const previous = state?.active || null;
  await cache.put(base + 'versions/' + manifest.version + '.json', manifestResponse(manifest));
  await cache.put(base + 'state', Response.json({ active: manifest.version, previous }));
  if (previous && !keepCaches) {
    const old = await cache.match(base + 'versions/' + previous + '.json');
    if (old) {
      const keep = new Set([...objects, ...catalogObjects(await old.json())].map(name => base + 'objects/' + name));
      for (const request of await cache.keys()) {
        if (request.url.startsWith(base + 'objects/') && !keep.has(request.url)) await cache.delete(request);
        if (request.url.startsWith(base + 'versions/') && ![previous, manifest.version].some(v => request.url === base + 'versions/' + v + '.json')) await cache.delete(request);
      }
    }
  }
  return manifest.version;
}

function isAudioRequest(url) {
  return url.pathname === '/api/tts' && new URL(self.registration.scope).pathname === '/';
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
  // Normalize the playback and pack callers' default parameters to one key.
  try {
    const { text, lang, speed, voice, tone } = JSON.parse(body);
    body = JSON.stringify([text, lang, speed || 1, voice || '', tone || 'neutral']);
  } catch {}
  const hash = await sha256(new TextEncoder().encode(url.pathname + url.search + '|' + body));
  return `${url.origin}${url.pathname}?__sw=${hash}`;
}

// 按 API 挂载点隔离缓存写入。确认评分后，较早发起的读取不能恢复旧快照。
function updateSnapshot(state, update) {
  state.writes = state.writes
    .then(async () => update(await caches.open(SHELL_VERSION)))
    .catch(() => {});
  return state.writes;
}

async function readSnapshot(state, key) {
  await state.writes;
  try {
    const cache = await caches.open(SHELL_VERSION);
    return (await cache.match(key)) || Response.error();
  } catch {
    return Response.error();
  }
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
  const publicFile = /^\/(?:course\/)?(?:api|data)\/catalog\/(manifest\.json|objects\/([a-f\d]{64}\.(?:json|webp))|versions\/([a-f\d]{64})\.json)$/.exec(url.pathname);
  if (publicFile && req.method === 'GET') {
    if (publicFile[2]) event.respondWith(catalogCache().then(cache => getObject(cache, publicFile[2])).catch(() => Response.error()));
    else if (publicFile[3]) event.respondWith(catalogCache().then(async cache => (await cache.match(catalogBase() + publicFile[1])) ||
      manifestResponse(await networkManifest(publicFile[3]))).catch(() => Response.error()));
    else event.respondWith(readCatalog());
    return;
  }
  const mountedPrivateApi = /^\/(?:course\/api|reader\/api|api\/(?:v1|bridge))(?:\/|$)/.test(url.pathname);
  const publicCourse = /^\/course\/api\/courses(?:\/[^/]+)?\/?$/.test(url.pathname);
  if (mountedPrivateApi && !publicCourse) {
    // The shared origin can change members between requests. Only the server
    // can resolve the HttpOnly session. Never serve an old member's snapshot.
    event.respondWith(fetch(req, { cache: 'no-store' }));
    return;
  }
  const learningRoute = /^(\/(?:course\/)?api)(\/(?:progress(?:\/(?:lesson|review|video-session))?|review\/due))$/.exec(url.pathname);
  if (learningRoute) {
    const [, apiPath, endpoint] = learningRoute;
    const state = learningSnapshots.get(apiPath) || { generation: 0, writes: Promise.resolve() };
    learningSnapshots.set(apiPath, state);
    const progressKey = url.origin + apiPath + '/progress';
    if (req.method === 'POST' && endpoint.startsWith('/progress/')) {
      event.respondWith((async () => {
        const response = await fetch(req);
        if (response.ok) {
          state.generation++;
          await updateSnapshot(state, async (cache) => {
            await cache.delete(url.origin + apiPath + '/review/due', { ignoreSearch: true });
            await cache.put(progressKey, response.clone());
          });
        }
        return response;
      })());
      return;
    }
    if (req.method === 'GET' && (endpoint === '/progress' || endpoint === '/review/due')) {
      const key = endpoint === '/progress' ? progressKey : req;
      const generation = state.generation;
      event.respondWith((async () => {
        let response;
        try {
          response = await fetch(req, { cache: 'no-store' });
        } catch {
          return readSnapshot(state, key);
        }
        if (response.ok && generation === state.generation) {
          await updateSnapshot(state, async (cache) => {
            if (generation === state.generation) await cache.put(key, response.clone());
          });
        }
        return generation === state.generation ? response : readSnapshot(state, key);
      })());
      return;
    }
  }
  if (req.method !== 'GET' && !(req.method === 'POST' && isAudioRequest(url))) return;

  // 课程目录与审核清单独立于前端构建发布。每次联网读取当前版本，断网时使用上次成功的响应。
  const isCourseCatalog = /^\/(?:course\/)?(?:api\/courses(?:\/[^/]+)?|data\/(?:courses|course-levels)\.json)$/.test(url.pathname);
  if (isCourseCatalog || url.pathname.endsWith('/word-images/manifest.json')) {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok) {
          try {
            const cache = await caches.open(SHELL_VERSION);
            await cache.put(req, res.clone());
          } catch { /* 缓存空间不足时仍可使用在线图片。 */ }
        }
        return res;
      } catch {
        const hit = await caches.match(req);
        if (hit) return hit;
        // 安装时预缓存的是根静态别名；网关页面请求同一份公开课程时带 /course 前缀。
        if (url.pathname === '/course/data/courses.json' && !url.search) {
          return (await caches.match('/data/courses.json')) || Response.error();
        }
        return Response.error();
      }
    })());
    return;
  }

  // 音频：cache-first（键为内容寻址的 GET URL，见 audioCacheKey）
  if (isAudioRequest(url)) {
    event.respondWith(
      caches.open(AUDIO_CACHE).then(async (cache) => {
        const key = await audioCacheKey(req, url);
        const hit = await cache.match(key);
        if (hit) return hit;
        const res = await fetch(req);
        if (res.ok && res.headers.get('X-Course-Public-Audio') === 'published' && /\bpublic\b/i.test(res.headers.get('cache-control') || '') &&
            !/private|no-store/i.test(res.headers.get('cache-control') || '')) {
          try {
            const headers = new Headers(res.headers);
            headers.set('X-Course-Offline-Audio', 'stored');
            const stored = new Response(res.clone().body, { headers });
            await cache.put(key, stored.clone());
            return stored;
          } catch { /* 播放仍可使用网络响应，离线包只统计实际写入成功的音频。 */ }
        }
        return res;
      }).catch(() => new Response('', { status: 504 })),
    );
    return;
  }

  // 导航：network-first，离线回退到应用外壳
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req).catch(async () => (await (await caches.open(SHELL_VERSION)).match('/index.html')) || Response.error()),
    );
    return;
  }

  // 其他同源资源：cache-first， Miss 时回源并写入缓存
  if (!/^\/(?:course\/)?(?:js\/|css\/|icons\/|images\/(?:curriculum|course-plates)\/|word-images\/|shared\/difficulty\.js$|manifest\.webmanifest$|data\/(?:dialogues|vocab-bank)\.json$)/.test(url.pathname)) return;
  event.respondWith(
    caches.match(req).then((hit) => {
      if (hit) return hit;
      return fetch(req).then((res) => {
        if (res.ok && res.type === 'basic' && !/private|no-store/i.test(res.headers.get('cache-control') || '')) {
          const copy = res.clone();
          caches.open(SHELL_VERSION).then((cache) => cache.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match('/index.html'));
    }),
  );
});
