import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import express from 'express';
import { fileURLToPath } from 'node:url';
import { mountBugCapture, isBugCaptureEnabled } from './bug-capture.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

async function startTestApp({ repoRoot, port, envFlag }) {
  const prevFlag = process.env.LANGROCK_BUG_CAPTURE;
  if (envFlag === undefined) delete process.env.LANGROCK_BUG_CAPTURE;
  else process.env.LANGROCK_BUG_CAPTURE = envFlag;

  const app = express();
  mountBugCapture(app, { repoRoot, port });
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = `http://127.0.0.1:${server.address().port}`;

  return {
    origin,
    close: async () => {
      if (prevFlag === undefined) delete process.env.LANGROCK_BUG_CAPTURE;
      else process.env.LANGROCK_BUG_CAPTURE = prevFlag;
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

test('isBugCaptureEnabled defaults to port 4310 and honors LANGROCK_BUG_CAPTURE', () => {
  const prev = process.env.LANGROCK_BUG_CAPTURE;
  try {
    delete process.env.LANGROCK_BUG_CAPTURE;
    assert.equal(isBugCaptureEnabled(4310), true);
    assert.equal(isBugCaptureEnabled(4320), false);

    process.env.LANGROCK_BUG_CAPTURE = '0';
    assert.equal(isBugCaptureEnabled(4310), false);

    process.env.LANGROCK_BUG_CAPTURE = '1';
    assert.equal(isBugCaptureEnabled(4320), true);
  } finally {
    if (prev === undefined) delete process.env.LANGROCK_BUG_CAPTURE;
    else process.env.LANGROCK_BUG_CAPTURE = prev;
  }
});

test('recorder.js is non-empty when enabled and empty comment when LANGROCK_BUG_CAPTURE=0', async (t) => {
  const srvOn = await startTestApp({ repoRoot: REPO_ROOT, port: 4310, envFlag: undefined });
  t.after(() => srvOn.close());
  const resOn = await fetch(`${srvOn.origin}/__bug/recorder.js`);
  assert.equal(resOn.status, 200);
  const bodyOn = await resOn.text();
  assert.ok(bodyOn.includes('__lrBugRecorder'), 'enabled recorder.js should contain recorder code');

  const vendorRes = await fetch(`${srvOn.origin}/__bug/vendor/record.js`);
  assert.equal(vendorRes.status, 200);
  assert.match(vendorRes.headers.get('content-type') || '', /javascript/);
  await vendorRes.arrayBuffer();

  const playerJsRes = await fetch(`${srvOn.origin}/__bug/vendor/player.js`);
  assert.equal(playerJsRes.status, 200);
  assert.match(playerJsRes.headers.get('content-type') || '', /javascript/);
  await playerJsRes.arrayBuffer();

  const playerCssRes = await fetch(`${srvOn.origin}/__bug/vendor/player.css`);
  assert.equal(playerCssRes.status, 200);
  assert.match(playerCssRes.headers.get('content-type') || '', /text\/css/);
  await playerCssRes.arrayBuffer();

  const srvOff = await startTestApp({ repoRoot: REPO_ROOT, port: 4310, envFlag: '0' });
  t.after(() => srvOff.close());
  const resOff = await fetch(`${srvOff.origin}/__bug/recorder.js`);
  assert.equal(resOff.status, 200);
  const bodyOff = await resOff.text();
  assert.ok(!bodyOff.includes('__lrBugRecorder'), 'disabled recorder.js should not contain recorder code');
  assert.match(bodyOff.trim(), /^\/\*.*\*\/$/);
});

test('POST /__bug/reports saves files, GET lists and retrieves, and rejects path traversal', async (t) => {
  const tempRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-bug-capture-'));
  // Point public/node_modules lookup to real repo while isolating var/bug-reports in tempRepo
  fs.symlinkSync(
    path.join(REPO_ROOT, 'shell'),
    path.join(tempRepo, 'shell'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  t.after(() => {
    fs.rmSync(tempRepo, { recursive: true, force: true });
  });

  const srv = await startTestApp({ repoRoot: tempRepo, port: 4310, envFlag: '1' });
  t.after(() => srv.close());

  const triggerAt = 1764471600000;
  const payload = {
    events: [
      { type: 4, timestamp: triggerAt - 6000, data: { href: 'http://127.0.0.1:4310/reader/', width: 1280, height: 800 } },
      { type: 2, timestamp: triggerAt - 5999, data: { node: { type: 0, childNodes: [] } } },
      { type: 3, timestamp: triggerAt + 1500, data: { source: 1 } },
    ],
    meta: {
      triggerAt,
      url: 'http://127.0.0.1:4310/reader/lessons/12',
      userAgent: 'TestAgent/1.0',
      viewport: { width: 1280, height: 800 },
    },
    console: [
      { level: 'error', text: 'Boom!', ts: triggerAt - 1200 },
      { level: 'warn', text: 'Heads up', ts: triggerAt + 200 },
    ],
    network: [
      { kind: 'fetch', method: 'GET', url: '/reader/api/lessons/12', status: 500, durationMs: 42, ts: triggerAt - 800 },
    ],
  };

  const postRes = await fetch(`${srv.origin}/__bug/reports`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  assert.equal(postRes.status, 201);
  const { id } = await postRes.json();
  assert.match(id, /^[\w-]+$/);

  const reportDir = path.join(tempRepo, 'var', 'bug-reports', id);
  assert.ok(fs.existsSync(path.join(reportDir, 'events.json')));
  assert.ok(fs.existsSync(path.join(reportDir, 'meta.json')));
  assert.ok(fs.existsSync(path.join(reportDir, 'report.json')));

  const listRes = await fetch(`${srv.origin}/__bug/reports`);
  assert.equal(listRes.status, 200);
  const { reports } = await listRes.json();
  assert.equal(reports.length, 1);
  assert.equal(reports[0].id, id);
  assert.equal(reports[0].url, payload.meta.url);
  assert.equal(reports[0].consoleErrorCount, 1);

  const detailRes = await fetch(`${srv.origin}/__bug/reports/${encodeURIComponent(id)}`);
  assert.equal(detailRes.status, 200);
  const detail = await detailRes.json();
  assert.equal(detail.id, id);
  assert.deepEqual(detail.events, payload.events);
  assert.equal(detail.meta.url, payload.meta.url);
  assert.deepEqual(detail.meta.console, payload.console);
  assert.deepEqual(detail.meta.network, payload.network);

  const travRes = await fetch(`${srv.origin}/__bug/reports/..%2F..`);
  assert.ok(travRes.status === 400 || travRes.status === 404, `expected 400 or 404, got ${travRes.status}`);

  const viewerRes = await fetch(`${srv.origin}/__bug/view/${encodeURIComponent(id)}`);
  assert.equal(viewerRes.status, 200);
});
