// AI 配置存储：var/ai.json + 环境变量两级，adapter 默认值由 adapter 自己兜底。
//
// 目录与形状
//   配置文件默认 <repo>/var/ai.json，由本文件位置上溯五级解析（ai → src → backend →
//   apps/lingq → apps → repo）。src/ai 与 dist/ai 同深，开发与构建后行为一致；
//   不用 process.cwd()：同一份代码在不同启动目录下会解析出不同文件。
//   AI_CONFIG_PATH 环境变量可整体覆写（测试隔离 / 单独部署用）。
//
// 合并优先级（高 → 低）
//   1. 环境变量：DEEPSEEK_API_KEY / ARK_API_KEY / STEPFUN_API_KEY / TRANSCRIPT_API_KEY，
//      模型覆写 ARK_MODEL_FLASH / ARK_MODEL_PRO / STEPFUN_TTS_MODEL /
//      STEPFUN_TTS_VOICE / STEPFUN_ASR_MODEL / STEPFUN_BASE_URL。
//   2. var/ai.json 的 providers.<id> 节。
//   3. 调用方传进 getProviderConfig(id, defaults) 的 defaults——各 adapter 的兜底值。
//
// 为什么每次读取都重新解析：import 期快照会让「改 key 必须重启」，且 vitest 同进程内
// 先 import 后改 env 的用例全部串味（course/config.ts 踩过同一个坑）。因此这里没有
// 模块级常量快照，也没有按内容的记忆缓存；reloadAiConfig() 只重置「旧配置迁移」的
// 一次性标记，避免迁移失败后每次读取都重复 warn。
//
// 凭据：完整 key 只在本模块与 adapter 之间流动，对外只有 maskKey() 的掩码。

import fs from 'fs';
import path from 'path';
import { ProviderConfig } from './types';

/** var/ai.json 的 schema 版本；迁移写入时带上，便于将来再迁。 */
const CONFIG_VERSION = 1;

/** <repo>：src/ai（与 dist/ai 同深）→ ai → src → backend → apps/lingq → apps → repo。 */
const REPO_ROOT = path.resolve(__dirname, '..', '..', '..', '..', '..');

const DEFAULT_CONFIG_PATH = path.join(REPO_ROOT, 'var', 'ai.json');

/** 旧 StepFun 配置（迁移源，只读不删）。 */
const DEFAULT_LEGACY_STEPFUN_PATH = path.join(REPO_ROOT, 'var', 'course', 'stepfun.json');

/** 旧配置里要迁进 providers.stepfun 的字段。 */
const LEGACY_STEPFUN_FIELDS = [
  'apiKey',
  'ttsModel',
  'ttsVoice',
  'asrModel',
  'baseUrl',
  'transcriptApiKey',
] as const;

/** var/ai.json 的顶层形状。providers 之外的键原样保留，便于将来加字段。 */
export interface AiConfigFile {
  version?: number;
  providers: Record<string, ProviderConfig>;
}

/** provider id → 该 provider 主 key 的环境变量名。查不到返回空串。 */
const ENV_KEY_BY_PROVIDER: Record<string, string> = {
  deepseek: 'DEEPSEEK_API_KEY',
  ark: 'ARK_API_KEY',
  stepfun: 'STEPFUN_API_KEY',
  transcriptapi: 'TRANSCRIPT_API_KEY',
};

/**
 * 配置文件路径。默认 <repo>/var/ai.json，AI_CONFIG_PATH 可覆写。
 *
 * 是函数而不是常量：路径也要 lazy 求值，否则测试里改 AI_CONFIG_PATH 不生效
 * （同进程第二个用例会继续用第一个用例的路径）。
 */
export function AI_CONFIG_PATH(): string {
  const override = process.env.AI_CONFIG_PATH?.trim();
  return override ? path.resolve(override) : DEFAULT_CONFIG_PATH;
}

/** 旧 StepFun 配置文件路径：STEPFUN_CONFIG_PATH > IMMERSO_DATA_DIR > <repo>/var/course。 */
function legacyStepFunConfigPath(): string {
  const explicit = process.env.STEPFUN_CONFIG_PATH?.trim();
  if (explicit) return path.resolve(explicit);
  const runtimeDir = process.env.IMMERSO_DATA_DIR?.trim();
  if (runtimeDir) return path.join(path.resolve(runtimeDir), 'stepfun.json');
  return DEFAULT_LEGACY_STEPFUN_PATH;
}

// ─── 环境变量覆写 ─────────────────────────────────────────────────────

/** id 归一化：'transcript-api' / 'TranscriptAPI' 都命中同一张表。 */
function canonicalId(id: string): string {
  return String(id ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function envValue(name: string | undefined): string {
  if (!name) return '';
  return (process.env[name] ?? '').trim();
}

/**
 * 该 provider 的环境变量覆写节。只放「环境变量里真的有值」的键，
 * 这样 getProviderConfig 的返回形状能反映真实来源。
 */
function envOverrides(id: string): ProviderConfig {
  const out: ProviderConfig = {};
  const canon = canonicalId(id);

  const apiKey = envValue(ENV_KEY_BY_PROVIDER[canon]);
  if (apiKey) out.apiKey = apiKey;

  if (canon === 'ark') {
    const flash = envValue('ARK_MODEL_FLASH');
    const pro = envValue('ARK_MODEL_PRO');
    if (flash || pro) {
      out.models = { ...(flash ? { flash } : {}), ...(pro ? { pro } : {}) };
    }
  }

  if (canon === 'stepfun') {
    const ttsModel = envValue('STEPFUN_TTS_MODEL');
    const asrModel = envValue('STEPFUN_ASR_MODEL');
    const ttsVoice = envValue('STEPFUN_TTS_VOICE');
    const baseUrl = envValue('STEPFUN_BASE_URL');
    const transcriptApiKey = envValue('TRANSCRIPT_API_KEY');
    if (ttsModel) {
      out.ttsModel = ttsModel;
      out.models = { ...out.models, tts: ttsModel };
    }
    if (asrModel) {
      out.asrModel = asrModel;
      out.models = { ...out.models, asr: asrModel };
    }
    if (ttsVoice) out.ttsVoice = ttsVoice;
    if (baseUrl) out.baseUrl = baseUrl;
    // 与 course/config.ts 同口径：TRANSCRIPT_API_KEY 同时是 transcriptapi 的主 key
    // 与 stepfun 的字幕 key。
    if (transcriptApiKey) out.transcriptApiKey = transcriptApiKey;
  }

  return out;
}

// ─── 读 ──────────────────────────────────────────────────────────────

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function parseConfigFile(file: string): AiConfigFile {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    // 不存在 / 损坏：当作空配置，不抛——「没有配置文件」是正常首启状态。
    return { version: CONFIG_VERSION, providers: {} };
  }
  if (!isPlainObject(raw)) return { version: CONFIG_VERSION, providers: {} };
  const providers = isPlainObject(raw.providers) ? (raw.providers as Record<string, ProviderConfig>) : {};
  const version = typeof raw.version === 'number' ? raw.version : undefined;
  return { version, providers };
}

/**
 * 已尝试过迁移的「目标 + 源」组合。按组合记而不是按进程记：AI_CONFIG_PATH /
 * STEPFUN_CONFIG_PATH 改到别处时，新路径仍要能迁移（同进程换路径是测试隔离的常规做法）。
 * 记录的目的是失败后不反复 warn；reloadAiConfig() 清空它即可重试。
 */
const migrationAttempted = new Set<string>();

/** 首次读取时把 var/course/stepfun.json 迁进 providers.stepfun；原文件保留不删。 */
function migrateLegacyStepFunConfig(): void {
  const target = AI_CONFIG_PATH();
  const source = legacyStepFunConfigPath();
  const guard = `${target}\u0000${source}`;
  if (migrationAttempted.has(guard)) return;
  migrationAttempted.add(guard);

  if (fs.existsSync(target)) return;
  if (!fs.existsSync(source)) return;

  try {
    const raw = parseLegacyFile(source);
    if (!raw) return;
    const section: ProviderConfig = {};
    const models: Record<string, string> = {};
    for (const field of LEGACY_STEPFUN_FIELDS) {
      const value = raw[field];
      if (typeof value !== 'string' || !value.trim()) continue;
      section[field] = value;
      if (field === 'ttsModel') models.tts = value;
      if (field === 'asrModel') models.asr = value;
    }
    if (Object.keys(section).length === 0) return;
    // 同时写一份 models 形状（types.ts 的 ProviderConfig.models 允许 { tts, asr }），
    // 让按任一种约定读配置的 adapter 都能拿到迁移过来的值。
    if (Object.keys(models).length > 0) section.models = models;
    writeConfigFile({ version: CONFIG_VERSION, providers: { stepfun: section } });
    console.log(`[AI] 已把旧 StepFun 配置从 ${source} 迁移到 ${target}`);
  } catch (err: any) {
    // 迁移失败不是致命错误：adapter 仍有自己的默认值，服务照常起。
    console.warn(`[AI] 迁移旧 StepFun 配置失败（已忽略）：${err?.message || String(err)}`);
  }
}

function parseLegacyFile(file: string): Record<string, unknown> | null {
  const raw = JSON.parse(fs.readFileSync(file, 'utf-8'));
  return isPlainObject(raw) ? raw : null;
}

function readConfigFile(): AiConfigFile {
  migrateLegacyStepFunConfig();
  return parseConfigFile(AI_CONFIG_PATH());
}

/**
 * 取某个 provider 的合并后配置。
 *
 * 三级合并：defaults（最低）< var/ai.json < 环境变量（最高）。
 * 每次调用重新读盘与读 env，不缓存——改 key 不用重启，测试也不会串味。
 *
 * `models` 按叶子键合并而不是整节替换：只覆写 ARK_MODEL_PRO 不会顺手丢掉文件里的
 * ARK_MODEL_FLASH（整节替换会让另一半静默回到 adapter 默认值，很难排查）。
 *
 * `enabled` 归一化为布尔值：文件里显式 false 才禁用，缺省视为启用。
 */
export function getProviderConfig(id: string, defaults: ProviderConfig = {}): ProviderConfig {
  const section = readConfigFile().providers[id];
  const fromFile: ProviderConfig = isPlainObject(section) ? { ...section } : {};
  const fromEnv = envOverrides(id);
  const base: ProviderConfig = { ...defaults, ...fromFile, ...fromEnv };

  const models = {
    ...(isPlainObject(defaults.models) ? defaults.models : {}),
    ...(isPlainObject(fromFile.models) ? fromFile.models : {}),
    ...(isPlainObject(fromEnv.models) ? fromEnv.models : {}),
  };
  if (Object.keys(models).length > 0) base.models = models;
  // 深拷贝一层，避免调用方改返回对象时写回内存里的文件节。
  if (isPlainObject(base.models)) base.models = { ...base.models };
  base.enabled = (fromFile.enabled ?? defaults.enabled ?? true) !== false;
  return base;
}

// ─── 写 ──────────────────────────────────────────────────────────────

/** 先写 .tmp 再 rename，并尽量把权限收窄到 600（Windows 上 chmod 失败就吞掉）。 */
function writeConfigFile(config: AiConfigFile): void {
  const target = AI_CONFIG_PATH();
  const tmp = `${target}.tmp`;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(config, null, 2), { mode: 0o600 });
  try { fs.chmodSync(tmp, 0o600); } catch { /* Windows 下 chmod 语义不完整，忽略 */ }
  fs.renameSync(tmp, target);
  try { fs.chmodSync(target, 0o600); } catch { /* 同上 */ }
}

/**
 * 保存用户提交的配置节。patch 与原节浅合并（models 深合并），undefined 的键忽略。
 * 传 `{ apiKey: '' }` 表示清空该 key。返回合并后的完整视图（同样经过 env 覆写）。
 */
export function setProviderConfig(id: string, patch: ProviderConfig = {}): ProviderConfig {
  const file = readConfigFile();
  const providers: Record<string, ProviderConfig> = { ...file.providers };
  const current = isPlainObject(providers[id]) ? { ...providers[id] } : {};
  const next: ProviderConfig = { ...current };

  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === undefined) continue;
    if (key === 'models' && isPlainObject(value)) {
      const merged: Record<string, string> = isPlainObject(current.models)
        ? { ...(current.models as Record<string, string>) }
        : {};
      for (const [m, mv] of Object.entries(value)) {
        if (mv !== undefined) merged[m] = String(mv);
      }
      next.models = merged;
      continue;
    }
    next[key] = value;
  }

  providers[id] = next;
  writeConfigFile({ ...file, version: file.version ?? CONFIG_VERSION, providers });
  return getProviderConfig(id);
}

/**
 * 重置内部状态，让下次读取重新解析。读路径本身不缓存（每次重新读盘 + 读 env），
 * 所以这里真正清掉的是「旧配置迁移」的已尝试标记（按 目标+源 记录）——
 * 迁移失败后调一次即可重试，也免得同一个来源反复 warn。
 */
export function reloadAiConfig(): void {
  migrationAttempted.clear();
}

// ─── 对外视图 ────────────────────────────────────────────────────────

/** 与 course/config.ts 的 maskKey 完全同口径：空串 → 空串；<=8 → 前2+****；否则前3+****+后4。 */
export function maskKey(key = ''): string {
  if (!key) return '';
  if (key.length <= 8) return `${key.slice(0, 2)}****`;
  return `${key.slice(0, 3)}****${key.slice(-4)}`;
}

/**
 * 该 provider 的 key 所对应的环境变量名（如 'DEEPSEEK_API_KEY'），供 UI 提示
 * 「来自环境变量，此处不可改」。没有对应环境变量时返回空串。
 *
 * 返回的是变量名，不是 key 本身——完整 key 绝不出现在任何返回值里。
 */
export function providerKeyFromEnv(id: string): string {
  return ENV_KEY_BY_PROVIDER[canonicalId(id)] ?? '';
}
