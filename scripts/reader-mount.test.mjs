import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import database from '../apps/lingq/backend/dist/db/database.js';

test('reader list routes receive query parameters through the production gateway', async (t) => {
  process.env.LANGROCK_DEV = '0';
  database.getDatabase(':memory:');
  t.after(() => database.closeDatabase());
  const { createApp } = await import('../shell/server.mjs');
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const api = origin + '/reader/api';

  const registration = await fetch(api + '/auth/register-first-admin', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: origin },
    body: JSON.stringify({ username: 'reader-test', password: randomUUID() }),
  });
  assert.equal(registration.status, 201);
  const cookie = registration.headers.get('set-cookie').split(';')[0];
  const lessons = await fetch(api + '/lessons?language=german&sort=progress', { headers: { cookie } });
  assert.equal(lessons.status, 200);
  assert.deepEqual(await lessons.json(), []);

  const words = await fetch(api + '/vocabulary/german?page=2&perPage=7&search=Baum', { headers: { cookie } });
  assert.equal(words.status, 200);
  assert.deepEqual(await words.json(), { words: [], total: 0, page: 2, perPage: 7 });
});
