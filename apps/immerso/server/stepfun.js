// StepFun 阶跃星辰 语音模型接入层。
// 文档依据（2026-11）：
//   TTS  POST {BASE}/v1/audio/speech   模型 stepaudio-3-tts，支持输出 中文/英文/中英混合/日语
//   ASR  POST {BASE}/v1/audio/transcriptions  模型 stepaudio-2.5-asr，仅支持 中文/英文
// 能力边界在 UI 中如实展示；不支持的语言自动降级到浏览器语音（Web Speech API）。
// API Key 来源：环境变量 STEPFUN_API_KEY，或设置页保存的服务端配置（server/data/stepfun.json）。

import {
  getApiKey, getBaseUrl, getTtsModel, getTtsVoice, getAsrModel,
} from './config.js';

// StepFun 官方能力：TTS 输出语言 中文/英文/中英混合/日语；ASR 仅 中文/英文。
const TTS_LANGS = new Set(['zh', 'en', 'ja']);
const ASR_LANGS = new Set(['zh', 'en']);

const langPrefix = (lang = '') => String(lang).split('-')[0].toLowerCase();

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

export function ttsSupported(lang) {
  return keyPresent() && TTS_LANGS.has(langPrefix(lang));
}

export function asrSupported(lang) {
  return keyPresent() && ASR_LANGS.has(langPrefix(lang));
}

const TTS_INSTRUCTION = {
  ja: '用地道的日语自然朗读，像母语者一样，语速舒缓、发音清晰、语调自然',
  zh: '用标准普通话自然朗读，语速舒缓、发音清晰',
  en: 'Read naturally in clear English, slow pace, like a patient language teacher',
};

// 合成语音，返回 { buffer, contentType }。失败抛错。
// voice：可选的音色 ID（含 StepFun 音色复刻得到的 ID）；缺省用全局配置音色。
export async function synthesize(text, lang = 'ja-JP', { speed = 1, voice } = {}) {
  if (!ttsSupported(lang)) {
    throw Object.assign(new Error(`StepFun TTS 不支持语言: ${lang}`), { code: 'UNSUPPORTED' });
  }
  const API_KEY = getApiKey();
  const BASE = getBaseUrl();
  const body = {
    model: getTtsModel(),
    voice: voice || getTtsVoice(),
    input: String(text).slice(0, 1000),
    response_format: 'mp3',
    speed: Math.min(2, Math.max(0.5, Number(speed) || 1)),
  };
  const instruction = TTS_INSTRUCTION[langPrefix(lang)];
  if (instruction) body.instruction = instruction;

  const res = await fetch(`${BASE}/v1/audio/speech`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${API_KEY}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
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
export async function transcribe(audio, mime = 'audio/webm', lang = 'zh') {
  if (!asrSupported(lang)) {
    throw Object.assign(new Error(`StepFun ASR 不支持语言: ${lang}`), { code: 'UNSUPPORTED' });
  }
  const API_KEY = getApiKey();
  const BASE = getBaseUrl();
  const ext = mime.includes('ogg') ? 'ogg' : mime.includes('wav') ? 'wav' : mime.includes('mp3') ? 'mp3' : 'webm';
  const form = new FormData();
  form.append('model', getAsrModel());
  form.append('response_format', 'json');
  form.append('file', new Blob([audio], { type: mime }), `audio.${ext}`);

  const res = await fetch(`${BASE}/v1/audio/transcriptions`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${API_KEY}` },
    body: form,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`StepFun ASR HTTP ${res.status}: ${detail.slice(0, 300)}`);
  }
  const data = await res.json();
  return { text: data.text || '' };
}
