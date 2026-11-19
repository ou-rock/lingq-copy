// 多设备进度同步测试：合并规则、校验、导出/导入往返。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-sync-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');

let createApp;
let server;
let base;

before(async () => {
  ({ createApp } = await import('../server/index.js'));
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.PROGRESS_STORE_PATH;
});

const { validateProgressSnapshot, summarizeProgress, mergeProgress, buildExportSnapshot } =
  await import('../server/data/merge.js');

test('校验：识别合法快照，拒绝明显非法的数据', () => {
  assert.equal(validateProgressSnapshot({ lessons: { 'ja-u1-l1': { score: 80 } } }).ok, true);
  assert.equal(validateProgressSnapshot({ progress: { lessons: {} } }).ok, true, '应兼容导出包装');
  assert.equal(validateProgressSnapshot({ phrases: [] }).ok, true);
  assert.equal(validateProgressSnapshot(null).ok, false);
  assert.equal(validateProgressSnapshot('nope').ok, false);
  assert.equal(validateProgressSnapshot({ lessons: { a: { score: 'x' } } }).ok, false);
  assert.equal(validateProgressSnapshot({ nothing: 1 }).ok, false);
});

test('摘要：统计课程/复习/生词簿/会话', () => {
  const s = summarizeProgress({
    lessons: { a: { score: 80 }, b: { score: 100 } },
    review: { x: { box: 4 }, y: { box: 1 } },
    phrases: [{ id: 'p1' }],
    videoSessions: [{ videoId: 'v', courseId: 'ja' }],
    stats: { xp: 30, streak: 4 },
  });
  assert.deepEqual(s, {
    lessons: 2, avgScore: 90, phrases: 1, reviewItems: 2, mastered: 1, videoSessions: 1, xp: 30, streak: 4,
  });
});

test('合并：课程取更高分、复习取更先进盒位、生词簿取并集', () => {
  const current = {
    lessons: { 'ja-u1-l1': { score: 70 }, 'ja-u1-l2': { score: 90 } },
    review: { 'ja:本': { box: 3, due: 100 }, 'ja:水': { box: 1, due: 50 } },
    phrases: [{ id: 'ja:こんにちは' }],
    stats: { xp: 100, streak: 5 },
  };
  const incoming = {
    lessons: { 'ja-u1-l1': { score: 95 }, 'ja-u1-l3': { score: 60 } },
    review: { 'ja:本': { box: 1, due: 10 }, 'ja:パン': { box: 2, due: 20 } },
    phrases: [{ id: 'ja:ありがとう' }],
    stats: { xp: 40, streak: 2 },
  };
  const merged = mergeProgress(current, incoming);

  assert.equal(merged.lessons['ja-u1-l1'].score, 95, '课程取更高分');
  assert.equal(merged.lessons['ja-u1-l2'].score, 90, '本机独有的课程保留');
  assert.equal(merged.lessons['ja-u1-l3'].score, 60, '导入独有的课程补入');
  assert.equal(merged.review['ja:本'].box, 3, '复习取更先进盒位');
  assert.equal(merged.review['ja:パン'].box, 2, '导入的复习词补入');
  assert.equal(merged.phrases.length, 2, '生词簿取并集');
  assert.equal(merged.stats.xp, 100, 'XP 取最大值（不叠加）');
  assert.equal(merged.stats.streak, 5, '连续天数取最大值');
});

test('合并：视频会话按 (videoId, courseId) 合并，完成状态取或', () => {
  const merged = mergeProgress(
    { videoSessions: [{ videoId: 'v1', courseId: 'ja', rewatchCompleted: false, words: ['ja:a'] }] },
    { videoSessions: [
      { videoId: 'v1', courseId: 'ja', rewatchCompleted: true, words: ['ja:a', 'ja:b'] },
      { videoId: 'v2', courseId: 'de', rewatchCompleted: false, words: [] },
    ] },
  );
  assert.equal(merged.videoSessions.length, 2);
  assert.equal(merged.videoSessions[0].rewatchCompleted, true, '已完成状态应合并进来');
  assert.equal(merged.videoSessions[1].videoId, 'v2');
});

test('合并：replace 策略整体替换', () => {
  const merged = mergeProgress(
    { lessons: { a: { score: 100 } }, review: { x: { box: 5 } } },
    { lessons: { b: { score: 50 } } },
    'replace',
  );
  assert.deepEqual(Object.keys(merged.lessons), ['b']);
  assert.equal(merged.review, undefined, 'replace 后旧复习状态不再存在');
});

test('API：导出快照带元数据且可再次导入', async () => {
  // 先造一点进度
  await fetch(`${base}/api/progress/lesson`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u2-l1', courseId: 'ja', score: 77 }),
  });

  const res = await fetch(`${base}/api/progress/export`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /json/);
  assert.match(res.headers.get('content-disposition'), /attachment/);
  const snapshot = await res.json();
  assert.equal(snapshot.app, 'immerso-rosetta-clone');
  assert.equal(snapshot.kind, 'progress-snapshot');
  assert.ok(snapshot.exportedAt);
  assert.equal(snapshot.summary.lessons, 1);
  assert.equal(snapshot.progress.lessons['ja-u2-l1'].score, 77);

  // 清掉本机进度后再导入（整体替换）
  const replaceRes = await fetch(`${base}/api/progress/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ...snapshot, strategy: 'replace' }),
  });
  assert.equal(replaceRes.status, 200);
  const body = await replaceRes.json();
  assert.equal(body.strategy, 'replace');
  assert.equal(body.imported.lessons, 1);
  assert.equal(body.progress.lessons['ja-u2-l1'].score, 77, '替换后应恢复导出时的进度');
});

test('API：合并导入不丢本机已学内容，学习偏好同步、音色偏好保留本机', async () => {
  // 本机：ja-u1-l1 得 90 分，语速 1.2 + 日语音色
  await fetch(`${base}/api/progress/lesson`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 90 }),
  });
  await fetch(`${base}/api/progress/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ speechRate: 1.2, ttsVoices: { ja: 'local-ja-voice' } }),
  });

  // 导入一份「别的设备」的进度：同一课 60 分，另有一课 80 分
  const incoming = {
    lessons: { 'ja-u1-l1': { score: 60 }, 'de-u1-l1': { score: 80 } },
    review: { 'de:Buch': { box: 2, due: 1 } },
    settings: { speechRate: 0.75, hints: false, ttsVoices: { ja: 'file-ja-voice' } },
    stats: { xp: 5, streak: 1 },
  };
  const res = await fetch(`${base}/api/progress/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ progress: incoming, strategy: 'merge' }),
  });
  assert.equal(res.status, 200);
  const { progress } = await res.json();
  assert.equal(progress.lessons['ja-u1-l1'].score, 90, '本机更高分应保留');
  assert.equal(progress.lessons['de-u1-l1'].score, 80, '导入的课程应补入');
  assert.equal(progress.review['de:Buch'].box, 2, '导入的复习词应补入');
  assert.equal(progress.settings.speechRate, 0.75, '学习偏好（语速）应随文件同步');
  assert.equal(progress.settings.hints, false, '学习偏好（辅助标识）应随文件同步');
  assert.equal(progress.settings.ttsVoices.ja, 'local-ja-voice', '本机音色偏好应保留');
});

test('API：导入非法数据返回 400 且带原因', async () => {
  const res = await fetch(`${base}/api/progress/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ hello: 'world' }),
  });
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.match(body.error, /无法识别/);
  assert.ok(Array.isArray(body.details) && body.details.length > 0);
});

test('数据安全：写入留 .bak，主文件丢失时可从备份恢复', async () => {
  // 制造一次写入，确认 .bak 生成
  await fetch(`${base}/api/progress/lesson`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 91 }),
  });
  const storePath = process.env.PROGRESS_STORE_PATH;
  assert.ok(fs.existsSync(storePath + '.bak'), '每次写入应留一份 .bak 备份');

  // 删除主文件（模拟异常挂载/误删），recoverFromBackup 应从备份恢复
  const backup = JSON.parse(fs.readFileSync(storePath + '.bak', 'utf8'));
  fs.rmSync(storePath, { force: true });
  const { recoverFromBackup } = await import('../server/data/store.js');
  assert.equal(recoverFromBackup(), true, '应从 .bak 恢复');
  const restored = JSON.parse(fs.readFileSync(storePath, 'utf8'));
  assert.deepEqual(restored, backup, '恢复内容应与备份一致');
  assert.equal(restored.lessons['ja-u1-l1'].score, backup.lessons['ja-u1-l1'].score);

  // 主文件存在时不应覆盖（幂等保护）
  assert.equal(recoverFromBackup(), false, '主文件存在时不应重复恢复');
});

test('数据安全：读取重试容忍挂载瞬时抖动（不误退回默认进度）', async () => {
  const storePath = process.env.PROGRESS_STORE_PATH;
  // 先确保有真实数据与缓存
  await fetch(`${base}/api/progress/lesson`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 77 }),
  });
  const before = await (await fetch(`${base}/api/progress`)).json();
  assert.ok(before.progress.lessons['ja-u1-l1'], '应有课程进度');

  // 模拟前两次读取失败、第三次成功：进程内缓存已有时应直接返回缓存（不读盘）
  const realStat = fs.statSync;
  let calls = 0;
  fs.statSync = (...args) => {
    calls += 1;
    if (calls <= 2) {
      const err = new Error('ENOENT（模拟挂载抖动）');
      err.code = 'ENOENT';
      throw err;
    }
    return realStat(...args);
  };
  try {
    const res = await fetch(`${base}/api/progress`);
    const after = await res.json();
    assert.equal(after.progress.lessons['ja-u1-l1'].score, before.progress.lessons['ja-u1-l1'].score,
      '瞬时读失败不得导致进度丢失或回退默认值');
  } finally {
    fs.statSync = realStat;
  }
  assert.ok(fs.existsSync(storePath), '主文件不应被破坏');
});
