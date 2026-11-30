/**
 * ASR capability entry point — the only door business code uses for speech
 * recognition. Callers get an AiResult and never import an adapter.
 *
 * Resolution: take the first adapter from registry.adaptersFor('asr') (already
 * filtered to configured providers, in priority order) that supports the
 * requested language, and delegate. Degradation is a return value, not an
 * exception — when no provider covers the language the result says so, and
 * when a provider's external service is unreachable the error is contained
 * here instead of reaching the caller.
 */

import { adaptersFor } from '../registry';
import { transcribe } from '../adapters/stepfun';
import { AiAdapter, AiResult, AiUnavailable, AsrRequest, AsrResult, Capability } from '../types';

/**
 * adapter id → implementation. The registry carries metadata only; execution
 * lives here, aligned by id. A new ASR provider registers its adapter in
 * ai/index.ts and adds one line to this map.
 *
 * mime defaults to the same 'audio/webm' the legacy /api/asr route used —
 * AsrRequest carries no container hint, and browser recordings are webm.
 */
const IMPLEMENTATIONS: Record<string, (req: AsrRequest) => Promise<AsrResult>> = {
  stepfun: async (req) => {
    const { text } = await transcribe(req.audio, 'audio/webm', req.lang);
    return { text, provider: 'stepfun' };
  },
};

/**
 * 语种检查带能力维度。types.ts 的 supportsLanguage 只声明 lang 一参，但
 * stepfun 这类多能力 adapter 的矩阵按能力而不同（TTS 中/英/日，ASR 仅中/英），
 * 所以这里按 capability 调它的第二参（可选；单能力 adapter 忽略，行为不变）。
 * 不声明 supportsLanguage 视为全支持（types.ts 的口径）。
 */
type LanguageCheck = (lang: string, capability?: Capability) => boolean;

function supportsLanguage(adapter: AiAdapter, lang: string, capability: Capability): boolean {
  const check = adapter.supportsLanguage as LanguageCheck | undefined;
  return check ? check(lang, capability) : true;
}

function unavailable(
  reason: AiUnavailable['reason'],
  notice: string
): AiUnavailable {
  return { unavailable: true, capability: 'asr', reason, notice };
}

export async function asr(req: AsrRequest): Promise<AiResult<AsrResult>> {
  const candidates = adaptersFor('asr');
  const supporting = candidates.filter((a: AiAdapter) => supportsLanguage(a, req.lang, 'asr'));

  if (supporting.length === 0) {
    // Either nothing is configured, or nothing covers this language — both are
    // normal states, reported rather than thrown. The second case is how
    // Japanese/German end up on browser recognition: StepFun ASR is zh/en only.
    const reason = candidates.length === 0 ? 'not-configured' : 'no-provider-for-language';
    const notice =
      candidates.length === 0
        ? '语音识别服务未配置'
        : `没有支持 ${req.lang} 语种的语音识别服务`;
    return unavailable(reason, notice);
  }

  for (const adapter of supporting) {
    const impl = IMPLEMENTATIONS[adapter.id];
    if (!impl) {
      console.warn(`[ASR] adapter ${adapter.id} 声明了 asr 能力但没有实现，跳过`);
      continue;
    }
    try {
      return await impl(req);
    } catch (error: any) {
      // The engine is an external service: unreachable, proxied or timed out
      // all land here. Try the next provider, then degrade.
      console.warn(`[ASR] provider ${adapter.id} 识别失败：${error?.message ?? error}`);
    }
  }

  return unavailable('all-providers-failed', '语音识别服务暂时不可用，请稍后重试');
}
