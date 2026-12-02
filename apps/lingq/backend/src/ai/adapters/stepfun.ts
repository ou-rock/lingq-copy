// StepFun 阶跃星辰 语音模型接入层（ai 层 adapter）。
//
// 逻辑从 course/stepfun.ts 原样搬来：那个文件留在原地继续服务旧路由，本文件是
// 同一套引擎在 ai 层的家。 synthesize/transcribe 的请求体、超时、HTTP 错误信息
// 格式不变；差别一是凭据与模型覆写的来源改成 ai/config 的 providers.stepfun 节
// （getProviderConfig('stepfun')），默认值与 course/config.ts 的 DEFAULTS 一致，
// 环境变量优先级不变（STEPFUN_* 系列仍然最高）。差别二是出站走统一出站层
// egressFetch（ai/egress.ts，LANGROCK_EGRESS 决定 direct/proxy/auto），且
// synthesize/transcribe 的前置守卫拆成「先 key 后语言」——原来 ttsSupported()
// 把 key+语言合并判断，没配 key 时报「不支持语言: ja-JP」，把用户误导到语言
// 支持上（实际是缺凭据）。capabilities()/ttsSupported() 的合并语义保持不变。
//
// 文档依据（2026-11）：
//   TTS  POST {BASE}/v1/audio/speech   模型 stepaudio-3-tts，支持输出 中文/英文/中英混合/日语
//   ASR  POST {BASE}/v1/audio/transcriptions  模型 stepaudio-2.5-asr，仅支持 中文/英文
// 能力边界在 UI 中如实展示；不支持的语言自动降级到浏览器语音（Web Speech API）。
// API Key 来源：环境变量 STEPFUN_API_KEY，或设置页保存的服务端配置（var/ai.json）。

import { getProviderConfig } from '../config';
import { egressFetch } from '../egress';
import { AiAdapter, Capability, ProviderConfig } from '../types';

// StepFun 官方能力：TTS 输出语言 中文/英文/中英混合/日语；ASR 仅 中文/英文。
const TTS_LANGS = new Set(['zh', 'en', 'ja']);
const ASR_LANGS = new Set(['zh', 'en']);

const langPrefix = (lang = '') => String(lang).split('-')[0].toLowerCase();

// providers.stepfun 的兜底值：与 course/config.ts 的 DEFAULTS 逐字一致（同形状同值）。
// 这里只放扁平约定（ttsModel/asrModel），不放 models：models 若也进 defaults，
// 文件里按扁平约定写的 ttsModel 会被 defaults.models.tts 压住读不出来
// （getProviderConfig 的 models 是按叶子合并的，defaults 的叶子会一路兜底）。
// 模型名读取时 models.{tts,asr}（types.ts 的 ProviderConfig.models 约定）优先，
// 扁平 ttsModel/asrModel（旧 stepfun.json 与 env 覆写的约定）兜底——ai/config 的
// 迁移与 envOverrides 两种一起写，任一种约定都能拿到值。
const DEFAULT_API_KEY = '';
const DEFAULT_TTS_MODEL = 'stepaudio-3-tts';
const DEFAULT_ASR_MODEL = 'stepaudio-2.5-asr';
const DEFAULT_TTS_VOICE = 'linjiajiejie';
const DEFAULT_BASE_URL = 'https://api.stepfun.com';

const DEFAULTS: ProviderConfig = {
  apiKey: DEFAULT_API_KEY,
  ttsModel: DEFAULT_TTS_MODEL,
  ttsVoice: DEFAULT_TTS_VOICE,
  asrModel: DEFAULT_ASR_MODEL,
  baseUrl: DEFAULT_BASE_URL,
};

/** 每次调用现取：getProviderConfig 不缓存（读盘 + 读 env），改 key 不用重启。 */
function cfg(): ProviderConfig {
  return getProviderConfig('stepfun', DEFAULTS);
}

/** ProviderConfig 的自定义字段是 unknown；只认字符串，其余按未设置处理。 */
function str(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

// env（STEPFUN_API_KEY / STEPFUN_TTS_MODEL / STEPFUN_TTS_VOICE / STEPFUN_ASR_MODEL /
// STEPFUN_BASE_URL）由 ai/config 的 envOverrides 合并进返回节，优先级最高，
// 与 course/config.ts 的「环境变量优先于配置文件」同口径。
export function getApiKey(): string {
  return str(cfg().apiKey) || DEFAULT_API_KEY;
}

export function getBaseUrl(): string {
  return str(cfg().baseUrl) || DEFAULT_BASE_URL;
}

export function getTtsModel(): string {
  const c = cfg();
  return c.models?.tts || str(c.ttsModel) || DEFAULT_TTS_MODEL;
}

export function getTtsVoice(): string {
  return str(cfg().ttsVoice) || DEFAULT_TTS_VOICE;
}

export function getAsrModel(): string {
  const c = cfg();
  return c.models?.asr || str(c.asrModel) || DEFAULT_ASR_MODEL;
}

// 上游超时：挂起会无限挂住 /api/tts 与 /api/asr（BUG-FA-27-01）。默认 30s（与旧桥接层
// TTS 超时同口径）；测试用 STEPFUN_TIMEOUT_MS 调小以验证超时路径。每次调用时读取，
// 便于运行期调整与测试注入。
const timeoutMs = () => Number(process.env.STEPFUN_TIMEOUT_MS) || 30_000;

export function keyPresent() {
  return getApiKey().length > 0;
}

export function capabilities() {
  return {
    keyPresent: keyPresent(),
    tts: { ja: keyPresent(), de: false, zh: keyPresent(), en: keyPresent() },
    asr: { ja: false, de: false, zh: keyPresent(), en: keyPresent() },
    models: { tts: getTtsModel(), asr: getAsrModel(), voice: getTtsVoice() },
    note: 'StepFun TTS 支持 中/英/日；ASR 仅支持 中/英。日语德语发音评分使用浏览器语音识别。',
  };
}

export function ttsSupported(lang?: string) {
  return keyPresent() && TTS_LANGS.has(langPrefix(lang));
}

export function asrSupported(lang?: string) {
  return keyPresent() && ASR_LANGS.has(langPrefix(lang));
}

const TTS_INSTRUCTION: Record<string, string> = {
  ja: '用地道的日语自然朗读，像母语者一样，语速舒缓、发音清晰、语调自然',
  zh: '用标准普通话自然朗读，语速舒缓、发音清晰',
  en: 'Read naturally in clear English, slow pace, like a patient language teacher',
};

// 语调变体（F-03，设计文档 audio_variants 的 tone 维度）：挂在语言 instruction 之后，
// 由 StepFun 的 instruction 字段承载；neutral 为空串（不加额外指令）。
const TONE_INSTRUCTION: Record<string, string> = {
  neutral: '',
  polite: '语气礼貌亲切、语速舒缓，像对朋友说话一样自然',
};

// StepFun 默认音量（1.0）实际输出偏小，放大一倍到 API 上限 2.0（官方范围 0.1~2.0）。
export const DEFAULT_TTS_VOLUME = 2.0;

// 合成语音，返回 { buffer, contentType }。失败抛错。
// voice：可选的音色 ID（含 StepFun 音色复刻得到的 ID）；缺省用全局配置音色。
// tone：语调变体（neutral/polite），见 TONE_INSTRUCTION。
// volume：音量倍数（StepFun 官方范围 0.1~2.0，默认 DEFAULT_TTS_VOLUME）。
export async function synthesize(
  text: string,
  lang = 'ja-JP',
  { speed = 1, voice, tone = 'neutral', volume = DEFAULT_TTS_VOLUME }: { speed?: number; voice?: string; tone?: string; volume?: number } = {},
) {
  // 守卫拆分：先判 key（缺凭据就明说缺凭据），再判语言（保留 UNSUPPORTED code）。
  if (!keyPresent()) {
    throw Object.assign(new Error('未配置 StepFun API Key（请在设置页填写，或设置 STEPFUN_API_KEY 环境变量）'), { code: 'NO_KEY' });
  }
  if (!TTS_LANGS.has(langPrefix(lang))) {
    throw Object.assign(new Error(`StepFun TTS 不支持语言: ${lang}`), { code: 'UNSUPPORTED' });
  }
  const API_KEY = getApiKey();
  const BASE = getBaseUrl();
  const body: {
    model: string;
    voice: string;
    input: string;
    response_format: string;
    speed: number;
    volume: number;
    instruction?: string;
  } = {
    model: getTtsModel(),
    voice: voice || getTtsVoice(),
    input: String(text).slice(0, 1000),
    response_format: 'mp3',
    speed: Math.min(2, Math.max(0.5, Number(speed) || 1)),
    volume: Math.min(2, Math.max(0.1, Number(volume) || DEFAULT_TTS_VOLUME)),
  };
  const langInstruction = TTS_INSTRUCTION[langPrefix(lang)] || '';
  const toneInstruction = TONE_INSTRUCTION[tone] || '';
  const instruction = [langInstruction, toneInstruction].filter(Boolean).join('；');
  if (instruction) body.instruction = instruction;

  const res = await egressFetch(`${BASE}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs()),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`StepFun TTS HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  const buffer = Buffer.from(await res.arrayBuffer());
  if (!buffer.length) throw new Error('StepFun TTS 返回空音频');
  return { buffer, contentType: 'audio/mpeg' };
}

// 识别音频，返回 { text }。audio: Buffer；mime: 例如 'audio/webm'。
export async function transcribe(audio: Buffer, mime = 'audio/webm', lang = 'zh') {
  // 守卫拆分：先 key 后语言，理由同 synthesize。
  if (!keyPresent()) {
    throw Object.assign(new Error('未配置 StepFun API Key（请在设置页填写，或设置 STEPFUN_API_KEY 环境变量）'), { code: 'NO_KEY' });
  }
  if (!ASR_LANGS.has(langPrefix(lang))) {
    throw Object.assign(new Error(`StepFun ASR 不支持语言: ${lang}`), { code: 'UNSUPPORTED' });
  }
  const API_KEY = getApiKey();
  const BASE = getBaseUrl();
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : mime.includes('mp3') ? 'mp3' : 'webm';
  const form = new FormData();
  form.append('model', getAsrModel());
  form.append('response_format', 'json');
  // Buffer 的底层 ArrayBufferLike 可能是 SharedArrayBuffer，不满足 BlobPart 的
  // ArrayBufferView<ArrayBuffer>；拷贝成独立 Uint8Array，上传内容不变。
  form.append('file', new Blob([new Uint8Array(audio)], { type: mime }), `audio.${ext}`);

  const res = await egressFetch(`${BASE}/v1/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}` },
    body: form,
    signal: AbortSignal.timeout(timeoutMs()),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`StepFun ASR HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  return { text: data.text || '' };
}

/**
 * registry 看到的 adapter 对象。
 *
 * 同时实现 tts 与 asr 两个能力（course/stepfun.ts 的 capabilities() 矩阵）：
 * TTS 支持 中/英/日，ASR 仅 中/英。types.ts 的 supportsLanguage 只声明 lang 一参，
 * 这里按能力矩阵带第二参 capability（可选，不传时取两能力并集）；德语对两者
 * 都不支持，返回 false——调用方据此降级到浏览器语音，即「德语自动用浏览器语音」
 * 的机制来源。日语在 asr 维度返回 false，在 tts 维度返回 true。
 *
 * 凭据：有 key 才参与解析（isConfigured），无 key = 不参与、也不报错。
 */
export const stepfunAdapter: AiAdapter = {
  id: 'stepfun',
  label: 'StepFun 阶跃星辰',
  capabilities: ['tts', 'asr'],
  isConfigured: () => keyPresent(),
  supportsLanguage: (lang: string, capability?: Capability): boolean => {
    const prefix = langPrefix(lang);
    if (capability === 'asr') return ASR_LANGS.has(prefix);
    if (capability === 'tts') return TTS_LANGS.has(prefix);
    return TTS_LANGS.has(prefix) || ASR_LANGS.has(prefix);
  },
  // 用一个最短的合成请求验证凭据：文本短、超时短，只关心「通不通」。
  // 与 deepseek/ark 同口径——填错 key 比没填更糟。
  testConnection: async () => {
    const startedAt = Date.now();
    try {
      const r = await synthesize('こんにちは', 'ja-JP', { speed: 1 });
      return { ok: true, message: `连接成功（TTS 合成 ${r.buffer?.length ?? 0} 字节，${Date.now() - startedAt}ms）` };
    } catch (err: any) {
      return { ok: false, message: `连接失败：${err?.message || String(err)}` };
    }
  },
};
