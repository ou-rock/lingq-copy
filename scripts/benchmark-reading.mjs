import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const script = fileURLToPath(import.meta.url);
const backend = path.resolve(path.dirname(script), '../apps/lingq/backend');
const dist = path.join(backend, 'dist');
const logging = path.resolve(backend, '../shared/http-logging.cjs');
const windowMs = 1000;
const timeoutMs = 15000;
const tempPrefix = 'lingq-reading-bench-';
const round = (value) => Math.round(value * 100) / 100;

function percentiles(values) {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (p) => sorted.length ? round(sorted[Math.ceil(p * sorted.length) - 1]) : null;
  return { p50: at(0.50), p95: at(0.95), p99: at(0.99) };
}

function limits() {
  const { values } = parseArgs({ options: {
    samples: { type: 'string', default: '100' },
    rate: { type: 'string', default: '10' },
    concurrency: { type: 'string', default: '12' },
    report: { type: 'string' },
  } });
  const numbers = {};
  for (const [key, max] of Object.entries({ samples: 1000, rate: 50, concurrency: 64 })) {
    const n = Number(values[key]);
    assert(Number.isInteger(n) && n >= 1 && n <= max, `--${key} must be an integer from 1 to ${max}`);
    numbers[key] = n;
  }
  return { ...numbers, report: values.report };
}

function buildFingerprint() {
  const files = readdirSync(dist, { recursive:true })
    .filter(name => /\.(?:js|sql)$/.test(name))
    .map(name => path.join(dist,name));
  files.push(logging, path.resolve(backend,'../shared/performance-window.cjs'),
    path.resolve(backend,'../shared/production-log.js'), script);
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    hash.update(path.relative(backend,file).replaceAll('\\','/')).update('\0');
    hash.update(createHash('sha256').update(readFileSync(file)).digest());
  }
  return hash.digest('hex');
}

// The child reports the address *after* binding its own kernel-assigned port.
// There is no health probe or fallback to a user's running instance.
async function serve() {
  assert(process.send && process.env.LINGQ_DATA_DIR, 'Missing isolated benchmark parent');
  process.once('disconnect', () => process.exit(0));
  const require = createRequire(import.meta.url);
  const coreSha256 = createHash('sha256').update(readFileSync(logging)).digest('hex');
  const app = require(path.join(dist, 'server.js')).default;
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  process.send({ port: server.address().port, coreSha256 });
}

async function benchmark() {
  const options = limits();
  assert(existsSync(path.join(dist, 'db', 'schema.sql')), 'Build with npm run bench:reading first');
  const report = { startedAt:new Date().toISOString(), node:process.version, platform:process.platform,
    buildSha256:buildFingerprint(), samples:options.samples, rate:options.rate, concurrency:options.concurrency, phases:[] };
  const saveReport = () => {
    if (options.report) writeFileSync(options.report, JSON.stringify(report,null,2) + '\n');
  };
  const scratchRoot = realpathSync(tmpdir());
  const scratch = mkdtempSync(path.join(scratchRoot, tempPrefix));
  const stopped = new AbortController();
  const interrupt = () => stopped.abort(new Error('Benchmark interrupted'));
  let child;
  let closed;
  try {
    process.once('SIGINT', interrupt);
    process.once('SIGTERM', interrupt);
    child = fork(script, ['--serve'], {
      cwd: scratch, silent: true, windowsHide: true, execArgv: [],
      env: { ...process.env, LINGQ_DATA_DIR: scratch, NODE_ENV: 'production',
        OBS_ENABLED: 'true', OBS_LOG_LEVEL: 'info', LOG_LEVEL: 'info', OBS_WINDOW_MS: String(windowMs) },
    });
    closed = new Promise((resolve) => child.once('close', resolve));
    const http = new Map();
    const windows = [];
    const diagnostics = [];
    for (const input of [child.stdout, child.stderr]) {
      createInterface({ input, crlfDelay: Infinity }).on('line', (line) => {
        if (!line.startsWith('{')) {
          if (input === child.stderr) {
            diagnostics.push(line.slice(0, 400));
            if (diagnostics.length > 12) diagnostics.shift();
          }
          return;
        }
        let record;
        try { record = JSON.parse(line); } catch { return; }
        if (record.code?.startsWith('HTTP_')) http.set(record.requestId, record);
        if (record.code === 'METRICS_WINDOW') windows.push(record);
      });
    }
    const ready = await Promise.race([
      once(child, 'message', { signal: AbortSignal.any([stopped.signal, AbortSignal.timeout(30000)]) }).then(([msg]) => msg),
      closed.then((code) => { throw new Error(`Isolated backend exited before listening (code ${code})`); }),
    ]);
    if (ready.error) throw new Error(`Isolated backend startup failed: ${ready.error}`);
    assert(Number.isInteger(ready.port) && ready.port > 0);
    assert.equal(createHash('sha256').update(readFileSync(logging)).digest('hex'), ready.coreSha256,
      'The benchmark child must load the same logging implementation');
    process.stdout.write(JSON.stringify({ event: 'benchmark_start', node: process.version,
      platform: process.platform, coreSha256: ready.coreSha256, buildSha256:report.buildSha256, ...options }) + '\n');
    const url = `http://127.0.0.1:${ready.port}`;
    let cookie;
    async function request(endpoint, { body, signal, ids } = {}) {
      const id = randomUUID();
      const res = await fetch(url + endpoint, {
        method: body ? 'POST' : 'GET',
        headers: { 'x-request-id': id, ...(cookie && { cookie }), ...(body && { 'content-type': 'application/json' }) },
        body: body && JSON.stringify(body),
        signal: AbortSignal.any([stopped.signal, signal || AbortSignal.timeout(30000)]),
      }).catch((error) => {
        if (error.name === 'TimeoutError' || stopped.signal.aborted) throw error;
        const reason = error.cause?.code || error.cause?.message || error.message;
        throw new Error(`${endpoint}: ${reason}; child exit=${child.exitCode}, signal=${child.signalCode}. ${diagnostics.join(' ')}`);
      });
      if (ids) ids.push(res.headers.get('x-request-id') || id);
      const data = await res.json();
      assert(res.ok, `HTTP ${res.status} on ${endpoint.split('?')[0]}`);
      if (endpoint === '/api/auth/register-first-admin') cookie = res.headers.get('set-cookie')?.split(';')[0];
      return data;
    }
    await request('/api/auth/register-first-admin', { body: { username: 'bench-reader', password: randomUUID() } });
    assert(cookie?.startsWith('langrock_session='));
    const importText = (text, language, ids) => request('/api/lessons', {
      body: { format: 'txt', language, title: 'Benchmark fixture', text }, ids,
    });
    const lesson = await importText('Das Kind liest ein Buch. '.repeat(16), 'german');
    assert.equal(lesson.partCount, 1);
    assert(lesson.id);
    const endpoints = [`/api/lessons/${lesson.id}`, `/api/words/german?lessonId=${lesson.id}`,
      '/api/review/german/count', `/api/phrases/${lesson.id}`];
    async function read(ids) {
      const signal = AbortSignal.timeout(timeoutMs);
      for (const endpoint of endpoints) await request(endpoint, { ids, signal });
    }

    const longText = 'Questo testo serve per misurare il tempo di lettura durante una importazione.\n'.repeat(2600);
    const wait = (ms) => delay(Math.max(0, ms), undefined, { signal: stopped.signal });
    async function measure(name, background) {
      const vocabularySize = (await request('/api/words/german')).length;
      for (let i = 0; i < 3; i++) await read();
      // Wait past any seed/warmup window before considering process metrics.
      await wait(windowMs + 100);
      const attempts = [];
      const active = new Set();
      const imports = [];
      const importIds = [];
      const wallStart = Date.now();
      const began = performance.now();
      const importSlots = new Set([0.25, 0.50, 0.75].map((part) => Math.floor(options.samples * part)));
      let importTask;
      let dropped = 0;
      let peak = 0;
      let importFailure;
      for (let i = 0; i < options.samples; i++) {
        const scheduled = began + i * 1000 / options.rate;
        await wait(Math.ceil(scheduled - performance.now()));
        if (background && importSlots.has(i) && !importTask) {
          const start = performance.now();
          importTask = importText(longText, 'italian', importIds).then((data) => {
            assert(data.partCount > 1);
            imports.push({ start, end: performance.now(), parts: data.partCount });
          }).catch((error) => { importFailure = error; }).finally(() => { importTask = null; });
        }
        if (active.size >= options.concurrency) {
          dropped++;
          continue;
        }
        const sample = { start: performance.now(), scheduled, ids: [] };
        attempts.push(sample);
        const task = read(sample.ids).then(() => { sample.result = 'ok'; }).catch((error) => {
          sample.result = error.name === 'TimeoutError' ? 'timeout' : 'failed';
          sample.reason = error.message;
        }).finally(() => { sample.end = performance.now(); active.delete(task); });
        active.add(task);
        peak = Math.max(peak, active.size);
      }
      await Promise.all(active);
      const readEnd = performance.now();
      await importTask;
      if (importFailure) throw importFailure;
      // Allow asynchronous stdout pipe delivery; restrict analysis to measured request IDs.
      await wait(100);
      const complete = attempts.filter((a) => a.result === 'ok');
      const wordIds = complete.map((a) => a.ids[1]);
      const wordSql = wordIds.map(id => http.get(id)).filter(record => record?.sqlCount > 0);
      const phaseWindows = windows.filter((w) => {
        const end = Date.parse(w.time);
        return end - w.durationMs >= wallStart && end <= wallStart + readEnd - began;
      });
      const delayed = phaseWindows.map(w => ({ p95: w.eventLoopP95Ms, p99: w.eventLoopP99Ms }));
      const maxOrNull = (values) => {
        const finite = values.filter(Number.isFinite);
        return finite.length ? Math.max(...finite) : null;
      };
      const overlap = attempts.filter((a) => imports.some((b) => a.start < b.end && a.end > b.start));
      const elapsed = (readEnd - began) / 1000;
      const arrivalSpanMs = attempts.length > 1 ? attempts.at(-1).start - attempts[0].start : 0;
      const result = {
        phase: name, vocabularySize, planned: options.samples, attempted: attempts.length,
        successful: complete.length, failed: attempts.filter((a) => a.result === 'failed').length,
        timedOut: attempts.filter((a) => a.result === 'timeout').length, droppedAtConcurrencyCap: dropped,
        durationSeconds: round(elapsed), plannedReadsPerSecond: options.rate,
        attemptedReadsPerSecond: arrivalSpanMs > 0 ? round((attempts.length - 1) * 1000 / arrivalSpanMs) : null,
        successfulReadsPerSecond: round(complete.length / elapsed),
        concurrencyCap: options.concurrency, peakClientReaders: peak,
        dispatchLagMs: percentiles(attempts.map((a) => a.start - a.scheduled)),
        journeyMs: percentiles(complete.map((a) => a.end - a.start)),
        scheduledToFinishMs: percentiles(complete.map((a) => a.end - a.scheduled)),
        wordsSql: { requests: wordSql.length, countPerRequest: percentiles(wordSql.map((s) => s.sqlCount)),
          executionMsPerRequest: percentiles(wordSql.map((s) => s.sqlDurationMs)) },
        metricsWindows: phaseWindows.length, maxWindowLoopP95Ms: maxOrNull(delayed.map((d) => d.p95)),
        maxWindowLoopP99Ms: maxOrNull(delayed.map((d) => d.p99)),
        peakServerInFlight: maxOrNull(phaseWindows.map((w) => w.peakInFlight)),
        importRequestMs: imports.map((b) => round(b.end - b.start)), importParts: imports.map((b) => b.parts),
        importSqlCounts: importIds.map((id) => http.get(id)?.sqlCount ?? null),
        importSqlScope: 'HTTP connection only; long import writes use a separate worker connection',
        overlappingReads: overlap.length,
      };
      process.stdout.write(JSON.stringify(result) + '\n');
      if (options.report) {
        report.phases.push({ ...result,
          ...(background && { p95TargetMs:350, meetsLatencyTarget:complete.length > 0 && result.journeyMs.p95 <= 350 }),
          attempts:attempts.map(a => ({ result:a.result, dispatchLagMs:round(a.start - a.scheduled),
            durationMs:round(a.end - a.start), wordsSqlCount:http.get(a.ids[1])?.sqlCount ?? null })),
        });
        saveReport();
      }
      assert.equal(wordSql.length, complete.length, 'Missing SQL events for successful reads');
      assert(wordSql.every(s => s.sqlCount <= 12), 'Lesson vocabulary SQL count exceeded the fixed query budget');
      assert(complete.length > 0 && !result.failed && !result.timedOut, attempts.find((a) => a.reason)?.reason || 'No successful reads');
      if (background) assert(imports.length > 0 && overlap.length > 0, 'No read/import overlap observed');
      return vocabularySize;
    }
    const small = await measure('small-idle', false);
    const seed = Array.from({ length: 1500 }, (_, i) => `Lesewort${i}.\n`).join('');
    await importText(seed, 'german');
    const large = await measure('large-idle', false);
    assert.equal(large, small + 1500);
    assert.equal(await measure('large-with-import', true), large);
    assert(existsSync(path.join(scratch, 'lingq.db')), 'Database was not created in the dedicated directory');
  } finally {
    if (child) {
      if (child.exitCode === null && child.signalCode === null) child.kill();
      await closed;
    }
    const checked = realpathSync(scratch);
    assert(checked === scratch && path.dirname(checked) === scratchRoot && path.basename(checked).startsWith(tempPrefix));
    rmSync(checked, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    assert(!existsSync(checked));
    process.stdout.write(JSON.stringify({ event: 'benchmark_cleanup', temporaryDataRemoved: true,
      childStopped: !child || child.exitCode !== null || child.signalCode !== null }) + '\n');
    report.cleanup = { temporaryDataRemoved:!existsSync(checked),
      childStopped:!child || child.exitCode !== null || child.signalCode !== null };
    saveReport();
    process.removeListener('SIGINT', interrupt);
    process.removeListener('SIGTERM', interrupt);
  }
}

try {
  if (process.argv[2] === '--serve' && process.send) await serve();
  else await benchmark();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
  if (process.send) process.send({ error: error.message }, () => process.disconnect());
}
