/**
 * Shared LLM client with automatic failover.
 *
 * Primary:  DeepSeek's own API (api.deepseek.com)
 * Fallback: the same DeepSeek models hosted on Volcengine Ark
 *
 * Why a fallback: DeepSeek's endpoint needs a proxy from mainland China and has
 * had capacity outages; Ark is reachable directly. Both expose an
 * OpenAI-compatible /chat/completions API and the same model family, so failover
 * is a URL, key and model-name swap — no prompt or parsing changes.
 *
 * This also consolidates credentials. The key used to be hardcoded in three
 * separate files; it now comes from the environment, with the historical literal
 * kept only as a last-resort default so existing setups keep working.
 */

import { log, measureExternal } from '../logging';
import { getApiKey as getStepFunApiKey } from '../course/config';
// 出站走统一出站层（LANGROCK_EGRESS 决定 direct/proxy/auto）；本地模型地址在
// NO_PROXY（127.0.0.1/localhost）里，proxy 模式下也不会被绕进代理。
import { egressFetch } from '../ai/egress';
import { localChatConfig, localChatSelected, LOCAL_CHAT_ID, LOCAL_CHAT_LABEL } from '../ai/local-chat';

/** Logical model tier, mapped to a concrete model name per provider. */
export type ModelTier = 'flash' | 'pro';

interface Provider {
  component: 'deepseek' | 'ark' | 'stepfun' | typeof LOCAL_CHAT_ID;
  name: string;
  baseUrl: string;
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
}

function deepseekProvider(): Provider {
  return {
    component: 'deepseek',
    name: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1/chat/completions',
    // Credentials come from the environment only. An inline default would make
    // this provider look configured even when it isn't, which defeats the
    // "skip providers without credentials" rule and hides misconfiguration.
    apiKey: process.env.DEEPSEEK_API_KEY,
    models: { flash: 'deepseek-v4-flash', pro: 'deepseek-v4-pro' },
  };
}

function arkProvider(): Provider {
  return {
    component: 'ark',
    name: '火山方舟',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    apiKey: process.env.ARK_API_KEY,
    models: {
      // Ark model IDs carry a date suffix.
      flash: process.env.ARK_MODEL_FLASH || 'deepseek-v4-flash-260425',
      pro: process.env.ARK_MODEL_PRO || 'deepseek-v4-pro-260425',
    },
  };
}

/**
 * StepFun（阶跃星辰）：凭据复用 course 侧 var/course/stepfun.json 的 apiKey——
 * 用户在设置页已经填过一次，不该让「拓展」再问一次。chat 模型与 TTS 模型是两套，
 * 因此独立读 STEPFUN_CHAT_MODEL，缺省 step-2-16k。
 */
function stepfunProvider(preferredModel?: string): Provider {
  const apiKey = process.env.STEPFUN_API_KEY || getStepFunApiKey() || undefined;
  const model = process.env.STEPFUN_CHAT_MODEL || preferredModel || 'step-3.7-flash';
  const base = (process.env.STEPFUN_BASE_URL || 'https://api.stepfun.com').replace(/\/+$/, '');
  return {
    component: 'stepfun',
    name: 'StepFun',
    baseUrl: `${base}/v1/chat/completions`,
    apiKey,
    models: {
      flash: model,
      pro: model,
    },
  };
}

/** Providers in priority order, skipping any without credentials. */
function providers(stepfunModel?: string): Provider[] {
  if (localChatSelected()) {
    const config = localChatConfig();
    return config ? [{
      component: LOCAL_CHAT_ID, name: LOCAL_CHAT_LABEL,
      baseUrl: config.url, apiKey: config.apiKey, models: { flash: config.model, pro: config.model },
    }] : [];
  }
  return [deepseekProvider(), arkProvider(), stepfunProvider(stepfunModel)].filter((p) => !!p.apiKey);
}

export function primaryProviderName(): string {
  return providers()[0]?.name || 'AI';
}

export function describeProviders(): string {
  const list = providers();
  if (list.length === 0) return '未配置任何 LLM 提供方';
  const [primary, ...rest] = list;
  return rest.length
    ? `主用 ${primary.name}，备用 ${rest.map((p) => p.name).join(' / ')}`
    : `仅 ${primary.name}（未配置备用）`;
}

export interface ChatOptions {
  system: string;
  user: string;
  tier?: ModelTier;
  stepfunModel?: string;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** Prefix for log lines, e.g. 'Rewrite'. */
  label?: string;
}

export interface ChatResult {
  content: string;
  provider: string;
  model: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
  };
  finishReason: string;
  elapsedMs: number;
}

async function callProvider(p: Provider, o: ChatOptions, noteStatus: (status: number) => void): Promise<ChatResult> {
  const model = p.models[o.tier ?? 'flash'];
  const controller = new AbortController();
  const timeout = o.timeoutMs ?? 30_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const startedAt = performance.now();

  try {
    const local = p.component === LOCAL_CHAT_ID;
    const res = await egressFetch(p.baseUrl, {
      method: 'POST',
      ...(local && { redirect: 'manual' }),
      headers: {
        'Content-Type': 'application/json',
        ...(p.apiKey && { Authorization: `Bearer ${p.apiKey}` }),
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: o.system },
          { role: 'user', content: o.user },
        ],
        max_tokens: p.component === 'stepfun'
          ? Math.max(o.maxTokens ?? 800, 1024)
          : (o.maxTokens ?? 800),
        temperature: o.temperature ?? 0.1,
        // Without this the models emit a chain of thought — measured at 88 of 90
        // completion tokens for a three-character answer. StepFun flash models
        // accept `reasoning_effort: 'low'`, cutting latency ~3x without losing accuracy.
        ...(local
          ? { stream: false }
          : p.component === 'stepfun'
            ? { stream: false, ...(o.tier !== 'pro' ? { reasoning_effort: 'low' } : {}) }
            : { thinking: { type: 'disabled' } }),
      }),
      signal: controller.signal,
    });

    noteStatus(res.status);

    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw Object.assign(new Error(`${p.name} HTTP ${res.status}`), {
        upstreamStatus: res.status,
      });
    }

    const data: any = await res.json();
    const message = data?.choices?.[0]?.message?.content;
    const content = typeof message === 'string' ? message.trim() : '';
    if (!content) throw new Error(`${p.name} 未返回任何内容`);

    const u = data.usage || {};
    return {
      content,
      provider: p.name,
      model,
      usage: {
        promptTokens: u.prompt_tokens ?? 0,
        completionTokens: u.completion_tokens ?? 0,
        totalTokens: u.total_tokens ?? 0,
        cachedTokens:
          u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
      },
      finishReason: data.choices?.[0]?.finish_reason ?? 'unknown',
      elapsedMs: Math.round(performance.now() - startedAt),
    };
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      throw Object.assign(new Error(`${p.name} 超时（${timeout}ms）`), { timedOut: true });
    }
    if (p.component === LOCAL_CHAT_ID && !err?.upstreamStatus) {
      throw new Error('本地模型未返回有效的聊天响应');
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Send a chat request, trying each configured provider in order.
 * Throws only when every provider fails.
 */
export async function chat(o: ChatOptions): Promise<ChatResult> {
  const list = providers(o.stepfunModel);
  if (list.length === 0) {
    log.fail('OPERATION_FAILED', { operation: 'llm-chat', reason: 'no-provider' });
    const reason = localChatSelected() ? '本地模型地址或模型名称未配置或无效' : '未配置 LLM API key';
    throw Object.assign(new Error(reason), { status: 500 });
  }

  const errors: string[] = [];
  let lastUpstreamStatus: number | undefined;
  let timedOut = false;

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    try {
      const r = await measureExternal(p.component, 'llm-chat', noteStatus => callProvider(p, o, noteStatus));
      log.info('OPERATION_COMPLETED', { operation: 'llm-chat', component: p.component, attempt: i + 1 });
      return r;
    } catch (e: any) {
      lastUpstreamStatus = e?.upstreamStatus;
      timedOut = e?.timedOut === true;
      const msg = e?.message || String(e);
      errors.push(msg);
      const fields = { operation: 'llm-chat', component: p.component, attempt: i + 1, statusCode: e?.upstreamStatus };
      if (i === list.length - 1) {
        log.fail('OPERATION_FAILED', { ...fields, reason: 'providers-exhausted' });
      } else {
        log.warn('OPERATION_DEGRADED', { ...fields, reason: 'provider-failover' });
      }
    }
  }

  throw Object.assign(
    new Error(`所有 LLM 提供方均失败：${errors.join(' | ')}`),
    { status: 502, upstreamStatus: lastUpstreamStatus, timedOut }
  );
}
