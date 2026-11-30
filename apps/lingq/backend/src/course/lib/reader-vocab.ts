// reader 侧词库与分词器的桥接层——理解度缺口分析的地基。
//
// 为什么按绝对路径 require reader 的 dist 产物，而不是 import：
// course 应用在生产里由 shell 以 createRequire(shell/server.mjs) 挂载，模块解析根
// 落在 shell/ —— 那个目录只有 express，既没有 kuromoji 也没有 better-sqlite3
// （网关自身刻意保持零第三方依赖）。按绝对路径 require apps/lingq/backend/dist/*，
// 解析根就变成 apps/lingq/backend/dist/，上溯即可命中 apps/lingq/node_modules。
// 这与 shell/lib/lingq-bridge.mjs 已有的做法是同一条路，不是新发明的耦合。
//
// 降级契约：reader dist 未构建 / 词典加载失败 / 库文件不可读时，本模块一律退化为
// 「不可用」而不是抛错——调用方回落到 analyze.ts 内置的确定性规则分词与纯 course
// 已掌握词，功能降级但不让 /api/library/plan 整体失败。
import path from 'node:path';
import * as sharedNs from '@langrock/shared';
import { courseOwner } from './account-context';
import { REPO_ROOT } from '../paths';

// @langrock/shared 的手写 index.d.ts 只声明了扁平导出，而运行时真实形态是命名空间
// （packages/shared/index.js: module.exports = { languages, srs, contract, … }）。
// 这里按运行时形态取 languages 命名空间，与 src/shared/difficulty.ts 取 curriculum
// 命名空间是同一套做法；不从 ../types 引 flat 导出——那些在运行时其实是 undefined。
const languagesNs = sharedNs as unknown as {
  languages: { toTargetLanguage(code: string): string | null };
};

/** course 语种码 → reader 语种（TargetLanguage）；无匹配返回 null。 */
function toTarget(code: unknown): string | null {
  return languagesNs.languages.toTargetLanguage(String(code || ''));
}

/** reader 后端构建产物目录（与 src 同深，开发与构建后行为一致）。 */
const READER_DIST = path.join(REPO_ROOT, 'apps', 'lingq', 'backend', 'dist');

/** reader dist 下的模块按绝对路径 require；单参数形式，路径在调用处拼好。 */
function requireDist(...segments: string[]): any {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require(path.join(READER_DIST, ...segments));
}

export interface ReaderVocab {
  /** surface（小写）→ reader 词级 1|2|3|4|5。 */
  levels: Map<string, number>;
  /** reader 是否可用（dist + 词典 + 库）。 */
  available: boolean;
  /** 不可用原因（可用时为 null）。 */
  error: string | null;
}

type Tokenizer = { tokenize(text: string): Array<{ text: string; partOfSpeech?: string; baseForm?: string }> };

type Database = {
  getDatabase(): { prepare(sql: string): { all(...args: unknown[]): Array<{ text: string; level: number }> } };
};

let mecabTokenizer: Tokenizer | null = null;
let spaceTokenizer: Tokenizer | null = null;
let database: Database | null = null;
let loadError: Error | null = null;
let initPromise: Promise<void> | null = null;

/**
 * 注意：tokenizer-service.js 导出的是 TokenizerService **类**，不是实例
 * （直接 require 它再调 .getTokenizer() 会拿到 undefined）。因此这里按需 require
 * 两个具体分词器模块并自行 new——MeCabTokenizer.tokenize() 读的是类上的静态
 * kuromojiTokenizer，与 shell/lib/lingq-bridge.mjs 走模块级 initializeTokenizers()
 * 初始化的是同一个单例，两边不会各建一套词典。
 */
function loadReaderDist(): void {
  if ((mecabTokenizer && spaceTokenizer && database) || loadError) return;
  try {
    const mecabMod = requireDist('tokenizers', 'mecab-tokenizer.js');
    const spaceMod = requireDist('tokenizers', 'space-tokenizer.js');
    database = requireDist('db', 'database.js');
    mecabTokenizer = new mecabMod.MeCabTokenizer();
    spaceTokenizer = new spaceMod.SpaceTokenizer();
  } catch (err) {
    loadError = err as Error;
  }
}

/** 加载 reader dist 并初始化 Kuromoji 词典（幂等；失败时 reset 以便下次重试）。 */
export function ensureReaderReady(): Promise<void> {
  loadReaderDist();
  if (loadError) return Promise.reject(loadError);
  if (!initPromise) {
    initPromise = (async () => {
      await requireDist('tokenizers', 'mecab-tokenizer.js').MeCabTokenizer.initialize();
    })().catch((err: Error) => { initPromise = null; throw err; });
  }
  return initPromise;
}

export function readerAvailable(): boolean {
  loadReaderDist();
  return !loadError;
}

export function readerLoadError(): string | null {
  loadReaderDist();
  return loadError ? String(loadError.message || loadError) : null;
}

/** 真实分词器是否已就绪（Kuromoji 词典已加载）。 */
export function tokenizerReady(): boolean {
  loadReaderDist();
  if (loadError) return false;
  try {
    return !!requireDist('tokenizers', 'mecab-tokenizer.js').MeCabTokenizer?.isInitialized?.();
  } catch {
    return false;
  }
}

export interface ReaderToken {
  surface: string;
  key: string;
  pos: string;
  posDetail: string;
  baseForm: string;
}

/**
 * 用 reader 的真实分词器切词。日语走 MeCab（kuromoji，含词性与词典形），
 * 德语/粤语走 SpaceTokenizer。未就绪时抛错，由调用方回落规则分词。
 */
export function tokenizeWithReader(text: unknown, lang: string): ReaderToken[] {
  loadReaderDist();
  if (loadError || !mecabTokenizer || !spaceTokenizer) {
    throw loadError || new Error('reader dist 不可用');
  }
  const target = toTarget(lang);
  if (!target) throw new Error(`不支持的语种：${lang}`);
  const raw = String(text || '');
  if (!raw.trim()) return [];
  const tok = target === 'japanese' ? mecabTokenizer : spaceTokenizer;
  return tok.tokenize(raw).map((t) => ({
    surface: t.text,
    key: (t.baseForm && t.baseForm !== '*' ? t.baseForm : t.text).toLowerCase(),
    pos: String(t.partOfSpeech || '').split(',')[0] || '',
    posDetail: String(t.partOfSpeech || ''),
    baseForm: t.baseForm || '',
  }));
}

/**
 * 读取 reader 词库（SQLite words 表）：surface → 词级。
 *
 * 词级语义（types/index.ts）：1=new 未学会，2=learning 学习中，3=near mastery 接近掌握，
 * 4=known 已掌握，5=ignored 已忽略。只使用正在学习的账号记录。
 *
 * 只读、零写入：不建表不迁移，库不存在或表缺失时返回空 Map（分析降级为纯 course 口径）。
 */
export function readerWordLevels(lang: string): Map<string, number> {
  loadReaderDist();
  const out = new Map<string, number>();
  const target = toTarget(lang);
  const userId = courseOwner();
  if (loadError || !database || !target || !userId) return out;
  try {
    // database 是 dist/db/database.js 模块，要先 getDatabase() 拿连接实例。
    // 与 shell 挂载的 reader 应用共用同一个模块单例 → 同一个连接，不会双开库文件。
    const rows = database.getDatabase().prepare(
      'SELECT text, MAX(level) AS level FROM words WHERE language = ? AND user_id = ? GROUP BY text',
    ).all(target, userId) as Array<{ text: string; level: number }>;
    for (const row of rows) {
      const key = String(row.text || '').toLowerCase();
      if (key) out.set(key, Number(row.level) || 0);
    }
  } catch (err) {
    // 库未建 / 表不存在：静默降级（与 shell/lib/lingq-bridge.mjs 的容错口径一致）。
    // 注意别在这里吞掉 TypeError——那会让「已掌握词汇没被算进来」以静默方式发生。
    if (!(err instanceof TypeError)) throw err;
  }
  return out;
}

/** 一次性取到「词级 + 可用性」，供 /api/library/plan 回传诊断信息。 */
export function loadReaderVocab(lang: string): ReaderVocab {
  return {
    levels: readerWordLevels(lang),
    available: readerAvailable(),
    error: readerLoadError(),
  };
}
