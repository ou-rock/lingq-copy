/**
 * Volcengine Ark adapter — 同一个 DeepSeek 模型族托管在火山方舟上，作为 DeepSeek
 * 官方端点的备用（官方端点在大陆需要代理且有过容量故障；Ark 国内可直接连通）。
 *
 * 逻辑从 services/llm-client.ts 的 arkProvider() + callProvider() 原样抽取：
 * baseUrl、模型名（Ark 的模型 ID 带日期后缀）、请求体形状、usage 字段映射、
 * AbortController 超时与错误信息格式都不变。差别只在于凭据与模型名的解析走
 * ai/config：原文件的 ARK_API_KEY / ARK_MODEL_FLASH / ARK_MODEL_PRO 环境变量覆写
 * 已由 config 层合并（env > var/ai.json > 下面的 DEFAULTS），这里不直接读 env。
 */

import type { AiAdapter, ChatRequest, ChatResult, ModelTier, ProviderConfig } from '../types';
import { getProviderConfig } from '../config';
// 出站走统一出站层（LANGROCK_EGRESS 决定 direct/proxy/auto），不再裸 fetch 直连。
import { egressFetch } from '../egress';

const ID = 'ark';
const LABEL = '火山方舟';
const BASE_URL = 'https://ark.cn-beijing.volces.com/api/v3/chat/completions';

/** adapter 兜底值：Ark 的模型 ID 带日期后缀。 */
const DEFAULTS: ProviderConfig = {
  models: {
    flash: 'deepseek-v4-flash-260425',
    pro: 'deepseek-v4-pro-260425',
  },
};

/** 合并后的配置。key 与 ARK_MODEL_* 覆写都走这里，config 层已按优先级合并。 */
function config(): ProviderConfig {
  return getProviderConfig(ID, DEFAULTS);
}

/** 逻辑档位 → 具体模型名（可能被 env / var/ai.json 覆写）。 */
function modelFor(cfg: ProviderConfig, tier: ModelTier): string {
  return (
    cfg.models?.[tier] ||
    (tier === 'pro' ? 'deepseek-v4-pro-260425' : 'deepseek-v4-flash-260425')
  );
}

/**
 * chat 实现。registry 只放元数据，执行由 capabilities/chat.ts 按 adapter id
 * 分发到这里（与 capabilities/tts.ts 的 IMPLEMENTATIONS 同约定）。
 */
export async function chatWithArk(req: ChatRequest): Promise<ChatResult> {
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

export const arkAdapter: AiAdapter = {
  id: ID,
  label: LABEL,
  capabilities: ['chat'],
  // 「有 key」才算已配置：无凭据 = 不参与，也不报错。
  isConfigured: () => !!config().apiKey,
  // 与 deepseekAdapter 同口径：最小请求验证凭据，让设置页的「测试连接」可用。
  testConnection: async () => {
    const startedAt = Date.now();
    try {
      const r = await chatWithArk({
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
