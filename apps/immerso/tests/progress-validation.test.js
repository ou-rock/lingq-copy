// 课程成绩写入的入参校验回归测试（Round 8 · BUG-R8-01）：
// POST /api/progress/lesson 必须拒绝不存在的课程/课程 ID。
// 修复前线上 progress.json 里堆积了 en-u1-l1 这类孤儿条目（课程表只有 ja/de），
// 统计、导出、多设备合并都会被污染。注意只校验本入口——
// /api/progress/import 是数据恢复通道，需保持宽松以兼容历史快照。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-progress-validation-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

let server;
let base;
let storePath;

before(async () => {
  const { createApp } = await import('../server/index.js');
  storePath = process.env.PROGRESS_STORE_PATH;
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

const post = (body) => fetch(`${base}/api/progress/lesson`, {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const getLessons = async () => (await (await fetch(`${base}/api/progress`)).json()).progress.lessons;

test('真实课程 ID 正常写入', async () => {
  const res = await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 80 });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).progress.lessons['ja-u1-l1'].score, 80);
});

test('成绩保留历史最高分（既有语义不回退）', async () => {
  await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 95 });
  const res = await post({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 60 });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).progress.lessons['ja-u1-l1'].score, 95);
});

test('不存在的课程 ID 返回 404 且不写入', async () => {
  const before = await getLessons();
  const res = await post({ lessonId: 'en-u1-l1', courseId: 'en', score: 90 });
  assert.equal(res.status, 404, `应拒绝不存在课程，实际 ${res.status}`);
  const body = await res.json();
  assert.equal(body.code, 'LESSON_NOT_FOUND');
  const after = await getLessons();
  assert.equal(after['en-u1-l1'], undefined, '不得写入死条目');
  assert.deepEqual(Object.keys(after), Object.keys(before));
});

test('课程 ID 真实但课程不存在同样拒绝', async () => {
  const res = await post({ lessonId: 'ja-u9-l9', courseId: 'ja', score: 90 });
  assert.equal(res.status, 404);
  assert.equal((await res.json()).code, 'LESSON_NOT_FOUND');
});

test('缺参数仍返回 400（既有行为不回退）', async () => {
  assert.equal((await post({ lessonId: 'ja-u1-l1' })).status, 400);
  assert.equal((await post({})).status, 400);
});

test('成绩被 clamp 到 0-100', async () => {
  const res = await post({ lessonId: 'ja-u2-l1', courseId: 'ja', score: 250 });
  assert.equal(res.status, 200);
  assert.equal((await res.json()).progress.lessons['ja-u2-l1'].score, 100);
});
