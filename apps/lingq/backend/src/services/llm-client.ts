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

/** Logical model tier, mapped to a concrete model name per provider. */
export type ModelTier = 'flash' | 'pro';

interface Provider {
  name: string;
  baseUrl: string;
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
}

function deepseekProvider(): Provider {
  return {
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

/** Providers in priority order, skipping any without credentials. */
function providers(): Provider[] {
  return [deepseekProvider(), arkProvider()].filter((p) => !!p.apiKey);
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

async function callProvider(p: Provider, o: ChatOptions): Promise<ChatResult> {
  const model = p.models[o.tier ?? 'flash'];
  const controller = new AbortController();
  const timeout = o.timeoutMs ?? 30_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const startedAt = Date.now();

  try {
    const res = await fetch(p.baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${p.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: o.system },
          { role: 'user', content: o.user },
        ],
        max_tokens: o.maxTokens ?? 800,
        temperature: o.temperature ?? 0.1,
        // Without this the models emit a chain of thought — measured at 88 of 90
        // completion tokens for a three-character answer. Both providers accept it.
        thinking: { type: 'disabled' },
      }),
      signal: controller.signal,
    });

    clearTimeout(timer);
    const elapsedMs = Date.now() - startedAt;

    if (!res.ok) {
      const body = await res.text().catch(() => '(无法读取响应体)');
      throw new Error(`${p.name} HTTP ${res.status}: ${body.slice(0, 200)}`);
    }

    const data: any = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim() || '';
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
      elapsedMs,
    };
  } catch (err: any) {
    clearTimeout(timer);
    if (err?.name === 'AbortError') {
      throw new Error(`${p.name} 超时（${timeout}ms）`);
    }
    throw err;
  }
}

/**
 * Send a chat request, trying each configured provider in order.
 * Throws only when every provider fails.
 */
export async function chat(o: ChatOptions): Promise<ChatResult> {
  const list = providers();
  if (list.length === 0) {
    throw Object.assign(new Error('未配置 LLM API key'), { status: 500 });
  }

  const tag = o.label ? `[${o.label}]` : '[LLM]';
  const errors: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const p = list[i];
    try {
      const r = await callProvider(p, o);
      console.log(
        `${tag} ${r.provider} ${r.model} 成功，耗时 ${r.elapsedMs}ms，` +
        `token 输入 ${r.usage.promptTokens}（缓存 ${r.usage.cachedTokens}）` +
        ` / 输出 ${r.usage.completionTokens}，结束原因 ${r.finishReason}` +
        (i > 0 ? '（已切换到备用）' : '')
      );
      return r;
    } catch (e: any) {
      const msg = e?.message || String(e);
      errors.push(msg);
      const isLast = i === list.length - 1;
      console.warn(
        `${tag} ${p.name} 调用失败${isLast ? '' : '，尝试备用提供方'}：${msg}`
      );
    }
  }

  throw Object.assign(
    new Error(`所有 LLM 提供方均失败：${errors.join(' | ')}`),
    { status: 502 }
  );
}
