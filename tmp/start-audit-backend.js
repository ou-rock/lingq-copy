// Launch the isolated audit backend with injected env vars.
// Uses spawn with shell:true for Windows compatibility per skill guidance.
const { spawn } = require('child_process');
const path = require('path');

const dataDir = process.argv[2];
const auditPort = process.argv[3] || process.env.AUDIT_PORT || '3002';
if (!dataDir) {
  console.error('usage: node start-audit-backend.js <dataDir> [port]');
  process.exit(1);
}

const repoRoot = path.resolve(__dirname, '..');

// Load LLM credentials from backend/.env so the audit can exercise the real
// feedback path. Values are injected into the child env only and never logged.
const fs = require('fs');
const envFile = path.join(repoRoot, 'backend', '.env');
const loaded = {};
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf-8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) loaded[m[1]] = m[2].trim().replace(/^["']|["']$/g, '');
  }
}

const env = {
  ...process.env,
  ...loaded,
  LINGQ_DATA_DIR: dataDir,
  BIND_HOST: '127.0.0.1',
  PORT: auditPort,
};

const child = spawn('node', ['backend/dist/index.js'], {
  cwd: repoRoot,
  env,
  shell: false,
  stdio: 'inherit',
});

child.on('exit', (code) => process.exit(code ?? 0));
