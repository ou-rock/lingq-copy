// StepFun 阶跃星辰 语音模型接入层。
// 文档依据（2026-11）：
//   TTS  POST {BASE}/v1/audio/speech   模型 stepaudio-3-tts，支持输出 中文/英文/中英混合/日语
//   ASR  POST {BASE}/v1/audio/transcriptions  模型 stepaudio-2.5-asr，仅支持 中文/英文
// 能力边界在 UI 中如实展示；不支持的语言自动降级到浏览器语音（Web Speech API）。
// API Key 来源：环境变量 STEPFUN_API_KEY，或设置页保存的服务端配置（var/course/stepfun.json）。
// 出站走统一出站层 egressFetch（ai/egress.ts，LANGROCK_EGRESS 决定 direct/proxy/auto）；
// synthesize/transcribe 的前置守卫拆成「先 key 后语言」——原来 ttsSupported() 把
// key+语言合并判断，没配 key 时报「不支持语言」，把用户误导到语言支持上（实际是
// 缺凭据）。capabilities()/ttsSupported() 的合并语义保持不变。与 ai/adapters/stepfun.ts 同口径。

import {
  getApiKey, getBaseUrl, getTtsModel, getTtsVoice, getAsrModel,
} from './config';
import { egressFetch } from '../ai/egress';

// StepFun 官方能力：TTS 输出语言 中文/英文/中英混合/日语；ASR 仅 中文/英文。
const TTS_LANGS = new Set(['zh', 'en', 'ja']);
const ASR_LANGS = new Set(['zh', 'en']);

const langPrefix = (lang = '') => String(lang).split('-')[0].toLowerCase();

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
