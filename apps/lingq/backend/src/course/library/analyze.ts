// 语料分析引擎（设计文档「生产模块」第 4 步 + 2.4 理解度缺口分析的 JS 落地）。
//
// 分词口径（2026-11 重做）：原先这里用「字符类切分 + 助词剥离」的轻量规则替代
// SudachiPy/spaCy，产出的是「どこでさ」这类既非词也非词干的碎片，理解度缺口因此
// 整块失真。现在优先复用 reader 的真实分词器（日语 MeCab/kuromoji，德语
// SpaceTokenizer，见 ./lib/reader-vocab），拿词性与词典形；reader dist 不可用时
// 才回落到下面的规则分词。两条路用同一套归一化与停用词，保证匹配口径一致。
import { masteryOf, MASTERY_KNOWN_DAYS } from '../lib/srs';
import type { ProgressData } from '../lib/store';
import { tokenizeWithReader, tokenizerReady } from '../lib/reader-vocab';
import { extractGrammarPatterns, type GrammarPattern } from '../lib/grammar-patterns';
import { computeSpeechCps } from '../comprehension';

/** 一屏内容（courses.json 的实际字段比 store 的 CourseScreen 更宽，故本地声明）。 */
export interface ContentScreen {
  scene?: string;
  text?: unknown;
  phonetic?: string;
  prompt?: { kind?: string; text?: unknown };
  options?: unknown[];
  answer?: unknown;
  words?: unknown[];
  pairs?: Array<{ text?: unknown }>;
  kana?: string;
  furigana?: unknown[];
  gender?: string;
}

export interface ContentLesson {
  id: string;
  screens?: ContentScreen[];
}

export interface ContentUnit {
  lessons?: ContentLesson[];
}

export interface ContentCourse {
  id: string;
  units?: ContentUnit[];
}

/**
 * userKnownWords 读取的进度子集：lessons/phrases 比 store 的 ProgressData 更宽松
 * （历史文件与 immerso 测试桩只给个别字段），其余字段沿用 ProgressData。
 */
export type ProgressSnapshotLike = Partial<Omit<ProgressData, 'lessons' | 'phrases'>> & {
  lessons?: Record<string, { score: number }>;
  phrases?: Array<{ id?: string; text?: string; courseId?: string; lang?: string }>;
};

/** TranscriptAPI 归一化后的单条字幕（字段均可缺省，读取时逐个防御）。 */
export interface TranscriptSentenceInput {
  text?: string | null;
  start?: number | null;
  duration?: number | null;
}

/** 断句清洗输出的完整句；end 供前端 YouTube IFrame 精准切片使用。 */
export interface CleanedSentence {
  text: string;
  start: number | null;
  end: number | null;
}

/** 分词结果：surface 为原文片段，key 为归一化后的匹配键（统一小写）。 */
export interface Token {
  surface: string;
  key: string;
}

/** 带词性的分词结果（reader 分词器就绪时才有词性；规则分词退化为空串）。 */
export interface DetailedToken {
  surface: string;
  key: string;
  /** 主要词性（日：名詞/動詞/助詞…；德：空串——SpaceTokenizer 不标词性）。 */
  pos: string;
  /** 细粒度词性（日：`名詞,代名詞,一般,*`）。 */
  posDetail: string;
  /** 词典形（日：食べました → 食べる；德：空串）。用于把词条显示成「要学的那种形式」。 */
  base: string;
}

/**
 * reader 词级（SQLite words.level）：
 * 0=词库中未见过，1=new 见过但未学会，2=learning 学习中，3=near mastery 接近掌握，
 * 4=known 已掌握，5=ignored 用户主动忽略。
 */
export type ReaderLevel = 0 | 1 | 2 | 3 | 4 | 5;

/** 已掌握词的两种匹配口径。 */
export interface KnownIndex {
  /** 单 token 精确匹配键（reader 词库 + 分词产物），O(1) 查询。 */
  tokens: Set<string>;
  /** 归一化后的整句/短语（课程正文、生词簿），走「包含即覆盖」。 */
  phrases: string[];
}

/** 理解度缺口里的关键条目：单词或真实语境中的多词词段。 */
export interface KeyWordEntry {
  key: string;
  surface: string;
  kind: 'word' | 'chunk';
  count: number;
  /** 综合得分（频次对数 × 词性权重 × 填充词惩罚 × reader 词级惩罚 × 长度加成）。 */
  score: number;
  /** 主要词性；chunk 固定为 'phrase'。 */
  pos: string;
  /** reader 词级（0=未见过 … 4=已掌握）。 */
  readerLevel: ReaderLevel;
  /** 组成该条目的内容词 key（word 为 [key]；chunk 为其所含内容词）。 */
  tokens: string[];
  /** 入选理由，直接展示给用户（可解释性）。 */
  reason: string;
  /**
   * Jev 判定的「词汇覆盖/透明派生熟悉度」0-1（comprehension 传入时才有，向后兼容旧名）。
   * 这是比 readerLevel 更细的信号：它能看出透明派生（已知「食べる」⇒ 懂「食べた」）。
   */
  understands?: number;
  /** 诚实口径别名：词/词段级词汇覆盖熟悉度，0-1（与 understands 同值，逐步替代模糊命名）。 */
  vocabCoverage?: number;
  /** 该花多大精力：skip / light / normal / intensive。 */
  effort?: string;
  effortConfidence?: number;
  /** 判定来源：jev=真模型；heuristic=key 缺失或上游故障时的降级。 */
  jevSource?: string;
  clips: Array<{ start: number; end: number | null; sentenceIndex: number }>;
}

/** 外部注入的理解度判定（由 Jev 产生，见 ./comprehension.ts）。 */
export interface ComprehensionVerdictInput {
  understands: number;
  effort: string;
  effortConfidence?: number;
  source: string;
}

/** 分析过程的完整账目：覆盖率是怎么来的、什么被过滤了，逐项可查。 */
export interface AnalysisStats {
  tokenTotal: number;
  knownTokens: number;
  unknownTokenCount: number;
  knownFromReader: number;
  knownFromCourse: number;
  /** reader 主动忽略（level 5）——不是缺口，但也不计入已掌握。 */
  ignoredTokens: number;
  /** 助词/助动词/记号等非内容词，不进入理解度分母。 */
  functionTokens: number;
  /** 高频语气词/填充词，被降权后基本不可能入选。 */
  fillerTokens: number;
  /** 生词实例数（不是去重后的种类数）：knownTokens + unknownTokens === tokenTotal。 */
  unknownTokens: number;
  chunkCount: number;
  /** 实际使用的分词器。 */
  tokenizer: 'mecab' | 'space' | 'rule';
}

/* ---------------- 归一化 ---------------- */

const PUNCT = /[!?。、！？「」『』（）()［\]\[\]{},，.;:;:'"“”‘’·…—–\-_/\\|@#$%^&*+=~`]/g;

export function normalizeText(s: unknown): string {
  return String(s || '')
    .replace(PUNCT, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// 功能词（不计入理解度缺口）：日语助词/惯用结尾、德语冠词/介词/代词/助动词。
const JA_FUNCTION_WORDS = new Set([
  'です', 'ます', 'でした', 'ました', 'ません', 'ましょう', 'ください', 'ございます',
  'います', 'あります', 'します', 'しました', 'なる', 'いる', 'おる',
  'こと', 'もの', 'さん', 'くん', 'ちゃん', 'さま',
  'これ', 'それ', 'あれ', 'どの', 'この', 'その', 'あの', 'ここ', 'そこ', 'あそこ', 'どこ',
  'だれ', 'なに', 'なん', 'なんで', 'なぜ', 'いつ', 'どう', 'どんな', 'どんなに',
  'とても', 'ちょっと', 'もう', 'まだ', 'また', 'ずっと', 'きっと', 'たぶん', 'もし',
  'ても', 'のに', 'ように',
  'から', 'まで', 'より', 'ほど', 'など', 'ぐらい', 'ばかり', 'しか', 'こそ', 'でも',
  'けれど', 'けれども', 'それで', 'それから', 'なので', 'そうです', 'でしょう',
  'ね', 'よ', 'ぞ', 'さ', 'わ', 'の', 'は', 'が', 'を', 'に', 'で', 'と', 'も', 'へ', 'や', 'か',
]);

const DE_FUNCTION_WORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'eines', 'einer',
  'und', 'oder', 'aber', 'doch', 'denn', 'weil', 'dass', 'wenn', 'als', 'wie', 'was', 'wer',
  'wen', 'wem', 'wessen', 'wo', 'wann', 'warum', 'wohin', 'woher',
  'ich', 'du', 'er', 'sie', 'es', 'wir', 'ihr', 'mich', 'dich', 'sich', 'uns', 'euch',
  'mir', 'dir', 'ihm', 'ihn', 'man', 'mein', 'dein', 'sein', 'unser', 'euer', 'meine', 'deine',
  'nicht', 'kein', 'keine', 'keinen', 'mit', 'ohne', 'für', 'über', 'unter', 'auf', 'in',
  'im', 'am', 'an', 'ans', 'zu', 'zur', 'zum', 'von', 'vom', 'bei', 'nach', 'vor', 'hinter',
  'neben', 'zwischen', 'durch', 'gegen', 'um', 'auch', 'noch', 'schon', 'nur',
  'ja', 'nein', 'okay', 'bitte', 'danke',
  // 注：heute/morgen/jetzt/hier 等时间地点副词是可教学词汇，刻意不作停用词。
  // 高频助动词/轻动词（教学中不作为「关键生词」）
  'habe', 'hast', 'hat', 'haben', 'habt', 'hatte', 'hatten', 'hättest',
  'ist', 'sind', 'war', 'waren', 'bin', 'bist', 'seid', 'sein',
  'werde', 'wirst', 'wird', 'werden', 'wurde', 'wurden', 'worden',
  'kann', 'kannst', 'könnt', 'können', 'konnte', 'konnten', 'könnte',
  'muss', 'musst', 'müssen', 'musste', 'müsste',
  'soll', 'sollst', 'sollen', 'sollte', 'sollten',
  'will', 'willst', 'wollen', 'wollte',
  'darf', 'dürfen', 'durfte', 'mag', 'magst', 'mögen', 'mochte',
  'möchte', 'möchtest', 'möchten',
  'macht', 'machen', 'machte', 'geht', 'gehen', 'ging',
  'kommt', 'kommen', 'kam', 'sieht', 'sehen', 'sah',
  'sagt', 'sagen', 'gibt', 'geben', 'gab',
  'steht', 'stehen', 'liegt', 'liegen', 'bleibt', 'bleiben',
]);

/* ---------------- 语气词 / 填充词（高频但低价值，降权而非硬删） ---------------- */

// 第 5 条需求：「出现频率高不代表需要掌握，恰恰有可能是无用的语气词」。
// 分两级处理：
//   硬停用（上面的 *_FUNCTION_WORDS）：冠词/助词/代动词/基本助动词——根本不进理解度分母；
//   软停用（下面两张表）：话语标记、填充词、程度副词——进分母、计覆盖率，但权重压到 0.15，
// 只有视频里实在没有更值得学的内容时才可能冒到列表顶部。
const JA_FILLERS = new Set([
  'あの', 'あー', 'えー', 'えっと', 'そのう', 'まあ', 'なんか', 'なんて',
  'やっぱり', 'やはり', 'そうそう', 'ええ', 'うん', 'はい', 'ふーん', 'へえ',
  'はは', 'ちょっと', 'ほんと', 'ほんとう', '本当', 'たぶん', 'きっと',
  'つまり', 'じゃあ', 'ていうか', 'どうも', 'なるほど', 'さすが', 'とにかく',
  'たしか', 'ぜひ', 'ちゃんと', 'やっぱ', 'そうそうね', 'ねえ', 'おお',
  // MeCab 常把整句应答切成一个感动词（そうですね / そうですか / ああ），
  // 逐个穷举不如直接把这些高频应答整体列入。
  'そうですね', 'そうですか', 'そうそうね', 'ああ', 'ええと', 'はいはい',
  'そうですかね', 'どうぞ', 'お願い', 'すごい', 'へえー', 'うーん', 'ふんふん',
]);

const DE_FILLERS = new Set([
  'äh', 'ähm', 'hm', 'hmm', 'also', 'eigentlich', 'einfach', 'irgendwie',
  'quasi', 'halt', 'mal', 'sozusagen', 'praktisch', 'bisschen', 'ziemlich',
  'total', 'voll', 'mega', 'super', 'okay', 'ok', 'nee', 'eben', 'wohl',
  'übrigens', 'ehrlich', 'wirklich', 'echt', 'sehr', 'viel', 'mehr',
  'immer', 'wieder', 'ganz', 'gar', 'tatsächlich', 'angeblich', 'wohl',
  'wahrscheinlich', 'vielleicht', 'bestimmt', 'sicher', 'klar', 'na',
  'naja', 'menschen', 'ey', 'oha', 'na ja', 'weißt', 'weisst', 'gell',
]);

/** 内容词词性权重：名词/动词/形容词/形容动词才是「值得掌握」的词。 */
const JA_POS_WEIGHT: Record<string, number> = {
  名詞: 1, 動詞: 1, 形容詞: 1, 形状詞: 1,
  副詞: 0.55, 連体詞: 0.5, 代名詞: 0.35, 助数詞: 0.3,
  感動詞: 0.2, フィラー: 0.05, 接続詞: 0.2, 接頭詞: 0.1,
  助詞: 0, 助動詞: 0, 記号: 0,
};

/** reader 词级惩罚：越接近掌握，缺口价值越低。 */
const READER_LEVEL_PENALTY: Record<number, number> = {
  0: 1,    // 词库中未见过——最该补
  1: 1,    // 见过但未学会
  2: 0.75, // 学习中
  3: 0.55, // 接近掌握
  4: 0,    // 已掌握——不计入缺口
  5: 0,    // 主动忽略——不计入缺口
};

const JA_POS_LABEL: Record<string, string> = {
  名詞: '名词', 動詞: '动词', 形容詞: '形容词', 形状詞: '形容动词',
  副詞: '副词', 連体詞: '连体词', 代名詞: '代词', 助数詞: '量词',
};

// 搭配允许的结尾助动词：礼貌体 / 否定 / 愿望。
// 「電車に乗ります」「決して諦めない」正是要学的完整表达；
// たり・し・よ・も 这类接续助词与终助词不当边界，否则重复歌词的滑窗全是噪声。
const JA_CHUNK_TAIL_AUX = new Set([
  'ます', 'ました', 'ません', 'です', 'でした', 'ない', 'たい', 'よう', 'だ', 'である', 'ましょう',
]);

const READER_LEVEL_LABEL: Record<number, string> = {
  0: '词库未见过',
  1: '见过但未学会',
  2: 'reader 学习中',
  3: 'reader 接近掌握',
  4: '已掌握',
  5: '已忽略',
};

/** 精力档位的中文标签（Jev Choice 的键 → 用户看得懂的话）。 */
export const EFFORT_LABEL: Record<string, string> = {
  skip: '已理解，可跳过',
  light: '轻量复习',
  normal: '需要攻克',
  intensive: '重点攻克',
};

function effortLabel(effort: string | undefined): string {
  return EFFORT_LABEL[String(effort || '')] || '需要攻克';
}

/* ---------------- 分词 ---------------- */

const CHAR_CLASS = {
  kanji: /[\u4e00-\u9fff\u3400-\u4dbf]/,
  hiragana: /[\u3040-\u309f]/,
  katakana: /[\u30a0-\u30ff\u31f0-\u31ff]/,
  latin: /[a-zäöüß]/i,
  digit: /[0-9０-９]/,
};

// 句中助词（仅剥离词头，避免把「こんにちは」结尾的は或「わたし」的わ切开）。
const JA_LEADING_PARTICLES = new Set([...'はがをにとでもへやのかよねぞさ']);
// 词尾助词（ excluding は —— 「こんにちは」「わたしは」的结尾は是词的一部分）。
const JA_TRAILING_PARTICLES = new Set([...'をがにでもへやのかよねぞさ']);

// 词尾功能词（最长优先剥离）：「をください」→ を，「食べています」→ 食べ。
const JA_TRAILING_FUNCTION = [
  'ください', 'でしょう', 'ましょう', 'ていました', 'ています', 'ていて', 'ている',
  'てある', 'てしまう', 'しまう', 'でした', 'ました', 'ません', 'ます', 'です',
  'する', 'いる', 'ある', 'ない', 'たい', 'そう',
];

// 假名串归一：剥词尾功能词 + 剥词头助词；「こんにちは」「わたしは」这类完整词保持原样。
function normalizeHiraganaRun(run: string): string {
  let s = run;
  for (const suffix of JA_TRAILING_FUNCTION) {
    if (s.length > suffix.length && s.endsWith(suffix)) {
      s = s.slice(0, -suffix.length);
      break;
    }
  }
  while (s.length > 1 && JA_LEADING_PARTICLES.has(s[0])) s = s.slice(1);
  while (s.length > 2 && JA_TRAILING_PARTICLES.has(s[s.length - 1])) s = s.slice(0, -1);
  return s;
}

function charClass(ch: string): string {
  for (const [name, re] of Object.entries(CHAR_CLASS)) {
    if (re.test(ch)) return name;
  }
  return 'other';
}

/**
 * 规则分词（回落路径）：按字符类切块，日语句再剥助词与词尾功能词。
 *
 * 只在 reader 分词器不可用时启用。它切不出「どこでさ」这类假名串的真实边界，
 * 因此结果只用于降级，不作为主口径——真实分词见 tokenizeDetailed。
 */
export function tokenizeByRule(src: string, lang: string): Token[] {
  const isDE = String(lang).startsWith('de');
  const tokens: Token[] = [];
  let buf = '';
  let bufClass: string | null = null;

  const emit = (surface: string, key: string) => {
    if (!key) return;
    if (isDE) {
      if (key.length < 3 || DE_FUNCTION_WORDS.has(key)) return;
    } else if (JA_FUNCTION_WORDS.has(key)) {
      return;
    }
    if (/^[0-9０-９]+$/.test(key)) return;
    tokens.push({ surface, key });
  };

  const flush = () => {
    if (!buf) { bufClass = null; return; }
    const cls = bufClass;
    const raw = buf;
    buf = '';
    bufClass = null;
    if (cls === 'hiragana') {
      const norm = normalizeHiraganaRun(raw);
      if (norm.length >= 2) emit(raw, norm.toLowerCase());
      return;
    }
    if (cls === 'kanji') {
      if (raw.length >= 1) emit(raw, raw.toLowerCase());
      return;
    }
    // 片假名（外来语）/ 拉丁：至少 2 字符
    if (raw.length >= 2) emit(raw, raw.toLowerCase());
  };

  for (const ch of src) {
    const cls = charClass(ch);
    if (cls === 'other' || cls === 'digit') { flush(); continue; }
    if (cls !== bufClass) { flush(); bufClass = cls; }
    buf += ch;
  }
  flush();
  return tokens;
}

// reader 分词器是否已就绪；首次探测失败后置 false，本进程不再重试（避免每句抛异常）。
// null = 尚未探测。
let readerReady: boolean | null = null;

function useReaderTokenizer(): boolean {
  if (readerReady === null) readerReady = tokenizerReady();
  return readerReady;
}

/** 供测试与路由显式预热：置位后 tokenizeDetailed 走真实分词器。 */
export function markReaderReady(ready: boolean): void {
  readerReady = ready;
}

// 返回 [{surface, key}]；key 为归一化后的匹配键（统一小写）。
export function tokenize(text: unknown, lang = 'ja'): Token[] {
  const seen = new Set<string>();
  const out: Token[] = [];
  for (const t of tokenizeDetailed(text, lang)) {
    if (seen.has(t.key)) continue;
    seen.add(t.key);
    out.push({ surface: t.surface, key: t.key });
  }
  return out;
}

/**
 * 带词性的有序分词（含重复与助词，供词段抽取使用）。
 *
 * 优先走 reader 真实分词器；reader dist 未构建或词典未初始化时回落规则分词。
 * 回落路径会记住失败状态，避免每个句子都抛一次异常。
 */
export function tokenizeDetailed(text: unknown, lang = 'ja'): DetailedToken[] {
  const src = String(text || '');
  if (!src.trim()) return [];
  if (useReaderTokenizer()) {
    try {
      return tokenizeWithReader(src, lang).map((t) => ({
        surface: t.surface, key: t.key, pos: t.pos, posDetail: t.posDetail,
        base: t.baseForm && t.baseForm !== '*' ? t.baseForm : '',
      }));
    } catch { readerReady = false; }
  }
  return tokenizeByRule(src, lang).map((t) => ({ ...t, pos: '', posDetail: '', base: '' }));
}

/** 纯标点/符号 token（不计入任何统计）。 */
function isPunctToken(surface: string): boolean {
  return !surface || !/[^\s\p{P}\p{S}]/u.test(surface);
}

/**
 * 搭配的边界 token 是否合格。
 *
 * 日语的坑：MeCab 把「がっかりさせない」切成 がっかり + さ + せ + ない，
 * 于是重复歌词里的任意滑窗都能拼出「し傷つけたりしない」「も言わないよ嘘」这种
 * 既非词也非短语的碎片。判定规则：
 *   - 边界不能是标点；
 *   - 边界不能是动词/形容词词干（さ / 逃げ / つか：surface ≠ 词典形）；
 *   - 助词不能当边界（も / よ / を / に）；
 *   - 助动词只能出现在结尾，且只限礼貌体/否定/愿望（ます / です / ない / たい）——
 *     「電車に乗ります」「決して諦めない」正是要学的完整表达；
 *   - 德语没有词性，退化为「边界不能是冠词介词等停用词」。
 */
function isChunkEdge(tok: DetailedToken, lang: string, isStart: boolean): boolean {
  if (isPunctToken(tok.surface)) return false;
  const isDE = String(lang).startsWith('de');
  if (!tok.pos && isDE) return !DE_FUNCTION_WORDS.has(tok.key) && tok.key.length >= 3;
  if (tok.pos === '動詞' || tok.pos === '形容詞') return !tok.base || tok.surface === tok.base;
  if (tok.pos === '助動詞') return !isStart && JA_CHUNK_TAIL_AUX.has(tok.surface);
  if (tok.pos === '助詞') return false;
  return true;
}

/** 一段文本的匹配键集合（用于把课程/生词簿内容并入「已掌握」）。 */
export function keysOf(text: unknown, lang: string): Set<string> {
  return new Set(tokenize(text, lang).map((t) => t.key));
}

/* ---------------- 字幕断句清洗（替代 LLM 合并，确定性规则） ---------------- */

const ENDS_SENTENCE = /[。！？.!?…」』）)]\s*$/;

// 单条字幕内部的多句拆分（F-11 的确定性部分）：YouTube 自动字幕常把
// 两三句话塞进同一条 cue（如 "Tolger. Tolger, du bist Fahlehrer."），
// 不拆会让切片听辨的片段横跨多句、二刷字幕一行显示多句。
// 切点规则：句末标点之后仍有非空白内容即切；德语额外要求标点后是空白，
// 以免误拆 "z.B." 这类无空格的缩写。时间窗按字符数比例分配（无逐句时间戳的近似）。
function splitCueSentences(text: unknown, lang: string): string[] {
  const src = String(text || '');
  const isDE = String(lang).startsWith('de');
  const marks = [...src.matchAll(/[。！？.!?…]+/g)];
  if (marks.length < 2) return [src];

  const cuts: number[] = [];
  for (const m of marks) {
    const after = (m.index ?? 0) + m[0].length;
    if (after >= src.length) continue;
    const nextCh = src[after];
    if (isDE) {
      // 德语：句末标点 + 空白 才是句子边界（". "）；"z.B." 的点后无空白，不拆
      if (!/\s/.test(nextCh)) continue;
      // 单字母缩写（z.B. / u.a.）的点后虽有空白也不拆
      const before = src.slice(0, m.index ?? 0);
      if (/[A-Za-zÄÖÜäöüß]$/.test(before) && !/[A-Za-zÄÖÜäöüß]{2}$/.test(before)) continue;
    } else if (!nextCh.trim()) {
      continue;
    }
    cuts.push(after);
  }
  if (!cuts.length) return [src];

  const bounds = [0, ...cuts];
  const out: string[] = [];
  for (let i = 0; i < bounds.length; i++) {
    const from = bounds[i];
    const to = i + 1 < bounds.length ? bounds[i + 1] : src.length;
    const seg = src.slice(from, to).trim();
    if (seg) out.push(seg);
  }
  return out.length ? out : [src];
}

// 把一句（可能含多句）按切点拆分，并按字符数比例分配 [start, end] 时间窗。
function pushSplit(cleaned: CleanedSentence[], sentence: CleanedSentence, lang: string): void {
  const segs = splitCueSentences(sentence.text, lang);
  if (segs.length <= 1 || sentence.start === null || sentence.end === null) {
    cleaned.push({ text: sentence.text.trim(), start: sentence.start, end: sentence.end });
    return;
  }
  const total = sentence.text.length || 1;
  const span = sentence.end - sentence.start;
  let cursor = sentence.start;
  for (const seg of segs) {
    const share = (seg.length / total) * span;
    const segStart = Math.round(cursor * 10) / 10;
    cursor += share;
    const segEnd = Math.round(cursor * 10) / 10;
    cleaned.push({ text: seg, start: segStart, end: Math.max(segEnd, segStart) });
  }
}

// 输入 TranscriptAPI 的句子（{text, start, duration}），输出合并后的完整句
// [{text, start, end}]；end 供前端 YouTube IFrame 精准切片使用。
export function cleanSentences(
  sentences: TranscriptSentenceInput[] = [],
  lang = 'ja',
  { maxLen = 90 }: { maxLen?: number } = {},
): CleanedSentence[] {
  const cleaned: CleanedSentence[] = [];
  let carry: CleanedSentence | null = null;

  const pushCarry = () => {
    if (carry) {
      pushSplit(cleaned, carry, lang);
      carry = null;
    }
  };

  for (const raw of sentences) {
    const text = String(raw?.text || '').trim();
    if (!text) continue;
    const start = Number.isFinite(Number(raw?.start)) ? Number(raw.start) : null;
    const duration = Number.isFinite(Number(raw?.duration)) ? Number(raw.duration) : null;
    const end = start !== null && duration !== null ? start + duration : null;

    if (carry) {
      const gap = start !== null && carry.end !== null ? Math.max(0, start - carry.end) : 0;
      const shouldMerge = gap <= 1.5 && (carry.text.length + text.length) <= maxLen;
      if (shouldMerge) {
        carry.text = `${carry.text}${joiner(lang)}${text}`;
        carry.end = end !== null ? end : carry.end;
        // 已成完整句（句末标点）立即收句，不再要求长度门槛：
        // 对话类视频里「はい。」「そうですね。」这类短句若继续拼下去，
        // 会把多轮对话链成一句，导致切片听辨的片段横跨多轮、字幕列表失真。
        if (ENDS_SENTENCE.test(carry.text)) pushCarry();
        continue;
      }
      pushCarry();
    }

    carry = { text, start, end };
    if (ENDS_SENTENCE.test(text)) pushCarry();
  }
  pushCarry();
  return cleaned;
}

function joiner(lang: string): string {
  return String(lang).startsWith('de') ? ' ' : '';
}

/* ---------------- 用户已掌握词 ---------------- */

const LESSON_PASS_SCORE = 50;

/**
 * 汇总用户已掌握内容，返回结构化索引（见 KnownIndex）。
 *
 * 四个来源，缺一不可——这正是「理解度缺口没有体现已掌握词汇」的修复点：
 *   1. reader 词库里标为「已掌握」(level>=4) 的词：跨模块的真实词级事实源；
 *   2. 已完成课程（score>=50）各屏的正文/词表/配对；
 *   3. 生词簿 phrases；
 *   4. course SRS 中熟练度达标的复习词。
 *
 * 为什么 reader 词库只进 tokens 不进 phrases：words 表由 reader 的同一套分词器写入，
 * 是 token 级词表，只该做精确匹配。若把它并进 phrases 的包含匹配，词库里的
 * 「佐賀県」会把单独的「佐賀」也判为已掌握，缺口被系统性高估。
 */
export function userKnownIndex(
  progress: ProgressSnapshotLike | null | undefined,
  courses: ContentCourse[] = [],
  courseId: string | null = null,
  readerLevels?: Map<string, number>,
): KnownIndex {
  const tokens = new Set<string>();
  const phrases: string[] = [];
  const langOf = (id: string) => (id === 'de' || id === 'ja' ? id : null);
  const target = courseId ? langOf(courseId) : null;

  const addText = (text: unknown, lang: string) => {
    if (!text) return;
    const norm = normalizeText(text).toLowerCase();
    if (norm) phrases.push(norm);
    for (const k of keysOf(text, lang)) tokens.add(k);
  };

  // 1. reader 词库已掌握词（level===4）。level 5（主动忽略）不算「已掌握」——
  //    它在 analyzeVideo 里单独按「不计缺口」处理，混进来会把忽略词洗成已掌握。
  if (readerLevels) {
    for (const [text, level] of readerLevels) {
      if (level === 4 && text) tokens.add(text);
    }
  }

  for (const course of courses) {
    if (target && course.id !== target) continue;
    const lang = course.id === 'de' ? 'de' : 'ja';
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        const lessonState = progress?.lessons?.[lesson.id];
        if (!lessonState || lessonState.score < LESSON_PASS_SCORE) continue;
        for (const screen of lesson.screens || []) {
          if (screen.text) addText(screen.text, lang);
          if (screen.prompt?.text) addText(screen.prompt.text, lang);
          if (screen.answer && typeof screen.answer === 'string') addText(screen.answer, lang);
          for (const w of screen.words || []) addText(w, lang);
          for (const p of screen.pairs || []) addText(p.text, lang);
        }
      }
    }
  }

  for (const phrase of progress?.phrases || []) {
    if (target && phrase.courseId !== target) continue;
    const lang = phrase.courseId === 'de' || phrase.lang?.startsWith('de') ? 'de' : 'ja';
    addText(phrase.text, lang);
  }

  for (const [id, state] of Object.entries(progress?.review || {})) {
    // F-33：原「盒位 >= 2」换算为熟练度阈值（盒位 2 的间隔 = 1 天），FSRS/Leitner 双形态兼容
    if (masteryOf(state) < MASTERY_KNOWN_DAYS) continue;
    if (target && !String(id).startsWith(`${target}:`)) continue;
    // review 条目 id 形如 "ja:こんにちは"，文本部分是 id 后缀。
    // wordId() 不做编码，字幕里的 "50%" 一类词会原样落库；decodeURIComponent
    // 遇到孤立 '%' 会抛 URIError，直接把 /api/library/plan 打成 500（BUG-R12-01），
    // 因此解码失败时原样使用该后缀（匹配键本来就是小写原串）。
    let text = String(id).slice(String(id).indexOf(':') + 1);
    try { text = decodeURIComponent(text); } catch { /* 非编码串，原样使用 */ }
    addText(text, target || 'ja');
  }

  return { tokens, phrases };
}

/** 兼容导出：扁平匹配键集合（tokens ∪ phrases）。 */
export function userKnownWords(
  progress: ProgressSnapshotLike | null | undefined,
  courses: ContentCourse[] = [],
  courseId: string | null = null,
  readerLevels?: Map<string, number>,
): Set<string> {
  const idx = userKnownIndex(progress, courses, courseId, readerLevels);
  return new Set([...idx.tokens, ...idx.phrases]);
}

/**
 * 把扁平 Set 归一成索引（旧调用方只传 Set 时用）。
 * Set 条目同时充当 token 与短语——与改造前 coveredByKnownPhrase 的语义一致。
 */
export function knownIndexFrom(known: Set<string>): KnownIndex {
  const tokens = new Set<string>();
  const phrases: string[] = [];
  for (const k of known) {
    if (!k) continue;
    tokens.add(k);
    phrases.push(k);
  }
  return { tokens, phrases };
}

// 短语包含匹配的最长子串长度上限：超过这个长度的 token 不可能被某个已知短语覆盖，
// 同时把子串索引的体积限制在可忽略的量级。
const MAX_PHRASE_KEY_LEN = 16;

/**
 * 由 phrases 预计算「所有真子串」集合，把「已知短语包含该 key」从
 * O(短语数) 的串扫描降成 O(1)。reader 词库可达上万条，逐 token 扫描会到秒级。
 */
function buildSubstringIndex(phrases: string[]): Set<string> {
  const idx = new Set<string>();
  for (const p of phrases) {
    if (p.length < 2) continue;
    const limit = Math.min(p.length - 1, MAX_PHRASE_KEY_LEN);
    for (let len = 1; len <= limit; len++) {
      for (let i = 0; i + len <= p.length; i++) idx.add(p.slice(i, i + len));
    }
  }
  return idx;
}

/* ---------------- 理解度缺口分析 ---------------- */

/* ---------------- 理解度缺口分析 ---------------- */

interface TokenProfile {
  /** 是否计入理解度分母（内容词）。 */
  content: boolean;
  /** 词性/填充词综合权重。 */
  weight: number;
  /** 是否是语气词/填充词（进分母但权重被压到 0.15）。 */
  filler: boolean;
}

/**
 * 单个 token 的教学价值画像。
 *
 * 日语有真实词性（MeCab），按词性定权重；德语 SpaceTokenizer 不标词性，
 * 只能靠停用词表 + 长度兜底——所以德语的填充词表比日语更长。
 */
function profileOf(tok: DetailedToken, lang: string): TokenProfile {
  const isDE = String(lang).startsWith('de');
  const key = tok.key;
  if (isDE) {
    if (DE_FUNCTION_WORDS.has(key) || key.length < 3) return { content: false, weight: 0, filler: false };
    if (DE_FILLERS.has(key)) return { content: true, weight: 0.15, filler: true };
    return { content: true, weight: 1, filler: false };
  }
  if (JA_FUNCTION_WORDS.has(key)) return { content: false, weight: 0, filler: false };
  if (tok.pos) {
    const w = JA_POS_WEIGHT[tok.pos];
    // 未收录的词性（接尾辞/語幹等）一律不当内容词，宁可少列也不列垃圾
    if (w === undefined || w <= 0) return { content: false, weight: 0, filler: false };
    if (JA_FILLERS.has(key)) return { content: true, weight: Math.min(w, 0.15), filler: true };
    // 「名詞,代名詞,…」（私/あなた）再压一档
    const pronoun = tok.posDetail.startsWith('名詞,代名詞');
    return { content: true, weight: pronoun ? Math.min(w, 0.35) : w, filler: false };
  }
  // 规则分词回落（无词性）：分词器已剥掉助词，剩余按内容词处理，填充词仍降权
  if (JA_FILLERS.has(key)) return { content: true, weight: 0.15, filler: true };
  return { content: true, weight: 1, filler: false };
}

/** reader 词级查询：先按原文 surface 命中（词库存的是 surface），再按词典形 key。 */
function readerLevelOf(surface: string, key: string, readerLevels: Map<string, number>): ReaderLevel {
  const s = surface.toLowerCase();
  if (readerLevels.has(s)) return (readerLevels.get(s) || 0) as ReaderLevel;
  if (readerLevels.has(key)) return (readerLevels.get(key) || 0) as ReaderLevel;
  return 0;
}

/** 频次取 0.7 次幂：出现 30 次不该比出现 3 次值 10 倍——否则高频语气词必然霸榜。 */
function freqScore(count: number): number {
  return Math.pow(Math.max(1, count), 0.7);
}

/** 长词/长搭配略微加成（复合词与固定搭配通常信息量更大）。 */
function lengthBonus(len: number): number {
  return 1 + Math.min(Math.max(1, len), 10) / 20;
}

function readerLabel(level: ReaderLevel): string {
  return READER_LEVEL_LABEL[level] || '词库未见过';
}

function posLabel(pos: string): string {
  return JA_POS_LABEL[pos] || (pos ? pos : '词');
}

interface ChunkDraft extends KeyWordEntry {
  /** 该搭配里最不熟练的内容词词级（决定缺口价值）。 */
  worstLevel: ReaderLevel;
}

/**
 * 理解度缺口分析。
 *
 * 五处关键设计，逐条对应「词汇不足点」的反馈：
 *  1. 已掌握词汇：course 已掌握词之外并入 reader 词库 level>=4 的词；
 *  2. 正确分词：走 reader 真实分词器（日 MeCab/kuromoji、德 Space），
 *     不再用「字符类切分 + 助词剥离」产出「どこでさ」这类碎片；
 *  3. reader 词级：0=未见过 / 1=见过未学会 / 2-3=学习中，逐词标注并参与打分，
 *     4=已掌握计入覆盖率，5=主动忽略不计缺口；
 *  4. 真实语境词段：抽取字幕里原样出现的 2–4 词搭配（含助词），而非孤立单词；
 *  5. 高频≠该学：按「频次^0.7 × 词性权重 × 填充词惩罚 × 理解度缺口因子」排序，
 *     助词/记号不进分母，语气词权重压到 0.15。
 *  6. 理解度可由外部模型注入：comprehension 传入 Jev 的「理解概率 + 精力档位」，
 *     替换掉本地的 reader 词级惩罚，并直接把「已理解」的条目移出缺口列表。
 */
export function analyzeVideo({
  sentences = [],
  lang = 'ja',
  known = new Set<string>(),
  knownIndex,
  readerLevels = new Map<string, number>(),
  comprehension,
  min = 15,
  max = 30,
}: {
  sentences?: TranscriptSentenceInput[];
  lang?: string;
  known?: Set<string>;
  knownIndex?: KnownIndex;
  readerLevels?: Map<string, number>;
  comprehension?: Map<string, ComprehensionVerdictInput>;
  min?: number;
  max?: number;
} = {}) {
  const cleaned = cleanSentences(sentences, lang);
  const idx = knownIndex || knownIndexFrom(known);
  const subIdx = idx.phrases.length ? buildSubstringIndex(idx.phrases) : null;
  const isDE = String(lang).startsWith('de');
  const joiner = isDE ? ' ' : '';

  // 每句的有序分词流（含助词与重复）——内容词统计与词段抽取共用同一份切分
  const streams = cleaned.map((s) => tokenizeDetailed(s.text, lang));

  const unknownWords = new Map<string, KeyWordEntry>();
  const unknownKeys = new Set<string>();
  let total = 0;
  let covered = 0;
  let ignored = 0;
  let knownFromReader = 0;
  let knownFromCourse = 0;
  let functionTokens = 0;
  let fillerTokens = 0;
  let unknownTokens = 0;

  cleaned.forEach((sentence, index) => {
    for (const tok of streams[index]) {
      if (isPunctToken(tok.surface)) { functionTokens += 1; continue; }
      const prof = profileOf(tok, lang);
      if (prof.filler) fillerTokens += 1;
      if (!prof.content) { functionTokens += 1; continue; }

      total += 1;
      const level = readerLevelOf(tok.surface, tok.key, readerLevels);
      const courseKnown = idx.tokens.has(tok.key)
        || idx.tokens.has(tok.surface.toLowerCase())
        || (subIdx !== null && subIdx.has(tok.key));

      // level 5 = 用户主动忽略：不是缺口，但也不冒充「已掌握」。
      // 必须先判 5 再判 >=4，否则忽略词会被计成「已掌握」。
      if (level === 5) { covered += 1; ignored += 1; continue; }
      if (level >= 4) { covered += 1; knownFromReader += 1; continue; }
      if (courseKnown) { covered += 1; knownFromCourse += 1; continue; }

      unknownKeys.add(tok.key);
      unknownTokens += 1;
      let entry = unknownWords.get(tok.key);
      if (!entry) {
        entry = {
          // 词条显示词典形：MeCab 会把「します」切成 さ+れる、「諦めました」切成 諦め+ました，
          // 直接把原文片段当词条会列出「さ」「せ」「つか」这类既读不出也学不了的残片。
          key: tok.key,
          surface: tok.base || tok.surface,
          kind: 'word', count: 0, score: 0,
          pos: tok.pos, readerLevel: level, tokens: [tok.key], reason: '', clips: [],
        };
        unknownWords.set(tok.key, entry);
      }
      entry.count += 1;
      if (entry.clips.length < 3 && sentence.start !== null) {
        entry.clips.push({ start: sentence.start, end: sentence.end, sentenceIndex: index });
      }
    }
  });

  /* ---- 真实语境词段：字幕里原样出现的多词搭配 ---- */
  const chunks = new Map<string, ChunkDraft>();
  const MIN_CHUNK_N = 2;
  // 日语要能容纳「電車に乗ります」这类带礼貌体的整句表达，德语到 4 词即可。
  const MAX_CHUNK_N = isDE ? 4 : 5;
  const MIN_CHUNK_COUNT = 2; // 只出现一次的「搭配」不是搭配
  const SENTENCE_TERMINATORS = new Set(['。', '！', '？', '!', '?', '…', '.']);

  cleaned.forEach((sentence, index) => {
    // 保留标点 token：词段的 surface 必须是字幕里的原文原样（含语气体、含句读），
    // 而不是把助词和「ます」剔光后剩下的词干碎片。
    const stream = streams[index];
    for (let n = MIN_CHUNK_N; n <= MAX_CHUNK_N; n++) {
      for (let i = 0; i + n <= stream.length; i++) {
        const slice = stream.slice(i, i + n);
        // 以句读结尾的切片跳过：它和少一个 token 的切片修剪后是同一条 surface，
        // 不跳过就会把每个搭配重复计一次。
        if (isPunctToken(slice[slice.length - 1].surface)) continue;
        // 中间夹句末标点 = 跨句拼接，不是搭配
        if (slice.slice(0, -1).some((t) => SENTENCE_TERMINATORS.has(t.surface))) continue;
        const nonPunct = slice.filter((t) => !isPunctToken(t.surface));
        if (nonPunct.length < 2) continue;                     // 单词冒充搭配
        if (!isChunkEdge(slice[0], lang, true)) continue;           // 以词干/助词开头
        if (!isChunkEdge(slice[slice.length - 1], lang, false)) continue; // 以词干/助词结尾
        const content = nonPunct.filter((t) => profileOf(t, lang).content);
        // 至少两个内容词才算搭配：只有一个是「助词 + 动词」的半句，信息量低且刷屏
        if (content.length < 2) continue;
        if (!content.some((t) => unknownKeys.has(t.key))) continue; // 整段都已掌握，不是缺口

        const surface = slice.map((t) => t.surface).join(joiner)
          .replace(/^[\s\p{P}]+/u, '')
          .replace(/[\s\p{P}]+$/u, '');
        if (surface.length < 2) continue;
        const key = surface.toLowerCase();
        let draft = chunks.get(key);
        if (!draft) {
          draft = {
            key, surface, kind: 'chunk', count: 0, score: 0, pos: 'phrase',
            readerLevel: 0, tokens: content.map((t) => t.key), reason: '', clips: [],
            worstLevel: 4,
          };
          chunks.set(key, draft);
        }
        draft.count += 1;
        for (const t of content) {
          if (!unknownKeys.has(t.key)) continue;
          const lv = readerLevelOf(t.surface, t.key, readerLevels);
          if (lv < draft.worstLevel) { draft.worstLevel = lv; draft.readerLevel = lv; }
        }
        if (draft.clips.length < 3 && sentence.start !== null) {
          draft.clips.push({ start: sentence.start, end: sentence.end, sentenceIndex: index });
        }
      }
    }
  });

  /* ---- 打分 ---- */
  // 理解度缺口因子：Jev 判定可用时用它（1 - 理解概率），否则回落到 reader 词级惩罚。
  // 两者是同一件事的两种估计，Jev 更细（能识别透明派生），所以是替换不是叠加。
  const gapFactor = (key: string, fallbackLevel: ReaderLevel): number => {
    const v = comprehension?.get(key);
    if (v && Number.isFinite(v.understands)) {
      return Math.max(0.05, 1 - Math.min(1, Math.max(0, v.understands)));
    }
    return READER_LEVEL_PENALTY[fallbackLevel] ?? 1;
  };

  for (const e of unknownWords.values()) {
    const prof = profileOf({ surface: e.surface, key: e.key, pos: e.pos, posDetail: '', base: '' }, lang);
    e.score = round2(freqScore(e.count) * prof.weight
      * gapFactor(e.key, e.readerLevel) * lengthBonus(e.surface.length));
    const v = comprehension?.get(e.key);
    if (v) {
      e.understands = v.understands;
      e.vocabCoverage = v.understands;
      e.effort = v.effort;
      e.effortConfidence = v.effortConfidence;
      e.jevSource = v.source;
    }
    e.reason = v
      ? `出现 ${e.count} 次 · ${posLabel(e.pos)} · 词汇覆盖 ${Math.round(v.understands * 100)}% · ${effortLabel(v.effort)}`
      : `出现 ${e.count} 次 · ${posLabel(e.pos)} · ${readerLabel(e.readerLevel)}`;
  }

  // 去掉「被同频次更长搭配包含」的冗余项：重复的歌词/口头禅会产出一整串计数相同的
  // 长短片段，全列出来只会刷屏。同频次下保留最长（最完整）的那个表达。
  const chunkList: KeyWordEntry[] = [];
  for (const d of chunks.values()) {
    if (d.count < MIN_CHUNK_COUNT) continue;
    const redundant = [...chunks.values()].some(
      (o) => o !== d && o.count >= d.count && o.surface !== d.surface && o.surface.includes(d.surface),
    );
    if (redundant) continue;
    const posW = Math.max(...d.tokens.map((k) => {
      const e = unknownWords.get(k);
      return e ? profileOf({ surface: e.surface, key: k, pos: e.pos, posDetail: '', base: '' }, lang).weight : 0.15;
    }));
    // 词段的缺口取「最不懂的那个组成词」——整句能不能懂由最弱的环节决定
    const gap = Math.max(...d.tokens.map((k) => gapFactor(k, 4)));
    const score = round2(freqScore(d.count) * posW * 0.85
      * gap * lengthBonus(d.tokens.length + 1));
    const { worstLevel: _worstLevel, ...rest } = d;
    const v = comprehension?.get(d.key);
    chunkList.push({
      ...rest, score,
      understands: v?.understands,
      vocabCoverage: v?.understands,
      effort: v?.effort,
      effortConfidence: v?.effortConfidence,
      jevSource: v?.source,
      reason: v
        ? `真实语境搭配 · 出现 ${d.count} 次 · 词汇覆盖 ${Math.round(v.understands * 100)}% · ${effortLabel(v.effort)}`
        : `真实语境搭配 · 出现 ${d.count} 次 · 含${readerLabel(d.readerLevel)}词`,
    });
  }

  /* ---- 选取：单词与词段混合，词段最多占一半（否则搭配会把单词全挤掉）---- */
  const pool = [...unknownWords.values(), ...chunkList].sort(byScore);
  const take = Math.min(max, Math.max(min, pool.length));
  const maxChunks = Math.max(1, Math.floor(take / 2));
  const picked: KeyWordEntry[] = [];
  const pickedSet = new Set<KeyWordEntry>();
  let chunksPicked = 0;
  for (const e of pool) {
    if (picked.length >= take) break;
    if (e.kind === 'chunk') {
      if (chunksPicked >= maxChunks) continue;
      chunksPicked += 1;
    }
    picked.push(e);
    pickedSet.add(e);
  }
  if (picked.length < take) {
    for (const e of pool) {
      if (picked.length >= take) break;
      if (pickedSet.has(e)) continue;
      picked.push(e);
      pickedSet.add(e);
    }
  }

  /* ---- 「要不要学」的决策：模型说已理解的条目移出缺口列表 ---- */
  // Jev 的价值正在这里——本地规则只能按 readerLevel 猜，模型能看出透明派生
  // （已知「食べる」⇒「食べた」不用学）。被移出的条目不丢，放到 alreadyUnderstood
  // 里让用户看见「这些我确实会」，而不是悄悄消失。
  const alreadyUnderstood: KeyWordEntry[] = [];
  const keyWords: KeyWordEntry[] = [];
  for (const e of picked) {
    if (comprehension && e.understands !== undefined && e.understands >= 0.9 && e.effort === 'skip') {
      alreadyUnderstood.push(e);
    } else {
      keyWords.push(e);
    }
  }

  /* ---- 覆盖率 ---- */
  const learnedKeys = new Set<string>();
  for (const e of picked) {
    for (const k of e.tokens) if (unknownKeys.has(k)) learnedKeys.add(k);
  }
  const coverageBefore = total ? Math.round((covered / total) * 100) : 0;
  const coverageAfter = total
    ? Math.min(100, Math.round(((covered + learnedKeys.size) / total) * 100))
    : 0;

  const stats: AnalysisStats = {
    tokenTotal: total,
    knownTokens: covered,
    unknownTokenCount: unknownKeys.size,
    unknownTokens,
    knownFromReader,
    knownFromCourse,
    ignoredTokens: ignored,
    functionTokens,
    fillerTokens,
    chunkCount: chunkList.length,
    tokenizer: readerTokenizeUsed() ? (isDE ? 'space' : 'mecab') : 'rule',
  };

  // 语法构式旁路（§14.2 零人工标注）：复用本次已切出的完整功能词流 streams，零二次分词、零 LLM 成本
  const grammarPatterns: GrammarPattern[] = extractGrammarPatterns(streams, lang);
  // 语速（有效字符数/秒）：由清洗后字幕时间戳免费计算，文章（无时间戳）为 null
  const speechCps = computeSpeechCps(cleaned);

  return {
    lang,
    sentenceCount: cleaned.length,
    tokenTotal: total,
    knownTokens: covered,
    unknownTokenCount: unknownKeys.size,
    coverageBefore,
    coverageAfter,
    keyWords,
    alreadyUnderstood,
    sentences: cleaned,
    stats,
    grammarPatterns,
    speechCps,
  };
}

/**
 * 候选池全量导出（不做 min/max 截断）。
 *
 * 为什么需要它：理解度判定必须覆盖**整个候选池**，不能只覆盖第一遍选出的 keyWords。
 * comprehension 会改变打分，第二遍选出的条目可能与第一遍不同——只判前 30 条的话，
 * 新入选的条目就没有概率，前端显示「懂 —」，模型等于白接一半。
 */
export function analyzeCandidates({
  sentences = [],
  lang = 'ja',
  known = new Set<string>(),
  knownIndex,
  readerLevels = new Map<string, number>(),
}: {
  sentences?: TranscriptSentenceInput[];
  lang?: string;
  known?: Set<string>;
  knownIndex?: KnownIndex;
  readerLevels?: Map<string, number>;
} = {}) {
  return analyzeVideo({
    sentences, lang, known, knownIndex, readerLevels, min: 1, max: Number.MAX_SAFE_INTEGER,
  });
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function byScore(a: KeyWordEntry, b: KeyWordEntry): number {
  return b.score - a.score || b.count - a.count || a.key.localeCompare(b.key);
}

/** 本次分析实际是否走了 reader 真实分词器（供 stats.tokenizer 与测试断言）。 */
export function readerTokenizeUsed(): boolean {
  return readerReady === true;
}

// 已知短语可能覆盖多个 token（如「こんにちは」本身是完整短语），做一次包含判断。
// 保留此导出以兼容旧调用方；新代码走 KnownIndex + buildSubstringIndex（O(1)），
// 不再逐 token 扫描整个已知集合。
export function coveredByKnownPhrase(key: string, known: Set<string>): boolean {
  if (known.has(key)) return true;
  if (key.length > MAX_PHRASE_KEY_LEN) return false;
  for (const phrase of known) {
    if (phrase.length > key.length && phrase.includes(key)) return true;
  }
  return false;
}

// 关键生词的稳定 ID（与 SRS review 条目 id 口径一致：`<lang>:<word>`）。
export function wordId(lang: string, key: string): string {
  return `${lang}:${key}`;
}
