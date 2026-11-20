// 语料分析引擎测试：分词 / 断句清洗 / 理解度缺口 / 已掌握词 / 视频学习闭环 API。
// 全部网络调用用 fetch 桩替身，不消耗真实 TranscriptAPI 额度。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-library-'));
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.TRANSCRIPT_API_KEY = 'test-transcript-key';
delete process.env.STEPFUN_API_KEY;

let analyze;
let transcriptapi;
let server;
let base;
let realFetch;

// 一段带时间戳的「日语教学视频」字幕：含课程已教词与若干生词。
const JA_CAPTIONS = [
  { text: 'こんにちは', start: 0, duration: 1.2 },
  { text: '今日はいい天気ですね', start: 1.2, duration: 2.4 },
  { text: '私は学生です', start: 3.6, duration: 1.8 },
  { text: '毎日日本語を勉強します', start: 5.4, duration: 2.6 },
  { text: '朝ごはんを食べました', start: 8, duration: 2.2 },
  { text: 'パンと水を買います', start: 10.2, duration: 2.4 },
  { text: '本を読むのが好きです', start: 12.6, duration: 2.4 },
  { text: '友達と映画を見ます', start: 15, duration: 2.2 },
  { text: '電車で会社に行きます', start: 17.2, duration: 2.6 },
  { text: '夜は早く寝ます', start: 19.8, duration: 1.8 },
];

function stubFetch() {
  realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    // 本地测试服务请求放行，只桩掉外部的 TranscriptAPI 调用
    if (u.startsWith('http://127.0.0.1')) return realFetch(url, opts);
    const json = (data, status = 200) => new Response(JSON.stringify(data), {
      status, headers: { 'content-type': 'application/json' },
    });
    if (u.includes('/youtube/info')) {
      return json({
        video: {
          title: '日本語レッスン', author: 'テスト-channel', duration: 300,
          available_languages: ['ja', 'asr-ja', 'en'],
        },
      });
    }
    if (u.includes('/youtube/transcript')) {
      return json({
        video_id: 'dQw4w9WgXcQ', title: '日本語レッスン', language: 'ja',
        transcript: JA_CAPTIONS,
      });
    }
    if (u.includes('/youtube/search')) return json({ results: [] });
    return json({ error: 'not found' }, 404);
  };
}

before(async () => {
  analyze = await import('../server/library/analyze.js');
  transcriptapi = await import('../server/transcriptapi.js');
  stubFetch();
  const { createApp } = await import('../server/index.js');
  server = createApp().listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => {
  global.fetch = realFetch;
  server.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
  delete process.env.LIBRARY_CACHE_DIR;
  delete process.env.PROGRESS_STORE_PATH;
  delete process.env.TRANSCRIPT_API_KEY;
});

/* ---------------- 分词 ---------------- */

test('日语分词：按汉字/假名/外来语切分，剔除助词与功能词', () => {
  const tokens = analyze.tokenize('こんにちは、私は学生です。コーヒーをください。', 'ja');
  const keys = tokens.map((t) => t.key);
  assert.deepEqual(keys, ['こんにちは', '私', '学生', 'コーヒー']);
  assert.ok(!keys.includes('です'), '功能词 です 不应计入');
  assert.ok(!keys.includes('を'), '助词 を 不应计入');
  assert.ok(!keys.includes('ください'), '功能词 ください 不应计入');
});

test('德语分词：小写归一，剔除冠词/介词/助动词与短词', () => {
  const tokens = analyze.tokenize('Ich habe ein Buch und einen Kaffee, bitte.', 'de');
  const keys = tokens.map((t) => t.key);
  assert.deepEqual(keys, ['buch', 'kaffee']);
  assert.ok(!keys.includes('ich') && !keys.includes('habe') && !keys.includes('und'));
});

/* ---------------- 断句清洗 ---------------- */

test('断句清洗：合并无标点碎片，保留时间戳区间', () => {
  const cleaned = analyze.cleanSentences([
    { text: 'あの', start: 0, duration: 0.8 },
    { text: 'すみません', start: 0.8, duration: 1.2 },
    { text: '駅はどこですか。', start: 4.0, duration: 2.0 },
  ], 'ja');
  // 前两句碎片（间隔 0s）应合并；第三句间隔 2s > 1.5s 且自带句号，保持独立
  assert.equal(cleaned.length, 2);
  assert.equal(cleaned[0].text, 'あのすみません');
  assert.equal(cleaned[0].start, 0);
  assert.equal(cleaned[0].end, 2.0);
  assert.equal(cleaned[1].text, '駅はどこですか。');
  assert.equal(cleaned[1].start, 4.0);
  assert.equal(cleaned[1].end, 6.0);
});

test('断句清洗：德语句子以空格连接', () => {
  const cleaned = analyze.cleanSentences([
    { text: 'Guten', start: 0, duration: 0.6 },
    { text: 'Morgen', start: 0.6, duration: 0.8 },
  ], 'de');
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].text, 'Guten Morgen');
});

/* ---------------- 理解度缺口 ---------------- */

test('理解度缺口：覆盖率前后提升，关键生词带切片定位且数量受控', () => {
  const known = new Set(['こんにちは', 'パン', '水', '本', '私は', '勉強', '見ます', '行きます']);
  const result = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', known });

  assert.ok(result.coverageBefore >= 0 && result.coverageBefore < 100, `coverageBefore=${result.coverageBefore}`);
  assert.ok(result.coverageAfter > result.coverageBefore, '攻克关键生词后理解度应提升');
  assert.ok(result.coverageAfter <= 100);
  assert.ok(result.keyWords.length >= 1 && result.keyWords.length <= 30);

  for (const w of result.keyWords) {
    assert.ok(w.surface && w.key, '关键生词应带原形与匹配键');
    assert.ok(w.count >= 1);
    assert.ok(w.clips.length >= 1, '应能定位到原视频切片');
    const clip = w.clips[0];
    assert.ok(typeof clip.start === 'number' && clip.start >= 0);
    assert.ok(clip.sentenceIndex >= 0 && clip.sentenceIndex < result.sentences.length);
  }
  // 生词按出现频次降序（确定性排序）
  const counts = result.keyWords.map((w) => w.count);
  assert.deepEqual(counts, [...counts].sort((a, b) => b - a));
});

test('理解度缺口：全部已掌握时覆盖率为 100 且无关键生词', () => {
  const known = new Set();
  for (const s of JA_CAPTIONS) {
    for (const t of analyze.tokenize(s.text, 'ja')) known.add(t.key);
  }
  const result = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', known });
  assert.equal(result.coverageBefore, 100);
  assert.equal(result.coverageAfter, 100);
  assert.equal(result.keyWords.length, 0);
});

test('wordId 与 SRS 条目 id 口径一致', () => {
  assert.equal(analyze.wordId('ja', '図書館'), 'ja:図書館');
});

/* ---------------- 用户已掌握词 ---------------- */

test('已掌握词：只统计达标课程、生词簿与进盒复习词', async () => {
  const { loadCourses } = await import('../server/data/store.js');
  const courses = loadCourses().courses;
  const progress = {
    lessons: { 'ja-u1-l1': { score: 90 } },
    phrases: [{ courseId: 'ja', text: 'ありがとう' }],
    review: {
      'ja:りんご': { box: 2, due: 0 },   // 进过 2 盒 → 已掌握
      'ja:みず': { box: 1, due: 0 },      // 刚学 → 不算
    },
  };
  const known = analyze.userKnownWords(progress, courses, 'ja');
  assert.ok(known.has('こんにちは'), '已完成课程的词应计入');
  assert.ok(known.has('ありがとう'), '生词簿词应计入');
  assert.ok(known.has('りんご'), '进盒复习词应计入');
  assert.ok(!known.has('みず'), '未进盒的词不应计入');
  // 未完成的课程不计入
  const known2 = analyze.userKnownWords({ lessons: {} }, courses, 'ja');
  assert.ok(!known2.has('こんにちは'), '未完成课程的词不应计入');
});

/* ---------------- TranscriptAPI info 预检 ---------------- */

test('视频信息预检：语种列表归一化（含 asr 标记）', async () => {
  const info = await transcriptapi.getVideoInfo('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.equal(info.videoId, 'dQw4w9WgXcQ');
  assert.equal(info.title, '日本語レッスン');
  assert.deepEqual(info.languages.map((l) => l.code), ['ja', 'asr-ja', 'en']);
  assert.equal(info.languages[1].asr, true);
});

test('视频 ID 解析覆盖常见链接形态', () => {
  assert.equal(transcriptapi.parseVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(transcriptapi.parseVideoId('https://youtu.be/dQw4w9WgXcQ?t=10'), 'dQw4w9WgXcQ');
  assert.equal(transcriptapi.parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(transcriptapi.parseVideoId('not a link'), null);
});

/* ---------------- API：理解度缺口 ---------------- */

test('GET /api/library/info 返回免费元数据', async () => {
  const res = await fetch(`${base}/api/library/info?video=dQw4w9WgXcQ`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.videoId, 'dQw4w9WgXcQ');
  assert.ok(Array.isArray(data.languages) && data.languages.length > 0);
});

test('GET /api/library/plan 返回缺口分析、切片与字幕', async () => {
  const res = await fetch(`${base}/api/library/plan?video=dQw4w9WgXcQ&courseId=ja`);
  assert.equal(res.status, 200);
  const data = await res.json();
  assert.equal(data.video.videoId, 'dQw4w9WgXcQ');
  assert.equal(data.captionWarning, null, '有 ja 字幕时不应告警');
  assert.ok(data.analysis.sentences.length > 0);
  assert.ok(data.analysis.keyWords.length > 0, '新用户应有关键生词');
  assert.ok(data.analysis.coverageAfter >= data.analysis.coverageBefore);
  const first = data.analysis.keyWords[0];
  assert.ok(first.clips.length > 0 && typeof first.clips[0].start === 'number');
});

test('GET /api/library/plan 缺少参数返回 400', async () => {
  const res = await fetch(`${base}/api/library/plan?courseId=ja`);
  assert.equal(res.status, 400);
});

/* ---------------- API：视频学习会话与 SRS 反哺 ---------------- */

test('视频会话：完成二刷后攻克词写入 SRS 并进入复习队列', async () => {
  // 用课程词表之外的真实生词（视频语料常出现课程未覆盖的词）
  const words = [
    { key: '図書館', text: '図書館' },
    { key: '博物館', text: '博物館' },
  ];
  const res = await fetch(`${base}/api/progress/video-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      videoId: 'dQw4w9WgXcQ',
      courseId: 'ja',
      words,
      initialCoverage: 42,
      targetCoverage: 88,
      rewatchCompleted: true,
    }),
  });
  assert.equal(res.status, 200);
  const { progress } = await res.json();

  const session = progress.videoSessions.find((s) => s.videoId === 'dQw4w9WgXcQ');
  assert.ok(session, '会话应被记录');
  assert.equal(session.rewatchCompleted, true);
  assert.equal(session.initialCoverage, 42);
  assert.equal(session.targetCoverage, 88);

  for (const w of words) {
    const entry = progress.review[`ja:${w.key}`];
    assert.ok(entry, `${w.key} 应写入复习库`);
    assert.equal(entry.source, 'video');
    assert.equal(entry.text, w.text);
    assert.ok(entry.box >= 1);
  }

  // 视频生词（不在课程词表内）应出现在到期复习队列
  const due = await (await fetch(`${base}/api/review/due?courseId=ja`)).json();
  assert.ok(
    due.items.some((i) => i.id === 'ja:図書館' && i.source === 'video'),
    '视频攻克的生词应进入复习队列',
  );
});

test('视频会话：未完成二刷不写入 SRS', async () => {
  const res = await fetch(`${base}/api/progress/video-session`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      videoId: 'aaaaaaaaaaa', courseId: 'ja',
      words: [{ key: '天気', text: '天気' }], rewatchCompleted: false,
    }),
  });
  const { progress } = await res.json();
  assert.ok(!progress.review['ja:天気'], '未完成二刷不应写入复习库');
  const session = progress.videoSessions.find((s) => s.videoId === 'aaaaaaaaaaa');
  assert.equal(session.rewatchCompleted, false);
});

/* ---------------- JSONL 交换层（设计文档 4.2） ---------------- */

test('JSONL 导出：字段对齐 text_items 且每行可解析', async () => {
  const res = await fetch(`${base}/api/export.jsonl`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-type'), /x-ndjson/);
  const body = await res.text();
  const lines = body.trim().split('\n');
  assert.ok(lines.length > 50, `导出行数过少: ${lines.length}`);
  assert.ok(res.headers.get('x-export-langs').includes('ja'));

  const rows = lines.map((l) => JSON.parse(l));
  assert.ok(rows.every((r) => r.id && r.lang && r.item_type && r.content), '每行应有 id/lang/item_type/content');
  assert.ok(rows.every((r) => ['word', 'phrase', 'classical_sentence'].includes(r.item_type)), 'item_type 取值应合规');
  assert.deepEqual([...new Set(rows.map((r) => r.lang))].sort(), ['de', 'ja']);
  // 同一语种内 content 不重复
  const ja = rows.filter((r) => r.lang === 'ja').map((r) => r.content);
  assert.equal(new Set(ja).size, ja.length, '同一语种不应重复导出');

  // 日语振假名 / 德语性别进入 ling_meta
  const hon = rows.find((r) => r.content === '本があります');
  assert.ok(hon?.ling_meta?.kana, '振假名应进入 ling_meta');
  assert.ok(Array.isArray(hon.ling_meta.furigana), 'furigana_tokens 应进入 ling_meta');
  const buch = rows.find((r) => r.lang === 'de' && r.content === 'Buch');
  assert.equal(buch?.ling_meta?.gender, 'n', '德语名词性别应进入 ling_meta');
});

test('视频会话：参数校验 400 / 404', async () => {
  const noVideo = await fetch(`${base}/api/progress/video-session`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ courseId: 'ja' }),
  });
  assert.equal(noVideo.status, 400);

  const badCourse = await fetch(`${base}/api/progress/video-session`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ videoId: 'dQw4w9WgXcQ', courseId: 'fr' }),
  });
  assert.equal(badCourse.status, 404);
});

test('plan：courseId 非法时 404（不静默按日语分析）', async () => {
  const res = await fetch(`${base}/api/library/plan?video=dQw4w9WgXcQ&courseId=fr`);
  assert.equal(res.status, 404);
  const body = await res.json();
  assert.match(body.error, /课程不存在/);
});

test('plan：无法解析的视频 ID 返回 400（调用方错误）', async () => {
  const res = await fetch(`${base}/api/library/plan?video=https://example.com/not-youtube`);
  assert.equal(res.status, 400);
  const body = await res.json();
  assert.equal(body.code, 'BAD_VIDEO');
});

test('import：replace 策略下学习偏好随文件同步，仅语音偏好保留本机', async () => {
  // 本机：难度 hard + 日语音色
  await fetch(`${base}/api/progress/settings`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ difficulty: 'hard', ttsVoices: { ja: 'local-ja-voice' } }),
  });

  const res = await fetch(`${base}/api/progress/import`, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      strategy: 'replace',
      lessons: {},
      review: {},
      stats: { xp: 10, streak: 2, dailyGoal: 3 },
      settings: { difficulty: 'easy', hints: false, speechRate: 1, voiceURI: null, ttsVoices: { ja: 'file-ja-voice' } },
    }),
  });
  assert.equal(res.status, 200);
  const { progress } = await res.json();
  assert.equal(progress.settings.difficulty, 'easy', '学习偏好应随文件同步');
  assert.equal(progress.settings.hints, false, '辅助标识应随文件同步');
  assert.equal(progress.settings.ttsVoices.ja, 'local-ja-voice', '本机音色偏好应保留');
  assert.equal(progress.stats.xp, 10, '统计应随文件替换');
});

test('断句清洗：碎片后的短完整句不再被链成一句（BUG-R14-01）', () => {
  // 自动字幕常见形态：一个无标点碎片 + 后续多个短而完整的句子。
  // 修复前会被链成「あのはい。そうですね。わかりました。」一句，
  // 导致切片听辨的片段横跨多轮对话、二刷字幕列表失真。
  const caps = [
    { text: 'あの', start: 0, duration: 0.7 },
    { text: 'はい。', start: 0.7, duration: 0.8 },
    { text: 'そうですね。', start: 1.5, duration: 1.2 },
    { text: 'わかりました。', start: 2.7, duration: 1.4 },
  ];
  const out = analyze.cleanSentences(caps, 'ja');
  assert.ok(out.length >= 3, `短完整句不应被链成一句（实际 ${out.length} 句）`);
  assert.ok(out.every((s) => s.text.length <= 12), '每句不应横跨多轮对话');
  assert.equal(out.at(-1).text, 'わかりました。', '最后一句应独立成句');
  assert.equal(out.at(-1).start, 2.7, '时间戳应保留原始起点');

  // 不回归：无标点碎片仍要拼成完整句
  const caps2 = [
    { text: 'あの', start: 0, duration: 0.8 },
    { text: 'すみません', start: 0.8, duration: 1.2 },
    { text: '駅はどこですか。', start: 4.0, duration: 2.0 },
  ];
  const out2 = analyze.cleanSentences(caps2, 'ja');
  assert.equal(out2.length, 2);
  assert.equal(out2[0].text, 'あのすみません');
});

test('断句拆分：单条字幕内的多句被拆开，缩写不误拆（F-11 确定性部分）', () => {
  // 德语：YouTube 自动字幕常把两三句塞进同一条 cue
  const de = analyze.cleanSentences([{ text: 'Tolger. Tolger, du bist Fahlehrer.', start: 10, duration: 3 }], 'de');
  assert.equal(de.length, 2, '应拆成两句');
  assert.equal(de[0].text, 'Tolger.');
  assert.equal(de[1].text, 'Tolger, du bist Fahlehrer.');
  assert.ok(de[0].start >= 10 && de[1].end <= 13, '时间窗应按字符数比例分配且不越界');
  assert.ok(de[0].end <= de[1].start + 0.01, '拆分后的时间窗应顺序不重叠');

  // 德语缩写不误拆（点后无空白 / 单字母缩写）
  assert.equal(analyze.cleanSentences([{ text: 'Das ist z.B. gut.', start: 0, duration: 2 }], 'de').length, 1);
  assert.equal(analyze.cleanSentences([{ text: 'Wir essen u.a. Brot.', start: 0, duration: 2 }], 'de').length, 1);

  // 日语：无空格语言，标点后直接跟下一字也拆
  const ja = analyze.cleanSentences([{ text: 'こんにちは。ありがとう。', start: 0, duration: 2 }], 'ja');
  assert.equal(ja.length, 2);
  assert.deepEqual(ja.map((s) => s.text), ['こんにちは。', 'ありがとう。']);

  // 不回归：单词级合并、碎片合并、对话短句
  assert.equal(analyze.cleanSentences([{ text: 'Guten', start: 0, duration: 0.6 }, { text: 'Morgen', start: 0.6, duration: 0.8 }], 'de').length, 1);
  const frag = analyze.cleanSentences([{ text: 'あの', start: 0, duration: 0.8 }, { text: 'すみません', start: 0.8, duration: 1.2 }, { text: '駅はどこですか。', start: 4.0, duration: 2.0 }], 'ja');
  assert.equal(frag.length, 2);
  assert.equal(frag[0].text, 'あのすみません');
});
