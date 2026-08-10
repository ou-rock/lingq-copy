/**
 * Shared LLM client with automatic failover.
 *
 * Four provider kinds are supported, each skipped unless its credentials
 * are present in the environment:
 *   1. Anthropic-compatible gateway (default primary here) — company bailian
 *      proxy exposing the /v1/messages API. Driven by ANTHROPIC_AUTH_TOKEN +
 *      ANTHROPIC_BASE_URL. Model names omit the `[1M]` / `bailian/` decoration
 *      that Claude Code uses — the gateway rejects those suffixes.
 *   2. Ling-1T (ling-1t.ai) — third-party hosted Ling models, OpenAI-compatible
 *   3. DeepSeek's own API (api.deepseek.com)
 *   4. Volcengine Ark (DeepSeek models hosted in mainland China)
 *
 * Providers 2–4 expose an OpenAI-compatible /chat/completions API and the
 * same model family, so failover between them is a URL/key/model-name swap.
 * Provider 1 speaks the Anthropic Messages protocol, handled by a dedicated
 * branch in callProvider.
 *
 * Credentials come from the environment only — an inline default would make a
 * provider look configured when it isn't, hiding misconfiguration.
 */

/** Logical model tier, mapped to a concrete model name per provider. */
export type ModelTier = 'flash' | 'pro';

type Protocol = 'anthropic' | 'openai';

interface Provider {
  name: string;
  protocol: Protocol;
  baseUrl: string;
  apiKey: string | undefined;
  models: Record<ModelTier, string>;
}

function anthropicProvider(): Provider {
  const base = process.env.ANTHROPIC_BASE_URL?.replace(/\/+$/, '');
  return {
    name: 'Anthropic',
    protocol: 'anthropic',
    // `${base}/v1/messages`. Empty when ANTHROPIC_BASE_URL is unset so the
    // provider is filtered out (no endpoint → not usable).
    baseUrl: base ? `${base}/v1/messages` : '',
    // ANTHROPIC_AUTH_TOKEN is sent as `Authorization: Bearer`; the company
    // bailian gateway rejects the standard `x-api-key` header with 401.
    apiKey: process.env.ANTHROPIC_AUTH_TOKEN,
    models: {
      flash: process.env.ANTHROPIC_MODEL_FLASH || 'deepseek-v4-flash',
      pro: process.env.ANTHROPIC_MODEL_PRO || 'glm-5.2',
    },
  };
}

function lingProvider(): Provider {
  return {
    name: 'Ling-1T',
    protocol: 'openai',
    baseUrl: 'https://ling-1t.ai/api/v1/chat/completions',
    apiKey: process.env.LING1T_API_KEY,
    models: {
      flash: process.env.LING1T_MODEL_FLASH || 'Ling-2.6-flash',
      pro: process.env.LING1T_MODEL_PRO || 'Ling-2.6-1T',
    },
  };
}

function deepseekProvider(): Provider {
  return {
    name: 'DeepSeek',
    protocol: 'openai',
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
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
    apiKey: process.env.ARK_API_KEY,
    models: {
      // Ark model IDs carry a date suffix.
      flash: process.env.ARK_MODEL_FLASH || 'deepseek-v4-flash-260425',
      pro: process.env.ARK_MODEL_PRO || 'deepseek-v4-pro-260425',
    },
  };
}

/** Providers in priority order, skipping any without credentials + endpoint. */
function providers(): Provider[] {
  return [anthropicProvider(), lingProvider(), deepseekProvider(), arkProvider()].filter(
    (p) => !!p.apiKey && !!p.baseUrl
  );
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
  /** 首选 provider 名称——匹配时提到最前，其余保持原序作为备用。未匹配时静默降级。 */
  preferredProvider?: string;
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
    const res =
      p.protocol === 'anthropic'
        ? await fetch(p.baseUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${p.apiKey}`,
              'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
              model,
              system: o.system,
              messages: [{ role: 'user', content: o.user }],
              max_tokens: o.maxTokens ?? 800,
              temperature: o.temperature ?? 0.1,
              // glm-5.2 etc. emit a chain-of-thought block by default (it ate 64
              // of 65 tokens on a one-word reply). The gateway honors the
              // standard Anthropic disable flag, leaving only text blocks.
              thinking: { type: 'disabled' },
            }),
            signal: controller.signal,
          })
        : await fetch(p.baseUrl, {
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
    const content =
      p.protocol === 'anthropic'
        ? (data.content || [])
            .filter((b: any) => b.type === 'text')
            .map((b: any) => b.text)
            .join('')
            .trim()
        : data.choices?.[0]?.message?.content?.trim() || '';
    if (!content) throw new Error(`${p.name} 未返回任何内容`);

    const u = data.usage || {};
    const promptTokens =
      p.protocol === 'anthropic' ? u.input_tokens ?? 0 : u.prompt_tokens ?? 0;
    const completionTokens =
      p.protocol === 'anthropic' ? u.output_tokens ?? 0 : u.completion_tokens ?? 0;
    return {
      content,
      provider: p.name,
      model,
      usage: {
        promptTokens,
        completionTokens,
        totalTokens:
          u.total_tokens ?? (promptTokens + completionTokens),
        cachedTokens:
          p.protocol === 'anthropic'
            ? u.cache_read_input_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0
            : u.prompt_cache_hit_tokens ?? u.prompt_tokens_details?.cached_tokens ?? 0,
      },
      finishReason:
        p.protocol === 'anthropic'
          ? data.stop_reason ?? 'unknown'
          : data.choices?.[0]?.finish_reason ?? 'unknown',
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

  // 首选 provider 路由：将匹配的 provider 移到最前面，其余保持原序作为备用
  if (o.preferredProvider) {
    const idx = list.findIndex((p) => p.name === o.preferredProvider);
    if (idx > 0) {
      const [preferred] = list.splice(idx, 1);
      list.unshift(preferred);
    }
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
