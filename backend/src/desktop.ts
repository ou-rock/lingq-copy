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
const { initializeTokenizers } = require('./tokenizers/tokenizer-service') as typeof import('./tokenizers/tokenizer-service');
const { describeProviders } = require('./services/llm-client') as typeof import('./services/llm-client');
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
  app.use(express.static(frontendDirectory, { index: false, fallthrough: true }));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) {
      next();
      return;
    }
    res.sendFile(indexPath);
  });
}

async function start(): Promise<void> {
  configureFrontend();
  notifyParent({ type: 'progress', stage: 'frontend-configured' });
  await initializeTokenizers();
  notifyParent({ type: 'progress', stage: 'tokenizers-ready' });
  console.log(`[LLM] ${describeProviders()}`);

  const host = process.env.BIND_HOST?.trim() || '127.0.0.1';
  const server = app.listen(getPort(), host);

  let stopped = false;
  const stop = (): void => {
    if (stopped) return;
    stopped = true;
    server.close(() => {
      closeDatabase();
      process.exit(0);
    });
    const forceExit = setTimeout(() => process.exit(0), 5_000);
    forceExit.unref();
  };

  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);

  server.once('error', (error: Error) => {
    const message = error.message || 'Desktop API server failed to start.';
    console.error(message);
    notifyParent({ type: 'error', message });
    process.exit(1);
  });

  server.once('listening', () => {
    const address = server.address();
    if (!address || typeof address === 'string') {
      const message = 'Desktop API server did not expose a TCP port.';
      console.error(message);
      notifyParent({ type: 'error', message });
      process.exit(1);
      return;
    }

    console.log(`Desktop backend running at http://${host}:${address.port}`);
    notifyParent({ type: 'ready', port: address.port });
  });
}

start().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error('Failed to start desktop backend:', message);
  notifyParent({ type: 'error', message });
  process.exit(1);
});
