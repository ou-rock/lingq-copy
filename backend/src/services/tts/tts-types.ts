import type { TargetLanguage as ApplicationTargetLanguage } from '../../types';

/** The complete set of languages supported by the TTS feature. */
export const TARGET_LANGUAGES = [
  'japanese',
  'cantonese',
  'german',
  'italian',
  'korean',
] as const satisfies readonly ApplicationTargetLanguage[];

/**
 * TTS-local language type. The compile-time assertion below keeps it exactly
 * compatible with the application's existing TargetLanguage contract.
 */
export type TargetLanguage = (typeof TARGET_LANGUAGES)[number];

type Assert<T extends true> = T;
type _TargetLanguageMustMatchApplicationType = Assert<
  [ApplicationTargetLanguage] extends [TargetLanguage]
    ? [TargetLanguage] extends [ApplicationTargetLanguage]
      ? true
      : false
    : false
>;

export const TTS_PROVIDERS = ['siliconflow', 'edge'] as const;
export type TtsProvider = (typeof TTS_PROVIDERS)[number];

/** Existing Edge voices. Kept here so tts-service.ts can re-export them. */
export const VOICES = Object.freeze({
  japanese: 'ja-JP-NanamiNeural',
  cantonese: 'zh-HK-HiuGaaiNeural',
  german: 'de-DE-KatjaNeural',
  italian: 'it-IT-ElsaNeural',
  korean: 'ko-KR-SunHiNeural',
} as const satisfies Record<TargetLanguage, string>);

/** Configurable request limit bounds, measured in Unicode code points. */
export const TTS_REQUEST_LIMITS = Object.freeze({
  minCodePoints: 1,
  maxCodePoints: 4_000,
  defaultMaxCodePoints: 4_000,
} as const);

/** Compatibility export used by the current tts-service façade. */
export const MAX_TTS_CHARS = TTS_REQUEST_LIMITS.defaultMaxCodePoints;
export const MIN_TTS_CODEPOINTS = TTS_REQUEST_LIMITS.minCodePoints;
export const MAX_TTS_CODEPOINTS = TTS_REQUEST_LIMITS.maxCodePoints;
export const DEFAULT_MAX_TTS_CODEPOINTS = TTS_REQUEST_LIMITS.defaultMaxCodePoints;

export interface WordTiming {
  /** Timeline item text in source order. */
  text: string;
  /** Relative start from the beginning of the audio. */
  startMs: number;
  /** Spoken duration; punctuation may legitimately have zero duration. */
  durationMs: number;
}

/** Validated, normalized synthesis input accepted by a provider. */
export interface ProviderRequest {
  text: string;
  language: TargetLanguage;
  rate: number;
  correlationId: string;
}

/** Complete provider output before cache publication/API projection. */
export interface ProviderArtifact {
  provider: TtsProvider;
  model: string;
  voice: string;
  routingVersion: string;
  audio: Buffer;
  durationMs: number;
  timings: WordTiming[];
}

/** Public successful result shape retained by the existing TTS API. */
export interface TtsResult {
  audioUrl: string;
  timings: WordTiming[];
  cached: boolean;
  voice: string;
  audioBytes: number;
  provider: TtsProvider;
}

/**
 * The only reason codes allowed to cross provider-chain/observability
 * boundaries. No upstream message, response body, learner text, or credential
 * material may be attached to these values.
 */
export const FALLBACK_REASONS = [
  'disabled',
  'missing_secret',
  'invalid_host',
  'invalid_routing',
  'invalid_cost_config',
  'short_window',
  'daily_requests',
  'daily_characters',
  'concurrency',
  'timeout',
  'upstream_auth',
  'upstream_model',
  'upstream_status',
  'invalid_content_type',
  'invalid_audio',
  'invalid_duration',
  'invalid_timeline',
  'edge_failure',
] as const;

export type FallbackReason = (typeof FALLBACK_REASONS)[number];

export const AVAILABILITY_REASONS = [
  'disabled',
  'missing_secret',
  'invalid_host',
  'invalid_routing',
  'invalid_cost_config',
] as const satisfies readonly FallbackReason[];
export type AvailabilityReason = (typeof AVAILABILITY_REASONS)[number];

export const COST_DENIAL_REASONS = [
  'invalid_cost_config',
  'short_window',
  'daily_requests',
  'daily_characters',
  'concurrency',
] as const satisfies readonly FallbackReason[];
export type CostDenialReason = (typeof COST_DENIAL_REASONS)[number];

/** Availability is explicit and cannot carry an unbounded explanation. */
export type ProviderAvailability =
  | { readonly available: true }
  | { readonly available: false; readonly reason: AvailabilityReason };

export type ProviderAvailabilityByLanguage = Readonly<
  Record<TargetLanguage, ProviderAvailability>
>;

export interface TtsCostLimits {
  readonly shortWindowSeconds: number;
  readonly shortWindowRequests: number;
  readonly dailyRequests: number;
  readonly dailyCharacters: number;
  readonly globalConcurrency: number;
}

/**
 * Safe, serializable SiliconFlow runtime state. Secret material is deliberately
 * absent and must remain encapsulated by the runtime-config implementation.
 */
export interface SiliconFlowRuntimeConfig {
  readonly enabled: boolean;
  readonly availability: ProviderAvailability;
  readonly apiHost: 'api.siliconflow.com' | null;
  readonly routingVersion: string | null;
  readonly timeoutMs: number | null;
  readonly maxAudioBytes: number | null;
  readonly costLimits: TtsCostLimits | null;
}

/** Backend runtime configuration safe for descriptions and diagnostics. */
export interface TtsRuntimeConfig {
  readonly maxCodePoints: number;
  readonly cacheDirectory: string;
  readonly siliconflow: SiliconFlowRuntimeConfig;
}

export type TtsLeaseState = 'reserved' | 'started' | 'released' | 'expired';

/**
 * An opaque, idempotent concurrency/quota lease. Implementations expose no
 * user identity, request text, provider response, or credential material.
 */
export interface TtsLease {
  readonly id: string;
  readonly state: TtsLeaseState;
  markStarted(): boolean;
  release(): boolean;
}

export type TtsLeaseDecision =
  | { readonly granted: true; readonly lease: TtsLease }
  | { readonly granted: false; readonly reason: CostDenialReason };

export const TTS_VALIDATION_CODES = [
  'invalid_request',
  'empty_text',
  'text_too_long',
  'invalid_language',
  'invalid_rate',
  'routing_override',
] as const;
export type TtsValidationCode = (typeof TTS_VALIDATION_CODES)[number];

const VALIDATION_MESSAGES: Readonly<Record<TtsValidationCode, string>> = Object.freeze({
  invalid_request: '无效的语音合成请求',
  empty_text: '朗读内容为空',
  text_too_long: '朗读内容过长',
  invalid_language: '不支持的目标语言',
  invalid_rate: '无效的朗读速率',
  routing_override: '不允许覆盖语音路由',
});

/** A bounded client validation error with no arbitrary details or cause. */
export class TtsValidationError extends Error {
  readonly name = 'TtsValidationError';
  readonly status = 400;
  readonly error = 'invalid_tts_request';

  constructor(readonly code: TtsValidationCode) {
    super(VALIDATION_MESSAGES[code]);
  }

  toJSON(): Readonly<{ error: string; message: string; code: TtsValidationCode }> {
    return { error: this.error, message: this.message, code: this.code };
  }
}

/** Internal provider failure carrying only allowlisted, non-sensitive fields. */
export class ProviderFailure extends Error {
  readonly name = 'ProviderFailure';
  readonly retryable = true;

  constructor(
    readonly provider: TtsProvider,
    readonly reason: FallbackReason,
  ) {
    super(`TTS provider failed: ${reason}`);
  }

  toJSON(): Readonly<{
    name: string;
    provider: TtsProvider;
    reason: FallbackReason;
    retryable: true;
  }> {
    return {
      name: this.name,
      provider: this.provider,
      reason: this.reason,
      retryable: this.retryable,
    };
  }
}

/** Generic terminal server-provider failure safe for API projection. */
export class RetryableTtsUnavailableError extends Error {
  readonly name = 'RetryableTtsUnavailableError';
  readonly status = 503;
  readonly error = 'tts_unavailable';

  constructor() {
    super('语音服务暂时不可用，请稍后重试');
  }

  toJSON(): Readonly<{ error: string; message: string }> {
    return { error: this.error, message: this.message };
  }
}
