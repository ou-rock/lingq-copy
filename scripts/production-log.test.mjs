import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { EventEmitter, once } from 'node:events';
import test from 'node:test';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import logging from '../apps/lingq/shared/production-log.js';
import httpLogging from '../apps/lingq/shared/http-logging.cjs';

const loggerPath = fileURLToPath(new URL('../apps/lingq/shared/production-log.js', import.meta.url));
const lookupPath = fileURLToPath(new URL('./log-lookup.mjs', import.meta.url));
const script = readFileSync(loggerPath, 'utf8');
const requestId = 'f03d72d3-d87a-4820-98f4-2ae62b9a561b';
const { requestLogging, measureSql, measureExternal, currentRequestId } = httpLogging;

function timedRequest(log, run, { id, acceptRequestId, completed = true } = {}) {
  const req = { method: 'GET', route: { path: '/lookup' }, headers: { 'x-request-id': id } };
  const res = Object.assign(new EventEmitter(), {
    locals: {}, setHeader() {}, writableFinished: completed, statusCode: 200,
  });
  let result;
  requestLogging(log, { acceptRequestId })(req, res, () => { result = run(); });
  return { result, id: res.locals.requestId, close: () => res.emit(completed ? 'finish' : 'close') };
}

function timingEnvironment(t, settings) {
  for (const [name, value] of Object.entries(settings)) {
    const original = process.env[name];
    t.after(() => {
      if (original === undefined) delete process.env[name];
      else process.env[name] = original;
    });
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

test('Node routes JSON lines to stdout and stderr and defaults to info', () => {
  const run = spawnSync(process.execPath, ['-e', `
    const log = require(process.argv[1]).createLogger('test');
    log.debug('OPERATION_TRACE');
    log.info('SERVICE_STARTED', { port: 3001 });
    log.warn('HTTP_REJECTED');
    log.fail('HTTP_FAILED');
  `, loggerPath], { encoding: 'utf8', env: { ...process.env, LOG_LEVEL: '' } });
  assert.equal(run.status, 0, run.stderr);
  const started = JSON.parse(run.stdout);
  assert.equal(started.port, 3001);
  assert.equal(started.code, 'SERVICE_STARTED');
  assert.equal(started.service, 'test');
  assert.equal(started.level, 'info');
  assert.equal(started.message, logging.dictionary.SERVICE_STARTED.message);
  assert.equal(new Date(started.time).toISOString(), started.time);
  assert.deepEqual(run.stderr.trim().split(/\r?\n/).map(line => JSON.parse(line).code), ['HTTP_REJECTED', 'HTTP_FAILED']);
});

test('browser global and console use all four threshold levels', () => {
  let threshold;
  const entries = [];
  const console = Object.fromEntries(['debug', 'info', 'warn', 'error'].map(method => [
    method, line => entries.push([method, JSON.parse(line).level]),
  ]));
  const context = vm.createContext({ localStorage: { getItem: () => threshold }, console });
  vm.runInContext(script, context);
  const log = context.RosettaLog.createLogger('reader');
  function loggedLevels(setting) {
    threshold = setting;
    entries.length = 0;
    log.debug('OPERATION_TRACE');
    log.info('SERVICE_STARTED');
    log.warn('HTTP_REJECTED');
    log.fail('HTTP_FAILED');
    return entries.map(([method, level]) => {
      assert.equal(method, level === 'fail' ? 'error' : level);
      return level;
    });
  }
  assert.deepEqual(loggedLevels('DEBUG'), ['debug', 'info', 'warn', 'fail']);
  assert.deepEqual(loggedLevels('warn'), ['warn', 'fail']);
  assert.deepEqual(loggedLevels('fail'), ['fail']);
  assert.deepEqual(loggedLevels('constructor'), ['info', 'warn', 'fail']);
  Object.defineProperty(context, 'localStorage', { get() { throw new Error('disabled'); } });
  assert.deepEqual(loggedLevels(''), ['info', 'warn', 'fail']);
});

test('Node honors LOG_LEVEL and every dictionary code is reachable at its declared level', () => {
  const context = vm.createContext({ process: { versions: { node: '22' }, env: { LOG_LEVEL: 'debug' } } });
  vm.runInContext(script, context);
  const entries = [];
  const log = context.RosettaLog.createLogger('test', { sink: (line, level) => entries.push([JSON.parse(line), level]) });
  for (const [code, definition] of Object.entries(logging.dictionary)) {
    log[definition.level](code);
    const [record, level] = entries.at(-1);
    assert.equal(record.code, code);
    assert.equal(level, definition.level);
    assert.ok(definition.action && definition.fields.length);
  }
  assert.equal(entries.length, Object.keys(logging.dictionary).length);
  assert.equal(logging, globalThis.RosettaLog);
});

test('only event-specific bounded data reaches a sink, including when inputs have getters or prototypes', () => {
  const context = vm.createContext({});
  vm.runInContext(script, context);
  const lines = [];
  const log = context.RosettaLog.createLogger('test', { sink: line => lines.push(line) });
  const fields = Object.assign(Object.create({ durationMs: 123 }), {
    requestId, method: 'POST', status: 401, route: '/api/auth/:id',
    code: 'FORGED', level: 'info', service: 'forged', headers: { authorization: 'secret' },
    stack: 'secret', details: 'secret', component: 'unexpected',
  });
  log.warn('HTTP_REJECTED', fields);
  const record = JSON.parse(lines[0]);
  assert.deepEqual(record, {
    time: record.time, level: 'warn', service: 'test', code: 'HTTP_REJECTED',
    message: logging.dictionary.HTTP_REJECTED.message, requestId, method: 'POST', status: 401, route: '/api/auth/:id',
  });
  let invoked = false;
  log.fail('HTTP_FAILED', {
    get status() { invoked = true; throw new Error('getter'); },
    method: 'POST\n', route: '/login?token=secret', requestId: 'supplied-token', durationMs: -1,
  });
  log.warn('OPERATION_DEGRADED', {
    reason: new Error('secret'), component: 'a'.repeat(65), operation: 'https://example.org/', count: Infinity,
  });
  assert.equal(invoked, false);
  for (const line of lines.slice(1)) {
    assert.deepEqual(Object.keys(JSON.parse(line)).sort(), ['code', 'level', 'message', 'service', 'time']);
  }
  log.fail('constructor');
  log.info('HTTP_FAILED');
  assert.equal(lines.length, 3);
  const broken = context.RosettaLog.createLogger('test', { sink() { throw new Error('broken'); } });
  assert.doesNotThrow(() => broken.fail('SERVICE_FAILED'));
});

test('CLI finds code, level and keyword, prints fields and guidance, and distinguishes misses from usage errors', () => {
  function lookup(...args) {
    return spawnSync(process.execPath, [lookupPath, ...args], { encoding: 'utf8' });
  }
  const exact = lookup('--code', 'http_failed');
  assert.equal(exact.status, 0, exact.stderr);
  assert.match(exact.stdout, /HTTP_FAILED \[fail\]/);
  assert.ok(exact.stdout.includes(logging.dictionary.HTTP_FAILED.action));
  assert.ok(exact.stdout.includes('requestId'));
  assert.ok(exact.stdout.includes('externalDurationMs'));
  for (const code of ['SQL_SLOW', 'EXTERNAL_FAILED']) {
    const match = lookup('--code', code);
    assert.equal(match.status, 0, match.stderr);
    assert.ok(match.stdout.includes(logging.dictionary[code].action));
  }
  const filtered = lookup('--level', 'warn', '降级');
  assert.equal(filtered.status, 0);
  assert.match(filtered.stdout, /OPERATION_DEGRADED/);
  assert.doesNotMatch(filtered.stdout, /HTTP_COMPLETED/);
  const combined = lookup('--code', 'OPERATION_DEGRADED', '--level', 'warn', '降级');
  assert.equal(combined.status, 0);
  assert.match(combined.stdout, /OPERATION_DEGRADED/);
  assert.doesNotMatch(combined.stdout, /CLIENT_DEGRADED/);
  assert.equal(lookup('no-such-event').status, 1);
  assert.equal(lookup('--level', 'verbose').status, 2);
  assert.equal(lookup('--code').status, 2);
});

test('collectors validate the full schema before forwarding child output', () => {
  const lines = [];
  const log = logging.createLogger('lingq-api', { sink: line => lines.push(line) });
  log.fail('HTTP_FAILED', { method: 'POST', route: '/api/lessons/:id', status: 500, requestId,
    sqlCount: 2, sqlDurationMs: 0.125, externalCount: 1, externalDurationMs: 20.75 });
  const valid = JSON.parse(lines[0]);
  assert.deepEqual(logging.parseLine(lines[0]), valid);
  for (const change of [
    { service: 'contact@example.org' }, { time: '2026-11-23' }, { code: 'toString' }, { level: 'warn' },
    { code: { toString: null } }, { message: 'injected' }, { status: -1 }, { route: '/?password=secret' },
    { component: 'test' }, { stack: 'secret' }, { time: undefined },
    { sqlCount: 1.25 }, { externalCount: -1 }, { sqlDurationMs: '100' }, { externalDurationMs: -1 },
  ]) {
    assert.equal(logging.parseLine(JSON.stringify({ ...valid, ...change })), null);
  }
  for (const invalid of ['not JSON', 'null', '[]', 'x'.repeat(4097)]) {
    assert.equal(logging.parseLine(invalid), null);
  }
  const duplicate = lines[0].replace('{', '{"message":"secret",');
  assert.doesNotMatch(JSON.stringify(logging.parseLine(duplicate)), /secret/);
});

test('normal dependency timings sum with sub-millisecond precision at the default level', async t => {
  timingEnvironment(t, { LOG_LEVEL: undefined, LOG_SLOW_SQL_MS: '-1', LOG_SLOW_EXTERNAL_MS: 'invalid' });
  let now = 0n;
  t.mock.method(process.hrtime, 'bigint', () => now);
  const rows = [];
  const log = logging.createLogger('test', { sink: line => rows.push(logging.parseLine(line)) });
  const value = { private: 'private-marker' };
  const request = timedRequest(log, async () => {
    assert.equal(measureSql('get', () => { now += 125000n; return value; }), value);
    assert.equal(await measureExternal('jisho', 'lookup', async noteStatus => {
      noteStatus(200);
      now += 500000n;
      return value;
    }), value);
  });
  await request.result;
  request.close();
  assert.deepEqual(rows.map(row => row.code), ['HTTP_COMPLETED']);
  assert.deepEqual([rows[0].sqlCount, rows[0].sqlDurationMs, rows[0].externalCount, rows[0].externalDurationMs, rows[0].durationMs],
    [1, 0.125, 1, 0.5, 0.625]);

  const thresholds = timedRequest(log, async () => {
    measureSql('run', () => { now += 99999000n; });
    measureSql('run', () => { now += 100000000n; });
    await measureExternal('stepfun', 'transcribe', async () => { now += 999999000n; });
    await measureExternal('stepfun', 'transcribe', async () => { now += 1000000000n; });
  });
  await thresholds.result;
  thresholds.close();
  assert.deepEqual(rows.slice(1).map(row => [row.code, row.durationMs]), [
    ['SQL_SLOW', 100], ['EXTERNAL_SLOW', 1000], ['HTTP_COMPLETED', 2199.998],
  ]);
});

test('slow and failed dependencies remain queryable at info, preserve outcomes and mask unregistered labels', async t => {
  timingEnvironment(t, { LOG_LEVEL: 'info', LOG_SLOW_SQL_MS: '0', LOG_SLOW_EXTERNAL_MS: '0' });
  const lines = [];
  const log = logging.createLogger('test', { sink: line => lines.push(line) });
  const error = new Error('private-marker');
  const request = timedRequest(log, async () => {
    measureSql('private-marker', () => 1);
    assert.throws(() => measureSql('prepare', () => { throw error; }), found => found === error);
    await measureExternal('private-marker', 'private-marker', async () => 1);
    await assert.rejects(measureExternal('jisho', 'lookup', async () => { throw error; }), found => found === error);
    assert.equal(await measureExternal('immerso', 'health', async status => { status(503); return false; }), false);
    assert.equal(await measureExternal('jisho', 'lookup', async (status, failed) => {
      status(200); failed(); return 'fallback';
    }), 'fallback');
  });
  await request.result;
  request.close();
  const rows = lines.map(logging.parseLine);
  assert.deepEqual(rows.map(row => row.code), [
    'SQL_SLOW', 'SQL_FAILED', 'EXTERNAL_SLOW', 'EXTERNAL_FAILED', 'EXTERNAL_FAILED', 'EXTERNAL_FAILED', 'HTTP_COMPLETED',
  ]);
  assert.ok(rows.every(row => row.requestId === request.id));
  assert.equal(rows[0].operation, 'unknown');
  assert.equal(rows[2].component, 'unknown');
  assert.equal(rows[4].statusCode, 503);
  assert.equal(rows[5].statusCode, 200);
  assert.equal(rows[6].sqlCount, 2);
  assert.equal(rows[6].externalCount, 4);
  assert.ok(!lines.join('').includes('private-marker'));
  assert.equal(logging.parseLine(JSON.stringify({ ...rows[4], operation: 'private-marker' })), null);
});

test('late completion belongs to its original request and leaves both summaries intact', async t => {
  timingEnvironment(t, { LOG_LEVEL: 'debug', LOG_SLOW_EXTERNAL_MS: '60000' });
  const rows = [];
  const log = logging.createLogger('test', { sink: line => rows.push(logging.parseLine(line)) });
  let resolveFirst;
  const first = timedRequest(log, () => measureExternal('jisho', 'lookup', () =>
    new Promise(resolve => { resolveFirst = resolve; })), { completed: false });
  first.close();
  const second = timedRequest(log, async () => { resolveFirst(); await first.result; });
  await second.result;
  second.close();
  assert.deepEqual(rows.map(row => [row.code, row.requestId, row.externalCount]), [
    ['HTTP_ABORTED', first.id, 0], ['EXTERNAL_COMPLETED', first.id, undefined], ['HTTP_COMPLETED', second.id, 0],
  ]);
});

test('only explicitly enabled services reuse a single v4 ID; logger failure preserves request and callback results', async () => {
  const broken = new Proxy({}, { get: () => () => { throw new Error('sink failed'); } });
  const run = () => Promise.resolve(currentRequestId());
  for (const [id, acceptRequestId, reuse] of [
    [requestId, true, true], [requestId, false, false], [requestId + ',' + requestId, true, false],
    [[requestId, requestId], true, false], [requestId.replace('-4820', '-1820'), true, false], [undefined, true, false],
  ]) {
    const request = timedRequest(broken, run, { id, acceptRequestId });
    assert.equal(await request.result, request.id);
    assert.equal(request.id === requestId, reuse);
    assert.doesNotThrow(request.close);
  }
  const error = new Error('caller');
  async function exercise() {
    assert.equal(measureSql('prepare', () => 123), 123);
    assert.equal(await measureExternal('jisho', 'lookup', async (status, fail) => { status(404); fail(); return 456; }), 456);
    assert.throws(() => measureSql('get', () => { throw error; }), found => found === error);
    await assert.rejects(measureExternal('jisho', 'lookup', async () => { throw error; }), found => found === error);
  }
  await exercise();
  const request = timedRequest(broken, exercise);
  await request.result;
  request.close();
});

test('synchronous and asynchronous sink failures preserve a real HTTP response', async () => {
  const broken = logging.createLogger('test', { sink() { throw new Error('disk unavailable'); } });
  const rejected = logging.createLogger('test', { sink: async () => { throw new Error('stream closed'); } });
  const server = createServer((_req, res) => {
    broken.fail('OPERATION_FAILED');
    rejected.fail('OPERATION_FAILED');
    res.writeHead(202);
    res.end('accepted');
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const url = `http://127.0.0.1:${server.address().port}/`;
    const response = await fetch(url, { headers: { connection: 'close' } });
    assert.equal(response.status, 202);
    assert.equal(await response.text(), 'accepted');
  } finally {
    await new Promise(resolve => server.close(resolve));
  }
});
