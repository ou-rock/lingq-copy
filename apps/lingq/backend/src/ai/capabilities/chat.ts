/**
 * chat 能力出口：按 registry 给出的优先级逐个尝试 LLM adapter，任一成功即返回。
 *
 * 逻辑从 services/llm-client.ts 的 chat() 原样抽取：failover 顺序、错误口径
 * （一个都没配置 → status 500「未配置 LLM API key」；全部失败 → status 502
 * 「所有 LLM 提供方均失败：...」）、console.log/console.warn 的日志格式与
 * `[label]` 前缀都保持不变。与旧版的差别只在两处：
 *   1. provider 清单来自 registry.adaptersFor('chat')，不再在本地硬编码；
 *   2. 具体调用按 adapter id 分发到 IMPLEMENTATIONS（与 capabilities/tts.ts 同约定）。
 *
 * 失败时抛带 status 的 Error 而不是返回 AiUnavailable——现有调用方
 * （rewrite / dictionary / discovery / immersion / phrase-scanner /
 * writing-feedback / vocabulary 路由）与既有测试都依赖这个口径。声明返回
 * AiResult<ChatResult> 只是能力层的统一形状。
 */

import type { AiResult, ChatRequest, ChatResult } from '../types';
import { adaptersFor, getAdapters, registerAdapter } from '../registry';
import { arkAdapter, chatWithArk } from '../adapters/ark';
import { deepseekAdapter, chatWithDeepseek } from '../adapters/deepseek';
import { chat as sharedChat } from '../../services/llm-client';
import { localChatConfig, localChatSelected, LOCAL_CHAT_ID, LOCAL_CHAT_LABEL } from '../local-chat';
import type { AiAdapter } from '../types';

const localAdapter: AiAdapter = {
  id: LOCAL_CHAT_ID,
  label: LOCAL_CHAT_LABEL,
  capabilities: ['chat'],
  isConfigured: () => !!localChatConfig(),
  testConnection: async () => {
    try {
      await sharedChat({ system: 'Reply briefly.', user: 'Hello', maxTokens: 32, timeoutMs: 15_000 });
      return { ok: true, message: '本地模型已响应' };
    } catch {
      return { ok: false, message: '本地模型未能响应，请检查服务器配置和推理服务' };
    }
  },
};

/**
 * adapter id → 实现。registry 只放元数据，执行在这里按 id 对齐。
 * 新增 LLM provider：在 ai/index.ts 注册 adapter，并在这里加一行。
 */
const IMPLEMENTATIONS: Record<string, (req: ChatRequest) => Promise<ChatResult>> = {
  deepseek: chatWithDeepseek,
  ark: chatWithArk,
};

/**
 * 确保两个 LLM adapter 已注册。
 *
 * index.ts 会注册全部 adapter；这里在模块加载时兜底一遍，让 chat 能力可以脱离
 * index 独立 import（单测直接 import 本模块，registry 里也必须有东西）。
 * registerAdapter 本身按 id 去重，因此与 index.ts 的重复注册无害。
 */
function ensureRegistered(): void {
  const known = new Set(getAdapters().map((a) => a.id));
  for (const a of [deepseekAdapter, arkAdapter, localAdapter]) {
    if (!known.has(a.id)) registerAdapter(a);
  }
}

ensureRegistered();

export async function chat(req: ChatRequest): Promise<AiResult<ChatResult>> {
  if (localChatSelected()) return sharedChat(req);
  // 顺序即优先级：注册顺序（deepseek 先于 ark）。adaptersFor 已按契约过滤掉
  // 没有凭据的 provider，与旧版 providers() 的 `.filter(p => !!p.apiKey)` 等价。
  const list = adaptersFor('chat');
  if (list.length === 0) {
    throw Object.assign(new Error('未配置 LLM API key'), { status: 500 });
  }

  const tag = req.label ? `[${req.label}]` : '[LLM]';
  const errors: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const a = list[i];
    const impl = IMPLEMENTATIONS[a.id];
    if (!impl) {
      console.warn(`${tag} adapter ${a.id} 声明了 chat 能力但没有实现，跳过`);
      continue;
    }
    try {
      const r = await impl(req);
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
        `${tag} ${a.label} 调用失败${isLast ? '' : '，尝试备用提供方'}：${msg}`
      );
    }
  }

  throw Object.assign(
    new Error(`所有 LLM 提供方均失败：${errors.join(' | ')}`),
    { status: 502 }
  );
}
