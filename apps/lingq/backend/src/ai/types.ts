// AI 能力与提供方的统一抽象（ai 层的类型契约）。
//
// 设计原则（三条，改动前先读）：
//   1. AI 是增强层，不是地基。core 能力无 AI 也必须工作；enhancement 能力在无 provider 时
//      返回「未配置」状态，而不是抛错。业务方只依赖 ai.* 出口，永不 import 具体 adapter。
//   2. 单发是第一等公民。每个能力都是「一次调用 → 一个完整结果」，可缓存、可复现、
//      可单测。将来若要 agent 层，它是可选的另一层，不改变这里的出口形态。
//   3. 凭据只在服务端。完整 key 绝不进响应、日志、错误信息；对外的只有掩码。

/** 能力类型。新增能力在此登记，registry 与前端面板都从这里取。 */
export type Capability = 'chat' | 'tts' | 'asr' | 'dictionary' | 'romanize' | 'transcript';

/** core = 无 AI 也必须能工作；enhancement = 无 AI 时降级。 */
export type Criticality = 'core' | 'enhancement';

/** 降级形态：local=本地实现顶上，browser=用浏览器能力顶上，disabled=禁用并告知。 */
export type DegradationKind = 'local' | 'browser' | 'disabled';

export interface Degradation {
  kind: DegradationKind;
  /** 给用户看的一句话：降级后你还能做什么。 */
  notice: string;
}

export interface CapabilityDescriptor {
  id: Capability;
  criticality: Criticality;
  degradation: Degradation;
}

/** 模型档位，映射到各 provider 自己的模型名。 */
export type ModelTier = 'flash' | 'pro';

/** 每个外部服务一个 adapter，可同时实现多个 capability。 */
export interface AiAdapter {
  readonly id: string;
  readonly label: string;
  readonly capabilities: Capability[];
  /** 有凭据才参与解析。无凭据 = 不参与，也不报错。 */
  isConfigured(): boolean;
  /** 该 adapter 是否支持某语种；不声明视为全支持。
   *  capability 由 registry 传入：同一个 adapter 的不同能力可能支持不同语种
   *  （StepFun 的 TTS 支持中/英/日，ASR 仅中/英），不过滤会把不支持的组合选进去。 */
  supportsLanguage?(lang: string, capability?: Capability): boolean;
  /** 测试连接：发一个最小请求验证凭据。填错 key 比没填更糟，所以这个必须有。 */
  testConnection?(): Promise<{ ok: boolean; message: string }>;
}

/** var/ai.json 里单个 provider 的配置节。字段按 adapter 需要各取所需。 */
export interface ProviderConfig {
  apiKey?: string;
  enabled?: boolean;
  /** 模型名覆写，如 { flash: '...', pro: '...' } 或 { tts: '...', asr: '...' }。 */
  models?: Record<string, string>;
  /** 其他 adapter 自定义字段（音色、baseUrl 等）。 */
  [key: string]: unknown;
}

/** 对外可见的 provider 状态——永远不含完整 key。 */
export interface ProviderStatus {
  serverManaged?: boolean;
  id: string;
  label: string;
  capabilities: Capability[];
  configured: boolean;
  enabled: boolean;
  /** 已掩码的 key，如 'sk-****7890'；未配置为空串。 */
  maskedKey: string;
  /** key 是否来自环境变量（ env 优先时 UI 应提示不可在此处改动）。 */
  fromEnv: boolean;
  /** adapter 自定义的可编辑字段名列表，供前端渲染输入框。 */
  fields: string[];
}

/** 能力维度的可用性，供前端决定按钮禁用还是可点。 */
export interface CapabilityStatus {
  capability: Capability;
  criticality: Criticality;
  degradation: Degradation;
  /** 可用 provider 数（0 表示该能力当前不可用）。 */
  availableProviders: string[];
}

// ─── 各能力的请求 / 响应 ───────────────────────────────────────────────

export interface ChatRequest {
  system: string;
  user: string;
  tier?: ModelTier;
  maxTokens?: number;
  temperature?: number;
  timeoutMs?: number;
  /** 日志前缀，如 'Rewrite'。 */
  label?: string;
}

export interface ChatResult {
  content: string;
  provider: string;
  model: string;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
  };
  finishReason: string;
  elapsedMs: number;
}

export interface TtsRequest {
  text: string;
  lang: string;
  voice?: string;
  rate?: number;
}

export interface WordTiming {
  text: string;
  startMs: number;
  durationMs: number;
}

export interface TtsResult {
  audioUrl: string;
  timings: WordTiming[];
  cached: boolean;
  voice: string;
  audioBytes: number;
  provider: string;
}

export interface AsrRequest {
  audio: Buffer;
  lang: string;
}

export interface AsrResult {
  text: string;
  score?: number;
  provider: string;
}

export interface DictionaryRequest {
  word: string;
  sourceLang: string;
  targetLang: string;
}

export interface DictionaryEntry {
  source: string;
  definitions: string[];
  url?: string;
  type: 'api' | 'local';
  provider: string;
}

/** 能力不可用时的统一返回。这是正常状态，不是异常。 */
export interface AiUnavailable {
  unavailable: true;
  capability: Capability;
  reason: 'not-configured' | 'no-provider-for-language' | 'all-providers-failed';
  notice: string;
}

export type AiResult<T> = T | AiUnavailable;

export function isUnavailable<T>(r: AiResult<T>): r is AiUnavailable {
  return !!r && typeof r === 'object' && (r as AiUnavailable).unavailable === true;
}
