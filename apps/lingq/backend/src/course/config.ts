// StepFun 配置存储：API Key 与模型覆写（服务端文件保存，不明文外泄）。
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_DIR } from './paths';

interface StepFunConfig {
  apiKey: string;
  ttsModel: string;
  ttsVoice: string;
  asrModel: string;
  baseUrl: string;
  transcriptApiKey: string;
}

type ConfigPatch = Partial<Record<keyof StepFunConfig, unknown>>;

const DEFAULTS: StepFunConfig = {
  apiKey: '',
  ttsModel: 'stepaudio-3-tts',
  ttsVoice: 'linjiajiejie',
  asrModel: 'stepaudio-2.5-asr',
  baseUrl: 'https://api.stepfun.com',
  transcriptApiKey: '',
};

// lazy：每次调用读 env。immerso 原版是 import 期常量，但 vitest 静态导入先于
// 测试体内的 env 赋值执行，快照会把测试用的 key 写进真实的 var/course/stepfun.json。
export function configFilePath(): string {
  const override = process.env.STEPFUN_CONFIG_PATH?.trim();
  if (override) return path.resolve(override);
  return path.join(RUNTIME_DIR, 'stepfun.json');
}

function load(): StepFunConfig {
  try {
    const raw = JSON.parse(fs.readFileSync(configFilePath(), 'utf8'));
    return { ...DEFAULTS, ...(raw as Partial<StepFunConfig>) };
  } catch {
    return { ...DEFAULTS };
  }
}

function persist(config: StepFunConfig): void {
  const target = configFilePath();
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(config, null, 2));
  try { fs.chmodSync(target, 0o600); } catch { /* Windows 下忽略 */ }
}

export function getConfig(): StepFunConfig {
  return load();
}

// 环境变量优先于配置文件（便于 CI/服务器部署）。
export function getApiKey(): string {
  return process.env.STEPFUN_API_KEY || load().apiKey || '';
}

export function keyFromEnv(): boolean {
  return !!process.env.STEPFUN_API_KEY;
}

export function keyPresent(): boolean {
  return getApiKey().length > 0;
}

export function getTranscriptApiKey(): string {
  return process.env.TRANSCRIPT_API_KEY || load().transcriptApiKey || '';
}

export function transcriptKeyPresent(): boolean {
  return getTranscriptApiKey().length > 0;
}

export function getBaseUrl(): string {
  return process.env.STEPFUN_BASE_URL || load().baseUrl || DEFAULTS.baseUrl;
}

export function getTtsModel(): string {
  return process.env.STEPFUN_TTS_MODEL || load().ttsModel || DEFAULTS.ttsModel;
}

export function getTtsVoice(): string {
  return process.env.STEPFUN_TTS_VOICE || load().ttsVoice || DEFAULTS.ttsVoice;
}

export function getAsrModel(): string {
  return process.env.STEPFUN_ASR_MODEL || load().asrModel || DEFAULTS.asrModel;
}

// 保存用户提交的配置；apiKey 为空字符串表示保持不变。
export function saveConfig(patch: ConfigPatch = {}): StepFunConfig {
  const current = load();
  const next: StepFunConfig = { ...current };
  if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) next.apiKey = patch.apiKey.trim();
  if (typeof patch.transcriptApiKey === 'string' && patch.transcriptApiKey.trim()) {
    next.transcriptApiKey = patch.transcriptApiKey.trim();
  }
  for (const k of ['ttsModel', 'ttsVoice', 'asrModel'] as const) {
    const v = patch[k];
    if (typeof v === 'string' && v.trim()) next[k] = v.trim();
  }
  persist(next);
  return next;
}

export function maskKey(key = ''): string {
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
