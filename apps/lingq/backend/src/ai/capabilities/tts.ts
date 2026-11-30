/**
 * TTS capability entry point — the only door business code uses for speech
 * synthesis. Callers get an AiResult and never import an adapter.
 *
 * Resolution: take the first adapter from registry.adaptersFor('tts') (already
 * filtered to configured providers, in priority order) that supports the
 * requested language, and delegate. Degradation is a return value, not an
 * exception — when no provider covers the language the result says so, and
 * when a provider's external service is unreachable the error is contained
 * here instead of reaching the caller.
 */

import { adaptersFor } from '../registry';
import { synthesizeEdge } from '../adapters/msedge-tts';
import { AiAdapter, AiResult, AiUnavailable, TtsRequest, TtsResult } from '../types';

/**
 * adapter id → implementation. The registry carries metadata only; execution
 * lives here, aligned by id. A new TTS provider registers its adapter in
 * ai/index.ts and adds one line to this map.
 */
const IMPLEMENTATIONS: Record<string, (req: TtsRequest) => Promise<TtsResult>> = {
  'msedge-tts': synthesizeEdge,
};

function unavailable(
  reason: AiUnavailable['reason'],
  notice: string
): AiUnavailable {
  return { unavailable: true, capability: 'tts', reason, notice };
}

export async function tts(req: TtsRequest): Promise<AiResult<TtsResult>> {
  const candidates = adaptersFor('tts');
  const supporting = candidates.filter(
    (a: AiAdapter) => !a.supportsLanguage || a.supportsLanguage(req.lang)
  );

  if (supporting.length === 0) {
    // Either nothing is configured, or nothing covers this language — both are
    // normal states, reported rather than thrown.
    const reason = candidates.length === 0 ? 'not-configured' : 'no-provider-for-language';
    const notice =
      candidates.length === 0
        ? '语音合成服务未配置'
        : `没有支持 ${req.lang} 语种的语音合成服务`;
    return unavailable(reason, notice);
  }

  for (const adapter of supporting) {
    const impl = IMPLEMENTATIONS[adapter.id];
    if (!impl) {
      console.warn(`[TTS] adapter ${adapter.id} 声明了 tts 能力但没有实现，跳过`);
      continue;
    }
    try {
      return await impl(req);
    } catch (error: any) {
      // The engine is an external service: unreachable, proxied or timed out
      // all land here. Try the next provider, then degrade.
      console.warn(`[TTS] provider ${adapter.id} 合成失败：${error?.message ?? error}`);
    }
  }

  return unavailable('all-providers-failed', '语音合成服务暂时不可用，请稍后重试');
}
