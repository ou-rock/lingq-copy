import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('subtitle imports belong to the signed-in reader, including through the legacy alias', async (t) => {
  const directory = await mkdtemp(path.join(tmpdir(), 'langrock-subtitles-'));
  process.env.LINGQ_DATA_DIR = directory;
  process.env.IMMERSO_DATA_DIR = directory;
  process.env.LANGROCK_DEV = '0';
  const { createApp, setShellBase } = await import('../shell/server.mjs');
  const { immerso } = await import('../shell/lib/immerso-client.mjs');
  const transcript = t.mock.method(immerso, 'transcript', async () => ({
    title: 'Im Garten', sentences: [{ start: 0, duration: 2, text: 'Wir gehen in den Garten.' }],
  }));
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = 'http://127.0.0.1:' + server.address().port;
  setShellBase(url);
  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    const { closeDatabase } = await import('../apps/lingq/backend/dist/db/database.js');
    closeDatabase();
    await rm(directory, { recursive: true, force: true });
  });

  async function post(route, body, cookie) {
    return fetch(url + route, {
      method: 'POST', headers: { 'content-type': 'application/json', ...(cookie && { cookie }) },
      body: JSON.stringify(body),
    });
  }
  const cookieFrom = response => response.headers.get('set-cookie').split(';')[0];
  const input = { video: 'local-test', courseId: 'de' };
  const endpoint = '/api/v1/import/youtube';
  const setup = await post(endpoint, input);
  assert.equal(setup.status, 401);
  assert.equal((await setup.json()).error.code, 'LOGIN_REQUIRED');

  const admin = await post('/reader/api/auth/register-first-admin', { username: 'test-admin', password: 'test-password1' });
  assert.equal(admin.status, 201);
  const member = { username: 'test-reader', password: 'test-password2' };
  const created = await post('/reader/api/auth/admin/users', { ...member, role: 'member' }, cookieFrom(admin));
  assert.equal(created.status, 201);
  const login = await post('/reader/api/auth/login', member);
  assert.equal(login.status, 200);
  const cookie = cookieFrom(login);
  const guest = await post(endpoint, input);
  assert.equal(guest.status, 401);
  assert.equal(transcript.mock.callCount(), 0);

  const lessonIds = [];
  for (const route of [endpoint, '/api/bridge/youtube-lesson']) {
    const imported = await post(route, { ...input, userId: 'obsolete-client-field' }, cookie);
    assert.equal(imported.status, 200);
    const { lesson } = await imported.json();
    assert.equal(lesson.url, '/reader/lessons/' + lesson.id);
    const detail = await fetch(url + '/reader/api/lessons/' + lesson.id, { headers: { cookie } });
    assert.equal(detail.status, 200);
    assert.equal((await detail.json()).title, lesson.title);
    lessonIds.push(lesson.id);
  }
  const list = await fetch(url + '/reader/api/lessons?language=german', { headers: { cookie } });
  assert.equal(list.status, 200);
  assert.deepEqual((await list.json()).map(lesson => lesson.id).sort(), lessonIds.sort());
  assert.equal((await post('/reader/api/auth/logout', {}, cookie)).status, 200);
  assert.equal((await post(endpoint, input, cookie)).status, 401);
  assert.equal(transcript.mock.callCount(), 2);
});
