// TypeSafe / Jev —— System One 决策模型客户端。
//
// Jev 不是聊天模型：它不生成文本，只对「state + 一组带类型的问题」返回带概率的
// 结构化判定。本仓库用它做「用户能否理解这个词/词组」的概率判断，以及
// 「该花多大精力学」的档位选择——这两件事本质上都是窄判定，正是 System One 的设计场景。
//
// API 契约（官方文档 https://docs.typesafe.ai/primitives）：
//   POST {baseUrl}/v1/systemone
//   body: { model, state, questions: { <id>: { type, instructions, criteria? } } }
//   resp: { model, answers: { <id>: {type:'noul', noul:0..1}
//                                 | {type:'choice', choice, confidence, probabilities}
//                                 | {type:'score', score, legend, confidence, probabilities} },
//           usage: { input_tokens, output_tokens } }
// 注意 questions 是**字典**不是数组；每个问题的 ID 由调用方自取，只用于对齐返回。
//
// 依赖：出站走统一出站层 egressFetch（ai/egress.ts，LANGROCK_EGRESS 决定
// direct/proxy/auto），与 course/stepfun、course/transcriptapi 同口径。course 已并入
// reader 后端、以 backend/dist 产物被 shell 挂载，模块解析根在 backend 而非 shell/；
// undici 只在 proxy/auto 真正走代理时动态 import，direct（默认）路径零第三方依赖。
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_DIR } from './paths';
import { shareInFlight } from './lib/in-flight';
import { egressFetch } from '../ai/egress';

const pendingDecisions = new Map<string, Promise<JudgeResult>>();

interface TypeSafeConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
}

const DEFAULTS: TypeSafeConfig = {
  apiKey: '',
  baseUrl: 'https://api.typesafe.ai',
  model: 'jev-latest',
};

// lazy：与 stepfun.ts 的 config.ts 同口径——vitest 静态导入先于测试体内的 env 赋值，
// import 期快照会把测试 key 写进真实配置文件。
export function configFilePath(): string {
  const override = process.env.TYPESAFE_CONFIG_PATH?.trim();
  if (override) return path.resolve(override);
  return path.join(RUNTIME_DIR, 'typesafe.json');
}

function load(): TypeSafeConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(configFilePath(), 'utf8'));
    return { ...DEFAULTS, ...(raw as Partial<TypeSafeConfig>) };
  } catch {
    return { ...DEFAULTS };
  }
}

export function getApiKey(): string {
  return process.env.TYPESAFE_API_KEY || load().apiKey || '';
}

export function getBaseUrl(): string {
  return process.env.TYPESAFE_BASE_URL || load().baseUrl || DEFAULTS.baseUrl;
}

export function getModel(): string {
  return process.env.TYPESAFE_MODEL || load().model || DEFAULTS.model;
}

export function keyPresent(): boolean {
  return getApiKey().length > 0;
}

function timeoutMs(): number {
  const n = Number(process.env.TYPESAFE_TIMEOUT_MS);
  return Number.isFinite(n) && n > 0 ? n : 15_000;
}

/** 服务端能力自陈：key 是否就位、当前模型与端点。 */
export function capabilities() {
  return {
    keyPresent: keyPresent(),
    model: getModel(),
    baseUrl: getBaseUrl(),
    // Jev 是语言无关的判定模型，不按语种开关；这里保留形状与 stepfun.capabilities() 对称
    languages: ['ja', 'de', 'zh'],
  };
}

/* ---------------- 问题与答案的定型 ---------------- */

/** Noul：是非判断，返回 0-1 的「是为真」概率。 */
export interface NoulQuestion {
  type: 'noul';
  instructions: string;
  criteria?: { true: string; false: string };
}

/** Choice：从一组选项里选一个，返回选项、置信度与各选项概率。 */
export interface ChoiceQuestion {
  type: 'choice';
  instructions: string;
  criteria: Record<string, string>;
}

/** Score：在有序等级上评分，返回等级、图例、置信度与各等级概率。 */
export interface ScoreQuestion {
  type: 'score';
  instructions: string;
  criteria: string[];
}

export type SystemOneQuestion = NoulQuestion | ChoiceQuestion | ScoreQuestion;
export type QuestionSet = Record<string, SystemOneQuestion>;

export interface NoulAnswer { type: 'noul'; noul: number }
export interface ChoiceAnswer {
  type: 'choice';
  choice: string;
  confidence: number;
  probabilities: Record<string, number>;
}
export interface ScoreAnswer {
  type: 'score';
  score: string;
  legend: string[];
  confidence: number;
  probabilities: Record<string, number>;
}
export type SystemOneAnswer = NoulAnswer | ChoiceAnswer | ScoreAnswer;

export interface JudgeResult {
  model: string;
  answers: Record<string, SystemOneAnswer>;
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** state 既可以是字符串，也可以是结构化对象（官方两者都支持）。 */
export type SystemOneState = string | Record<string, unknown>;

function assertAnswer(id: string, a: unknown): SystemOneAnswer {
  const obj = a as Record<string, unknown> | null;
  if (!obj || typeof obj !== 'object') {
    throw Object.assign(new Error(`Jev 答案缺失或不是对象: ${id}`), { code: 'BAD_ANSWER' });
  }
  if (obj.type === 'noul') {
    const n = Number(obj.noul);
    if (!Number.isFinite(n)) {
      throw Object.assign(new Error(`Jev noul 不是数值: ${id}`), { code: 'BAD_ANSWER' });
    }
    return { type: 'noul', noul: Math.min(1, Math.max(0, n)) };
  }
  if (obj.type === 'choice') {
    return {
      type: 'choice',
      choice: String(obj.choice ?? ''),
      confidence: Number(obj.confidence) || 0,
      probabilities: (obj.probabilities as Record<string, number>) || {},
    };
  }
  if (obj.type === 'score') {
    return {
      type: 'score',
      score: String(obj.score ?? ''),
      legend: Array.isArray(obj.legend) ? obj.legend.map(String) : [],
      confidence: Number(obj.confidence) || 0,
      probabilities: (obj.probabilities as Record<string, number>) || {},
    };
  }
  throw Object.assign(new Error(`Jev 答案类型无法识别: ${id}`), { code: 'BAD_ANSWER' });
}

/**
 * 一次判定调用。多个问题共享同一份 state，一次请求返回所有答案——
 * 官方建议把复合判断拆成原子问题再由代码组合，所以这里天然支持批量。
 */
export async function judge(
  state: SystemOneState,
  questions: QuestionSet,
): Promise<JudgeResult> {
  const apiKey = getApiKey();
  if (!apiKey) {
    throw Object.assign(new Error('TypeSafe API Key 未配置'), { code: 'NO_KEY' });
  }
  const ids = Object.keys(questions);
  if (!ids.length) {
    throw Object.assign(new Error('至少需要一个问题'), { code: 'QUESTIONS_REQUIRED' });
  }
  for (const id of ids) {
    const q = questions[id];
    if (!q || typeof q.instructions !== 'string' || !q.instructions.trim()) {
      throw Object.assign(new Error(`问题 ${id} 缺少 instructions`), { code: 'BAD_QUESTION' });
    }
  }

  const url = `${getBaseUrl().replace(/\/+$/, '')}/v1/systemone`;
  const model = getModel();
  const timeout = timeoutMs();
  const body = JSON.stringify({ model, state, questions });
  return shareInFlight(pendingDecisions, [url, apiKey, String(timeout), body], () =>
    fetchDecision(url, apiKey, timeout, body, model, ids));
}

async function fetchDecision(
  url: string, apiKey: string, timeout: number, body: string, model: string, ids: string[],
): Promise<JudgeResult> {
  const signal = AbortSignal.timeout(timeout);
  let res: Response;
  try {
    res = await egressFetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body,
      signal,
    });
  } catch (err) {
    // 超时/中止原样走既有分支；网络层失败对外保持笼统文案（判定降级路径依赖它），
    // cause 链保留 egress 归一错误（带 cause.code），真实诊断在 getLastEgress()/日志。
    if (signal.aborted) throw new DOMException('TypeSafe 请求超时', 'TimeoutError');
    throw Object.assign(new TypeError('无法连接到 TypeSafe 服务'), { cause: err });
  }

  if (!res.ok) {
    await res.body?.cancel().catch(() => {});
    throw Object.assign(
      new Error(`TypeSafe HTTP ${res.status}: 判定服务未能完成请求`),
      { code: `HTTP_${res.status}` },
    );
  }

  const payload = await res.json().catch(() => null) as {
    model?: string; answers?: Record<string, unknown>; usage?: JudgeResult['usage'];
  } | null;
  if (!payload || !payload.answers) {
    throw Object.assign(new Error('TypeSafe 响应缺少 answers'), { code: 'BAD_RESPONSE' });
  }

  const answers: Record<string, SystemOneAnswer> = {};
  for (const id of ids) answers[id] = assertAnswer(id, payload.answers[id]);

  return {
    model: String(payload.model || model),
    answers,
    usage: payload.usage,
  };
}

/** 便捷包装：只要一个 Noul 概率。 */
export async function noul(
  state: SystemOneState,
  instructions: string,
  criteria?: NoulQuestion['criteria'],
): Promise<{ noul: number; usage?: JudgeResult['usage']; model: string }> {
  const r = await judge(state, { q: { type: 'noul', instructions, criteria } });
  const a = r.answers.q as NoulAnswer;
  return { noul: a.noul, usage: r.usage, model: r.model };
}
