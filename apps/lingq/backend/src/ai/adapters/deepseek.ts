/**
 * DeepSeek adapter — 直连 api.deepseek.com 的 chat provider。
 *
 * 逻辑从 services/llm-client.ts 的 deepseekProvider() + callProvider() 原样抽取：
 * baseUrl、模型名、请求体形状（thinking:{type:'disabled'}）、usage 字段映射、
 * AbortController 超时与错误信息格式都保持不变。差别只在于凭据与模型名的解析走
 * ai/config（env > var/ai.json > 下面的 DEFAULTS）。
 */

import type { AiAdapter, ChatRequest, ChatResult, ModelTier, ProviderConfig } from '../types';
import { getProviderConfig } from '../config';
// 出站走统一出站层（LANGROCK_EGRESS 决定 direct/proxy/auto），不再裸 fetch 直连。
import { egressFetch } from '../egress';

const ID = 'deepseek';
const LABEL = 'DeepSeek';
const BASE_URL = 'https://api.deepseek.com/v1/chat/completions';

/**
 * adapter 兜底值。原文件的模型表就在这里；env 与 var/ai.json 的覆写由
 * getProviderConfig 按优先级合并，所以这里不直接读 process.env。
 */
const DEFAULTS: ProviderConfig = {
  models: { flash: 'deepseek-v4-flash', pro: 'deepseek-v4-pro' },
};

/** 合并后的配置。key 也走这里——config 层已把 env 的 key 提到最高优先级。 */
function config(): ProviderConfig {
  return getProviderConfig(ID, DEFAULTS);
}

/** 逻辑档位 → 具体模型名。DeepSeek 自己的模型名不带日期后缀。 */
function modelFor(cfg: ProviderConfig, tier: ModelTier): string {
  return cfg.models?.[tier] || (tier === 'pro' ? 'deepseek-v4-pro' : 'deepseek-v4-flash');
}

/**
 * chat 实现。registry 只放元数据，执行由 capabilities/chat.ts 按 adapter id
 * 分发到这里（与 capabilities/tts.ts 的 IMPLEMENTATIONS 同约定）。
 */
export async function chatWithDeepseek(req: ChatRequest): Promise<ChatResult> {
  const cfg = config();
  const model = modelFor(cfg, req.tier ?? 'flash');
  const controller = new AbortController();
  const timeout = req.timeoutMs ?? 30_000;
  const timer = setTimeout(() => controller.abort(), timeout);
  const startedAt = Date.now();

  try {
    const res = await egressFetch(BASE_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${cfg.apiKey}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: req.system },
          { role: 'user', content: req.user },
        ],
        max_tokens: req.maxTokens ?? 800,
        temperature: req.temperature ?? 0.1,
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
      throw new Error(`${LABEL} HTTP ${res.status}: ${body.slice(0, 200)}`);
    }

    const data: any = await res.json();
    const content = data.choices?.[0]?.message?.content?.trim() || '';
    if (!content) throw new Error(`${LABEL} 未返回任何内容`);

    const u = data.usage || {};
    return {
      content,
      provider: LABEL,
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
      throw new Error(`${LABEL} 超时（${timeout}ms）`);
    }
    throw err;
  }
}

export const deepseekAdapter: AiAdapter = {
  id: ID,
  label: LABEL,
  capabilities: ['chat'],
  // 「有 key」才算已配置：无凭据 = 不参与，也不报错。
  isConfigured: () => !!config().apiKey,
  // 填错 key 比没填更糟（用户以为配好了，用的时候才报错），所以必须有测试连接。
  // 用一个最小请求验证凭据：短超时、少 token，只关心「通不通」不关心内容。
  testConnection: async () => {
    const startedAt = Date.now();
    try {
      const r = await chatWithDeepseek({
        system: '你是连通性测试。',
        user: '回复 OK',
        tier: 'flash',
        maxTokens: 8,
        timeoutMs: 15_000,
        label: 'TestConnection',
      });
      return { ok: true, message: `连接成功（${r.model}，${Date.now() - startedAt}ms）` };
    } catch (err: any) {
      return { ok: false, message: `连接失败：${err?.message || String(err)}` };
    }
  },
};
