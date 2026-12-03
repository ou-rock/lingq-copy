// langRock 统一网关（shell）——整个产品的唯一入口（默认 :4310）。
//
// 架构（单一 origin、生产单一进程）：
//   /                      langRock 门户（统一导航 + 仪表盘）
//   /reader/*              reader 模块（原 LingQ）：进程内挂载 backend/dist 应用；
//                         前端产物静态伺服 + SPA fallback。dev 模式下 /reader/api
//                         代理到 reader-api(:3001)、其余代理到 reader-web(:5173)。
//   /course/*              course 模块（原 Immerso）：进程内挂载其 Express 应用；
//                         其前端资产用根绝对路径（/css /js /icons /data /shared …），
//                         故在根路径做别名静态伺服。
//   /api/v1/*              跨模块统一能力（本文件实现，契约见 @langrock/shared contract）
//   /api/bridge/*          旧桥接路径，一版本内别名到 /api/v1/*（兼容期后移除）
//   /health                网关健康检查（不版本化）
import express from 'express';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import shared from '../packages/shared/index.js';
import productionLog from '../apps/lingq/shared/production-log.js';
import httpLogging from '../apps/lingq/shared/http-logging.cjs';
import { immerso, courseUrl, setImmersoBase } from './lib/immerso-client.mjs';
import {
  createLingqLesson, refineSubtitleText, lingqAvailable, lingqLoadError, ensureLingqReady,
} from './lib/lingq-bridge.mjs';
import { toSrt, toPlainText } from './lib/srt.mjs';
import { devProxy, devUpgradeProxy } from './lib/proxy.mjs';
import { mountBugCapture } from './lib/bug-capture.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');

const PORT = Number(process.env.LANGROCK_PORT || process.env.BRIDGE_PORT || 4310);
const DEV = process.env.LANGROCK_DEV === '1';
const READER_API = process.env.READER_API_URL || 'http://127.0.0.1:3001';
const READER_WEB = process.env.READER_WEB_URL || 'http://127.0.0.1:5173';
const IMMERSO_PUBLIC = path.join(REPO_ROOT, 'apps', 'immerso', 'public');
const IMMERSO_CONTENT = path.join(REPO_ROOT, 'apps', 'immerso', 'content');
const IMMERSO_SHARED = path.join(REPO_ROOT, 'apps', 'immerso', 'shared');
const READER_DIST = path.join(REPO_ROOT, 'apps', 'lingq', 'frontend', 'dist');
const READER_DIST_SERVER = path.join(REPO_ROOT, 'apps', 'lingq', 'backend', 'dist', 'server.js');
const SHELL_PUBLIC = path.join(__dirname, 'public');

const today = () => new Date().toISOString().slice(0, 10);
const log = productionLog.createLogger('langrock-shell');

// 自引用基址：默认按配置端口推断；实际监听端口确定后（含测试的随机端口）由 setShellBase 更新。
let SELF_BASE = `http://127.0.0.1:${PORT}`;
export function setShellBase(url) {
  SELF_BASE = url;
  setImmersoBase(url);
}

function envelope(res, status, code, message, extra) {
  return res.status(status).json({ error: { code, message, ...(extra || {}) } });
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });
  const requestLog = httpLogging.requestLogging(log, {
    mounts: ['/api/v1', '/api/bridge', '/course', '/course/api'],
    quietRoutes: ['/health', '/api/bridge/status'],
  });
  app.use((req, res, next) => {
    // The reader records its own HTTP cycle both when embedded and when proxied.
    if (req.path === '/reader' || req.path.startsWith('/reader/')) return next();
    return requestLog(req, res, next);
  });
  mountBugCapture(app, { repoRoot: REPO_ROOT, port: PORT });
  // 注意：这里不能全局挂 express.json。它会先把请求流读干，导致下游
  //   - dev 代理（/reader/*）只能转发出空流却带着 content-length，后端死等不到字节（F-01 挂起）；
  //   - 进程内挂载的 reader(/course) 应用同理（跨 express 大版本时「body 已解析」标记
  //     对不上，下游解析器会硬读已消耗的流而 500：stream is not readable）。
  // 因此 body 解析改为按需挂载：仅 /api/v1、/api/bridge（本文件内的 POST 处理器）。
  // /course 不在此列：其应用（express 4 + body-parser 1）自行解析，limit 在
  // apps/lingq/backend/src/course/app.ts 内统一为 8mb（长字幕课程包）；shell 前置解析反而会抢走流。
  const jsonBody = express.json({ limit: '1mb' });

  /* ---------------- course 模块：进程内挂载 ---------------- */

  let courseApp = null;
  let courseError = null;
  let coursePromise = null;
  // course 服务端已并入 reader 后端：源码在 apps/lingq/backend/src/course，产物是 CJS。
  // 这里只换「被挂载模块的来源」——挂载点 /course、URL 面、无鉴权语义全部不变。
  const COURSE_APP_ENTRY = path.join(REPO_ROOT, 'apps', 'lingq', 'backend', 'dist', 'course', 'app.js');
  const loadCourse = () => {
    if (!coursePromise) {
      // 产物缺失时显式报错，而不是静默 404（course 从「ESM 源码直载」变成「需先 build」）。
      if (!fs.existsSync(COURSE_APP_ENTRY)) {
        courseError = `course 后端产物缺失：${COURSE_APP_ENTRY}（请先执行 npm run build）`;
        coursePromise = Promise.reject(new Error(courseError));
        return coursePromise;
      }
      try {
        // 与 loadReaderApp() 同构：createRequire 直接拿 CJS 命名导出，不依赖
        // cjs-module-lexer 对 ESM→CJS 命名导出的识别。
        const require_ = createRequire(import.meta.url);
        const mod = require_(COURSE_APP_ENTRY);
        courseApp = mod.createCourseApp(resolveCourseOwner);
      } catch (err) {
        courseError = String(err.message || err);
        coursePromise = Promise.reject(err);
        return coursePromise;
      }
      coursePromise = Promise.resolve(courseApp);
    }
    return coursePromise;
  };
  app.use('/course', async (req, res, next) => {
    try {
      await loadCourse();
      courseApp(req, res, next);
    } catch (err) {
      next(err);
    }
  });
  // course 前端资产走根绝对路径（其 index.html 即如此引用）——根路径别名伺服。
  for (const dir of ['css', 'js', 'icons']) {
    app.use(`/${dir}`, express.static(path.join(IMMERSO_PUBLIC, dir)));
  }
  // 内容资源与代码逻辑分离：/data/* 伺服 content/（只读资源），
  // /shared/* 伺服 shared/（前后端共用代码模块）。
  app.use(async (req, res, next) => {
    if (!req.path.startsWith('/data/catalog/')) return next();
    try { await loadCourse(); courseApp(req, res, next); } catch (err) { next(err); }
  });
  app.use('/data', express.static(IMMERSO_CONTENT));
  app.use('/shared', express.static(IMMERSO_SHARED));
  // The standalone course owns '/'. On the gateway its hash routes and SW live under '/course/'.
  app.get('/manifest.webmanifest', async (_req, res) => {
    const manifest = JSON.parse(await fs.promises.readFile(path.join(IMMERSO_PUBLIC, 'manifest.webmanifest'), 'utf8'));
    res.type('application/manifest+json').send({
      ...manifest,
      id: manifest.id ?? manifest.start_url, // Preserve the identity of existing installations.
      start_url: '/course/',
      scope: '/course/',
      shortcuts: manifest.shortcuts.map(shortcut => ({ ...shortcut, url: `/course${shortcut.url}` })),
    });
  });
  app.get('/sw.js', (_req, res, next) => {
    res.sendFile(path.join(IMMERSO_PUBLIC, 'sw.js'), (err) => { if (err) next(err); });
  });
  // course 的 Service Worker 断网导航回退到 /index.html（其 SHELL_ASSETS 里的键）
  app.get('/index.html', (_req, res, next) => {
    res.sendFile(path.join(IMMERSO_PUBLIC, 'index.html'), (err) => { if (err) next(err); });
  });

  /* ---------------- reader 模块：进程内挂载（prod）/ 开发代理（dev） ---------------- */

  let readerApp = null;
  let readerError = null;
  function loadReaderApp() {
    if (readerApp || readerError) return;
    try {
      const require_ = createRequire(import.meta.url);
      readerApp = require_(READER_DIST_SERVER).default;
    } catch (err) {
      readerError = String(err.message || err);
    }
  }

  if (DEV) {
    // dev：/reader/api → reader-api(:3001)，其余 /reader/* → reader-web(:5173)。
    // 注意 express 挂载会把前缀从 req.url 剥掉（app.use('/reader/api') 内 req.url 已是
    // '/auth/setup-status'），因此转发时要补回目标进程期望的前缀。
    app.use('/reader/api', devProxy({ target: READER_API, forwardClient: true, rewrite: (p) => `/api${p}` }));
    app.use('/reader', devProxy({ target: READER_WEB, rewrite: (p) => `/reader${p}` }));
  } else {
    loadReaderApp();
    if (readerApp) {
      // Mount the Express app itself so it inherits the request prototype and
      // Express restores the gateway prototypes when a reader route falls through.
      app.use('/reader', readerApp);
    }
    app.use('/reader', express.static(READER_DIST, { index: false }));
    app.get('/reader/{*path}', (req, res, next) => {
      if (req.method !== 'GET') return next();
      res.sendFile(path.join(READER_DIST, 'index.html'), (err) => { if (err) next(err); });
    });
  }

  /* ---------------- /api/v1/* 跨模块统一能力 ---------------- */

  const selfUrl = (p) => new URL(p, SELF_BASE).href;
  async function selfJSON(p, { cookie, authorization } = {}) {
    const res = await fetch(selfUrl(p), {
      headers: { ...(cookie && { cookie }), ...(authorization && { authorization }) },
      signal: AbortSignal.timeout(15000),
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  }

  async function resolveCourseOwner(req) {
    if (!req.headers.cookie && !req.headers.authorization) return null;
    const session = await selfJSON('/reader/api/auth/me', req.headers);
    if (session.status === 401 || (session.ok && session.data.setupRequired)) return null;
    if (!session.ok || typeof session.data?.user?.id !== 'string') {
      throw Object.assign(new Error('暂时无法确认登录状态。'), { status: 503 });
    }
    return session.data.user.id;
  }

  const v1Status = async (_req, res) => {
    let readerHealth;
    try {
      readerHealth = DEV
        ? await fetch(`${READER_API}/health`, { signal: AbortSignal.timeout(5000) })
            .then((r) => ({ ok: r.ok }))
            .catch((err) => ({ ok: false, error: String(err.message || err) }))
        : await selfJSON('/reader/health').then((r) => ({ ok: r.ok && r.data?.status === 'ok', detail: r.data }));
    } catch (err) {
      readerHealth = { ok: false, error: String(err.message || err) };
    }
    const courseHealth = await immerso.health();
    res.json({
      shell: { ok: true, port: PORT, mode: DEV ? 'dev' : 'prod' },
      reader: {
        ...readerHealth,
        mount: '/reader',
        dist: DEV ? null : { available: !!readerApp, error: readerError },
        lingqDist: { available: lingqAvailable(), error: lingqLoadError() },
      },
      course: { ...courseHealth, mount: '/course' },
      links: { reader: '/reader', course: '/course' },
    });
  };

  const v1Meta = (_req, res) => {
    res.json({
      name: 'langRock',
      tagline: '阅读沉浸 × 互动课程，一个入口',
      apiVersion: shared.contract.API_VERSION,
      modules: shared.contract.MODULES,
      routes: shared.contract.contractRoutes(),
      languages: shared.languages.LANGUAGES,
      links: { reader: '/reader', course: '/course' },
    });
  };

  const v1Dashboard = async (req, res) => {
    const credentials = req.headers;
    res.set('Cache-Control', 'private, no-store');
    const out = {
      date: today(),
      reader: { loggedIn: false },
      course: { ok: false },
    };

    // reader 侧：透传会话 Cookie 调其 auth/me + 分语种统计/待复习数
    try {
      const me = await selfJSON('/reader/api/auth/me', credentials);
      if (me.ok && me.data?.user) {
        out.reader = { loggedIn: true, user: me.data.user, stats: {}, dueCount: {} };
        for (const code of ['ja', 'de', 'zh']) {
          const target = shared.languages.toTargetLanguage(code);
          if (!target) continue;
          const [stats, due] = await Promise.all([
            selfJSON(`/reader/api/stats/${target}`, credentials).catch(() => null),
            selfJSON(`/reader/api/review/${target}/count`, credentials).catch(() => null),
          ]);
          if (stats?.ok) out.reader.stats[code] = stats.data;
          if (due?.ok) out.reader.dueCount[code] = due.data;
        }
      }
    } catch { /* reader 不可用时仪表盘降级 */ }

    // course 侧：进度 + 到期复习
    try {
      const [progress, due] = await Promise.all([
        selfJSON('/course/api/progress', credentials),
        selfJSON('/course/api/review/due', credentials),
      ]);
      out.course = {
        ok: progress.ok && due.ok,
        streak: progress.data?.progress?.stats?.streak ?? null,
        lessonsCompleted: progress.data?.progress?.lessons
          ? Object.keys(progress.data.progress.lessons).length
          : 0,
        dueCount: due.data?.items?.length ?? 0,
      };
    } catch (err) {
      out.course = { ok: false, error: String(err.message || err) };
    }

    res.json(out);
  };

  const v1ReviewToday = async (req, res) => {
    const { courseId = 'ja' } = req.query;
    res.set('Cache-Control', 'private, no-store');
    if (!shared.languages.isCourseCode(courseId)) {
      return envelope(res, 400, 'UNSUPPORTED_COURSE', `不支持的 courseId：${courseId}`, {
        supported: shared.languages.LANGUAGES.map((l) => l.code),
      });
    }
    const items = [];

    const language = shared.languages.toTargetLanguage(courseId);
    const [reader, course] = await Promise.all([
      selfJSON('/reader/api/review/' + encodeURIComponent(language), req.headers).catch(() => null),
      selfJSON('/course/api/review/due?courseId=' + encodeURIComponent(courseId), req.headers).catch(() => null),
    ]);
    const readerCards = reader?.ok && Array.isArray(reader.data) ? reader.data : null;
    const courseCards = course?.ok && Array.isArray(course.data?.items) ? course.data.items : null;
    for (const card of readerCards || []) {
      items.push({
        source: 'reader',
        id: card.id || card.word_id || card.word || card.term || card.text,
        text: card.term || card.word || card.text || '',
        lang: courseId,
        url: '/reader/review/' + language,
      });
    }

    // course 到期词（Leitner，含课程词汇与视频攻克词）
    for (const item of courseCards || []) {
      items.push({
        source: item.source === 'video' ? 'course-video' : 'course',
        id: item.id,
        text: item.text,
        scene: item.scene,
        lang: courseId,
        url: '/course/#/review',
      });
    }

    const bothUnavailable = !readerCards && !courseCards;
    res.status(bothUnavailable ? 503 : 200).json({
      date: today(),
      courseId,
      complete: Boolean(readerCards && courseCards),
      sources: { reader: readerCards ? 'ok' : 'unavailable', course: courseCards ? 'ok' : 'unavailable' },
      ...(bothUnavailable && { error: { code: 'REVIEW_UNAVAILABLE', message: '阅读与课程复习暂时均无法读取，请稍后重试。' } }),
      total: items.length,
      bySource: items.reduce((acc, i) => ({ ...acc, [i.source]: (acc[i.source] || 0) + 1 }), {}),
      items,
    });
  };

  const v1ImportYoutube = async (req, res) => {
    const { video, courseId = 'ja', mode = 'srt' } = req.body || {};
    if (!video) return envelope(res, 400, 'VIDEO_REQUIRED', 'video is required（YouTube ID 或链接）');
    if (!shared.languages.isCourseCode(courseId)) {
      return envelope(res, 400, 'UNSUPPORTED_COURSE', `不支持的 courseId：${courseId}`, {
        supported: shared.languages.LANGUAGES.map((l) => l.code),
      });
    }

    try {
      const session = await selfJSON('/reader/api/auth/me', {
        cookie: req.headers.cookie, authorization: req.headers.authorization,
      });
      if (!session.ok && session.status !== 401) {
        return envelope(res, 502, 'IMPORT_FAILED', '暂时无法确认阅读器登录状态，请稍后重试。');
      }
      const ownerId = session.data?.user?.id;
      if (!session.ok || !ownerId) {
        return envelope(res, 401, 'LOGIN_REQUIRED', '请先登录阅读器，再导入字幕。');
      }
      // 1) course：字幕采集（免费端点 + 断句清洗 + 语种指定）
      const transcript = await immerso.transcript(video, courseId);
      const sentences = transcript.sentences || [];
      if (!sentences.length) {
        return envelope(res, 422, 'NO_TRANSCRIPT', '该视频没有可用字幕');
      }

      // 2) 清洗时间戳并将截断字幕拼接成完整通顺的句子（不再写入原始 SRT 时间戳）
      const title = transcript.title || `YouTube ${video}`;
      const content = await refineSubtitleText(sentences, courseId);

      // 3) reader：创建课程（自动分词/振假名/阅读数据入库）
      const lesson = await createLingqLesson({
        text: content,
        lang: courseId,
        title,
        userId: ownerId,
      });

      res.json({
        ok: true,
        lesson: {
          id: lesson.id,
          title: lesson.title,
          language: lesson.language,
          url: `/reader/lessons/${lesson.id}`,
        },
        source: {
          videoId: transcript.videoId || video,
          title,
          lang: transcript.lang || courseId,
          sentences: sentences.length,
          cached: !!transcript.cached,
        },
        flow: 'course-transcript → srt → reader-import',
      });
    } catch (err) {
      const msg = String(err.message || err);
      const status = msg.includes('course 502') || msg.includes('course 4') ? 502 : 500;
      return envelope(res, status, 'IMPORT_FAILED', msg);
    }
  };

  const v1Tts = async (req, res) => {
    // voice/tone 必须透传：course 侧 StepFun 的音色与「调」全在这两个参数上，
    // 丢掉它们等于把统一发音降级成默认音色 + 中性语调（README 宣称的
    // 「统一语音合成」因此与实现不符）。
    const {
      text, lang = 'ja-JP', speed = 1, voice, tone = 'neutral',
    } = req.body || {};
    if (!text) return envelope(res, 400, 'TEXT_REQUIRED', 'text is required');
    try {
      const upstream = await fetch(courseUrl('/api/tts'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, lang, speed, voice, tone }),
        signal: AbortSignal.timeout(30000),
      });
      if (!upstream.ok) {
        const data = await upstream.json().catch(() => ({}));
        return res.status(upstream.status).json({
          error: { code: 'TTS_FAILED', message: data.error || 'tts failed', fallback: data.fallback || 'browser' },
        });
      }
      // 缓存命中标记一并透出，便于确认没有重复计费
      const cache = upstream.headers.get('x-tts-cache');
      if (cache) res.set('X-TTS-Cache', cache);
      res.set('Content-Type', upstream.headers.get('content-type') || 'audio/mpeg');
      res.send(Buffer.from(await upstream.arrayBuffer()));
    } catch (err) {
      return envelope(res, 502, 'TTS_UPSTREAM', String(err.message || err));
    }
  };

  const v1Search = async (req, res) => {
    const { q, courseId = 'ja' } = req.query;
    if (!q) return envelope(res, 400, 'Q_REQUIRED', 'q is required');
    const limit = Math.min(24, Math.max(1, Number(req.query.limit) || 12));
    try {
      const data = await immerso.search(String(q), courseId, limit);
      res.json(data);
    } catch (err) {
      return envelope(res, 502, 'SEARCH_UPSTREAM', String(err.message || err));
    }
  };

  const v1 = express.Router();
  v1.get('/meta', v1Meta);
  v1.get('/status', v1Status);
  v1.get('/dashboard', v1Dashboard);
  v1.get('/review/today', v1ReviewToday);
  v1.post('/import/youtube', v1ImportYoutube);
  v1.post('/tts', v1Tts);
  v1.get('/search', v1Search);
  app.use('/api/v1', jsonBody, v1);

  /* ---------------- legacy 桥接别名（一版本内移除） ---------------- */

  const legacy = express.Router();
  legacy.get('/status', (_req, res) => res.redirect(308, '/api/v1/status'));
  legacy.get('/review-today', (req, res) => res.redirect(308, `/api/v1/review/today?${new URLSearchParams(req.query)}`));
  legacy.get('/search', (req, res) => res.redirect(308, `/api/v1/search?${new URLSearchParams(req.query)}`));
  legacy.post('/tts', v1Tts);
  legacy.post('/youtube-lesson', v1ImportYoutube);
  app.use('/api/bridge', jsonBody, legacy);

  /* ---------------- 门户与健康 ---------------- */

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', app: 'langrock' });
  });

  // 共享内核主题令牌：门户与各模块前端同一份事实源
  app.get('/shared/theme.js', (_req, res, next) => {
    res.sendFile(path.join(REPO_ROOT, 'packages', 'shared', 'theme.js'), (err) => { if (err) next(err); });
  });
  app.use(express.static(SHELL_PUBLIC));
  app.get('/ipad/{*path}', (req, res, next) => {
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(SHELL_PUBLIC, 'ipad', 'index.html'), (err) => { if (err) next(err); });
  });
  app.get('/', (_req, res, next) => {
    res.sendFile(path.join(SHELL_PUBLIC, 'portal.html'), (err) => { if (err) next(err); });
  });

  app.use((req, res) => {
    // 防御性护栏：任何路径在响应已发出后都不允许再写（历史上 res.sendFile(p, next)
    // 的成功回调会走到这里，抛 ERR_HTTP_HEADERS_SENT 并污染 keep-alive 连接，BUG-FA-02）。
    if (res.headersSent) return res.end();
    res.status(404).json({ error: { code: 'NOT_FOUND', message: 'not found', path: req.path } });
  });

  app.use(httpLogging.httpErrorResponse);

  // 暴露给契约自检与测试
  app.set('langrock.readerApp', () => readerApp);
  app.set('langrock.courseLoaded', () => !!courseApp);
  return app;
}

export { setImmersoBase };

// 直接运行（而非被测试 import）时才监听端口。
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createApp();
  const server = app.listen(PORT, () => {
    setShellBase(`http://127.0.0.1:${PORT}`);
    log.info('SERVICE_STARTED', { port: server.address().port });
    const readerMode = DEV
      ? `dev 代理（api→${READER_API}，web→${READER_WEB}）`
      : app.get('langrock.readerApp')()
        ? '进程内挂载 dist'
        : '⚠ reader dist 未构建（请先 npm run build）';
    console.log(`langRock 已启动: http://127.0.0.1:${PORT}`);
    console.log(`  reader 阅读沉浸  /reader   ${readerMode}`);
    console.log(`  course 互动课程  /course   进程内挂载`);
    console.log(`  统一 API         /api/v1/* （旧 /api/bridge/* 别名兼容中）`);
    if (DEV) {
      server.on('upgrade', devUpgradeProxy(READER_WEB));
    }
  });
  server.on('error', (err) => {
    if (err.code === 'EADDRINUSE') {
      console.error(`langRock 启动失败：端口 ${PORT} 已被占用（EADDRINUSE）。`);
      console.error('  常见原因：WSL 与 Windows 镜像网络模式下 localhost 端口共享——另一侧（或上次运行）的进程占着它。');
      console.error(`  Windows 侧查占用：netstat -ano | findstr :${PORT}  →  taskkill /PID <pid> /F`);
      console.error(`  WSL 侧查占用：ss -tlnp | grep :${PORT}  →  kill <pid>`);
      console.error('  注意：reader-api 默认占 :3001、reader-web 占 :5173；并行会话的服务要先协商停止。');
    } else {
      console.error(`langRock 启动失败：${err.message}`);
    }
    process.exit(1);
  });
}
