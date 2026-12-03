// 语料分析引擎测试：分词 / 断句清洗 / 理解度缺口 / 已掌握词 / 视频学习闭环 API。
// 全部网络调用用 fetch 桩替身，不消耗真实 TranscriptAPI 额度。
// 迁移前在 apps/immerso/tests/library.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts / transcriptapi.ts 在 import 期快照运行期路径，env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-library-'));
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
process.env.CALIBRATION_PATH = path.join(tmpDir, 'calibration.jsonl');
process.env.LEARNER_PROFILE_PATH = path.join(tmpDir, 'learner-profile.json');
process.env.TEXT_DEMAND_CACHE_DIR = path.join(tmpDir, 'text-demand');
process.env.GIST_QUIZ_CACHE_DIR = path.join(tmpDir, 'gist-quiz');
process.env.IMPORTED_PACKS_DIR = path.join(tmpDir, 'imported-packs');
// reader 词库（SQLite）必须隔离：course 的缺口分析现在会直读 reader 的 words 表，
// 不隔离就等于让单元测试依赖开发者本机的真实学习数据。
process.env.LINGQ_DATA_DIR = path.join(tmpDir, 'reader');
// Jev 的 key 与缓存必须隔离：否则跑测试会真的打 TypeSafe 接口、花真实额度，
// 还把判定结果写进用户的 var/course/jev-cache。
process.env.TYPESAFE_CONFIG_PATH = path.join(tmpDir, 'typesafe.json');
process.env.JEV_CACHE_DIR = path.join(tmpDir, 'jev-cache');
delete process.env.TYPESAFE_API_KEY;
process.env.TRANSCRIPT_API_KEY = 'test-transcript-key';
delete process.env.STEPFUN_API_KEY;

type AnalyzeModule = typeof import('./library/analyze');
type TranscriptApiModule = typeof import('./transcriptapi');

let analyze: AnalyzeModule;
let transcriptapi: TranscriptApiModule;
let ensureReaderReady: typeof import('./lib/reader-vocab').ensureReaderReady;
let app: Express;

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

// 只桩掉外部的 TranscriptAPI 调用（原实现的本地放行分支因改用 supertest 已不需要）。
function captionSourceFetches() {
  return vi.mocked(fetch).mock.calls
    .map(([input]) => String(input))
    .filter((url) => /\/youtube\/(info|transcript|search)|transcriptapi/i.test(url));
}

function stubFetch() {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const u = String(input);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), {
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
  }));
}

beforeAll(async () => {
  // 动态 import：保证上面的 env 先于 import 期路径快照生效。
  analyze = await import('./library/analyze');
  transcriptapi = await import('./transcriptapi');
  ({ ensureReaderReady } = await import('./lib/reader-vocab'));
  stubFetch();
  const { createCourseApp } = await import('./app');
  app = createCourseApp();
});

afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['PROGRESS_STORE_PATH', 'STEPFUN_CONFIG_PATH', 'LIBRARY_CACHE_DIR', 'TTS_CACHE_DIR', 'IMMERSO_DATA_DIR', 'CALIBRATION_PATH', 'LEARNER_PROFILE_PATH', 'TEXT_DEMAND_CACHE_DIR', 'GIST_QUIZ_CACHE_DIR', 'IMPORTED_PACKS_DIR', 'TRANSCRIPT_API_KEY', 'LINGQ_DATA_DIR', 'TYPESAFE_CONFIG_PATH', 'JEV_CACHE_DIR']) {
    delete process.env[k];
  }
});

/* ---------------- 分词 ---------------- */

describe('course library/analyze：分词', () => {
  // 回落路径：reader dist 不可用时启用，与测试顺序无关
  describe('规则分词（reader 不可用时的回落）', () => {
    beforeEach(() => analyze.markReaderReady(false));

    it('日语：按汉字/假名/外来语切分，剔除助词与功能词', () => {
      const keys = analyze.tokenizeByRule('こんにちは、私は学生です。コーヒーをください。', 'ja').map((t) => t.key);
      expect(keys).toEqual(['こんにちは', '私', '学生', 'コーヒー']);
      expect(keys.includes('です')).toBe(false);
      expect(keys.includes('を')).toBe(false);
      expect(keys.includes('ください')).toBe(false);
    });

    it('德语：小写归一，剔除冠词/介词/助动词与短词', () => {
      const keys = analyze.tokenizeByRule('Ich habe ein Buch und einen Kaffee, bitte.', 'de').map((t) => t.key);
      expect(keys).toEqual(['buch', 'kaffee']);
      expect(keys.includes('ich') || keys.includes('habe') || keys.includes('und')).toBe(false);
    });

    it('tokenize 在回落路径下同样去重', () => {
      const keys = analyze.tokenize('本と本', 'ja').map((t) => t.key);
      expect(keys).toEqual(['本']);
    });
  });

  describe('真实分词（reader MeCab / SpaceTokenizer）', () => {
    beforeAll(async () => {
      await ensureReaderReady();
      analyze.markReaderReady(true);
    });

    it('日语按形态素切分，给出词性与词典形，不再产出「どこでさ」这类碎片', () => {
      const toks = analyze.tokenizeDetailed('駅はどこですか。', 'ja');
      const keys = toks.map((t) => t.key);
      expect(keys).toContain('駅');
      expect(keys).toContain('どこ');
      expect(keys).toContain('です');
      expect(keys.some((k) => k.includes('でさ'))).toBe(false);
      // 助词被标出来，供内容词过滤使用
      expect(toks.find((t) => t.key === 'は')?.pos).toBe('助詞');
    });

    it('日语动词归一化到词典形（食べました → 食べる）', () => {
      const [verb] = analyze.tokenizeDetailed('食べました', 'ja');
      expect(verb.key).toBe('食べる');
      expect(verb.pos).toBe('動詞');
    });

    it('德语按空格切分，冠词与介词被标为非内容词', () => {
      const toks = analyze.tokenizeDetailed('Ich lese ein Buch in der Bibliothek.', 'de');
      const byKey = new Map(toks.map((t) => [t.key, t]));
      expect(byKey.has('lese')).toBe(true);
      expect(byKey.has('buch')).toBe(true);
      expect(byKey.has('bibliothek')).toBe(true);
      // 冠词/介词在德语侧靠停用词表判定（SpaceTokenizer 不标词性）
      const prof = analyze.analyzeVideo({
        sentences: [{ text: 'Ich lese ein Buch in der Bibliothek.', start: 0, duration: 3 }],
        lang: 'de', min: 1, max: 50,
      });
      expect(prof.stats.functionTokens).toBeGreaterThan(0);
      expect(prof.keyWords.map((w) => w.key)).not.toContain('ein');
    });
  });
});

/* ---------------- 断句清洗 ---------------- */

describe('course library/analyze：断句清洗', () => {
  it('断句清洗：合并无标点碎片，保留时间戳区间', () => {
    const cleaned = analyze.cleanSentences([
      { text: 'あの', start: 0, duration: 0.8 },
      { text: 'すみません', start: 0.8, duration: 1.2 },
      { text: '駅はどこですか。', start: 4.0, duration: 2.0 },
    ], 'ja');
    // 前两句碎片（间隔 0s）应合并；第三句间隔 2s > 1.5s 且自带句号，保持独立
    expect(cleaned.length).toBe(2);
    expect(cleaned[0].text).toBe('あのすみません');
    expect(cleaned[0].start).toBe(0);
    expect(cleaned[0].end).toBe(2.0);
    expect(cleaned[1].text).toBe('駅はどこですか。');
    expect(cleaned[1].start).toBe(4.0);
    expect(cleaned[1].end).toBe(6.0);
  });

  it('断句清洗：德语句子以空格连接', () => {
    const cleaned = analyze.cleanSentences([
      { text: 'Guten', start: 0, duration: 0.6 },
      { text: 'Morgen', start: 0.6, duration: 0.8 },
    ], 'de');
    expect(cleaned.length).toBe(1);
    expect(cleaned[0].text).toBe('Guten Morgen');
  });

  it('断句清洗：碎片后的短完整句不再被链成一句（BUG-R14-01）', () => {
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
    expect(out.length >= 3).toBe(true);
    expect(out.every((s) => s.text.length <= 12)).toBe(true);
    expect(out.at(-1)!.text).toBe('わかりました。');
    expect(out.at(-1)!.start).toBe(2.7);

    // 不回归：无标点碎片仍要拼成完整句
    const caps2 = [
      { text: 'あの', start: 0, duration: 0.8 },
      { text: 'すみません', start: 0.8, duration: 1.2 },
      { text: '駅はどこですか。', start: 4.0, duration: 2.0 },
    ];
    const out2 = analyze.cleanSentences(caps2, 'ja');
    expect(out2.length).toBe(2);
    expect(out2[0].text).toBe('あのすみません');
  });

  it('断句拆分：单条字幕内的多句被拆开，缩写不误拆（F-11 确定性部分）', () => {
    // 德语：YouTube 自动字幕常把两三句塞进同一条 cue
    const de = analyze.cleanSentences([{ text: 'Tolger. Tolger, du bist Fahlehrer.', start: 10, duration: 3 }], 'de');
    expect(de.length).toBe(2);
    expect(de[0].text).toBe('Tolger.');
    expect(de[1].text).toBe('Tolger, du bist Fahlehrer.');
    expect(de[0].start >= 10 && de[1].end! <= 13).toBe(true);
    expect(de[0].end! <= de[1].start! + 0.01).toBe(true);

    // 德语缩写不误拆（点后无空白 / 单字母缩写）
    expect(analyze.cleanSentences([{ text: 'Das ist z.B. gut.', start: 0, duration: 2 }], 'de').length).toBe(1);
    expect(analyze.cleanSentences([{ text: 'Wir essen u.a. Brot.', start: 0, duration: 2 }], 'de').length).toBe(1);

    // 日语：无空格语言，标点后直接跟下一字也拆
    const ja = analyze.cleanSentences([{ text: 'こんにちは。ありがとう。', start: 0, duration: 2 }], 'ja');
    expect(ja.length).toBe(2);
    expect(ja.map((s) => s.text)).toEqual(['こんにちは。', 'ありがとう。']);

    // 不回归：单词级合并、碎片合并、对话短句
    expect(analyze.cleanSentences([{ text: 'Guten', start: 0, duration: 0.6 }, { text: 'Morgen', start: 0.6, duration: 0.8 }], 'de').length).toBe(1);
    const frag = analyze.cleanSentences([{ text: 'あの', start: 0, duration: 0.8 }, { text: 'すみません', start: 0.8, duration: 1.2 }, { text: '駅はどこですか。', start: 4.0, duration: 2.0 }], 'ja');
    expect(frag.length).toBe(2);
    expect(frag[0].text).toBe('あのすみません');
  });
});

/* ---------------- 理解度缺口 ---------------- */

describe('course library/analyze：理解度缺口', () => {
  it('理解度缺口：覆盖率前后提升，关键生词带切片定位且数量受控', () => {
    const known = new Set(['こんにちは', 'パン', '水', '本', '私は', '勉強', '見ます', '行きます']);
    const result = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', known });

    expect(result.coverageBefore >= 0 && result.coverageBefore < 100).toBe(true);
    expect(result.coverageAfter > result.coverageBefore).toBe(true);
    expect(result.coverageAfter <= 100).toBe(true);
    expect(result.keyWords.length >= 1 && result.keyWords.length <= 30).toBe(true);

    for (const w of result.keyWords) {
      expect(!!(w.surface && w.key)).toBe(true);
      expect(w.count >= 1).toBe(true);
      expect(w.clips.length >= 1).toBe(true);
      const clip = w.clips[0];
      expect(typeof clip.start === 'number' && clip.start >= 0).toBe(true);
      expect(clip.sentenceIndex >= 0 && clip.sentenceIndex < result.sentences.length).toBe(true);
    }
    // 生词按综合得分降序（确定性排序）——不再是裸频次，否则高频语气词必然霸榜
    const scores = result.keyWords.map((w) => w.score);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
    // 每条都带 reader 词级与入选理由，前端可原样展示
    for (const w of result.keyWords) {
      expect(typeof w.readerLevel).toBe('number');
      expect(w.reason.length).toBeGreaterThan(0);
      expect(['word', 'chunk']).toContain(w.kind);
    }
  });

  it('理解度缺口：全部已掌握时覆盖率为 100 且无关键生词', () => {
    const known = new Set<string>();
    for (const s of JA_CAPTIONS) {
      for (const t of analyze.tokenize(s.text, 'ja')) known.add(t.key);
    }
    const result = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', known });
    expect(result.coverageBefore).toBe(100);
    expect(result.coverageAfter).toBe(100);
    expect(result.keyWords.length).toBe(0);
  });

  it('wordId 与 SRS 条目 id 口径一致', () => {
    expect(analyze.wordId('ja', '図書館')).toBe('ja:図書館');
  });
});

/* ---------------- 理解度缺口：五条「词汇不足点」的回归 ---------------- */

// 带标点的独立句（cleanSentences 不会把多句缝成一句，词段计数才可预期）。
const JA_GAP_CAPTIONS = [
  { text: '電車に乗ります。', start: 0, duration: 2 },
  { text: '毎日電車に乗ります。', start: 2, duration: 2 },
  { text: '駅で電車に乗ります。', start: 4, duration: 2 },
  { text: '図書館で本を読みます。', start: 6, duration: 3 },
];

// 高频语气词占满屏、内容词只出现一次：验证「高频 ≠ 该学」。
// 注：MeCab 把「そうですね」整体切成一个感動詞，所以样本里用的是它而不是「そう」。
const JA_FILLER_CAPTIONS = [
  { text: 'えー、あの、なるほど。', start: 0, duration: 2 },
  { text: 'あの、えー、なるほど。', start: 2, duration: 2 },
  { text: 'えー、あの、そうですね。', start: 4, duration: 2 },
  { text: '図書館で本を読みます。', start: 6, duration: 3 },
];

const JA_FILLER_SURFACES = ['えー', 'あの', 'なるほど', 'そうですね'];

describe('course library/analyze：理解度缺口五条修正', () => {
  beforeAll(async () => {
    await ensureReaderReady();
    analyze.markReaderReady(true);
  });

  it('① 已掌握词汇：reader level>=4 计入覆盖率，不再被当成生词', () => {
    const before = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', min: 5, max: 50 });
    const target = before.keyWords.filter((w) => w.kind === 'word')[0];
    expect(target).toBeTruthy();

    const levels = new Map([[target.surface.toLowerCase(), 4]]);
    const after = analyze.analyzeVideo({ sentences: JA_CAPTIONS, lang: 'ja', readerLevels: levels, min: 5, max: 50 });

    expect(after.coverageBefore).toBeGreaterThan(before.coverageBefore);
    expect(after.stats.knownFromReader).toBeGreaterThan(0);
    expect(after.keyWords.map((w) => w.key)).not.toContain(target.key);
    // 分母不变，只是「已掌握」的判定多了来源
    expect(after.stats.tokenTotal).toBe(before.stats.tokenTotal);
  });

  it('① userKnownIndex：reader 词库只有 level>=4 才进已掌握集合', () => {
    const idx = analyze.userKnownIndex(null, [], 'ja', new Map([['ねこ', 4], ['いぬ', 2], ['とり', 1], ['かも', 5]]));
    expect(idx.tokens.has('ねこ')).toBe(true);
    expect(idx.tokens.has('いぬ')).toBe(false);
    expect(idx.tokens.has('とり')).toBe(false);
    expect(idx.tokens.has('かも')).toBe(false);
  });

  it('③ reader 词级：未学会/学习中仍是缺口，已忽略(5)不计缺口，词级与理由随条目返回', () => {
    const probe = analyze.analyzeVideo({ sentences: JA_GAP_CAPTIONS, lang: 'ja', min: 1, max: 50 });
    const words = probe.keyWords.filter((w) => w.kind === 'word');
    expect(words.length).toBeGreaterThanOrEqual(4);
    const [known, ignored, newish, learning] = words;

    const levels = new Map<string, number>([
      [known.surface.toLowerCase(), 4],
      [ignored.surface.toLowerCase(), 5],
      [newish.surface.toLowerCase(), 1],
      [learning.surface.toLowerCase(), 3],
    ]);
    const r = analyze.analyzeVideo({ sentences: JA_GAP_CAPTIONS, lang: 'ja', readerLevels: levels, min: 1, max: 50 });

    expect(r.stats.knownFromReader).toBeGreaterThan(0);
    expect(r.stats.ignoredTokens).toBeGreaterThan(0);
    const keys = r.keyWords.map((w) => w.key);
    expect(keys).not.toContain(known.key);
    expect(keys).not.toContain(ignored.key);
    expect(keys).toContain(newish.key);
    expect(keys).toContain(learning.key);

    const entry = r.keyWords.find((w) => w.key === newish.key)!;
    expect(entry.readerLevel).toBe(1);
    expect(entry.reason).toContain('见过但未学会');
  });

  it('④ 真实语境词段：字幕里原样出现的多词搭配被抽出（含助词），并带切片定位', () => {
    const r = analyze.analyzeVideo({ sentences: JA_GAP_CAPTIONS, lang: 'ja', min: 1, max: 50 });
    // 同频次下保留最长代表；「電車に乗り」是动词词干结尾的半句，本就不该入选
    const chunk = r.keyWords.find((w) => w.kind === 'chunk' && w.surface === '電車に乗ります');
    expect(chunk).toBeTruthy();
    expect(chunk!.count).toBe(3);
    expect(chunk!.tokens).toContain('電車');
    expect(chunk!.tokens).toContain('乗る');
    expect(chunk!.clips.length).toBeGreaterThan(0);
    expect(typeof chunk!.clips[0].start).toBe('number');
    expect(r.stats.chunkCount).toBeGreaterThan(0);
    // 词段最多占一半，不会把单词全挤掉
    const chunks = r.keyWords.filter((w) => w.kind === 'chunk').length;
    expect(chunks).toBeLessThanOrEqual(Math.ceil(r.keyWords.length / 2));
  });

  it('④ 词段不能以动词词干开头或结尾：不出现「がっかりさ」「しない泣か」这类半句', () => {
    const caps = [
      { text: '君を決してがっかりさせない。', start: 0, duration: 3 },
      { text: '君を決してがっかりさせない。', start: 3, duration: 3 },
    ];
    const r = analyze.analyzeVideo({ sentences: caps, lang: 'ja', min: 1, max: 50 });
    const surfaces = r.keyWords.filter((w) => w.kind === 'chunk').map((w) => w.surface);
    expect(surfaces.length).toBeGreaterThan(0);
    for (const s of surfaces) {
      // 结尾不能是动词词干（さ / せ / 泣か / つか …）
      expect(s.endsWith('さ')).toBe(false);
      expect(s.endsWith('せ')).toBe(false);
      expect(s.endsWith('か')).toBe(false);
    }
    expect(surfaces).toContain('決してがっかりさせない');
    // 不含「がっかりさ」「しない泣か」这类被更长同频次片段覆盖的半句
    expect(surfaces).not.toContain('がっかりさ');
    expect(surfaces).not.toContain('しない泣か');
  });

  it('④ 词条显示词典形：不会列出「さ」「せ」这类读不出来的动词残片', () => {
    const caps = [
      { text: 'します。', start: 0, duration: 1 },
      { text: '諦めました。', start: 1, duration: 1 },
      { text: '逃げます。', start: 2, duration: 1 },
    ];
    const r = analyze.analyzeVideo({ sentences: caps, lang: 'ja', min: 1, max: 50 });
    const surfaces = r.keyWords.filter((w) => w.kind === 'word').map((w) => w.surface);
    expect(surfaces).toContain('する');
    expect(surfaces).toContain('諦める');
    expect(surfaces).toContain('逃げる');
    expect(surfaces).not.toContain('さ');
    expect(surfaces).not.toContain('せ');
  });

  it('⑤ 高频语气词：出现次数更多却排在内容词之后，且仍如实计入统计', () => {
    const r = analyze.analyzeVideo({ sentences: JA_FILLER_CAPTIONS, lang: 'ja', min: 1, max: 50 });
    const fillers = r.keyWords.filter((w) => JA_FILLER_SURFACES.includes(w.surface));
    const contents = r.keyWords.filter((w) => !JA_FILLER_SURFACES.includes(w.surface));
    expect(fillers.length).toBeGreaterThan(0);
    expect(contents.length).toBeGreaterThan(0);

    const topFiller = fillers.reduce((a, b) => (a.score >= b.score ? a : b));
    const topContent = contents.reduce((a, b) => (a.score >= b.score ? a : b));
    // 语气词的出现次数严格更高，却因为权重被压而后排
    expect(topFiller.count).toBeGreaterThan(topContent.count);
    expect(topContent.score).toBeGreaterThan(topFiller.score);
    expect(r.stats.fillerTokens).toBeGreaterThan(0);
  });

  it('⑤ 助词/记号不进理解度分母，stats 账目逐项可查', () => {
    const r = analyze.analyzeVideo({ sentences: JA_GAP_CAPTIONS, lang: 'ja', min: 1, max: 50 });
    const s = r.stats;
    expect(s.tokenizer).toBe('mecab');
    expect(s.functionTokens).toBeGreaterThan(0);       // に/で/ます…
    expect(s.tokenTotal).toBeGreaterThan(0);
    // 账目闭合：已掌握实例 + 生词实例 === 内容词总数
    expect(s.knownTokens + s.unknownTokens).toBe(s.tokenTotal);
    expect(s.knownFromReader + s.knownFromCourse).toBeLessThanOrEqual(s.knownTokens);
    expect(s.ignoredTokens).toBeLessThanOrEqual(s.knownTokens);
  });

  it('覆盖率单调：攻克列表非空时 coverageAfter 必不小于 coverageBefore', () => {
    const r = analyze.analyzeVideo({ sentences: JA_GAP_CAPTIONS, lang: 'ja', min: 1, max: 50 });
    expect(r.keyWords.length).toBeGreaterThan(0);
    expect(r.coverageAfter).toBeGreaterThan(r.coverageBefore);
    expect(r.coverageAfter).toBeLessThanOrEqual(100);
  });
});

/* ---------------- 用户已掌握词 ---------------- */

describe('course library/analyze：已掌握词', () => {
  it('已掌握词：只统计达标课程、生词簿与进盒复习词', async () => {
    const { loadCourses } = await import('./lib/store');
    const courses = loadCourses().courses;
    const progress = {
      lessons: { 'ja-u1-l1': { score: 90 } },
      phrases: [{ courseId: 'ja', text: 'ありがとう' }],
      review: {
        'ja:りんご': { box: 2, due: 0 },   // 进过 2 盒 → 已掌握
        'ja:みず': { box: 1, due: 0 },      // 刚学 → 不算
      },
    };
    const known = analyze.userKnownWords(progress as any, courses, 'ja');
    expect(known.has('こんにちは')).toBe(true);
    expect(known.has('ありがとう')).toBe(true);
    expect(known.has('りんご')).toBe(true);
    expect(known.has('みず')).toBe(false);
    // 未完成的课程不计入
    const known2 = analyze.userKnownWords({ lessons: {} }, courses, 'ja');
    expect(known2.has('こんにちは')).toBe(false);
  });
});

/* ---------------- TranscriptAPI info 预检 ---------------- */

describe('course transcriptapi：info 预检', () => {
  it('视频信息预检：语种列表归一化（含 asr 标记）', async () => {
    const info = await transcriptapi.getVideoInfo('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    expect(info.videoId).toBe('dQw4w9WgXcQ');
    expect(info.title).toBe('日本語レッスン');
    expect(info.languages.map((l) => l.code)).toEqual(['ja', 'asr-ja', 'en']);
    expect(info.languages[1].asr).toBe(true);
  });

  it('视频 ID 解析覆盖常见链接形态', () => {
    expect(transcriptapi.parseVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(transcriptapi.parseVideoId('https://youtu.be/dQw4w9WgXcQ?t=10')).toBe('dQw4w9WgXcQ');
    expect(transcriptapi.parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(transcriptapi.parseVideoId('not a link')).toBe(null);
  });
});

/* ---------------- API：理解度缺口 ---------------- */

describe('course API：语料库', () => {
  it('GET /api/library/info 返回免费元数据', async () => {
    const res = await request(app).get('/api/library/info?video=dQw4w9WgXcQ');
    expect(res.status).toBe(200);
    expect(res.body.videoId).toBe('dQw4w9WgXcQ');
    expect(Array.isArray(res.body.languages) && res.body.languages.length > 0).toBe(true);
  });

  it('GET /api/library/plan 返回缺口分析、切片与字幕', async () => {
    const res = await request(app).get('/api/library/plan?video=dQw4w9WgXcQ&courseId=ja');
    expect(res.status).toBe(200);
    expect(res.body.video.videoId).toBe('dQw4w9WgXcQ');
    expect(res.body.captionWarning).toBe(null);
    expect(res.body.analysis.sentences.length > 0).toBe(true);
    expect(res.body.analysis.keyWords.length > 0).toBe(true);
    expect(res.body.analysis.coverageAfter >= res.body.analysis.coverageBefore).toBe(true);
    const first = res.body.analysis.keyWords[0];
    expect(first.clips.length > 0 && typeof first.clips[0].start === 'number').toBe(true);
  });

  it('GET /api/library/plan 缺少参数返回 400', async () => {
    const res = await request(app).get('/api/library/plan?courseId=ja');
    expect(res.status).toBe(400);
  });
});

/* ---------------- API：视频学习会话与 SRS 反哺 ---------------- */

describe('course API：视频学习会话', () => {
  it('视频会话：完成二刷后攻克词写入 SRS 并进入复习队列', async () => {
    // 用课程词表之外的真实生词（视频语料常出现课程未覆盖的词）
    const words = [
      { key: '図書館', text: '図書館' },
      { key: '博物館', text: '博物館' },
    ];
    const res = await request(app).post('/api/progress/video-session').send({
      videoId: 'dQw4w9WgXcQ',
      courseId: 'ja',
      words,
      initialCoverage: 42,
      targetCoverage: 88,
      rewatchCompleted: true,
    });
    expect(res.status).toBe(200);
    const { progress } = res.body;

    const session = progress.videoSessions.find((s: any) => s.videoId === 'dQw4w9WgXcQ');
    expect(session).toBeTruthy();
    expect(session.rewatchCompleted).toBe(true);
    expect(session.initialCoverage).toBe(42);
    expect(session.targetCoverage).toBe(88);

    for (const w of words) {
      const entry = progress.review[`ja:${w.key}`];
      expect(entry).toBeTruthy();
      expect(entry.source).toBe('video');
      expect(entry.text).toBe(w.text);
      // F-33：FSRS 卡形态（稳定度 > 0、学习态、约 10 分钟后首次到期）——
      // 取代原 Leitner「盒 1 立即到期」：攻克词进入 SRS 飞轮，首次复习在学习步之后。
      expect(entry.stability > 0).toBe(true);
      expect(entry.state).toBe(1);
      expect(entry.due > Date.now() - 60000).toBe(true);
    }

    // 视频生词（不在课程词表内）已进入 SRS 库；FSRS 学习步（约 10 分钟）内不立即到期
    const due = (await request(app).get('/api/review/due?courseId=ja')).body;
    expect(due.items.some((i: any) => i.id === 'ja:図書館')).toBe(false);
  });

  it('视频会话：未完成二刷不写入 SRS', async () => {
    const res = await request(app).post('/api/progress/video-session').send({
      videoId: 'aaaaaaaaaaa', courseId: 'ja',
      words: [{ key: '天気', text: '天気' }], rewatchCompleted: false,
    });
    const { progress } = res.body;
    expect(progress.review['ja:天気']).toBeFalsy();
    const session = progress.videoSessions.find((s: any) => s.videoId === 'aaaaaaaaaaa');
    expect(session.rewatchCompleted).toBe(false);
  });

  it('视频会话：参数校验 400 / 404', async () => {
    const noVideo = await request(app).post('/api/progress/video-session').send({ courseId: 'ja' });
    expect(noVideo.status).toBe(400);

    const badCourse = await request(app).post('/api/progress/video-session').send({ videoId: 'dQw4w9WgXcQ', courseId: 'fr' });
    expect(badCourse.status).toBe(404);
  });
});

/* ---------------- JSONL 交换层（设计文档 4.2） ---------------- */

describe('course API：JSONL 交换层', () => {
  it('JSONL 导出：字段对齐 text_items 且每行可解析', async () => {
    const res = await request(app).get('/api/export.jsonl');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/x-ndjson/);
    const lines = res.text.trim().split('\n');
    expect(lines.length > 50).toBe(true);
    expect(String(res.headers['x-export-langs']).includes('ja')).toBe(true);

    const rows = lines.map((l) => JSON.parse(l));
    expect(rows.every((r) => r.id && r.lang && r.item_type && r.content)).toBe(true);
    expect(rows.every((r) => ['word', 'phrase', 'classical_sentence'].includes(r.item_type))).toBe(true);
    expect([...new Set(rows.map((r) => r.lang))].sort()).toEqual(['de', 'ja']);
    // 同一语种内 content 不重复
    const ja = rows.filter((r) => r.lang === 'ja').map((r) => r.content);
    expect(new Set(ja).size).toBe(ja.length);

    // 日语振假名 / 德语性别进入 ling_meta
    const hon = rows.find((r) => r.content === '本があります');
    expect(hon?.ling_meta?.kana).toBeTruthy();
    expect(Array.isArray(hon.ling_meta.furigana)).toBe(true);
    const buch = rows.find((r) => r.lang === 'de' && r.content === 'Buch');
    expect(buch?.ling_meta?.gender).toBe('n');
  });
});

/* ---------------- API：导入策略 ---------------- */

describe('course API：导入策略', () => {
  it('plan：courseId 非法时 404（不静默按日语分析）', async () => {
    const res = await request(app).get('/api/library/plan?video=dQw4w9WgXcQ&courseId=fr');
    expect(res.status).toBe(404);
    expect(res.body.error).toMatch(/课程不存在/);
  });

  it('plan：无法解析的视频 ID 返回 400（调用方错误）', async () => {
    const res = await request(app).get('/api/library/plan?video=https://example.com/not-youtube');
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('BAD_VIDEO');
  });

  it('import：replace 策略下学习偏好随文件同步，仅语音偏好保留本机', async () => {
    // 本机：难度 hard + 日语音色
    await request(app).post('/api/progress/settings').send({ difficulty: 'hard', ttsVoices: { ja: 'local-ja-voice' } });

    const res = await request(app).post('/api/progress/import').send({
      strategy: 'replace',
      lessons: {},
      review: {},
      stats: { xp: 10, streak: 2, dailyGoal: 3 },
      settings: { difficulty: 'easy', hints: false, speechRate: 1, voiceURI: null, ttsVoices: { ja: 'file-ja-voice' } },
    });
    expect(res.status).toBe(200);
    const { progress } = res.body;
    expect(progress.settings.difficulty).toBe('easy');
    expect(progress.settings.hints).toBe(false);
    expect(progress.settings.ttsVoices.ja).toBe('local-ja-voice');
    expect(progress.stats.xp).toBe(10);
  });
});


describe('course API：自包含课程包', () => {
  beforeEach(() => {
    fs.rmSync(process.env.IMPORTED_PACKS_DIR!, { recursive: true, force: true });
    fs.rmSync(process.env.GIST_QUIZ_CACHE_DIR!, { recursive: true, force: true });
    fs.rmSync(process.env.LIBRARY_CACHE_DIR!, { recursive: true, force: true });
  });

  const pack = {
    kind: 'langrock-course-pack',
    version: 1,
    exportedAt: '2026-12-02T00:00:00.000Z',
    course: {
      videoId: 'SmxSCZzV7j0',
      lang: 'ja',
      title: 'Bite Size Japanese',
      author: 'Bite Size Japanese',
      thumbnail: 'https://i.ytimg.com/vi/SmxSCZzV7j0/sddefault.jpg',
    },
    transcript: {
      lang: 'ja',
      sentences: [
        { text: 'こんにちは', start: 0, duration: 1.2 },
        { text: '今日はいい天気ですね', start: 1.2, duration: 2.4 },
      ],
    },
    plan: {
      textDemand: { version: 'v1', lang: 'ja', source: 'heuristic', syntaxDemand: 0.4 },
      analysis: {
        lang: 'ja',
        coverageBefore: 10,
        coverageAfter: 40,
        keyWords: [{ key: '天気', surface: '天気', count: 1, clips: [{ start: 1.2, end: 3.6, sentenceIndex: 1 }] }],
        sentences: [
          { text: 'こんにちは', start: 0, duration: 1.2 },
          { text: '今日はいい天気ですね', start: 1.2, duration: 2.4 },
        ],
      },
    },
  };

  it('POST /api/library/import-pack 写入本地后，plan/transcript 不再回源', async () => {
    const imported = await request(app).post('/api/library/import-pack').send(pack);
    expect(imported.status).toBe(200);
    expect(imported.body.ok).toBe(true);
    expect(imported.body.videoId).toBe('SmxSCZzV7j0');
    expect(imported.body.learnPath).toBe('#/library/learn/SmxSCZzV7j0/ja');

    vi.mocked(fetch).mockClear();
    const plan = await request(app).get('/api/library/plan?video=SmxSCZzV7j0&courseId=ja');
    expect(plan.status).toBe(200);
    expect(plan.body.pack.source).toBe('pack');
    expect(plan.body.video.title).toBe('Bite Size Japanese');
    expect(plan.body.analysis.keyWords[0].key).toBe('天気');
    expect(fetch).not.toHaveBeenCalled();

    const transcript = await request(app).get('/api/library/transcript?video=SmxSCZzV7j0&courseId=ja');
    expect(transcript.status).toBe(200);
    expect(transcript.body.source).toBe('pack');
    expect(transcript.body.sentences).toHaveLength(2);
    expect(fetch).not.toHaveBeenCalled();

    const listed = await request(app).get('/api/library/imported-packs');
    expect(listed.status).toBe(200);
    expect(listed.body.packs.some((item: { videoId: string }) => item.videoId === 'SmxSCZzV7j0')).toBe(true);

    const exported = await request(app).get('/api/library/export-pack?video=SmxSCZzV7j0&courseId=ja');
    expect(exported.status).toBe(200);
    expect(exported.body.kind).toBe('langrock-course-pack');
    expect(JSON.stringify(exported.body)).not.toMatch(/youtube\.com|youtu\.be/i);
    expect(exported.headers['content-disposition']).toMatch(/langrock-ja-SmxSCZzV7j0/);
  });

  it('缺字幕的课程包返回 400 PACK_TRANSCRIPT', async () => {
    const res = await request(app).post('/api/library/import-pack').send({
      kind: 'langrock-course-pack',
      version: 1,
      course: { videoId: 'ebshL-ngwzM', lang: 'de', title: 'x' },
      transcript: { lang: 'de', sentences: [] },
      plan: { analysis: {} },
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('PACK_TRANSCRIPT');
  });

  it('重复导入返回 409，覆盖后可删除', async () => {
    const first = await request(app).post('/api/library/import-pack').send(pack);
    expect(first.status).toBe(200);
    const conflict = await request(app).post('/api/library/import-pack').send({
      ...pack,
      course: { ...pack.course, title: '覆盖标题' },
    });
    expect(conflict.status).toBe(409);
    expect(conflict.body.code).toBe('PACK_EXISTS');
    expect(conflict.body.title).toBe('Bite Size Japanese');

    const overwritten = await request(app).post('/api/library/import-pack?overwrite=1').send({
      ...pack,
      course: { ...pack.course, title: '覆盖标题' },
    });
    expect(overwritten.status).toBe(200);
    expect(overwritten.body.overwritten).toBe(true);
    expect(overwritten.body.title).toBe('覆盖标题');

    const removed = await request(app).delete('/api/library/imported-pack?video=SmxSCZzV7j0&courseId=ja');
    expect(removed.status).toBe(200);
    expect(removed.body.ok).toBe(true);
    const listed = await request(app).get('/api/library/imported-packs');
    expect(listed.body.packs.some((item: { videoId: string }) => item.videoId === 'SmxSCZzV7j0')).toBe(false);
    const missing = await request(app).delete('/api/library/imported-pack?video=SmxSCZzV7j0&courseId=ja');
    expect(missing.status).toBe(404);
    expect(missing.body.code).toBe('PACK_NOT_FOUND');
  });

  it('已导入课程的 gist-quiz 使用包内字幕，不请求 TranscriptAPI', async () => {
    const imported = await request(app).post('/api/library/import-pack').send(pack);
    expect(imported.status).toBe(200);
    vi.mocked(fetch).mockClear();
    const quiz = await request(app).get('/api/library/gist-quiz?video=SmxSCZzV7j0&courseId=ja');
    expect(quiz.status).toBe(200);
    expect(quiz.body.quiz).toBeTruthy();
    expect(quiz.body.quiz.options).toHaveLength(4);
    expect(quiz.body.quiz).not.toHaveProperty('answerIndex');
    expect(captionSourceFetches()).toEqual([]);
  });


  it('按我的词库重算使用包内字幕，且不回源 TranscriptAPI', async () => {
    const imported = await request(app).post('/api/library/import-pack').send(pack);
    expect(imported.status).toBe(200);
    vi.mocked(fetch).mockClear();
    const plan = await request(app).get('/api/library/plan?video=SmxSCZzV7j0&courseId=ja&recompute=1');
    expect(plan.status).toBe(200);
    expect(plan.body.pack.source).toBe('pack-recomputed');
    expect(plan.body.analysis.sentences.length).toBeGreaterThan(0);
    expect(fetch).not.toHaveBeenCalled();
  });

  it('导入请求体允许超过 1MB', async () => {
    const chunk = 'あいうえお学習テキスト。'.repeat(50_000);
    const big = {
      ...pack,
      course: { ...pack.course, videoId: 'AAAAAAAAAAA', title: '大字幕课' },
      transcript: {
        lang: 'ja',
        sentences: [
          { text: chunk, start: 0, duration: 1 },
          { text: 'こんにちは', start: 1, duration: 1 },
        ],
      },
      plan: { analysis: { lang: 'ja', sentences: [{ text: 'こんにちは', start: 1, duration: 1 }] } },
    };
    expect(Buffer.byteLength(JSON.stringify(big))).toBeGreaterThan(1_000_000);
    const res = await request(app).post('/api/library/import-pack').send(big);
    expect(res.status).toBe(200);
    expect(res.body.videoId).toBe('AAAAAAAAAAA');
    expect(res.body.sentenceCount).toBe(2);
  });

  it('两份官方课程包导入后 plan/transcript/info/gist-quiz 均走 pack 且不回源', async () => {
    const fsMod = await import('node:fs');
    const pathMod = await import('node:path');
    const roots = [
      pathMod.resolve('/workspace/ling-copy/var/exported-packs'),
      pathMod.resolve('/workspace/pack-handoff/packs'),
    ];
    const files = [
      'langrock-ja-SmxSCZzV7j0-Bite-Size-Japanese.langrock-pack.json',
      'langrock-de-ebshL-ngwzM-Lets-GO-Deutsch.langrock-pack.json',
    ];
    const expected = [
      { videoId: 'SmxSCZzV7j0', lang: 'ja', minSentences: 300 },
      { videoId: 'ebshL-ngwzM', lang: 'de', minSentences: 100 },
    ];
    for (let i = 0; i < files.length; i += 1) {
      const file = roots.map((dir) => pathMod.join(dir, files[i])).find((candidate) => fsMod.existsSync(candidate));
      expect(file, `找不到官方包 ${files[i]}`).toBeTruthy();
      const raw = JSON.parse(fsMod.readFileSync(file!, 'utf8'));
      expect(JSON.stringify(raw)).not.toMatch(/youtube\.com|youtu\.be/i);
      const imported = await request(app).post('/api/library/import-pack?overwrite=1').send(raw);
      expect(imported.status).toBe(200);
      expect(imported.body.videoId).toBe(expected[i].videoId);
      expect(imported.body.lang).toBe(expected[i].lang);
      expect(imported.body.sentenceCount).toBeGreaterThanOrEqual(expected[i].minSentences);

      vi.mocked(fetch).mockClear();
      const listed = await request(app).get('/api/library/imported-packs');
      expect(listed.body.packs.some((item: { videoId: string; lang: string }) => item.videoId === expected[i].videoId && item.lang === expected[i].lang)).toBe(true);

      const plan = await request(app).get(`/api/library/plan?video=${expected[i].videoId}&courseId=${expected[i].lang}`);
      expect(plan.status).toBe(200);
      expect(plan.body.pack.source).toBe('pack');
      expect((plan.body.analysis.sentences || []).length).toBeGreaterThan(0);

      const transcript = await request(app).get(`/api/library/transcript?video=${expected[i].videoId}&courseId=${expected[i].lang}`);
      expect(transcript.status).toBe(200);
      expect(transcript.body.source).toBe('pack');
      expect(transcript.body.sentences.length).toBeGreaterThanOrEqual(expected[i].minSentences);

      const info = await request(app).get(`/api/library/info?video=${expected[i].videoId}`);
      expect(info.status).toBe(200);
      expect(info.body.source).toBe('pack');

      const quiz = await request(app).get(`/api/library/gist-quiz?video=${expected[i].videoId}&courseId=${expected[i].lang}`);
      expect(quiz.status).toBe(200);
      expect(quiz.body.quiz.options).toHaveLength(4);

      const exported = await request(app).get(`/api/library/export-pack?video=${expected[i].videoId}&courseId=${expected[i].lang}`);
      expect(exported.status).toBe(200);
      expect(exported.body.kind).toBe('langrock-course-pack');
      expect(JSON.stringify(exported.body)).not.toMatch(/youtube\.com|youtu\.be/i);
      expect(captionSourceFetches()).toEqual([]);
    }
  });

});
