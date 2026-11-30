import assert from 'node:assert/strict';
import { once } from 'node:events';
import http from 'node:http';
import test from 'node:test';

test('today’s review distinguishes empty and unavailable sources', async (t) => {
  // The two sources below serve all responses. Avoid loading an installed Reader database.
  const previousDev = process.env.LANGROCK_DEV;
  process.env.LANGROCK_DEV = '1';
  t.after(() => {
    if (previousDev === undefined) delete process.env.LANGROCK_DEV;
    else process.env.LANGROCK_DEV = previousDev;
  });
  const { createApp, setShellBase } = await import('../shell/server.mjs');
  let replies;
  const upstream = http.createServer((req, res) => {
    const reply = req.url.startsWith('/reader/') ? replies.reader : replies.course;
    res.writeHead(reply.status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(reply.body));
  }).listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  const shell = createApp().listen(0, '127.0.0.1');
  await once(shell, 'listening');
  t.after(() => Promise.all([shell, upstream].map(s => new Promise(done => s.close(done)))));
  setShellBase('http://127.0.0.1:' + upstream.address().port);
  const endpoint = 'http://127.0.0.1:' + shell.address().port + '/api/v1/review/today?courseId=ja';
  const ok = body => ({ status: 200, body });
  const failed = { status: 503, body: {} };
  async function get(reader, course) {
    replies = { reader, course };
    const res = await fetch(endpoint);
    return { code: res.status, body: await res.json() };
  }
  const empty = await get(ok([]), ok({ items: [] }));
  assert.equal(empty.code, 200);
  assert.equal(empty.body.complete, true);
  assert.deepEqual(empty.body.sources, { reader: 'ok', course: 'ok' });
  const partial = await get(ok([{ word: '今日' }]), failed);
  assert.equal(partial.body.complete, false);
  assert.deepEqual(partial.body.sources, { reader: 'ok', course: 'unavailable' });
  assert.deepEqual(partial.body.items[0], { source: 'reader', id: '今日', text: '今日', lang: 'ja', url: '/reader/review/japanese' });
  const onlyCourse = await get(failed, ok({ items: [{ id: 'x', text: '今日', source: 'video' }] }));
  assert.equal(onlyCourse.body.items[0].source, 'course-video');
  assert.equal(onlyCourse.body.sources.reader, 'unavailable');
  const emptyPartial = await get(ok([]), ok({ unexpected: [] }));
  assert.equal(emptyPartial.body.complete, false);
  assert.equal(emptyPartial.body.total, 0);
  const unavailable = await get(failed, failed);
  assert.equal(unavailable.code, 503);
  assert.equal(unavailable.body.complete, false);
  assert.deepEqual(unavailable.body.sources, { reader: 'unavailable', course: 'unavailable' });
});
