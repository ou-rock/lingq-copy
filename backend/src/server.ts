/**
 * Express Server Setup
 * Configures same-origin API safeguards, JSON parsing, and all API routes.
 * Exports the app for testing; conditionally starts listening when run directly.
 */

import express from 'express';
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
  next();
});
app.use('/api/discovery', lazyRouter(() => import('./routes/discovery')));
app.use('/api/lessons', lazyRouter(() => import('./routes/lessons')));
app.use('/api/review', lazyRouter(() => import('./routes/review')));
app.use('/api/stats', lazyRouter(() => import('./routes/statistics')));
app.use('/api/settings', lazyRouter(() => import('./routes/settings')));
app.use('/api/tts', lazyRouter(() => import('./routes/tts')));
app.use('/api/writing', lazyRouter(() => import('./routes/writing')));
app.use('/api', (req, res, next) => {
  if (/^\/(?:vocabulary|words|phrases|dictionary|translate)(?:\/|$)/.test(req.path)) {
    lazyVocabularyRouter(req, res, next);
    return;
  }
  next();
});

/**
 * Global terminal error handler (4-arg). Installed after every route so any
 * `next(error)` — including a rejected lazy router import or a TTS stream
 * failure surfaced via `next()` — lands here instead of crashing the process
 * or leaking internals.
 *
 * Contract:
 * - Headers already sent (a response/stream is mid-flight): we cannot change
 *   the status, so end the response and let the socket close. Never write a
 *   second body.
 * - Otherwise: one generic production error. No stack, path, config, upstream
 *   body, or credential material ever reaches the client. A typed error may
 *   carry its own safe `status` + `{ error, message }` (e.g. the sanitized TTS
 *   503); anything else collapses to 500.
 */
const globalErrorHandler: express.ErrorRequestHandler = (err, _req, res, _next) => {
  if (res.headersSent) {
    // A stream (e.g. cached audio) already began. Destroy it rather than
    // appending a second, malformed body; the client sees a truncated stream.
    res.end();
    return;
  }

  const status =
    typeof (err as { status?: unknown })?.status === 'number' &&
    (err as { status: number }).status >= 400 &&
    (err as { status: number }).status <= 599
      ? (err as { status: number }).status
      : 500;

  // 500 must be opaque; only pre-sanitized typed errors may pass their message.
  const message =
    status === 500
      ? '服务器内部错误'
      : typeof (err as { message?: unknown })?.message === 'string'
        ? (err as { message: string }).message
        : '请求处理失败';

  res.status(status).json({ error: message, message });
};

app.use(globalErrorHandler);

export default app;

const lazyReadingAidsRouter = lazyRouter(() => import('./routes/reading-aids'));
const lazyVocabularyRouter = lazyRouter(() => import('./routes/vocabulary'));
