/**
 * Desktop server entry point.
 *
 * It is launched only by Electron's utilityProcess. The API and the built
 * React app share one loopback origin, preserving cookie and same-origin
 * protections from the normal browser deployment.
 */

import dotenv from 'dotenv';
import express from 'express';
import fs from 'fs';
import path from 'path';

const environmentFile = process.env.LINGQ_ENV_FILE?.trim();
if (environmentFile) {
  dotenv.config({ path: environmentFile });
} else {
  dotenv.config();
}

interface ParentPort {
  postMessage(message: unknown): void;
}

function notifyParent(message: unknown): void {
  const parentPort = (process as NodeJS.Process & { parentPort?: ParentPort | null }).parentPort;
  parentPort?.postMessage(message);
}

notifyParent({ type: 'progress', stage: 'environment-loaded' });

// These requires intentionally occur after dotenv is configured: several
// service modules read provider settings while they are first imported.
const app = require('./server').default as express.Express;
const { httpErrorResponse, log } = require('./logging') as typeof import('./logging');
const { closeDatabase } = require('./db/database') as typeof import('./db/database');
notifyParent({ type: 'progress', stage: 'modules-loaded' });

const DESKTOP_CSP = [
  "default-src 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self'",
].join('; ');

function getPort(): number {
  const parsed = Number.parseInt(process.env.PORT || '0', 10);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : 0;
}

function configureFrontend(): void {
  const configuredDirectory = process.env.LINGQ_FRONTEND_DIR?.trim();
  if (!configuredDirectory) {
    throw new Error('LINGQ_FRONTEND_DIR is required for the desktop application.');
  }

  const frontendDirectory = path.resolve(configuredDirectory);
  const indexPath = path.join(frontendDirectory, 'index.html');
  if (!fs.existsSync(indexPath)) {
    throw new Error(`Built frontend was not found at ${indexPath}`);
  }

  // This middleware is mounted after the API routes in ./server, so `/api/*`
  // never falls through to the SPA entry point.
  app.use((_req, res, next) => {
    res.setHeader('Content-Security-Policy', DESKTOP_CSP);
    next();
  });
  // langRock 统一挂载：构建产物 base 为 /reader/（与 Web 网关一致），
  // 桌面模式同时伺服 /reader/* 资产；根路径仍直接伺服 SPA 入口。
  app.use('/reader', express.static(frontendDirectory, { index: false, fallthrough: true }));
  app.use(express.static(frontendDirectory, { index: false, fallthrough: true }));
  app.get('*', (req, res, next) => {
    if (/^\/(?:reader\/)?api(?:\/|$)/.test(req.path)) {
      next();
      return;
    }
    res.sendFile(indexPath);
  });
  app.use(httpErrorResponse);
}

async function start(): Promise<void> {
  configureFrontend();
  notifyParent({ type: 'progress', stage: 'frontend-configured' });

  const host = process.env.BIND_HOST?.trim() || '127.0.0.1';
  const desktopApp = express();
  desktopApp.disable('x-powered-by');
  desktopApp.use('/reader', app);
  desktopApp.use(app);
  const server = desktopApp.listen(getPort(), host);

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    server.close(() => {
      closeDatabase();
      log.info('SERVICE_STOPPED', { component: 'desktop' });
      process.exit(0);
    });
    const forceExit = setTimeout(() => process.exit(0), 5_000);
    forceExit.unref();
  };

  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  server.once('error', (error: Error) => {
    const message = error.message || 'Desktop API server failed to start.';
    log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'listen' });
    notifyParent({ type: 'error', message });
    process.exit(1);
  });

  server.once('listening', () => {
    // Restart recovery: drain jobs reset from 'running' to 'pending' at DB init.
    try {
      const { getDatabase } = require('./db/database') as typeof import('./db/database');
      const { resumePendingBlockerJobs } = require('./services/blocker-snapshot-service') as
        typeof import('./services/blocker-snapshot-service');
      getDatabase();
      resumePendingBlockerJobs();
    } catch {
      log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'blocker-resume' });
    }
    const address = server.address();
    if (!address || typeof address === 'string') {
      const message = 'Desktop API server did not expose a TCP port.';
      log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'listen', reason: 'no-address' });
      notifyParent({ type: 'error', message });
      process.exit(1);
      return;
    }

    log.info('SERVICE_STARTED', { component: 'desktop', port: address.port });
    notifyParent({ type: 'ready', port: address.port });
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  log.fail('SERVICE_FAILED', { component: 'desktop', operation: 'startup' });
  notifyParent({ type: 'error', message });
  process.exit(1);
});
