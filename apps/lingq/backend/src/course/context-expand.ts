// 语境拓展：给一个词/词组批量生成 N 个**不同**的语境句，供跨情境重复使用。
//
// 为什么需要它：同一个词只在同一句里重复，学到的是「这句」而不是「这个词」。
// 跨情境可变性（contextual/encoding variability）的效应在习得文献里是稳定的——
// 换语境复习比同语境重复迁移更好。本模块是那件事的生成侧。
//
// 三个设计约束（都为了可控成本 + 可降级）：
//   1. 一次 LLM 调用生成全部 N 句，不逐句调；
//   2. 结果按 (词, 语种, N, 提示词版本) 落磁盘缓存——同一个词的语境终身复用，
//      LLM 只付一次钱；
//   3. 语境外溢到课程词表之外的词会被标出来（overreach），前端可以选择不用，
//      而不是默默把超纲内容推给初学者。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNTIME_DIR } from './paths';
import { chat } from '../services/llm-client';

const CACHE_VERSION = 'v1';

/** 单个语境句。 */
export interface ContextSentence {
  /** 句子原文（目标语）。 */
  text: string;
  /** 中文说明：这句在讲什么场景（便于前端展示与自检）。 */
  scene: string;
  /** 难度 1-3：1=已学词汇为主，3=明显超出当前词表。 */
  level: 1 | 2 | 3;
  /** 句子里除目标词外、可能超出用户已掌握词表的词。 */
  overreach: string[];
}

export interface ExpandContextsInput {
  lang: string;
  /** 目标词或词组。 */
  surface: string;
  /** 目标词的释义/场景提示（可选，能显著提高语境准确度）。 */
  hint?: string;
  /** 要生成几个语境，默认 3，上限 6。 */
  count?: number;
  /** 用户已掌握词（用于判定 overreach 与难度）。 */
  known?: Iterable<string>;
  noCache?: boolean;
}

export interface ExpandContextsResult {
  available: boolean;
  error: string | null;
  provider: string | null;
  model: string | null;
  sentences: ContextSentence[];
  cached: boolean;
}

const LANG_LABEL: Record<string, string> = { ja: '日语', de: '德语', zh: '粤语' };

function cacheDir(): string {
  const override = process.env.CONTEXT_CACHE_DIR?.trim();
  return override ? path.resolve(override) : path.join(RUNTIME_DIR, 'context-cache');
}

function cacheKey(input: ExpandContextsInput, count: number, knownHash: string): string {
  return crypto.createHash('sha1').update([
    CACHE_VERSION, input.lang, input.surface.toLowerCase(), count, knownHash, input.hint || '',
  ].join('|')).digest('hex');
}

function readCache(key: string): ContextSentence[] | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(cacheDir(), `${key}.json`), 'utf8'));
    if (raw?.version !== CACHE_VERSION || !Array.isArray(raw.sentences)) return null;
    return raw.sentences as ContextSentence[];
  } catch {
    return null;
  }
}

function writeCache(key: string, sentences: ContextSentence[]): void {
  try {
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ version: CACHE_VERSION, sentences }));
  } catch { /* 缓存写失败不影响返回 */ }
}

const PROMPT_VERSION = 'ctx-1';

function buildPrompt(input: ExpandContextsInput, count: number, knownList: string[]): string {
  const langLabel = LANG_LABEL[input.lang] || input.lang;
  return [
    `你是${langLabel}教材编写者。请为「${input.surface}」写 ${count} 个**互不相同**的短语境句。`,
    input.hint ? `这个词的意思是：${input.hint}。` : '',
    '要求：',
    '1. 每句 8-25 字，自然口语或日常书面语，不要翻译腔；',
    '2. 每句的场景必须不同（如：通勤 / 做饭 / 打电话 / 购物 / 天气 / 工作），禁止只是换几个词说同一件事；',
    '3. 目标词在每句里的形态可以不同（活用、时态、肯否），但必须是同一个词；',
    '4. 优先使用这些已学词：' + (knownList.slice(0, 120).join('、') || '（无）') + '；',
    '5. 不要使用明显超出初学者水平的词；实在需要用，就在 unknown_words 里列出来。',
    '',
    '只输出 JSON，不要任何解释、不要 Markdown 代码块。格式：',
    '{"sentences":[{"text":"...","scene":"...","level":1,"unknown_words":["..."]}]}',
    'level 取值 1（只用已学词）/ 2（有少量新词）/ 3（新词较多）。',
  ].filter(Boolean).join('\n');
}

/** 从模型输出里解析 JSON；容忍 ```json 围栏与前后废话。 */
function parseSentences(raw: string): ContextSentence[] {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = (parsed as { sentences?: unknown })?.sentences;
  if (!Array.isArray(list)) return [];
  const out: ContextSentence[] = [];
  for (const item of list) {
    const o = item as Record<string, unknown> | null;
    if (!o || typeof o.text !== 'string' || !o.text.trim()) continue;
    const lv = Number(o.level);
    out.push({
      text: o.text.trim(),
      scene: typeof o.scene === 'string' ? o.scene.trim() : '',
      level: lv === 3 ? 3 : lv === 2 ? 2 : 1,
      overreach: Array.isArray(o.unknown_words) ? o.unknown_words.map(String).filter(Boolean) : [],
    });
  }
  return out;
}

/**
 * 生成语境句。LLM 不可用（未配置任何 provider / 上游故障）时返回 available:false，
 * 由调用方决定是否只用原始字幕里的那一句——绝不静默返回空数组冒充成功。
 */
export async function expandContexts(
  input: ExpandContextsInput,
): Promise<ExpandContextsResult> {
  const count = Math.min(6, Math.max(1, Number(input.count) || 3));
  const knownList = [...new Set([...(input.known || [])].filter(Boolean))].sort();
  const knownHash = crypto.createHash('sha1').update(knownList.join('\u0001')).digest('hex').slice(0, 16);
  const key = cacheKey(input, count, knownHash);

  const fail = (error: string): ExpandContextsResult => ({
    available: false, error, provider: null, model: null, sentences: [], cached: false,
  });

  if (!input.noCache) {
    const hit = readCache(key);
    if (hit) {
      return {
        available: true, error: null, provider: 'cache', model: null,
        sentences: hit, cached: true,
      };
    }
  }

  let res;
  try {
    res = await chat({
      system: '你是语言教材编写者。只返回符合要求的 JSON。',
      user: buildPrompt(input, count, knownList),
      tier: 'flash',
      temperature: 0.7,
      maxTokens: 1200,
    });
  } catch (err) {
    return fail(String((err as Error)?.message || err));
  }

  const sentences = parseSentences(res.content).slice(0, count);
  if (!sentences.length) {
    return fail('模型未返回有效的语境句');
  }
  if (!input.noCache) writeCache(key, sentences);
  return {
    available: true,
    error: null,
    provider: res.provider,
    model: res.model,
    sentences,
    cached: false,
  };
}

/** 缓存键版本号，供测试与排查确认提示词迭代后旧缓存会自然失效。 */
export const CONTEXT_PROMPT_VERSION = PROMPT_VERSION;
