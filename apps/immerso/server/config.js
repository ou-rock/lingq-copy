// StepFun 配置存储：API Key 与模型覆写（服务端文件保存，不明文外泄）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = process.env.STEPFUN_CONFIG_PATH
  ? path.resolve(process.env.STEPFUN_CONFIG_PATH)
  : path.join(__dirname, 'data', 'stepfun.json');

const DEFAULTS = {
  apiKey: '',
  ttsModel: 'stepaudio-3-tts',
  ttsVoice: 'linjiajiejie',
  asrModel: 'stepaudio-2.5-asr',
  baseUrl: 'https://api.stepfun.com',
  transcriptApiKey: '',
};

function load() {
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return { ...DEFAULTS, ...raw };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(config) {
  fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
  fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2));
  try { fs.chmodSync(CONFIG_PATH, 0o600); } catch { /* Windows 下忽略 */ }
}

export function getConfig() {
  return load();
}

export function configFilePath() {
  return CONFIG_PATH;
}

// 环境变量优先于配置文件（便于 CI/服务器部署）。
export function getApiKey() {
  return process.env.STEPFUN_API_KEY || load().apiKey || '';
}

export function keyFromEnv() {
  return !!process.env.STEPFUN_API_KEY;
}

export function keyPresent() {
  return getApiKey().length > 0;
}

export function getTranscriptApiKey() {
  return process.env.TRANSCRIPT_API_KEY || load().transcriptApiKey || '';
}

export function transcriptKeyPresent() {
  return getTranscriptApiKey().length > 0;
}

export function getBaseUrl() {
  return process.env.STEPFUN_BASE_URL || load().baseUrl || DEFAULTS.baseUrl;
}

export function getTtsModel() {
  return process.env.STEPFUN_TTS_MODEL || load().ttsModel || DEFAULTS.ttsModel;
}

export function getTtsVoice() {
  return process.env.STEPFUN_TTS_VOICE || load().ttsVoice || DEFAULTS.ttsVoice;
}

export function getAsrModel() {
  return process.env.STEPFUN_ASR_MODEL || load().asrModel || DEFAULTS.asrModel;
}

// 保存用户提交的配置；apiKey 为空字符串表示保持不变。
export function saveConfig(patch = {}) {
  const current = load();
  const next = { ...current };
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) next.apiKey = patch.apiKey.trim();
  if (typeof patch.transcriptApiKey === 'string' && patch.transcriptApiKey.trim()) {
    next.transcriptApiKey = patch.transcriptApiKey.trim();
  }
  for (const k of ['ttsModel', 'ttsVoice', 'asrModel']) {
    if (typeof patch[k] === 'string' && patch[k].trim()) next[k] = patch[k].trim();
  }
  persist(next);
  return next;
}

export function maskKey(key = '') {
  if (!key) return '';
  if (key.length <= 8) return `${key.slice(0, 2)}****`;
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

// 不回传完整 key 的状态视图。
export function publicStatus() {
  const fromEnv = keyFromEnv();
  const key = getApiKey();
  const tKey = getTranscriptApiKey();
  return {
    configured: !!key,
    fromEnv,
    masked: maskKey(key),
    models: { tts: getTtsModel(), voice: getTtsVoice(), asr: getAsrModel() },
    baseUrl: getBaseUrl(),
    transcript: {
      configured: !!tKey,
      fromEnv: !!process.env.TRANSCRIPT_API_KEY,
      masked: maskKey(tKey),
    },
  };
}
