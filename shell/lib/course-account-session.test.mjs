import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

test('gateway uses the reader session for course progress, dashboard and review', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-member-http-'));
  process.env.LANGROCK_DEV = '0';
  process.env.LINGQ_DATA_DIR = path.join(dir, 'reader');
  process.env.IMMERSO_DATA_DIR = path.join(dir, 'course');
  process.env.PROGRESS_STORE_PATH = path.join(dir, 'course', 'progress.json');
  const database = (await import('../../apps/lingq/backend/dist/db/database.js')).default;
  const auth = (await import('../../apps/lingq/backend/dist/services/auth-service.js')).default;
  database.getDatabase(':memory:');
  t.after(() => { database.closeDatabase(); fs.rmSync(dir, { recursive: true, force: true }); });
  auth.createUser('test-owner', 'test-password-owner', 'admin');
  const a = auth.createUser('test-member-a', 'test-password-a', 'member');
  auth.createUser('test-member-b', 'test-password-b', 'member');
  const { createApp, setShellBase } = await import('../server.mjs');
  const server = createApp().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + server.address().port;
  setShellBase(origin);
  t.after(() => new Promise(resolve => server.close(resolve)));

  async function call(url, cookie = '', body) {
    const res = await fetch(origin + url, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie, Origin: origin, 'content-type': 'application/json' },
      ...(body !== undefined && { body: JSON.stringify(body) }),
    });
    assert.equal(res.status, 200, url + ' ' + res.status);
    return res;
  }
  async function login(member) {
    const res = await call('/reader/api/auth/login', '', {
      username: 'test-member-' + member, password: 'test-password-' + member,
    });
    return res.headers.getSetCookie().map(c => c.split(';')[0]).join('; ');
  }
  const catalog = await (await call('/course/api/courses')).json();
  const course = catalog.courses[0];
  const lessonId = course.units[0].lessons[0].id;
  const score = n => ({ lessonId, courseId: course.id, score: n });
  const read = async (cookie, qs = '') => (await (await call('/course/api/progress' + qs, cookie)).json()).progress;
  await call('/course/api/progress/lesson', '', score(30));
  const guestProgress = await read('');
  const memberA = await login('a');
  assert.deepEqual((await read(memberA)).lessons, {});
  await call('/course/api/progress/lesson', memberA, score(90));
  const privateItem = { id: 'ja:member-a-only', text: 'member-a-only', source: 'video', courseId: 'ja', due: 1 };
  await call('/course/api/progress/import', memberA, {
    progress: { ...(await read(memberA)), review: { 'ja:member-a-only': privateItem } },
  });
  const saved = await read(memberA);
  assert.equal(saved.lessons[lessonId].score, 90);
  const dashboard = async cookie => (await (await call('/api/v1/dashboard', cookie)).json());
  assert.equal((await dashboard(memberA)).course.lessonsCompleted, 1);
  const queue = async cookie => (await (await call('/api/v1/review/today?courseId=ja&userId=' + a.id, cookie)).json()).items;
  assert.ok((await queue(memberA)).some(item => item.id === privateItem.id));

  await call('/reader/api/auth/logout', memberA, {});
  const memberB = await login('b');
  assert.deepEqual((await read(memberB, '?userId=' + a.id)).lessons, {});
  assert.equal((await dashboard(memberB)).course.lessonsCompleted, 0);
  assert.ok(!(await queue(memberB)).some(item => item.id === privateItem.id));
  assert.ok(!(await queue('')).some(item => item.id === privateItem.id));
  assert.deepEqual(await read('', '?userId=' + a.id), guestProgress);
  assert.deepEqual(await read(await login('a')), saved);
});
