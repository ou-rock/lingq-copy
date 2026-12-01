// 理解度判定服务：用 Jev（TypeSafe System One）判断「用户能否理解这个词/词组」，
// 并给出「该花多大精力」的档位。
//
// 设计要点（都有实测依据）：
//   1. 批量：一次 /v1/systemone 调用问完所有条目。Jev 的 questions 是字典、共享同一份
//      state，所以「已掌握词库」只传一次。实测：250 词库 + 30 个问题 = 3423 in / 534 out，
//      约 180-630ms。逐条问会把词库成本乘以条目数，直接贵一个量级。
//   2. 词库截断：词库可能很大（用户原话「可能很大」）。默认最多传 600 个已掌握词，
//      超出时取最近更新的并标记 knownTruncated——漏掉的已掌握词会让概率偏低，
//      也就是「宁可多学不要漏学」，方向安全。
//   3. 不让模型做分词：content_words 由本地 MeCab 切好再给，Jev 只做组合判断
//      （透明派生、部分已知是否仍可理解），这正是 System One 的强项。
//   4. 降级：key 缺失 / 上游故障时回落到本地启发式，并在响应里如实标注 source。
//      连续失败会进入 60s 冷却，避免每次 /api/library/plan 都白等一次超时。
//   5. 磁盘缓存：同一词库 + 同一词组 + 同一问题版本的判定结果落盘复用，不重复计费。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { RUNTIME_DIR } from './paths';
import { chat } from '../services/llm-client';
import { localChatSelected, LOCAL_CHAT_LABEL } from '../ai/local-chat';
import { judge, keyPresent, type JudgeResult, type QuestionSet, type ScoreAnswer, type ChoiceAnswer } from './typesafe';
import type { GrammarPattern } from './lib/grammar-patterns';

/** 学习精力档位（Choice 的 criteria 键，顺序即推荐强度）。 */
export type EffortTier = 'skip' | 'light' | 'normal' | 'intensive';

export const EFFORT_TIERS: EffortTier[] = ['skip', 'light', 'normal', 'intensive'];

/** Choice 选项的描述——criteria 决定模型对每个档位的理解，必须写具体。 */
const EFFORT_CRITERIA: Record<EffortTier, string> = {
  skip: 'Already understood; studying it would waste time',
  light: 'Mostly understood; a quick glance suffices',
  normal: 'Partly understood; worth one focused pass',
  intensive: 'Largely unknown; needs deliberate study',
};

export interface ComprehensionItem {
  key: string;
  surface: string;
  kind: 'word' | 'chunk';
  /** 组成内容词（word 为 [key]；chunk 为其所含内容词）。 */
  tokens: string[];
  /** 本地算出的 reader 词级，作为先验与降级依据。 */
  readerLevel: number;
  /** 释义/场景提示（可选，能显著提高判定精度）。 */
  hint?: string;
}

export interface ComprehensionVerdict {
  /** P(词汇覆盖/透明派生熟悉度)，0-1（向后兼容旧字段名）。 */
  understands: number;
  /** 诚实口径别名：词/词段级词汇覆盖熟悉度，0-1（与 understands 等值）。 */
  vocabCoverage: number;
  effort: EffortTier;
  effortConfidence: number;
  effortProbabilities: Record<string, number>;
  /** 判定来源：jev=System One 决策模型；stepfun=兜底 LLM；cache=缓存；heuristic=本地规则。 */
  source: JudgeSource;
  model?: string;
  /** 该条目的输入 token 用量（仅jev/cache 有）。 */
  usage?: { input_tokens?: number; output_tokens?: number };
}

export interface JudgeComprehensionInput {
  lang: string;
  /** 已掌握词匹配键。 */
  known: Iterable<string>;
  items: ComprehensionItem[];
  /**
   * 传给模型的已掌握词**预算**（默认 600）。词库可以无限涨，但单次调用的
   * input token 不能跟着涨（实测约 10.5 token/词）——超预算时按「与待判词组的
   * 相关性」优先选取，其余用固定步长抽样补足。
   */
  knownLimit?: number;
  /** 最多判定多少个条目，默认 40。超出部分走启发式——items 已按分数降序，
   *  被砍掉的本来就是排名靠后、进不了 keyWords 的候选。 */
  itemLimit?: number;
  /** 跳过缓存强制重判（测试用）。 */
  noCache?: boolean;
}

export interface JudgeComprehensionResult {
  available: boolean;
  error: string | null;
  verdicts: Record<string, ComprehensionVerdict>;
  knownTruncated: boolean;
  knownSent: number;
  /** 其中因与待判词组相关而被优先选中的个数（其余是水平抽样）。 */
  knownRelevant: number;
  usage?: { input_tokens?: number; output_tokens?: number };
  model?: string;
}

/* ---------------- 缓存 ---------------- */

const CACHE_VERSION = 'v4';

/**
 * Only attach learner_status when the user has explicitly rated familiarity
 * (level >= 2). Level 0/1 simply means "not yet tracked on this platform" —
 * NOT "marked unknown" — so omitting it prevents Jev from penalizing basic
 * words (e.g. に, 大学) that the learner already knows.
 */
const EXPLICIT_STATUS_LABELS: Record<number, string> = {
  2: 'learning (partially familiar)',
  3: 'near mastery (almost mastered, usually understood)',
  4: 'known (mastered)',
  5: 'ignored (already known)',
};

function cacheDir(): string {
  const override = process.env.JEV_CACHE_DIR?.trim();
  return override ? path.resolve(override) : path.join(RUNTIME_DIR, 'jev-cache');
}

function cacheKey(lang: string, knownHash: string, item: ComprehensionItem): string {
  const raw = [
    CACHE_VERSION, lang, knownHash, item.key, item.surface, item.kind,
    item.tokens.join('+'), item.readerLevel, item.hint || '',
  ].join('|');
  return crypto.createHash('sha1').update(raw).digest('hex');
}

function readCache(key: string): ComprehensionVerdict | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(cacheDir(), `${key}.json`), 'utf8'));
    if (raw?.version !== CACHE_VERSION) return null;
    const v = raw.verdict as ComprehensionVerdict | undefined;
    if (!v || typeof v.understands !== 'number') return null;
    return { ...v, vocabCoverage: v.vocabCoverage ?? v.understands, source: 'cache' };
  } catch {
    return null;
  }
}

function writeCache(key: string, verdict: ComprehensionVerdict): void {
  try {
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ version: CACHE_VERSION, verdict }));
  } catch { /* 缓存写失败不影响判定 */ }
}

/* ---------------- 基础闭合：词汇学习是偏序，不是字面集合 ---------------- */

/**
 * N5+N4 的 250 个基础汉字（来自 AnchorI/jlpt-kanji-dictionary 的 jlpt 分级字段）。
 * 只由这些汉字构成的词算「基础词」。
 */
const FOUNDATION_KANJI = '人一日大年出本中子見国上分生行二間時気十女三前入小後長下学月何来話山高今書五名金男外四先川東聞語九食八水天木六万白七円電父北車母半百土西読千校右南左友火毎雨休午言手自者事思会家的方地目場代私立物田体動社知理同心発作新世度明力意用主通文屋業持道身不口多野考開教近以問正真味界無少海切重集員公画死安親強使朝題仕京足品着別音元特風夜空有起運料楽色帰歩悪広店町住売待古始終計院送族映買病早質台室可建転医止字工急図黒花英走青答紙歌注赤春館旅験写去研飲肉服銀茶究洋兄秋堂週習試夏弟鳥犬夕魚借飯駅昼冬姉曜漢牛妹貸勉';

const FOUNDATION_SET = new Set([...FOUNDATION_KANJI]);

/** 词是否只用基础汉字构成（即「基础词」）。 */
function isFoundationalWord(word: string): boolean {
  const ks = String(word || '').match(/[\u4e00-\u9fff\u3400-\u4dbf]/g);
  if (!ks || !ks.length) return false;
  return ks.every((k) => FOUNDATION_SET.has(k));
}

/**
 * 判断学习者的基础层是否「必然已覆盖」。
 *
 * 依据（用户指出、也符合习得规律）：词汇学习是偏序——掌握高级词几乎必然
 * 蕴含掌握低级词，反向概率极低。所以当词库里出现足够多的非基础词时，
 * 基础词即便没列进去，也应视为已掌握；否则模型会只因「飲む 不在列表里」
 * 就判定不理解，而真实原因是数据不全，不是学习者有缺口。
 *
 * 阈值 50：低于它说明样本太少，不足以做闭合推断（保守）。
 */
export function foundationSolid(known: string[]): boolean {
  let advanced = 0;
  for (const w of known) {
    if (!isFoundationalWord(w)) advanced++;
    if (advanced >= 50) return true;
  }
  return false;
}

/* ---------------- 词库预算：相关性优先 + 固定步长抽样 ---------------- */

/**
 * 从已掌握词库里选出「最值得传给模型的 knownLimit 个词」。
 *
 * 为什么不能全传：词库会无限增长（用户持续学习），而 input token 线性增长
 * （实测约 10.5 token/词）。1 万词的词库 = 10 万 token/次，成本和上下文都受不了。
 *
 * 为什么不能随便截断：判定「食べました」是否可理解，关键看词库里有没有「食べる」。
 * 按字母序取尾部会把相关词全砍掉，概率就失真了。
 *
 * 策略：
 *   1. 从待判词组的内容词提取所有 2 字语素，收集词库里含这些语素的词（相关词）
 *   2. 剩余额度用固定步长抽样补足——给模型一个稳定的「学习者整体水平」参照，
 *      同时保证同一份词库 + 同一批词组选出同一批词（缓存键稳定）
 */
function selectKnownWords(
  knownSorted: string[],
  items: ComprehensionItem[],
  limit: number,
): { words: string[]; relevant: number; truncated: boolean } {
  if (knownSorted.length <= limit) {
    return { words: knownSorted, relevant: knownSorted.length, truncated: false };
  }

  // 1) 相关性：词组内容词的 2 字语素
  const morphemes = new Set<string>();
  for (const item of items) {
    for (const w of [item.surface, ...item.tokens]) {
      const s = String(w || '').toLowerCase();
      for (let i = 0; i + 2 <= s.length; i++) morphemes.add(s.slice(i, i + 2));
    }
  }

  const relevant: string[] = [];
  const relevantSet = new Set<string>();
  if (morphemes.size) {
    for (const w of knownSorted) {
      if (relevant.length >= limit) break;
      for (const m of morphemes) {
        if (w.includes(m)) { relevant.push(w); relevantSet.add(w); break; }
      }
    }
  }

  // 2) 固定步长抽样补足（步长由总数与缺口决定，同输入必得同输出）
  const rest = knownSorted.filter((w) => !relevantSet.has(w));
  const need = limit - relevant.length;
  const sampled: string[] = [];
  if (need > 0 && rest.length > 0) {
    const stride = Math.max(1, Math.floor(rest.length / need));
    for (let i = 0; i < rest.length && sampled.length < need; i += stride) sampled.push(rest[i]);
  }

  const words = [...relevant, ...sampled].sort();
  return { words, relevant: relevant.length, truncated: true };
}

/* ---------------- StepFun 兜底判定（Jev 不可用时） ---------------- */

/** 判定来源，前端据此展示可信度。 */
type ChatSource = 'local-chat' | 'stepfun' | 'llm';
export type JudgeSource = 'jev' | ChatSource | 'cache' | 'heuristic';

function chatSource(provider: string): ChatSource {
  if (provider === LOCAL_CHAT_LABEL) return 'local-chat';
  return provider === 'StepFun' ? 'stepfun' : 'llm';
}

function buildJudgePrompt(lang: string, known: string[], items: ComprehensionItem[]): string {
  const langName = lang === 'de' ? 'German' : lang === 'ja' ? 'Japanese' : lang;
  return [
    `You are assessing whether a ${langName} learner can understand each phrase, given the words they already know.`,
    '',
    'Learner already knows these words:',
    known.slice(0, 600).join(', ') || '(none)',
    '',
    'IMPORTANT: the word list above is EVERY word the learner has already mastered,',
    'accumulated over time. It is a superset (simple + intermediate + advanced),',
    'so a longer list means a more capable learner — never a narrower topic.',
    'Words have no inherent rank; what matters is whether the information-bearing',
    'bearing parts are covered. Function words (particles, auxiliaries, fillers) carry',
    'little information and must not decide the answer.',
    '',
    'Vocabulary learning is a partial order: a learner who has acquired advanced words has',
    'almost certainly acquired the basic ones too (the reverse is very unlikely). If the list',
    'shows advanced vocabulary, do not penalise a phrase merely because a basic word is absent.',
    '',
    'For each phrase decide:',
    '  understands = probability (0.00-1.00) that the learner understands it. Count transparent',
    '               inflected or derived forms of known words as known (knowing 食べる covers 食べました).',
    '  effort     = how much study it deserves: skip / light / normal / intensive.',
    '',
    'Phrases to judge:',
    ...items.map((i) => {
      const explicitStatus = EXPLICIT_STATUS_LABELS[i.readerLevel];
      return `  - ${i.surface}${i.kind === 'chunk' ? ' (multi-word expression)' : ''}${explicitStatus ? ` [learner status: ${explicitStatus}]` : ''}${i.hint ? ` — ${i.hint}` : ''}`;
    }),
    '',
    'Reply with ONLY a JSON object, no explanation, no markdown fence:',
    '{"<phrase>":{"understands":0.0,"effort":"normal"}, ...}',
  ].join('\n');
}

/** 解析 LLM 返回的 JSON；容忍代码围栏与前后废话。 */
function parseJudgeOutput(raw: string): Record<string, { understands: number; effort: EffortTier }> {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return {};
  let parsed: unknown;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return {}; }
  const out: Record<string, { understands: number; effort: EffortTier }> = {};
  for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
    const o = v as Record<string, unknown> | null;
    if (!o || typeof o !== 'object') continue;
    const u = Number(o.understands);
    if (!Number.isFinite(u)) continue;
    const e = String(o.effort || '');
    out[k] = {
      understands: Math.min(1, Math.max(0, u)),
      effort: EFFORT_TIERS.includes(e as EffortTier) ? (e as EffortTier) : effortFromProbability(u),
    };
  }
  return out;
}

/**
 * 用 StepFun LLM 兜底判定，一次调用判完所有条目。
 * 返回 null 表示 LLM 也不可用（未配置 provider 或上游故障），由调用方回落启发式。
 */
async function judgeWithChat(
  lang: string,
  known: string[],
  items: ComprehensionItem[],
): Promise<{ verdicts: Record<string, { understands: number; effort: EffortTier }>; model: string; source: ChatSource } | null> {
  if (!items.length) return null;
  try {
    const res = await chat({
      system: 'You are a calibrated vocabulary familiarity judge. Reply with strict JSON only.',
      user: buildJudgePrompt(lang, known, items),
      tier: 'flash',
      temperature: 0,
      maxTokens: 200 + items.length * 40,
      label: 'ComprehensionFallback',
    });
    const parsed = parseJudgeOutput(res.content);
    if (!Object.keys(parsed).length) return null;
    return { verdicts: parsed, model: `${res.provider}/${res.model}`, source: chatSource(res.provider) };
  } catch {
    return null;
  }
}

/* ---------------- 降级（启发式） ---------------- */

// reader 词级 → 理解概率。与 analyze.ts 的 READER_LEVEL_PENALTY 是同一条曲线，
// 这里取「概率」而不是「惩罚」，方向相反、口径一致。
const HEURISTIC_UNDERSTANDS: Record<number, number> = {
  0: 0.15, // 词库中未见过
  1: 0.25, // 见过但未学会
  2: 0.45, // 学习中
  3: 0.70, // 接近掌握
  4: 0.97, // 已掌握
  5: 1.0,  // 主动忽略
};

export function effortFromProbability(p: number): EffortTier {
  if (p >= 0.9) return 'skip';
  if (p >= 0.65) return 'light';
  if (p >= 0.35) return 'normal';
  return 'intensive';
}

function heuristicVerdict(item: ComprehensionItem): ComprehensionVerdict {
  const understands = HEURISTIC_UNDERSTANDS[item.readerLevel] ?? 0.15;
  return {
    understands,
    vocabCoverage: understands,
    effort: effortFromProbability(understands),
    effortConfidence: 0,
    effortProbabilities: {},
    source: 'heuristic',
  };
}

/* ---------------- 主入口 ---------------- */

// 连续失败后的冷却窗口：避免 key 失效时每次 /api/library/plan 都白等一次超时。
let cooldownUntil = 0;

export function inCooldown(now = Date.now()): boolean {
  return now < cooldownUntil;
}

/** 距冷却结束的毫秒数（未冷却返回 0）。 */
export function cooldownRemainingMs(now = Date.now()): number {
  return Math.max(0, cooldownUntil - now);
}

// Jev 恢复通知：用回调注册而非直接 import 队列模块，避免循环依赖。
// 触发时机：冷却到期，或失败后的首次成功调用。
const recoveryListeners = new Set<() => void>();
let jevDegraded = false;
let recoveryTimer: NodeJS.Timeout | null = null;

export function onJevRecovered(listener: () => void): () => void {
  recoveryListeners.add(listener);
  return () => recoveryListeners.delete(listener);
}

function notifyJevRecovered(): void {
  for (const listener of [...recoveryListeners]) {
    try { listener(); } catch { /* 恢复通知不得影响主流程 */ }
  }
}

function enterCooldown(now = Date.now(), ms = 60_000): void {
  cooldownUntil = Math.max(cooldownUntil, now + ms);
  jevDegraded = true;
  if (process.env.VITEST) return;
  if (recoveryTimer) clearTimeout(recoveryTimer);
  // 冷却到期时只踢一次队列；若服务仍不可用，worker 会再次进入冷却，不会连续轰炸。
  recoveryTimer = setTimeout(() => {
    recoveryTimer = null;
    notifyJevRecovered();
  }, Math.max(0, cooldownUntil - Date.now()) + 50);
  if (typeof recoveryTimer.unref === 'function') recoveryTimer.unref();
}

function markJevSuccess(): void {
  if (!jevDegraded) return;
  jevDegraded = false;
  notifyJevRecovered();
}

/** 测试用：清空冷却。 */
export function resetCooldown(): void {
  cooldownUntil = 0;
  jevDegraded = false;
  if (recoveryTimer) {
    clearTimeout(recoveryTimer);
    recoveryTimer = null;
  }
}

function assignQuestionIds<T extends { key: string }>(items: T[]): Array<{ item: T; qid: string }> {
  const used = new Set<string>();
  return items.map((item, idx) => {
    let qid = item.key;
    if (!qid || qid.startsWith('effort:') || used.has(qid)) {
      const base = qid || 'item';
      let suffix = idx;
      qid = `${base}#${suffix}`;
      while (used.has(qid) || used.has(`effort:${qid}`)) {
        suffix++;
        qid = `${base}#${suffix}`;
      }
    }
    used.add(qid);
    used.add(`effort:${qid}`);
    return { item, qid };
  });
}

export async function judgeComprehension(
  input: JudgeComprehensionInput,
): Promise<JudgeComprehensionResult> {
  const { lang } = input;
  // items 由调用方按分数降序给出；只判前 itemLimit 个，其余直接走启发式
  const itemLimit = Math.max(1, Number(input.itemLimit) || 40);
  const all = input.items.slice(0, itemLimit);
  const overflow = input.items.slice(itemLimit);
  // 词库排序稳定：同一份词库必须产生同一批入选词，缓存键才稳定、才命中得了
  const knownAll = [...new Set([...input.known].filter(Boolean))].sort();
  const knownLimit = Math.max(20, Number(input.knownLimit) || 600);
  // 词库可以无限涨，但单次调用的 input token 必须有上限。超预算时：
  //   1) 先取与待判词组共享语素的词（食べる ↔ 食べました / 食事）——最可能影响判定
  //   2) 剩余额度按固定步长抽样补足，给模型一个稳定的「学习者水平」参照
  const picked = selectKnownWords(knownAll, all, knownLimit);
  const knownForModel = picked.words;
  const knownHash = crypto.createHash('sha1').update(knownForModel.join('\u0001')).digest('hex').slice(0, 16);

  const out: JudgeComprehensionResult = {
    available: false,
    error: null,
    verdicts: {},
    knownTruncated: picked.truncated,
    knownSent: knownForModel.length,
    knownRelevant: picked.relevant,
  };
  if (!all.length) {
    for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);
    return out;
  }

  // 1) 先查缓存
  const pending: ComprehensionItem[] = [];
  for (const item of all) {
    if (input.noCache) { pending.push(item); continue; }
    const hit = readCache(cacheKey(lang, knownHash, item));
    if (hit) out.verdicts[item.key] = hit;
    else pending.push(item);
  }

  // 2) key 缺失 / 冷却中 → 全部走启发式
  const local = localChatSelected();
  if (!local && !keyPresent()) {
    out.error = 'TypeSafe API Key 未配置';
    for (const item of pending) out.verdicts[item.key] = heuristicVerdict(item);
    for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);
    return out;
  }
  if (!local && inCooldown()) {
    out.error = 'TypeSafe 冷却中（上次调用失败）';
    for (const item of pending) out.verdicts[item.key] = heuristicVerdict(item);
    for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);
    return out;
  }
  if (!pending.length) {
    out.available = true;
    return out;
  }

  // 3) 批量问 Jev：一次调用，词库只传一次
  const pendingWithQid = assignQuestionIds(pending);
  const questions: QuestionSet = {};
  for (const { item, qid } of pendingWithQid) {
    const hasExplicitStatus = Boolean(EXPLICIT_STATUS_LABELS[item.readerLevel]);
    questions[qid] = {
      type: 'noul',
      // 词库是**累积并集**：L3 学习者的词库 = 简单词 ∪ 中级词 ∪ 高级词。
      // 不写清楚，模型会拿「词库里最高级的词」当学习者的水平，从而低估基础词组。
      //
      // 判据是**信息覆盖**而不是词汇贵贱：语言传递信息，一个词组能否被理解，
      // 取决于它的信息承载部分是否落在已掌握词表里。功能词（助词/助动词/语气词）
      // 承载信息少，不该左右判定。
      instructions: `Can this learner understand "${item.surface}"? The list below is every word this learner has mastered, accumulated over time (a superset: simple + intermediate + advanced).`,
      criteria: {
        true: hasExplicitStatus
          ? 'The information-bearing words of the phrase are in the mastered list, or are transparent inflected/derived forms of them, or are basic words that a learner at this level has certainly already acquired, or learner_status indicates the learner is already familiar with it (near mastery > learning). Function words (particles, auxiliaries, fillers) carry little information and should not decide the answer.'
          : 'The information-bearing words of the phrase are in the mastered list, or are transparent inflected/derived forms of them, or are basic words that a learner at this level has certainly already acquired. Function words (particles, auxiliaries, fillers) carry little information and should not decide the answer.',
        false: 'An information-bearing content word of the phrase is beyond what this learner has acquired',
      },
    };
  }
  // 精力档位对所有条目共用一套 Choice——放同一个请求里，几乎不增成本
  for (const { item, qid } of pendingWithQid) {
    questions[`effort:${qid}`] = {
      type: 'choice',
      instructions: `How much study effort does "${item.surface}" deserve for this learner?`,
      criteria: EFFORT_CRITERIA,
    };
  }

  const state = {
    language: lang,
    learner_known_words: knownForModel,
    learner_known_words_truncated: picked.truncated,
    // 基础层闭合：词库已覆盖高级词 ⇒ 基础词必然也已掌握（词汇学习是偏序）
    foundation_covered: foundationSolid(knownForModel),
    // phrases 用字典、键与问题 ID 完全一致：模型不必靠文字描述猜对应关系。
    // 数组 + note 的做法在条目多于五六个时就会错配。
    phrases: Object.fromEntries(pendingWithQid.map(({ item: i, qid }) => {
      const explicitStatus = EXPLICIT_STATUS_LABELS[i.readerLevel];
      return [qid, {
        surface: i.surface,
        kind: i.kind,
        content_words: i.tokens,
        ...(explicitStatus ? { learner_status: explicitStatus } : {}),
        meaning_hint: i.hint || '',
      }];
    })),
  };

  // Jev 不可用（最常见：区域封锁 451）→ 用 StepFun LLM 兜底，别直接掉到启发式
  let jevError: string | null = null;
  let result: JudgeResult | null = null;
  if (!local) {
    try {
      result = await judge(state, questions);
      markJevSuccess();
    } catch (err) {
      jevError = String((err as Error)?.message || err);
      enterCooldown();
    }
  }

  if (!result) {
    const sf = await judgeWithChat(lang, knownForModel, pending);
    if (sf) {
      out.available = true;
      out.model = sf.model;
      out.error = jevError; // 保留 Jev 失败原因，供前端如实展示
      for (const item of pending) {
        const v = sf.verdicts[item.surface];
        out.verdicts[item.key] = v
          ? { understands: v.understands, vocabCoverage: v.understands, effort: v.effort, effortConfidence: 0, effortProbabilities: {}, source: sf.source, model: sf.model }
          : heuristicVerdict(item);
        if (v && !input.noCache) writeCache(cacheKey(lang, knownHash, item), out.verdicts[item.key]);
      }
      for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);
      return out;
    }
    out.error = jevError || '聊天模型暂不可用';
    for (const item of pending) out.verdicts[item.key] = heuristicVerdict(item);
    for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);
    return out;
  }

  out.available = true;
  out.model = result.model;
  out.usage = result.usage;

  for (const { item, qid } of pendingWithQid) {
    const a = result.answers[qid];
    const e = result.answers[`effort:${qid}`];
    const understands = a && a.type === 'noul' ? a.noul : NaN;
    if (!Number.isFinite(understands)) {
      out.verdicts[item.key] = heuristicVerdict(item);
      continue;
    }
    const verdict: ComprehensionVerdict = {
      understands,
      vocabCoverage: understands,
      effort: e && e.type === 'choice' && e.choice
        ? (EFFORT_TIERS.includes(e.choice as EffortTier) ? (e.choice as EffortTier) : effortFromProbability(understands))
        : effortFromProbability(understands),
      effortConfidence: e && e.type === 'choice' ? e.confidence : 0,
      effortProbabilities: e && e.type === 'choice' ? e.probabilities : {},
      source: 'jev',
      model: result.model,
    };
    out.verdicts[item.key] = verdict;
    if (!input.noCache) writeCache(cacheKey(lang, knownHash, item), verdict);
  }

  // 超出 itemLimit 的候选：本地启发式，不进模型、不计费
  for (const item of overflow) out.verdicts[item.key] = heuristicVerdict(item);

  return out;
}

/* ============================================================================
 * 文本需求侧（Learner-Independent TextDemandProfile，设计文档 §14.2）
 *
 * 刚性原则：绝不接收用户词库！跨用户共享、按 <lang>-<id>.json 永久缓存。
 * 这样同一段文本对任何学习者的 β_g / β_d / β_w 先验严格恒定，彻底终结 §13.2 B 组的
 * 词库规模污染问题。
 * ============================================================================ */

export type TextDomain = 'daily' | 'news_econ' | 'tech' | 'culture' | 'academic';
export const TEXT_DOMAINS: TextDomain[] = ['daily', 'news_econ', 'tech', 'culture', 'academic'];

export interface TextDemandProfile {
  version: string;
  lang: 'ja' | 'de';
  /** 从 MeCab/Space 功能词流自动匹配出的语法构式（零 LLM 成本）。 */
  grammarPatterns: GrammarPattern[];
  /** 语法复杂度需求 0..1（来自不传词库的 Jev score 先验 + 句法统计）。 */
  syntaxDemand: number;
  /** 篇章连贯需求 0..1（指代省略/语体/逻辑跨度，不传词库的 Jev score 先验）。 */
  discourseDemand: number;
  /** 视频专属：实际语速（有效字符数 / 秒），由字幕时间戳免费算出；文章为 null。 */
  speechCps: number | null;
  /** 题材/领域标签与背景前提密度 0..1。 */
  domains: string[];
  domainDemand: number;
  /** 3 行中文领域背景导读（domain 主瓶颈分流时展示）。 */
  domainBrief: string[];
  source: 'jev' | ChatSource | 'heuristic';
}

export interface AnalyzeTextDemandInput {
  /** 视频 ID 或课文 ID（用于永久磁盘缓存键）。 */
  id: string;
  lang: string;
  sentences: Array<{ text?: string | null; start?: number | null; end?: number | null; duration?: number | null }>;
  grammarPatterns: GrammarPattern[];
  /** 若调用方已算好语速可直接透传；缺省则由 sentences 时间戳免费计算。 */
  speechCps?: number | null;
  title?: string | null;
  /** 跳过缓存强制重算（测试用）。 */
  noCache?: boolean;
}

const TEXT_DEMAND_VERSION = 'v1';

function textDemandCacheDir(): string {
  const override = process.env.TEXT_DEMAND_CACHE_DIR?.trim();
  return override ? path.resolve(override) : path.join(RUNTIME_DIR, 'text-demand');
}

function safeCacheId(id: string): string {
  const cleaned = String(id || '').replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  if (cleaned && cleaned === id) return cleaned;
  const hash = crypto.createHash('sha1').update(String(id || '')).digest('hex').slice(0, 12);
  return cleaned ? `${cleaned}-${hash}` : hash;
}

function textDemandCachePath(lang: 'ja' | 'de', id: string): string {
  return path.join(textDemandCacheDir(), `${lang}-${safeCacheId(id)}.json`);
}

function readTextDemandCache(lang: 'ja' | 'de', id: string): TextDemandProfile | null {
  try {
    const raw = JSON.parse(fs.readFileSync(textDemandCachePath(lang, id), 'utf8')) as Partial<TextDemandProfile>;
    if (raw?.version !== TEXT_DEMAND_VERSION) return null;
    if (typeof raw.syntaxDemand !== 'number' || typeof raw.discourseDemand !== 'number' || typeof raw.domainDemand !== 'number') {
      return null;
    }
    return {
      version: TEXT_DEMAND_VERSION,
      lang,
      grammarPatterns: Array.isArray(raw.grammarPatterns) ? raw.grammarPatterns : [],
      syntaxDemand: clamp01(raw.syntaxDemand),
      discourseDemand: clamp01(raw.discourseDemand),
      speechCps: typeof raw.speechCps === 'number' && Number.isFinite(raw.speechCps) ? raw.speechCps : null,
      domains: Array.isArray(raw.domains) && raw.domains.length ? raw.domains.map(String) : ['daily'],
      domainDemand: clamp01(raw.domainDemand),
      domainBrief: Array.isArray(raw.domainBrief) && raw.domainBrief.length
        ? raw.domainBrief.map(String).slice(0, 3)
        : defaultDomainBrief(Array.isArray(raw.domains) ? raw.domains.map(String) : ['daily'], lang),
      source: raw.source && ['jev', 'stepfun', 'llm', 'local-chat'].includes(raw.source) ? raw.source : 'heuristic',
    };
  } catch {
    return null;
  }
}

function writeTextDemandCache(lang: 'ja' | 'de', id: string, profile: TextDemandProfile): void {
  try {
    const dir = textDemandCacheDir();
    fs.mkdirSync(dir, { recursive: true });
    const target = textDemandCachePath(lang, id);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(profile, null, 2));
    fs.renameSync(tmp, target);
  } catch { /* 缓存写失败不影响分析 */ }
}

function clamp01(v: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * 免费从字幕时间戳计算实际语速（有效字符数 / 秒）。
 * 文章（无 start/end/duration）返回 null。
 */
export function computeSpeechCps(
  sentences: Array<{ text?: string | null; start?: number | null; end?: number | null; duration?: number | null }>,
): number | null {
  if (!Array.isArray(sentences) || !sentences.length) return null;
  let totalChars = 0;
  let totalSec = 0;
  for (const s of sentences) {
    const start = s.start != null && Number.isFinite(Number(s.start)) ? Number(s.start) : null;
    const end = s.end != null && Number.isFinite(Number(s.end)) ? Number(s.end) : null;
    const dur = s.duration != null && Number.isFinite(Number(s.duration)) ? Number(s.duration) : null;
    let sec = 0;
    if (start !== null && end !== null && end > start) sec = end - start;
    else if (dur !== null && dur > 0) sec = dur;
    if (sec <= 0.1 || sec > 60) continue;
    const effective = String(s.text || '')
      .replace(/[\s\p{P}\p{S}]/gu, '')
      .length;
    if (effective <= 0) continue;
    totalChars += effective;
    totalSec += sec;
  }
  if (totalSec <= 0.2 || totalChars === 0) return null;
  const cps = totalChars / totalSec;
  return Math.round(Math.min(30, Math.max(0.5, cps)) * 100) / 100;
}

const DOMAIN_KEYWORDS: Record<TextDomain, RegExp> = {
  news_econ: /経済|政府|政策|金融|市場|景気|株価|金利|貿易|インフレ|予算|企業|投資|首相|国会|選挙|外交|円安|日銀|税|Wirtschaft|Regierung|Politik|Markt|Inflation|Zinsen|Unternehmen|Börse|Steuer|Haushalt|Wahl/i,
  tech: /技術|AI|人工知能|ソフト|プログラム|データ|システム|アルゴリズム|半導体|開発|アプリ|クラウド|モデル|ネットワーク|ロボット|Software|Algorithmus|Daten|System|Entwicklung|Künstliche|Intelligenz|Netzwerk|Server|Code|Digital/i,
  academic: /研究|論文|仮説|実験|統計|分析|理論|科学|大学|教授|学会|検証|因果|構造|概念|Forschung|Studie|Hypothese|Analyse|Theorie|Wissenschaft|Universität|Professor|Ergebnis|Methode/i,
  culture: /歴史|文化|文学|映画|音楽|芸術|伝統|アニメ|漫画|料理|旅行|神社|寺|祭り|時代|作品|Geschichte|Kultur|Literatur|Film|Musik|Kunst|Tradition|Reise|Küche|Theater/i,
  daily: /今日|昨日|明日|食べ|飲み|友達|家族|学校|仕事|天気|買い|家|朝|夜|好き|楽しい|heute|gestern|morgen|essen|trinken|Freund|Familie|Schule|Arbeit|Wetter|kaufen|Hause/i,
};

const DOMAIN_BASE_DEMAND: Record<TextDomain, number> = {
  daily: 0.18,
  culture: 0.36,
  tech: 0.56,
  news_econ: 0.62,
  academic: 0.68,
};

const DOMAIN_BRIEF_MAP: Record<TextDomain, string[]> = {
  news_econ: [
    '题材属时政/财经报导，常隐含政策背景、宏观指标与多方立场对照。',
    '阅读/听辨时先抓主体（政府、央行、企业）与动作结果，再补细节数字。',
    '遇到固定报导句式（如「〜をめぐって」「〜に基づき」）可按因果/依据块整体理解。',
  ],
  tech: [
    '题材属科技与工程领域，密集出现专业术语、外来语与流程因果说明。',
    '建议先把握核心问题与技术方案，不必纠结单个专有名词的字面拆解。',
    '留意对比转折词与条件句，它们通常标出技术限制或适用前提。',
  ],
  academic: [
    '题材属学术/科普论述，结构偏向「问题提出 → 依据分析 → 结论限定」。',
    '长定语修饰与书面逻辑连接词较多，先定位主干谓语再回看修饰成分。',
    '留意限定语气（如未必、倾向、在…前提下），避免把谨慎推论误读为绝对断言。',
  ],
  culture: [
    '题材属人文历史/社会文化，包含特定地域习惯、专名与语境隐喻。',
    '专有名词与文化背景词先看上下文角色，不必逐字死抠百科细节。',
    '注意说话人的态度词与对比修辞，它们往往点明文化差异所在。',
  ],
  daily: [
    '题材属日常生活与口语交流，重在语境连贯、语气省略与口语缩略。',
    '口语常省略主语或助词，结合前后句场景与说话人关系补足指代即可。',
    '重点关注高频固定寒暄与情绪收尾词，顺着语流整体听懂大意。',
  ],
};

export function defaultDomainBrief(domains: string[], _lang: string, title?: string | null): string[] {
  const primary = (domains[0] as TextDomain) || 'daily';
  const base = DOMAIN_BRIEF_MAP[primary] || DOMAIN_BRIEF_MAP.daily;
  if (title && title.trim()) {
    return [`主题参考：「${title.trim().slice(0, 48)}」`, base[0], base[1]];
  }
  return [...base];
}

/** 纯文本关键词启发式识别题材领域（零用户词库，确定性）。 */
export function inferDomainsFromText(text: string): TextDomain[] {
  const scores: Array<{ domain: TextDomain; hits: number }> = [];
  for (const domain of TEXT_DOMAINS) {
    const re = new RegExp(DOMAIN_KEYWORDS[domain].source, 'gi');
    const hits = (text.match(re) || []).length;
    if (hits > 0) scores.push({ domain, hits });
  }
  if (!scores.length) return ['daily'];
  // 非 daily 专业域命中优先于 daily 通用词
  const specialized = scores.filter((s) => s.domain !== 'daily').sort((a, b) => b.hits - a.hits);
  if (specialized.length) {
    return specialized.slice(0, 2).map((s) => s.domain);
  }
  return ['daily'];
}

function heuristicTextDemand(
  lang: 'ja' | 'de',
  text: string,
  sentences: Array<{ text?: string | null }>,
  grammarPatterns: GrammarPattern[],
  speechCps: number | null,
  title?: string | null,
): TextDemandProfile {
  // 1) 句法需求：由构式等级分布 + 句长决定（完全不看用户词库）
  let weightedLevelSum = 0;
  let totalCount = 0;
  let maxLevel = 1;
  for (const p of grammarPatterns) {
    const lv = Math.min(5, Math.max(1, Number(p.level) || 1));
    const cnt = Math.max(1, Number(p.count) || 1);
    weightedLevelSum += lv * cnt;
    totalCount += cnt;
    if (lv > maxLevel) maxLevel = lv;
  }
  const avgLevelNorm = totalCount > 0 ? (weightedLevelSum / totalCount - 1) / 4 : 0.15;
  const maxLevelNorm = (maxLevel - 1) / 4;
  const avgSentLen = sentences.length
    ? sentences.reduce((sum, s) => sum + String(s.text || '').trim().length, 0) / sentences.length
    : text.length;
  const lenNorm = lang === 'de' ? clamp01((avgSentLen - 25) / 90) : clamp01((avgSentLen - 12) / 45);
  const syntaxDemand = round3(clamp01(0.12 + 0.42 * avgLevelNorm + 0.28 * maxLevelNorm + 0.18 * lenNorm));

  // 2) 篇章连贯需求：句长跨度 + 书面语/逻辑连接密度
  const formalMarkers = lang === 'de'
    ? (text.match(/\b(jedoch|dennoch|allerdings|infolgedessen|hingegen|obwohl|während|indem|aufgrund|infolge)\b/gi) || []).length
    : (text.match(/しかし|ただし|一方|したがって|すなわち|つまり|にもかかわらず|において|に関して|について|ながら|ものの/g) || []).length;
  const markerDensity = sentences.length ? clamp01(formalMarkers / Math.max(3, sentences.length)) : 0;
  const discourseDemand = round3(clamp01(0.18 + 0.38 * lenNorm + 0.30 * markerDensity + 0.14 * maxLevelNorm));

  // 3) 领域与背景前提密度
  const domains = inferDomainsFromText(`${title || ''} ${text}`);
  const domainBase = DOMAIN_BASE_DEMAND[domains[0]] ?? 0.22;
  const domainDemand = round3(clamp01(domainBase + 0.12 * markerDensity));

  return {
    version: TEXT_DEMAND_VERSION,
    lang,
    grammarPatterns,
    syntaxDemand,
    discourseDemand,
    speechCps,
    domains,
    domainDemand,
    domainBrief: defaultDomainBrief(domains, lang, title),
    source: 'heuristic',
  };
}

const DEMAND_SCORE_SCALE = ['very_low', 'low', 'moderate', 'high', 'very_high'];
const DEMAND_SCORE_VALUES: Record<string, number> = {
  very_low: 0.12,
  low: 0.30,
  moderate: 0.50,
  high: 0.72,
  very_high: 0.90,
};

function scoreAnswerToDemand(ans: ScoreAnswer | undefined, fallback: number): number {
  if (!ans || ans.type !== 'score') return fallback;
  const probs = ans.probabilities || {};
  let sumW = 0;
  let sumV = 0;
  for (const [k, p] of Object.entries(probs)) {
    const v = DEMAND_SCORE_VALUES[k];
    const prob = Number(p);
    if (v !== undefined && Number.isFinite(prob) && prob > 0) {
      sumW += prob;
      sumV += prob * v;
    }
  }
  if (sumW > 0.01) return round3(clamp01(sumV / sumW));
  const direct = DEMAND_SCORE_VALUES[ans.score];
  return direct !== undefined ? direct : fallback;
}

/**
 * 文本需求侧剖析（Learner-Independent，设计文档 §14.2）：
 *   1. 优先命中永久磁盘缓存 var/course/text-demand/<lang>-<id>.json（跨用户共享）；
 *   2. 缓存未命中时，用 1 次**不传词库**的 Jev score/choice 调用评估 syntaxDemand /
 *      discourseDemand / domains / domainDemand（失败回退 StepFun → 本地确定性启发式）；
 *   3. 语速 speechCps 由字幕时间戳免费算出，grammarPatterns 复用 analyze.ts 分词流。
 */
export async function analyzeTextDemand(input: AnalyzeTextDemandInput): Promise<TextDemandProfile> {
  const lang: 'ja' | 'de' = String(input.lang || '').toLowerCase().startsWith('de') ? 'de' : 'ja';
  const id = String(input.id || '').trim();
  const speechCps = input.speechCps !== undefined ? input.speechCps : computeSpeechCps(input.sentences);
  const patterns = Array.isArray(input.grammarPatterns) ? input.grammarPatterns : [];

  if (id && !input.noCache) {
    const cached = readTextDemandCache(lang, id);
    if (cached) {
      return {
        ...cached,
        // 保持最新语法规则与语速字段一致
        grammarPatterns: patterns.length ? patterns : cached.grammarPatterns,
        speechCps: speechCps ?? cached.speechCps,
      };
    }
  }

  const fullText = input.sentences.map((s) => String(s.text || '').trim()).filter(Boolean).join(lang === 'de' ? ' ' : '');
  const heuristic = heuristicTextDemand(lang, fullText, input.sentences, patterns, speechCps, input.title);
  if (!fullText) {
    return heuristic;
  }

  // 采样文本摘要（最多 1600 字符），严禁放入任何用户词库或学习者信息
  const excerpt = fullText.slice(0, 1600);
  const patternSummary = patterns.slice(0, 25).map((p) => `${p.label}(L${p.level}×${p.count})`);

  let profile: TextDemandProfile = heuristic;

  let useChat = localChatSelected();
  if (!useChat && keyPresent() && !inCooldown()) {
    const state = {
      language: lang,
      title: input.title || '',
      sentence_count: input.sentences.length,
      detected_grammar_constructions: patternSummary,
      text_excerpt: excerpt,
    };
    const questions: QuestionSet = {
      syntax_demand: {
        type: 'score',
        instructions: 'Rate the objective grammatical and syntactic complexity of this text for a language learner (independent of any specific learner).',
        criteria: DEMAND_SCORE_SCALE,
      },
      discourse_demand: {
        type: 'score',
        instructions: 'Rate the objective discourse coherence demand (ellipsis, register shifts, long logical spans, implicit references) of this text.',
        criteria: DEMAND_SCORE_SCALE,
      },
      domain_demand: {
        type: 'score',
        instructions: 'Rate how much specialized background or world knowledge this text presupposes.',
        criteria: DEMAND_SCORE_SCALE,
      },
      primary_domain: {
        type: 'choice',
        instructions: 'Which topic domain best describes this text?',
        criteria: {
          daily: 'Everyday conversation, vlog, personal life, casual chat',
          news_econ: 'News, politics, economics, policy, business, finance',
          tech: 'Technology, software, AI, engineering, digital products',
          culture: 'History, arts, media, travel, food, society, culture',
          academic: 'Science, research, lectures, formal academic analysis',
        },
      },
    };
    try {
      const r = await judge(state, questions);
      markJevSuccess();
      const syn = scoreAnswerToDemand(r.answers.syntax_demand as ScoreAnswer, heuristic.syntaxDemand);
      const disc = scoreAnswerToDemand(r.answers.discourse_demand as ScoreAnswer, heuristic.discourseDemand);
      const domDem = scoreAnswerToDemand(r.answers.domain_demand as ScoreAnswer, heuristic.domainDemand);
      const domAns = r.answers.primary_domain as ChoiceAnswer | undefined;
      const domChoice = domAns?.type === 'choice' && TEXT_DOMAINS.includes(domAns.choice as TextDomain)
        ? [domAns.choice]
        : heuristic.domains;
      profile = {
        version: TEXT_DEMAND_VERSION,
        lang,
        grammarPatterns: patterns,
        syntaxDemand: syn,
        discourseDemand: disc,
        speechCps,
        domains: domChoice,
        domainDemand: domDem,
        domainBrief: defaultDomainBrief(domChoice, lang, input.title),
        source: 'jev',
      };
    } catch {
      useChat = true;
    }
  }
  if (useChat) {
    try {
      const sfRes = await chat({
        system: 'Rate objective text difficulty (no learner info). Return strict JSON only: {"syntaxDemand":0..1,"discourseDemand":0..1,"domainDemand":0..1,"domains":["daily"|"news_econ"|"tech"|"culture"|"academic"],"domainBrief":["line1","line2","line3"]}',
        user: `Language: ${lang}\nTitle: ${input.title || ''}\nText:\n${excerpt}`,
        tier: 'flash',
        temperature: 0,
        maxTokens: 320,
        label: 'TextDemandFallback',
      });
      const raw = sfRes.content;
      const s = raw.indexOf('{');
      const e = raw.lastIndexOf('}');
      if (s >= 0 && e > s) {
        const p = JSON.parse(raw.slice(s, e + 1)) as Record<string, unknown>;
        const validDomains = Array.isArray(p.domains)
          ? p.domains.map(String).filter((d) => TEXT_DOMAINS.includes(d as TextDomain))
          : [];
        const domains = validDomains.length ? validDomains : heuristic.domains;
        const brief = Array.isArray(p.domainBrief) && p.domainBrief.length
          ? p.domainBrief.map(String).filter(Boolean).slice(0, 3)
          : defaultDomainBrief(domains, lang, input.title);
        profile = {
          version: TEXT_DEMAND_VERSION,
          lang,
          grammarPatterns: patterns,
          syntaxDemand: Number.isFinite(Number(p.syntaxDemand)) ? round3(clamp01(Number(p.syntaxDemand))) : heuristic.syntaxDemand,
          discourseDemand: Number.isFinite(Number(p.discourseDemand)) ? round3(clamp01(Number(p.discourseDemand))) : heuristic.discourseDemand,
          speechCps,
          domains,
          domainDemand: Number.isFinite(Number(p.domainDemand)) ? round3(clamp01(Number(p.domainDemand))) : heuristic.domainDemand,
          domainBrief: brief,
          source: chatSource(sfRes.provider),
        };
      }
    } catch { /* 回退到确定性启发式 */ }
  }

  if (id && !input.noCache) {
    writeTextDemandCache(lang, id, profile);
  }
  return profile;
}

/* ============================================================================
 * 词级「全文理解影响度」判定（Article Comprehension Impact via Jev）
 *
 * 判断：如果不理解某个低掌握度词，是否会显著影响整篇文章的理解。
 * 一次 Jev 批量调用问完最多 40 个候选内容词，结果按文章摘要 + 词条落盘缓存。
 * ============================================================================ */

const IMPACT_CACHE_VERSION = 'impact-v4';

/**
 * Strip SRT sequence numbers and timestamp lines so Jev reads real article prose.
 * When cleaned text exceeds maxChars, sample beginning + middle + end equally so
 * concepts appearing later in a long article (or in parts 2/3 of a series) stay visible.
 */
export function cleanArticleExcerpt(raw: string, maxChars = 1800): string {
  const cleaned = String(raw || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !/^\d+$/.test(line) && !/-->/.test(line))
    .join('\n');
  if (cleaned.length <= maxChars) return cleaned;
  const part = Math.floor((maxChars - 10) / 3);
  const midStart = Math.max(part, Math.floor((cleaned.length - part) / 2));
  const head = cleaned.slice(0, part).trimEnd();
  const mid = cleaned.slice(midStart, midStart + part).trim();
  const tail = cleaned.slice(cleaned.length - part).trimStart();
  return `${head}\n...\n${mid}\n...\n${tail}`;
}

/** Adaptive candidate cap for article-impact scoring based on cleaned text length. */
export function adaptiveImpactLimit(cleanCharCount: number): number {
  return Math.min(80, Math.max(25, Math.ceil(Math.max(0, cleanCharCount) / 60)));
}

export interface ArticleImpactItem {
  key: string;
  surface: string;
  count: number;
  inTitle: boolean;
  partOfSpeech?: string;
  /** Total occurrences across all sibling parts of a multi-part lesson (when applicable). */
  seriesCount?: number;
  /** How many sibling parts contain this word (e.g. 2 of 3). */
  partsAppeared?: number;
  /** Total number of sibling parts in the series. */
  totalParts?: number;
}

export interface ArticleImpactVerdict {
  /** 0..1：不理解该词对理解整篇文章的影响程度。 */
  impact: number;
  source: JudgeSource;
}

export interface JudgeArticleImpactInput {
  lang: string;
  title?: string;
  excerpt: string;
  items: ArticleImpactItem[];
  noCache?: boolean;
}

function heuristicImpact(item: ArticleImpactItem): ArticleImpactVerdict {
  const effectiveCount = item.seriesCount ?? item.count;
  let score = 0.25;
  if (item.inTitle) score += 0.35;
  if (effectiveCount >= 4) score += 0.30;
  else if (effectiveCount >= 2) score += 0.18;
  if (item.partsAppeared && item.totalParts && item.totalParts > 1 && item.partsAppeared >= 2) {
    score += 0.12;
  }
  const pos = String(item.partOfSpeech || '');
  if (/^(名詞|動詞|形容詞|noun|verb|adj)/i.test(pos)) score += 0.12;
  return { impact: Math.min(0.95, Math.max(0.05, Math.round(score * 100) / 100)), source: 'heuristic' };
}

function impactCacheKey(lang: string, excerptHash: string, item: ArticleImpactItem): string {
  const raw = [
    IMPACT_CACHE_VERSION, lang, excerptHash, item.key, item.surface,
    item.count, item.seriesCount ?? item.count, item.partsAppeared ?? 1, item.totalParts ?? 1,
    item.inTitle ? 1 : 0,
  ].join('|');
  return 'impact-' + crypto.createHash('sha1').update(raw).digest('hex');
}

function readImpactCache(key: string): ArticleImpactVerdict | null {
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(cacheDir(), `${key}.json`), 'utf8'));
    if (raw?.version !== IMPACT_CACHE_VERSION) return null;
    if (typeof raw?.verdict?.impact !== 'number') return null;
    return { impact: raw.verdict.impact, source: 'cache' };
  } catch {
    return null;
  }
}

function writeImpactCache(key: string, verdict: ArticleImpactVerdict): void {
  try {
    const dir = cacheDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `${key}.json`), JSON.stringify({ version: IMPACT_CACHE_VERSION, verdict }));
  } catch { /* ignore cache write error */ }
}

export async function judgeArticleImpact(
  input: JudgeArticleImpactInput,
): Promise<{ available: boolean; verdicts: Record<string, ArticleImpactVerdict> }> {
  const verdicts: Record<string, ArticleImpactVerdict> = {};
  if (!input.items.length) return { available: true, verdicts };

  const excerpt = cleanArticleExcerpt(input.excerpt, 1800);
  const title = String(input.title || '').slice(0, 200);
  const excerptHash = crypto.createHash('sha1').update(`${title}\u0001${excerpt}`).digest('hex').slice(0, 16);

  const candidates = input.items.slice(0, 80);
  const pending: ArticleImpactItem[] = [];
  for (const item of candidates) {
    if (!input.noCache) {
      const hit = readImpactCache(impactCacheKey(input.lang, excerptHash, item));
      if (hit) { verdicts[item.key] = hit; continue; }
    }
    pending.push(item);
  }

  if (!pending.length) return { available: true, verdicts };

  const local = localChatSelected();
  if (local || !keyPresent() || inCooldown()) {
    for (const item of pending) verdicts[item.key] = heuristicImpact(item);
    return { available: false, verdicts };
  }

  const IMPACT_CHUNK = 8;
  const IMPACT_CONCURRENCY = 4;
  const chunks: ArticleImpactItem[][] = [];
  for (let i = 0; i < pending.length; i += IMPACT_CHUNK) {
    chunks.push(pending.slice(i, i + IMPACT_CHUNK));
  }

  let anyAvailable = false;
  for (let i = 0; i < chunks.length; i += IMPACT_CONCURRENCY) {
    const group = chunks.slice(i, i + IMPACT_CONCURRENCY);
    await Promise.all(group.map(async (chunk) => {
      const chunkWithQid = assignQuestionIds(chunk);
      const questions: QuestionSet = {};
      for (const { item, qid } of chunkWithQid) {
        questions[qid] = {
          type: 'noul',
          instructions: `Is "${item.surface}" a key topic or core concept word that matters for understanding this article?`,
          criteria: {
            true: 'Central to the article\'s theme, story, or key arguments (e.g. main subject, domain keywords, recurring core actions/events); knowing it helps grasp the article.',
            false: 'Generic, incidental, or filler word whose meaning is minor or obvious in context.',
          },
        };
      }

      const state = {
        language: input.lang,
        article_title: title,
        article_excerpt: excerpt,
        words: Object.fromEntries(chunkWithQid.map(({ item, qid }) => [qid, {
          surface: item.surface,
          occurrences_in_article: item.seriesCount ?? item.count,
          ...(item.totalParts && item.totalParts > 1
            ? { appears_in_parts: `${item.partsAppeared ?? 1}/${item.totalParts}` }
            : {}),
          appears_in_title: item.inTitle,
          part_of_speech: item.partOfSpeech || '',
        }])),
      };

      try {
        const res = await judge(state, questions);
        markJevSuccess();
        anyAvailable = true;
        for (const { item, qid } of chunkWithQid) {
          const a = res.answers[qid];
          const impact = a && a.type === 'noul' && Number.isFinite(a.noul) ? a.noul : NaN;
          if (Number.isFinite(impact)) {
            const verdict: ArticleImpactVerdict = { impact, source: 'jev' };
            verdicts[item.key] = verdict;
            if (!input.noCache) writeImpactCache(impactCacheKey(input.lang, excerptHash, item), verdict);
          } else {
            verdicts[item.key] = heuristicImpact(item);
          }
        }
      } catch {
        for (const item of chunk) verdicts[item.key] = heuristicImpact(item);
      }
    }));
  }

  return { available: anyAvailable, verdicts };
}
