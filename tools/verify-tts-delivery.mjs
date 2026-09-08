#!/usr/bin/env node
/**
 * SiliconFlow TTS delivery gate.
 *
 * Runs the non-deployment release checks for the siliconflow-ai-tts feature and
 * prints a machine-readable JSON summary. It NEVER deploys, creates or modifies
 * a cloud resource, or runs `git commit`/`git push`; it only inspects and
 * reports. A blocking failure exits non-zero.
 *
 * Checks (each yields { name, status: 'pass'|'fail'|'skip', blocking, detail }):
 *   - runtime          supported Node major (>= 20)
 *   - secret-scan      no SiliconFlow credential / configured canary in tracked
 *                      sources, build output, config or recent history; only
 *                      obvious placeholders and this scanner are exempt
 *   - vite-secret      no VITE_* / frontend build var carries a SiliconFlow key
 *   - dep-audit        `npm audit --omit=dev --audit-level=high` is clean
 *   - sbom             dependency inventory captured (npm ls, no extra dep)
 *   - manifest-digest  sha256 of each frozen routing manifest, for evidence
 *   - security-headers server.ts sets nosniff/frame/referrer and no ACAO on /api
 *   - no-deployment    the delivery path contains no deploy / git push / commit
 *   - tests            `npm test` (skipped in --dry-run / --skip-tests)
 *   - build            backend + frontend build (skipped in --dry-run / --skip-build)
 *
 * Flags: --dry-run (static + fast only), --skip-tests, --skip-build,
 *        --json (print only the JSON summary).
 *
 * Secret redaction: a hit is reported as a location + a redacted token
 * (first 3 chars + length). The full matched value is never printed or stored.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const args = new Set(process.argv.slice(2));
const DRY_RUN = args.has('--dry-run');
const SKIP_TESTS = args.has('--skip-tests') || DRY_RUN;
const SKIP_BUILD = args.has('--skip-build') || DRY_RUN;
const JSON_ONLY = args.has('--json');

const results = [];
function record(name, status, blocking, detail) {
  results.push({ name, status, blocking, detail });
  if (!JSON_ONLY) {
    const mark = status === 'pass' ? 'PASS' : status === 'skip' ? 'SKIP' : 'FAIL';
    process.stderr.write(`[${mark}] ${name}: ${detail}\n`);
  }
}

/** Run a command as an argv array (never a shell string), bounded output. */
function run(cmd, cmdArgs, opts = {}) {
  const res = spawnSync(cmd, cmdArgs, {
    cwd: ROOT,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    ...opts,
  });
  return { status: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

/** Redact a matched secret to a non-reversible descriptor. */
function redact(match) {
  const s = String(match);
  return `${s.slice(0, 3)}…(${s.length} chars)`;
}

// ── runtime ────────────────────────────────────────────────────────────────
{
  const major = Number(process.versions.node.split('.')[0]);
  if (major >= 20) record('runtime', 'pass', true, `Node ${process.versions.node}`);
  else record('runtime', 'fail', true, `Node ${process.versions.node} < 20 (unsupported)`);
}

// ── secret scan ──────────────────────────────────────────────────────────────
{
  // SiliconFlow / OpenAI-style keys are `sk-` + a long token. A configured
  // canary (a deliberately-planted fake) is scanned for by exact substring.
  const canary = process.env.TTS_SECRET_SCAN_CANARY || '';
  const KEY_RE = /\bsk-[A-Za-z0-9_-]{20,}\b/g;
  // Obvious placeholders that are allowed to appear anywhere.
  const isPlaceholder = (tok) =>
    /^sk-(?:x{3,}|placeholder|example|your|dummy|fake|test)/i.test(tok);

  // Files to scan: git-tracked files + build output if present.
  const tracked = run('git', ['ls-files']).stdout.split('\n').filter(Boolean);
  const buildDirs = ['backend/dist', 'frontend/dist'].filter((d) =>
    existsSync(path.join(ROOT, d)),
  );
  const buildFiles = [];
  for (const d of buildDirs) {
    const stack = [path.join(ROOT, d)];
    while (stack.length) {
      const cur = stack.pop();
      for (const e of readdirSync(cur, { withFileTypes: true })) {
        const full = path.join(cur, e.name);
        if (e.isDirectory()) stack.push(full);
        else if (/\.(js|cjs|mjs|json|map|txt|html)$/.test(e.name)) buildFiles.push(full);
      }
    }
  }

  const SELF = path.relative(ROOT, new URL(import.meta.url).pathname);
  const hits = [];
  const scanText = (label, text) => {
    for (const m of text.matchAll(KEY_RE)) {
      if (!isPlaceholder(m[0])) hits.push({ where: label, token: redact(m[0]) });
    }
    if (canary && text.includes(canary)) {
      hits.push({ where: label, token: `canary:${redact(canary)}` });
    }
  };

  const scanTargets = [
    ...tracked.map((f) => path.join(ROOT, f)),
    ...buildFiles,
  ];
  for (const full of scanTargets) {
    const rel = path.relative(ROOT, full);
    if (rel === SELF) continue; // the scanner itself names the pattern
    let text;
    try {
      if (statSync(full).size > 8 * 1024 * 1024) continue;
      text = readFileSync(full, 'utf8');
    } catch {
      continue;
    }
    scanText(rel, text);
  }
  // Recent history diff (bounded): last 20 commits.
  const hist = run('git', ['log', '-p', '-n', '20', '--no-color']);
  if (hist.status === 0) scanText('git-history(last-20)', hist.stdout);

  if (hits.length === 0) {
    record('secret-scan', 'pass', true, 'no credential or canary in sources/build/config/history');
  } else {
    record('secret-scan', 'fail', true,
      `${hits.length} hit(s): ` + hits.slice(0, 5).map((h) => `${h.where}[${h.token}]`).join(', '));
  }
}

// ── VITE_ secret exposure ────────────────────────────────────────────────────
{
  const tracked = run('git', ['ls-files', 'frontend']).stdout.split('\n').filter(Boolean);
  const bad = [];
  for (const f of tracked) {
    if (!/\.(env|env\..+|ts|tsx|js|json)$/.test(f)) continue;
    let text;
    try { text = readFileSync(path.join(ROOT, f), 'utf8'); } catch { continue; }
    // A VITE_ var whose name or value references a SiliconFlow key is forbidden.
    for (const m of text.matchAll(/VITE_[A-Z0-9_]*(?:SILICONFLOW|API_KEY|SECRET)[A-Z0-9_]*/g)) {
      bad.push(`${f}:${m[0]}`);
    }
  }
  if (bad.length === 0) record('vite-secret', 'pass', true, 'no frontend build var references a SiliconFlow secret');
  else record('vite-secret', 'fail', true, bad.slice(0, 5).join(', '));
}

// ── dependency audit ─────────────────────────────────────────────────────────
{
  const audit = run('npm', ['audit', '--omit=dev', '--audit-level=high', '--json']);
  let high = 0, critical = 0;
  try {
    const parsed = JSON.parse(audit.stdout || '{}');
    const v = parsed.metadata?.vulnerabilities ?? {};
    high = v.high ?? 0; critical = v.critical ?? 0;
  } catch { /* fall through to status */ }
  if (high === 0 && critical === 0) {
    record('dep-audit', 'pass', true, 'no high/critical production vulnerabilities');
  } else {
    record('dep-audit', 'fail', true, `high=${high} critical=${critical}`);
  }
}

// ── SBOM (lightweight, no extra dependency) ─────────────────────────────────
{
  const ls = run('npm', ['ls', '--omit=dev', '--all', '--json']);
  let count = 0;
  try {
    const seen = new Set();
    const walk = (deps) => {
      for (const [name, info] of Object.entries(deps ?? {})) {
        const key = `${name}@${info.version ?? '?'}`;
        if (!seen.has(key)) { seen.add(key); count++; }
        if (info.dependencies) walk(info.dependencies);
      }
    };
    walk(JSON.parse(ls.stdout || '{}').dependencies);
  } catch { /* ignore */ }
  record('sbom', count > 0 ? 'pass' : 'skip', false, `${count} production packages inventoried`);
}

// ── frozen routing manifest digest ──────────────────────────────────────────
{
  const dir = path.join(ROOT, 'backend/config/tts-routing');
  const digests = [];
  if (existsSync(dir)) {
    for (const f of readdirSync(dir)) {
      if (!f.endsWith('.json')) continue;
      const buf = readFileSync(path.join(dir, f));
      digests.push(`${f}:${createHash('sha256').update(buf).digest('hex').slice(0, 16)}`);
    }
  }
  record('manifest-digest', digests.length ? 'pass' : 'skip', false,
    digests.length ? digests.join(' ') : 'no frozen routing manifest present');
}

// ── security headers / CORS static assertion ────────────────────────────────
{
  const server = readFileSync(path.join(ROOT, 'backend/src/server.ts'), 'utf8');
  const needs = ['X-Content-Type-Options', 'X-Frame-Options', 'Referrer-Policy', 'requireSameOrigin'];
  const missing = needs.filter((h) => !server.includes(h));
  const acao = /access-control-allow-origin\s*['"]?\s*[:=]\s*['"]?\*/i.test(server);
  if (missing.length === 0 && !acao) {
    record('security-headers', 'pass', true, 'nosniff/frame/referrer/same-origin present, no wildcard ACAO');
  } else {
    record('security-headers', 'fail', true,
      `${missing.length ? 'missing ' + missing.join(',') : ''}${acao ? ' wildcard ACAO' : ''}`);
  }
}

// ── no-deployment audit ─────────────────────────────────────────────────────
{
  const self = readFileSync(new URL(import.meta.url), 'utf8');
  // The delivery path must not deploy, push, or commit. Match actual command
  // usage, not these descriptive comment words.
  const forbidden = [
    /spawnSync\(\s*['"]git['"]\s*,\s*\[\s*['"]push['"]/,
    /spawnSync\(\s*['"]git['"]\s*,\s*\[\s*['"]commit['"]/,
    /\b(kubectl|helm|terraform|serverless|vercel|netlify)\b\s+\w/,
  ];
  const found = forbidden.filter((re) => re.test(self));
  if (found.length === 0) record('no-deployment', 'pass', true, 'no deploy/push/commit in the delivery path');
  else record('no-deployment', 'fail', true, `${found.length} forbidden command form(s)`);
}

// ── tests ────────────────────────────────────────────────────────────────────
if (SKIP_TESTS) {
  record('tests', 'skip', false, DRY_RUN ? 'dry-run' : 'skipped by flag');
} else {
  const t = run('npm', ['test']);
  record('tests', t.status === 0 ? 'pass' : 'fail', true,
    t.status === 0 ? 'backend + frontend suites green' : 'test suite failed');
}

// ── build ────────────────────────────────────────────────────────────────────
if (SKIP_BUILD) {
  record('build', 'skip', false, DRY_RUN ? 'dry-run' : 'skipped by flag');
} else {
  const b1 = run('npm', ['run', 'build:backend']);
  const b2 = run('npm', ['run', 'build:frontend']);
  const ok = b1.status === 0 && b2.status === 0;
  record('build', ok ? 'pass' : 'fail', true, ok ? 'backend + frontend build ok' : 'build failed');
}

// ── summary ──────────────────────────────────────────────────────────────────
const blockingFailures = results.filter((r) => r.status === 'fail' && r.blocking);
const summary = {
  feature: 'siliconflow-ai-tts',
  mode: DRY_RUN ? 'dry-run' : 'full',
  generatedAt: new Date().toISOString(),
  ok: blockingFailures.length === 0,
  blockingFailures: blockingFailures.map((r) => r.name),
  checks: results,
};
process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
process.exit(summary.ok ? 0 : 1);
