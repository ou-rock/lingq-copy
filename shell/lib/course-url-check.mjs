// course 模块 URL 面自检。
//
// 背景：course 服务端已并入 reader 后端（apps/lingq/backend/src/course），shell 仍以
// app.use('/course', courseApp) 进程内挂载。对外 URL 一个都没变，但「谁守护这个不变」
// 需要有个落点——packages/shared/contract.js 只管 /api/v1 的 7 条路由，且 contract-check
// 的输出语义写死「N 条 /api/v1 路由」，把 course 端点塞进去会改变那个口径。
//
// 因此这里单独守 course 自己的 URL 面：端点清单（路径 + 方法）与静态别名逐条断言。
// 只做「注册面 + 可达性」检查，不打外部网络（/api/tts、/api/asr、/api/library/* 会真的
// 调 StepFun/TranscriptAPI），所以那些只验「不是 404」。
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { createCourseApp } from '../../apps/lingq/backend/dist/course/app.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const COURSES_JSON_BYTES = fs.statSync(
  path.resolve(__dirname, '..', '..', 'apps', 'immerso', 'content', 'courses.json'),
).size;
assert.ok(COURSES_JSON_BYTES > 0, 'courses.json 字节数应大于 0');

const require_ = createRequire(import.meta.url);

// course API 的完整端点面（与原 apps/immerso/server/routes/api.js 逐字对应）。
// 增删端点必须同步改这里——这是唯一登记处。
const ENDPOINTS = [
  ['GET', '/api/courses'],
  ['GET', '/api/courses/:courseId'],
  ['GET', '/api/courses/:courseId/vocab'],
  // LRC-1：与 reader 共用的天气路由，挂在 course 独立应用上（不是原 immerso API 面）。
  ['GET', '/api/weather'],
  ['GET', '/api/progress'],
  ['GET', '/api/review/due'],
  ['GET', '/api/speech/config'],
  ['GET', '/api/speech/status'],
  ['GET', '/api/progress/export'],
  ['GET', '/api/export.jsonl'],
  ['GET', '/api/library/search'],
  ['GET', '/api/library/info'],
  ['GET', '/api/library/plan'],
  ['GET', '/api/models'],
  ['GET', '/api/library/channel'],
  ['GET', '/api/library/channel/latest'],
  ['GET', '/api/library/transcript'],
  ['POST', '/api/progress/lesson'],
  ['POST', '/api/progress/phrase'],
  ['POST', '/api/progress/review'],
  ['POST', '/api/progress/settings'],
  ['POST', '/api/progress/import'],
  ['POST', '/api/progress/video-session'],
  ['POST', '/api/speech/config'],
  ['POST', '/api/speech/test'],
  ['POST', '/api/asr'],
  ['POST', '/api/tts'],
  ['POST', '/api/library/test'],
  ['POST', '/api/library/contexts'],
];

// 静态别名：内容资源与共用代码分离后的磁盘位置，经 /course 前缀对外暴露。
const STATIC = [
  ['/data/courses.json', COURSES_JSON_BYTES],
  ['/data/dialogues.json', 2067],
  ['/data/vocab-bank.json', 47954],
  ['/shared/difficulty.js', 1087],
  ['/', 4806],
];

let failed = 0;
const ok = (m) => process.stdout.write(`✓ ${m}\n`);
const bad = (m) => { failed += 1; process.stderr.write(`✗ ${m}\n`); };

async function hit(method, url, opts = {}) {
  const res = await fetch(base + url, { method, ...opts });
  const body = await res.text();
  // 用 UTF-8 字节数对比：内容含中文，body.length 是 UTF-16 码元，会系统性偏小。
  return { status: res.status, bytes: Buffer.byteLength(body, 'utf8'), body };
}

// Verify all retained versions before opening the loopback listener. The disk
// pass must not block the event loop while HTTP keep-alive sockets are idle.
try { verifyPublishedFiles(); } catch (err) { bad('公开目录文件校验失败：' + err.message); }
const server = createCourseApp().listen(0);
const base = `http://127.0.0.1:${server.address().port}`;

for (const [method, route] of ENDPOINTS) {
  // :courseId 用真实课程码占位（ja）；其余原样请求。
  const url = route.replace(':courseId', 'ja');
  const isGet = method === 'GET';
  try {
    const { status } = await hit(method, url, isGet ? {} : {
      headers: { 'content-type': 'application/json' }, body: '{}',
    });
    // 未注册的路由会落到 course 的末级 404 中间件；其余任何状态码（400/501/502…）
    // 都说明路由活着，只是参数或上游不满足——那不是本检查的职责。
    if (status === 404) bad(`${method} ${route} → 404（路由未注册）`);
    else ok(`${method} ${route} → ${status}`);
  } catch (err) {
    bad(`${method} ${route} → ${err.message}`);
  }
}

for (const [url, size] of STATIC) {
  try {
    const res = await hit('GET', url);
    if (res.status !== 200) bad(`GET ${url} → ${res.status}`);
    else if (size && res.bytes !== size) bad(`GET ${url} → ${res.bytes}B（预期 ${size}B）`);
    else ok(`GET ${url} → 200 ${res.bytes}B`);
  } catch (err) {
    bad(`GET ${url} → ${err.message}`);
  }
}

// The raw, compressed and API forms of each public revision represent the same
// immutable catalog. Check the full graph on disk; exercise HTTP negotiation on
// the manifest and a real lesson. This also covers the retained previous release.
function verifyPublishedFiles() {
  const dir = path.resolve(__dirname, '../../apps/immerso/public/data/catalog');
  const digest = bytes => createHash('sha256').update(bytes).digest('hex');
  const verified = new Map();
  const object = (hash, ext) => {
    const file = path.join(dir, 'objects', hash + '.' + ext);
    if (!verified.has(file)) {
      const bytes = fs.readFileSync(file);
      assert.equal(digest(bytes), hash);
      verified.set(file, bytes);
    }
    return verified.get(file);
  };
  for (const file of fs.readdirSync(path.join(dir, 'versions')).filter(name => name.endsWith('.json'))) {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'versions', file)));
    const { version, ...payload } = manifest;
    assert.equal(file, version + '.json');
    assert.equal(digest(JSON.stringify(payload)), version);
    const ids = new Set();
    for (const course of payload.courses) {
      for (const field of ['storiesShard','audioShard','scenesShard']) object(course[field], 'json');
      for (const unit of course.units) for (const lesson of unit.lessons) {
        assert.match(lesson.id, /^[\w-]+$/);
        assert(!ids.has(lesson.id), 'duplicate lesson ' + lesson.id);
        ids.add(lesson.id);
        const full = JSON.parse(object(lesson.shard, 'json'));
        assert.equal(full.id, lesson.id);
        assert.equal(full.title, lesson.title);
        assert.equal(!!full.supplemental, !!lesson.supplemental);
        assert.equal(full.screens.length, lesson.screenCount);
        assert(!('screens' in lesson));
      }
    }
    for (const [alias, hash] of Object.entries(payload.assets)) object(hash, path.extname(alias).slice(1));
    ok('catalog ' + version + ' ' + ids.size + ' 个课程 ID、分片、补充课与活动数一致');
  }
}
try {
  const res = await fetch(base + '/api/catalog/manifest.json');
  assert.equal(res.headers.get('content-encoding'), 'gzip');
  assert(Number(res.headers.get('content-length')) <= 128 * 1024);
  const body = await res.text();
  const manifest = JSON.parse(body);
  assert.equal(res.headers.get('x-course-catalog-version'), manifest.version);
  assert.equal((await hit('GET', '/data/catalog/manifest.json')).body, body);
  assert.equal((await hit('GET', '/api/catalog/versions/' + manifest.version + '.json')).body, body);
  assert.equal((await fetch(base + '/api/catalog/manifest.json', { headers: { 'If-None-Match': res.headers.get('etag') }})).status, 304);
  const shard = manifest.courses[0].units[0].lessons[0].shard;
  for (const prefix of ['/data/', '/api/']) {
    const { body } = await hit('GET', prefix + 'catalog/objects/' + shard + '.json');
    assert.equal(createHash('sha256').update(body).digest('hex'), shard);
  }
  ok('公开目录和分片：静态/API/gzip 字节一致，版本 ETag 304');
} catch (err) { bad('公开目录发布失败：' + err.message); }

// 未注册路径必须走 JSON 信封，且 path 字段是剥掉 /course 前缀后的形态（express 行为）。
{
  const res = await hit('GET', '/api/definitely-not-a-route');
  const expected = JSON.stringify({ error: 'not found', path: '/api/definitely-not-a-route' });
  if (res.status !== 404 || res.body !== expected) {
    bad(`404 信封异常：${res.status} ${res.body}`);
  } else {
    ok('404 信封 {error:"not found", path} 保持原样');
  }
}

server.close();
if (failed) {
  process.stderr.write(`\ncourse URL 自检失败：${failed} 项\n`);
  process.exit(1);
}
process.stdout.write(`\ncourse URL 自检通过：${ENDPOINTS.length} 个端点 + ${STATIC.length} 组静态别名 + 404 信封\n`);
