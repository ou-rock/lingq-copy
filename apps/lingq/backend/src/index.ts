/**
 * Application entry point.
 * Initializes tokenizers and starts the Express server.
 */

// Load .env before anything reads process.env (API keys).
import 'dotenv/config';
import app from './server';
import { initializeTokenizers } from './tokenizers/tokenizer-service';
import { describeProviders } from './services/llm-client';

const parsedPort = Number.parseInt(process.env.PORT || '3001', 10);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535
  ? parsedPort
  : 3001;
const BIND_HOST = process.env.BIND_HOST?.trim() || '127.0.0.1';
const DISPLAY_HOST = BIND_HOST.includes(':') ? `[${BIND_HOST}]` : BIND_HOST;

async function start() {
  // Initialize tokenizers (kuromoji needs async dictionary loading)
  await initializeTokenizers();

  console.log(`[LLM] ${describeProviders()}`);

  app.listen(PORT, BIND_HOST, () => {
    console.log(`Backend server running at http://${DISPLAY_HOST}:${PORT}`);
  });
}

start().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});

export default app;
