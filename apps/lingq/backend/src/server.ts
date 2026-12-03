/**
 * Express Server Setup
 * Configures same-origin API safeguards, JSON parsing, and all API routes.
 * Exports the app for testing; conditionally starts listening when run directly.
 */

import express from 'express';
import { httpErrorResponse, log, requestLogging } from './logging';
import authRouter from './routes/auth';
import { attachUserContext, requireSameOrigin, requireSession } from './middleware/auth';

const app = express();

type RouterModule = { default: express.Router };
type RouterLoader = () => Promise<RouterModule>;

/**
 * Load feature routers on their first matching request.
 *
 * The authenticated shell only needs `/api/auth` while it starts. Keeping
 * import, discovery, TTS, and reading-analysis dependencies off that critical
 * path avoids parsing jsdom, kuromoji, jieba, JSZip, and msedge-tts before the
 * first window is interactive.
 */
function lazyRouter(load: RouterLoader): express.RequestHandler {
  let routerPromise: Promise<express.Router> | null = null;

  return (req, res, next) => {
    routerPromise ??= load().then((module) => module.default);
    void routerPromise.then(
      (router) => router(req, res, next),
      (error: unknown) => next(error)
    );
  };
}

app.disable('x-powered-by');
app.use((_req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  next();
});
app.use(requestLogging(log, {
  mounts: ['', '/reader'].flatMap(prefix => [
    '/api', '/api/auth', '/api/auth/oauth', '/api/weather', '/api/discovery', '/api/lessons', '/api/folders',
    '/api/review', '/api/stats', '/api/settings', '/api/tts', '/api/writing',
  ].map(mount => prefix + mount)),
  quietRoutes: ['/health', '/reader/health'],
}));
app.use(express.json({ limit: '1mb' }));
app.use(attachUserContext);
// Covers public auth state changes as well as the resource routers below.
app.use('/api', requireSameOrigin);

// Health check
app.get('/health', (_req, res) => {
  res.json({ status: 'ok' });
});

// API Routes
app.use('/api/auth', authRouter);
// 学习页元信息（天气/城市）：不含用户数据、不需密钥、上游域名写死，且 course 学习页在
// 首管注册之前也要能用——所以与 /api/auth 同层公开，跨站拒绝与限流在路由内部（routes/weather.ts）。
app.use('/api/weather', lazyRouter(() => import('./routes/weather')));
// Public authentication stops above. Every other API surface is user data and
// must be closed even before the first administrator has been created.
app.use('/api', requireSession);
// Keep the more specific reading-aids route ahead of the general lessons
// router so opening an existing lesson does not load the import toolchain.
app.use('/api', (req, res, next) => {
  if (/^\/lessons\/[^/]+\/reading-aids(?:\/|$)/.test(req.path)) {
    lazyReadingAidsRouter(req, res, next);
    return;
  }
  if (/^\/lessons\/[^/]+\/(?:closure|focus-blockers|blockers|seeds)(?:\/|$)/.test(req.path)) {
    lazyClosureRouter(req, res, next);
    return;
  }
  if (/^\/seeds(?:\/|$)/.test(req.path)) {
    lazyClosureRouter(req, res, next);
    return;
  }
  next();
});
app.use('/api/discovery', lazyRouter(() => import('./routes/discovery')));
app.use('/api/lessons', lazyRouter(() => import('./routes/lessons')));
app.use('/api/folders', lazyRouter(() => import('./routes/folders')));
app.use('/api/review', lazyRouter(() => import('./routes/review')));
app.use('/api/stats', lazyRouter(() => import('./routes/statistics')));
app.use('/api/settings', lazyRouter(() => import('./routes/settings')));
app.use('/api/tts', lazyRouter(() => import('./routes/tts')));
app.use('/api/writing', lazyRouter(() => import('./routes/writing')));
app.use('/api', (req, res, next) => {
  if (/^\/(?:vocabulary|words|phrases|dictionary|translate|comprehension)(?:\/|$)/.test(req.path)) {
    lazyVocabularyRouter(req, res, next);
    return;
  }
  next();
});

app.use(httpErrorResponse);

export default app;

const lazyReadingAidsRouter = lazyRouter(() => import('./routes/reading-aids'));
const lazyClosureRouter = lazyRouter(() => import('./routes/closure'));
const lazyVocabularyRouter = lazyRouter(() => import('./routes/vocabulary'));
