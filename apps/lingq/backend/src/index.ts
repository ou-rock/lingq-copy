/**
 * Application entry point.
 * Initializes tokenizers and starts the Express server.
 */

// Load .env before anything reads process.env (API keys).
import 'dotenv/config';
import app from './server';
import { initializeTokenizers } from './tokenizers/tokenizer-service';
import { log } from './logging';
import { getDatabase } from './db/database';
import { resumePendingBlockerJobs } from './services/blocker-snapshot-service';

const parsedPort = Number.parseInt(process.env.PORT || '3001', 10);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
  ? parsedPort
  : 3001;
const BIND_HOST = process.env.BIND_HOST?.trim() || '127.0.0.1';

async function start() {
  // Initialize tokenizers (kuromoji needs async dictionary loading)
  await initializeTokenizers();

  const server = app.listen(PORT, BIND_HOST, () => {
    log.info('SERVICE_STARTED', { port: PORT });
    // Restart recovery: database init reset 'running' jobs to 'pending'; drain them now.
    try {
      getDatabase();
      resumePendingBlockerJobs();
    } catch {
      log.fail('SERVICE_FAILED', { operation: 'blocker-resume' });
    }
  });
  server.once('error', () => {
    log.fail('SERVICE_FAILED', { operation: 'listen', port: PORT });
    process.exit(1);
  });
  server.once('close', () => log.info('SERVICE_STOPPED'));
}

start().catch(() => {
  log.fail('SERVICE_FAILED', { operation: 'startup' });
  process.exit(1);
});

export default app;
