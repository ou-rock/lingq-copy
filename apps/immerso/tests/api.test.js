// API 集成测试：临时端口起真实服务；配置与缓存重定向到临时目录，绝不触碰用户真实配置。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-api-'));
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

let server;
let base;
let originalFetch;

before(async () => {
  const { createApp } = await import('../server/index.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  originalFetch = global.fetch;
});

after(() => {
  global.fetch = originalFetch;
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
  delete process.env.LIBRARY_CACHE_DIR;
  delete process.env.PROGRESS_STORE_PATH;
  delete process.env.TTS_CACHE_DIR;
});

test('课程列表包含日语与德语', async () => {
  const res = await fetch(`${base}/api/courses`);
  assert.equal(res.status, 200);
  const { courses } = await res.json();
  assert.deepEqual(courses.map((c) => c.id).sort(), ['de', 'ja']);
});

test('单课程与词汇接口', async () => {
  const res = await fetch(`${base}/api/courses/ja`);
  assert.equal(res.status, 200);
  const { course } = await res.json();
  assert.equal(course.speechLang, 'ja-JP');

  const vocab = await (await fetch(`${base}/api/courses/ja/vocab`)).json();
  assert.ok(vocab.vocab.length >= 10);
  assert.ok(vocab.vocab.every((v) => v.review === null || typeof v.review.box === 'number'));
});

test('课程结果写入与进度读取', async () => {
  const res = await fetch(`${base}/api/progress/lesson`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 86 }),
  });
  assert.equal(res.status, 200);
  const { progress } = await res.json();
  assert.equal(progress.lessons['ja-u1-l1'].score, 86);
  assert.ok(progress.stats.xp > 0);
  assert.equal(progress.stats.streak >= 1, true);

  // 更高分才覆盖
  await fetch(`${base}/api/progress/lesson`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ lessonId: 'ja-u1-l1', courseId: 'ja', score: 40 }),
  });
  const again = await (await fetch(`${base}/api/progress`)).json();
  assert.equal(again.progress.lessons['ja-u1-l1'].score, 86);

  // 缺少参数 → 400
  const bad = await fetch(`${base}/api/progress/lesson`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ score: 10 }),
  });
  assert.equal(bad.status, 400);
});

test('生词簿增删', async () => {
  const phrase = { courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP' };
  const add = await fetch(`${base}/api/progress/phrase`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'add', phrase }),
  });
  assert.equal(add.status, 200);
  assert.equal(add.status, 200);
  const { progress } = await add.json();
  assert.equal(progress.phrases.length, 1);

  const dup = await (await fetch(`${base}/api/progress/phrase`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'add', phrase }),
  })).json();
  assert.equal(dup.progress.phrases.length, 1, '重复收藏应去重');

  const del = await (await fetch(`${base}/api/progress/phrase`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'remove', phrase }),
  })).json();
  assert.equal(del.progress.phrases.length, 0);
});

test('复习评分推进 Leitner 盒', async () => {
  const item = { id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP' };
  const before = (await (await fetch(`${base}/api/progress`)).json()).progress.review[item.id];
  const res = await fetch(`${base}/api/progress/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ item, correct: true }),
  });
  const { progress } = await res.json();
  const after = progress.review[item.id];
  assert.equal(after.box, Math.min((before?.box || 0) + 1, 5), '答对应进一盒');

  // 盒 1 立即到期；更高盒按间隔顺延
  const due = await (await fetch(`${base}/api/review/due?courseId=ja`)).json();
  assert.equal(
    due.items.some((i) => i.id === item.id),
    after.box === 1,
    '到期状态应与盒位一致',
  );

  // 答错回一盒
  const wrong = await (await fetch(`${base}/api/progress/review`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ item, correct: false }),
  })).json();
  assert.equal(wrong.progress.review[item.id].box, 1);
  assert.equal(wrong.progress.review[item.id].lapsed, (before?.lapsed || 0) + 1);
});

test('语音能力矩阵与降级（与是否配置 Key 无关）', async () => {
  const status = await (await fetch(`${base}/api/speech/status`)).json();
  // StepFun 官方能力边界：TTS 不支持德语；ASR 仅中英
  assert.equal(status.stepfun.tts.de, false);
  assert.equal(status.stepfun.asr.ja, false);
  assert.equal(status.stepfun.asr.de, false);

  // 德语 TTS 永远 501 → 降级浏览器
  const ttsDe = await fetch(`${base}/api/tts`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Hallo', lang: 'de-DE' }),
  });
  assert.equal(ttsDe.status, 501);
  assert.equal((await ttsDe.json()).fallback, 'browser');

  // 德语 ASR 永远 501 → 降级
  const asr = await fetch(`${base}/api/asr`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ audio: 'AAAA', mime: 'audio/webm', lang: 'de-DE' }),
  });
  assert.equal(asr.status, 501);
  assert.equal((await asr.json()).fallback, 'browser');
});

test('API Key 配置接口：只回掩码、空补丁不清空', async () => {  const before = await (await fetch(`${base}/api/speech/config`)).json();
  assert.ok(typeof before.config.configured === 'boolean');
  assert.ok(typeof before.config.masked === 'string');
  assert.ok(!before.config.masked.includes('sk-test'), '不得回传任何完整 key');
  if (before.config.configured) {
    assert.match(before.config.masked, /^\*|^.{2,3}\*{4}/);
  }

  // 空补丁：不得清空已有配置
  const noop = await fetch(`${base}/api/speech/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal(noop.status, 200);
  const after = await (await fetch(`${base}/api/speech/config`)).json();
  assert.equal(after.config.configured, before.config.configured);
  assert.equal(after.config.masked, before.config.masked);

  // 测试连接接口：未配置 key 时必须明确失败而非崩溃
  if (!before.config.configured) {
    const test1 = await fetch(`${base}/api/speech/test`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lang: 'ja-JP' }),
    });
    const data = await test1.json();
    assert.equal(data.ok, false);
    assert.equal(data.reason, 'no-key');
  }
});

test('难度梯度：切换 difficulty 落地为语速与辅助标识预设', async () => {
  for (const [difficulty, speed, hints] of [['hard', 1.2, false], ['medium', 1.0, false], ['easy', 0.75, true]]) {
    const res = await fetch(`${base}/api/progress/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ difficulty }),
    });
    assert.equal(res.status, 200);
    const { progress } = await res.json();
    assert.equal(progress.settings.difficulty, difficulty);
    assert.equal(progress.settings.speechRate, speed, `${difficulty} 应对应 ${speed}×`);
    assert.equal(progress.settings.hints, hints, `${difficulty} 的辅助标识预设`);
  }

  // 显式语速优先于难度预设
  const override = await fetch(`${base}/api/progress/settings`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ difficulty: 'hard', speechRate: 0.9 }),
  });
  const { progress } = await override.json();
  assert.equal(progress.settings.speechRate, 0.9, '显式语速不应被难度预设覆盖');
});

/* ---------------- 真实语料库路由 ---------------- */

function mockTranscriptApi(handler) {  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (!u.includes('transcriptapi.com')) return originalFetch(url, opts);
    const r = handler(u, opts);
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('语料库：保存 Key → 搜索 → 字幕 → 测试连接', async () => {
  // 保存 TranscriptAPI Key（临时配置目录）
  const cfg = await fetch(`${base}/api/speech/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transcriptApiKey: 'ta-route-test' }),
  });
  assert.equal((await cfg.json()).config.transcript.configured, true);

  mockTranscriptApi((url) => {
    if (url.includes('/search')) {
      return { body: { results: [{ videoId: 'abcdefghijk', title: '日本語講座 #1', author: 'ChanA', views: 500 }] } };
    }
    if (url.includes('/transcript')) {
      return {
        body: {
          video_id: 'abcdefghijk', title: '日本語講座 #1', author: 'ChanA',
          transcript: [
            { text: 'こんにちは', start: 0, duration: 2 },
            { text: 'ありがとう', start: 2, duration: 2 },
          ],
        },
      };
    }
    return { body: {} };
  });

  // 搜索
  const search = await fetch(`${base}/api/library/search?q=${encodeURIComponent('日本語')}&lang=ja`);
  assert.equal(search.status, 200);
  const sData = await search.json();
  assert.equal(sData.videos.length, 1);
  assert.equal(sData.videos[0].videoId, 'abcdefghijk');
  assert.equal(sData.videos[0].title, '日本語講座 #1');

  // 字幕
  const tr = await fetch(`${base}/api/library/transcript?video=abcdefghijk`);
  assert.equal(tr.status, 200);
  const tData = await tr.json();
  assert.equal(tData.sentences.length, 2);
  assert.equal(tData.sentences[0].text, 'こんにちは');
  assert.equal(tData.title, '日本語講座 #1');

  // 测试连接
  const t = await fetch(`${base}/api/library/test`, { method: 'POST' });
  assert.equal((await t.json()).ok, true);
});

test('语料库：上游 401 与无 Key 错误如实透传', async () => {
  // 重置临时配置与缓存，模拟未配置 Key 的全新状态
  fs.writeFileSync(process.env.STEPFUN_CONFIG_PATH, JSON.stringify({}));
  fs.rmSync(process.env.LIBRARY_CACHE_DIR, { recursive: true, force: true });
  const cfg = await fetch(`${base}/api/speech/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({}),
  });
  assert.equal((await cfg.json()).config.transcript.configured, false);
  const noKey = await fetch(`${base}/api/library/search?q=x`);
  assert.equal(noKey.status, 502);
  assert.match((await noKey.json()).error, /TranscriptAPI Key/);

  // 配置 Key 后上游 401
  await fetch(`${base}/api/speech/config`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ transcriptApiKey: 'ta-bad' }),
  });
  mockTranscriptApi(() => ({ status: 401, body: { error: { message: 'Invalid key' } } }));
  const unauth = await fetch(`${base}/api/library/search?q=x`);
  assert.equal(unauth.status, 401);
  assert.match((await unauth.json()).error, /Invalid key/);

  const testBad = await fetch(`${base}/api/library/test`, { method: 'POST' });
  const badData = await testBad.json();
  assert.equal(badData.ok, false);
  assert.match(badData.message, /401/);
});

test('静态资源与前端回退数据', async () => {
  assert.equal((await fetch(`${base}/`)).status, 200);  assert.equal((await fetch(`${base}/js/app.js`)).status, 200);
  assert.equal((await fetch(`${base}/css/style.css`)).status, 200);
  const fallback = await (await fetch(`${base}/data/courses.json`)).json();
  assert.deepEqual(fallback.courses.map((c) => c.id).sort(), ['de', 'ja']);
  assert.equal((await fetch(`${base}/api/nope`)).status, 404);
});

test('分语种音色：ttsVoices 可保存/清除，/api/tts 透传 voice 并计入缓存键', async () => {
  // 保存日语音色
  const save = await fetch(`${base}/api/progress/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ttsVoices: { ja: 'cloned-ja-voice-001', de: '' } }),
  });
  assert.equal(save.status, 200);
  let { progress } = await save.json();
  assert.equal(progress.settings.ttsVoices.ja, 'cloned-ja-voice-001');
  assert.equal(progress.settings.ttsVoices.de, undefined, '空值不应落库');

  // 清除日语音色
  const clear = await fetch(`${base}/api/progress/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ ttsVoices: {} }),
  });
  ({ progress } = await clear.json());
  assert.deepEqual(progress.settings.ttsVoices, {}, '传空对象应清空音色配置');

  // /api/tts：voice 进入请求体（用 mock 抓取），且不同 voice 缓存键不同
  const seen = [];
  mockTranscriptApi(() => ({ status: 200, body: {} }));
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('api.stepfun.com')) {
      seen.push(JSON.parse(opts.body));
      return new Response(Buffer.from('ID3FAKE'), { status: 200, headers: { 'content-type': 'audio/mpeg' } });
    }
    return originalFetch(url, opts);
  };

  // 伪造一个可用 Key（写到临时配置）
  await fetch(`${base}/api/speech/config`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ apiKey: 'sk-voice-test-key' }),
  });

  // 用独一无二的样本文本，避免命中磁盘上已有的 TTS 缓存（缓存键含音色，这里正好验证键的区分度）
  const sampleText = `音色测试 ${Date.now()}`;
  const tts1 = await fetch(`${base}/api/tts`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: sampleText, lang: 'ja-JP', speed: 1, voice: 'cloned-ja-voice-001' }),
  });
  assert.equal(tts1.status, 200);
  assert.equal(tts1.headers.get('x-tts-cache'), 'miss', '新音色应是缓存未命中');
  assert.equal(seen.at(-1).voice, 'cloned-ja-voice-001', '请求体应带上音色 ID');

  const tts2 = await fetch(`${base}/api/tts`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text: sampleText, lang: 'ja-JP', speed: 1 }),
  });
  assert.equal(tts2.status, 200);
  assert.equal(tts2.headers.get('x-tts-cache'), 'miss', '不带音色应是另一个缓存键');
  assert.notEqual(seen.at(-1).voice, 'cloned-ja-voice-001', '未配置音色时用服务端默认音色');
  global.fetch = originalFetch;
});
test('频道追踪：resolve 与 latest 路由（含参数校验与 404）', async () => {
  mockTranscriptApi((url) => {
    if (url.includes('/channel/resolve')) {
      return { body: { channelId: 'UC123', channel: { title: 'Easy German' } } };
    }
    if (url.includes('/channel/latest')) {
      return { body: { videos: [{ videoId: 'vidA', title: '视频 1' }] } };
    }
    return { body: {} };
  });

  // 缺参数 → 400
  assert.equal((await fetch(`${base}/api/library/channel`)).status, 400);
  assert.equal((await fetch(`${base}/api/library/channel/latest`)).status, 400);

  // resolve 成功
  const ch = await (await fetch(`${base}/api/library/channel?input=@EasyGerman`)).json();
  assert.equal(ch.channelId, 'UC123');

  // latest 成功
  const latest = await (await fetch(`${base}/api/library/channel/latest?channel=UC123&limit=3`)).json();
  assert.equal(latest.channelId, 'UC123');
  assert.equal(latest.videos.length, 1);

  // resolve 不到频道 → 404
  mockTranscriptApi(() => ({ body: {} }));
  assert.equal((await fetch(`${base}/api/library/channel?input=@nope`)).status, 404);
});

test('分页上限参数净化：非数字/非正数回退默认，不产生意外小值', async () => {
  // review/due：默认 50；limit=0/-3/abc 都应回退默认而非 clamp 成 1
  const count = async (q) => (await (await fetch(`${base}/api/review/due${q}`)).json()).items.length;
  const def = await count('');
  assert.ok(def > 1, `默认应返回多条（实际 ${def}）`);
  assert.equal(await count('?limit=0'), def, 'limit=0 应回退默认');
  assert.equal(await count('?limit=-3'), def, 'limit=-3 应回退默认（曾被 clamp 成 1）');
  assert.equal(await count('?limit=abc'), def, 'limit=abc 应回退默认');
  assert.equal(await count('?limit=3'), 3, '合法上限仍生效');
  assert.ok((await count('?limit=9999')) <= 200, '上限不应超过 200');

  // search/channel/latest：同样净化（无 Key 时走错误路径，仅验证不 500）
  for (const p of ['/api/library/search?q=x&limit=-1', '/api/library/channel/latest?channel=UC1&limit=-1']) {
    const res = await fetch(`${base}${p}`);
    assert.ok([200, 400, 404, 502].includes(res.status), `${p} 不应 500（实际 ${res.status}）`);
  }
});

test('transcript：courseId 非法时 404（与 plan 一致，不静默返回默认语种）', async () => {
  mockTranscriptApi(() => ({ body: { transcript: [{ text: 'こんにちは', start: 0, duration: 1 }] } }));
  const bad = await fetch(`${base}/api/library/transcript?video=dQw4w9WgXcQ&courseId=fr`);
  assert.equal(bad.status, 404);
  assert.match((await bad.json()).error, /课程不存在/);

  // 不传 courseId 时仍按默认语种提取（既有行为不回退）
  const ok = await fetch(`${base}/api/library/transcript?video=dQw4w9WgXcQ`);
  assert.equal(ok.status, 200);
});
