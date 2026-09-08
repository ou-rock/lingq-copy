import { readFileSync, statSync } from 'fs';
import path from 'path';
import { getDataDirectory } from '../../runtime-paths';
import {
  ModelRouter,
  SILICONFLOW_API_HOST,
} from './model-router';
import {
  TARGET_LANGUAGES,
  TTS_REQUEST_LIMITS,
  type AvailabilityReason,
  type ProviderAvailability,
  type ProviderAvailabilityByLanguage,
  type TargetLanguage,
  type TtsCostLimits,
  type TtsRuntimeConfig,
} from './tts-types';

export const TTS_RUNTIME_CONFIG_BOUNDS = Object.freeze({
  timeoutMs: Object.freeze({ min: 1_000, max: 60_000 }),
  maxAudioBytes: Object.freeze({ min: 1_048_576, max: 67_108_864 }),
  maxCodePoints: Object.freeze({ min: 1, max: 4_000 }),
  shortWindowSeconds: Object.freeze({ min: 1, max: 3_600 }),
  shortWindowRequests: Object.freeze({ min: 1, max: 100 }),
  dailyRequests: Object.freeze({ min: 1, max: 10_000 }),
  dailyCharacters: Object.freeze({ min: 1, max: 10_000_000 }),
  globalConcurrency: Object.freeze({ min: 1, max: 100 }),
} as const);

export const TTS_RUNTIME_ENV_KEYS = Object.freeze({
  enabled: 'SILICONFLOW_TTS_ENABLED',
  apiKey: 'SILICONFLOW_API_KEY',
  apiHost: 'SILICONFLOW_API_HOST',
  routingVersion: 'TTS_ROUTING_VERSION',
  rotationAttestationReference: 'SILICONFLOW_ROTATION_ATTESTATION_REF',
  timeoutMs: 'SILICONFLOW_TIMEOUT_MS',
  maxAudioBytes: 'TTS_MAX_AUDIO_BYTES',
  maxCodePoints: 'TTS_MAX_CODEPOINTS',
  shortWindowSeconds: 'TTS_SHORT_WINDOW_SECONDS',
  shortWindowRequests: 'TTS_SHORT_WINDOW_REQUESTS',
  dailyRequests: 'TTS_DAILY_REQUESTS',
  dailyCharacters: 'TTS_DAILY_CHARACTERS',
  globalConcurrency: 'TTS_GLOBAL_CONCURRENCY',
  cacheDirectory: 'TTS_CACHE_DIR',
} as const);

const ROUTING_VERSION_PATTERN =
  /^(?:[A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9._-]{0,126}[A-Za-z0-9])$/;
const RFC3339_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?(?:Z|[+-]\d{2}:\d{2})$/;
const MAX_SECRET_LENGTH = 4_096;
const MAX_REFERENCE_LENGTH = 1_024;
const MAX_ATTESTATION_BYTES = 16 * 1_024;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/;
const AVAILABLE = Object.freeze({ available: true } as const);

type RuntimeEnvironment = Readonly<Record<string, string | undefined>>;

export interface RotationAttestation {
  readonly status: 'revoked-and-rotated';
  readonly timestamp: string;
}

export interface TtsRuntimeConfigDescription {
  readonly siliconflow: Readonly<{
    enabled: boolean;
    availability: ProviderAvailability;
    languages: ProviderAvailabilityByLanguage;
  }>;
}

export interface TtsRuntimeConfigHandle {
  /** Backend-only, non-secret settings consumed by the TTS orchestrator. */
  readonly runtimeConfig: TtsRuntimeConfig;
  /** Backend-only frozen router. It has no model, voice, URL, or client override API. */
  readonly modelRouter: ModelRouter;
  readonly languageAvailability: ProviderAvailabilityByLanguage;
  /** The only representation suitable for logs or JSON serialization. */
  describeConfig(): TtsRuntimeConfigDescription;
  /**
   * Gives backend provider code temporary access without making the Secret an
   * enumerable property or part of a return/config object.
   */
  withSiliconFlowSecret<T>(consumer: (apiKey: string) => T): T | null;
  toJSON(): TtsRuntimeConfigDescription;
}

export interface LoadTtsRuntimeConfigOptions {
  readonly env?: RuntimeEnvironment;
  readonly routingDirectory?: string;
  readonly dataDirectory?: string;
  /** Cloud Secret injection may supply this reader instead of process.env. */
  readonly readSecret?: () => string | undefined;
  /** Cloud/local control-plane evidence resolver; its result is strictly parsed. */
  readonly resolveRotationAttestation?: (reference: string) => unknown;
  readonly now?: Date;
}

interface ParsedInteger {
  readonly valid: boolean;
  readonly value: number;
}

interface ParsedPath {
  readonly valid: boolean;
  readonly value: string;
}

interface ParsedRuntimeValues {
  readonly valid: boolean;
  readonly maxCodePoints: number;
  readonly cacheDirectory: string;
  readonly timeoutMs: number;
  readonly maxAudioBytes: number;
  readonly costLimits: TtsCostLimits;
}

function unavailable(reason: AvailabilityReason): ProviderAvailability {
  return Object.freeze({ available: false, reason });
}

function languageAvailabilityFor(
  availability: ProviderAvailability,
): ProviderAvailabilityByLanguage {
  return Object.freeze(
    Object.fromEntries(
      TARGET_LANGUAGES.map((language) => [language, availability]),
    ) as Record<TargetLanguage, ProviderAvailability>,
  );
}

function parseStrictInteger(
  value: string | undefined,
  min: number,
  max: number,
  defaultValue?: number,
): ParsedInteger {
  if (value === undefined) {
    return defaultValue === undefined
      ? { valid: false, value: min }
      : { valid: true, value: defaultValue };
  }
  if (!/^(?:0|[1-9]\d*)$/.test(value)) return { valid: false, value: min };
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= min && parsed <= max
    ? { valid: true, value: parsed }
    : { valid: false, value: min };
}

function parseCacheDirectory(
  value: string | undefined,
  defaultDirectory: string,
): ParsedPath {
  if (value === undefined) return { valid: true, value: defaultDirectory };
  if (
    value.length < 1 ||
    value.length > 4_096 ||
    value !== value.trim() ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return { valid: false, value: defaultDirectory };
  }
  return { valid: true, value: path.resolve(value) };
}

function parseRuntimeValues(
  env: RuntimeEnvironment,
  defaultCacheDirectory: string,
): ParsedRuntimeValues {
  const maxCodePoints = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.maxCodePoints],
    TTS_RUNTIME_CONFIG_BOUNDS.maxCodePoints.min,
    TTS_RUNTIME_CONFIG_BOUNDS.maxCodePoints.max,
    TTS_REQUEST_LIMITS.defaultMaxCodePoints,
  );
  const timeoutMs = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.timeoutMs],
    TTS_RUNTIME_CONFIG_BOUNDS.timeoutMs.min,
    TTS_RUNTIME_CONFIG_BOUNDS.timeoutMs.max,
  );
  const maxAudioBytes = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.maxAudioBytes],
    TTS_RUNTIME_CONFIG_BOUNDS.maxAudioBytes.min,
    TTS_RUNTIME_CONFIG_BOUNDS.maxAudioBytes.max,
  );
  const shortWindowSeconds = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.shortWindowSeconds],
    TTS_RUNTIME_CONFIG_BOUNDS.shortWindowSeconds.min,
    TTS_RUNTIME_CONFIG_BOUNDS.shortWindowSeconds.max,
  );
  const shortWindowRequests = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.shortWindowRequests],
    TTS_RUNTIME_CONFIG_BOUNDS.shortWindowRequests.min,
    TTS_RUNTIME_CONFIG_BOUNDS.shortWindowRequests.max,
  );
  const dailyRequests = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.dailyRequests],
    TTS_RUNTIME_CONFIG_BOUNDS.dailyRequests.min,
    TTS_RUNTIME_CONFIG_BOUNDS.dailyRequests.max,
  );
  const dailyCharacters = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.dailyCharacters],
    TTS_RUNTIME_CONFIG_BOUNDS.dailyCharacters.min,
    TTS_RUNTIME_CONFIG_BOUNDS.dailyCharacters.max,
  );
  const globalConcurrency = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.globalConcurrency],
    TTS_RUNTIME_CONFIG_BOUNDS.globalConcurrency.min,
    TTS_RUNTIME_CONFIG_BOUNDS.globalConcurrency.max,
  );
  const cacheDirectory = parseCacheDirectory(
    env[TTS_RUNTIME_ENV_KEYS.cacheDirectory],
    defaultCacheDirectory,
  );

  const valid = [
    maxCodePoints,
    timeoutMs,
    maxAudioBytes,
    shortWindowSeconds,
    shortWindowRequests,
    dailyRequests,
    dailyCharacters,
    globalConcurrency,
    cacheDirectory,
  ].every((entry) => entry.valid);

  return {
    valid,
    maxCodePoints: maxCodePoints.value,
    cacheDirectory: cacheDirectory.value,
    timeoutMs: timeoutMs.value,
    maxAudioBytes: maxAudioBytes.value,
    costLimits: Object.freeze({
      shortWindowSeconds: shortWindowSeconds.value,
      shortWindowRequests: shortWindowRequests.value,
      dailyRequests: dailyRequests.value,
      dailyCharacters: dailyCharacters.value,
      globalConcurrency: globalConcurrency.value,
    }),
  };
}

function isValidSecret(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_SECRET_LENGTH &&
    value === value.trim() &&
    !CONTROL_CHARACTER_PATTERN.test(value)
  );
}

function isValidReference(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_REFERENCE_LENGTH &&
    value === value.trim() &&
    !CONTROL_CHARACTER_PATTERN.test(value)
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function defaultAttestationResolver(reference: string): unknown {
  const metadata = statSync(reference);
  if (!metadata.isFile() || metadata.size > MAX_ATTESTATION_BYTES) {
    throw new Error('invalid_attestation');
  }
  const source = readFileSync(reference, 'utf8');
  if (Buffer.byteLength(source, 'utf8') > MAX_ATTESTATION_BYTES) {
    throw new Error('invalid_attestation');
  }
  return JSON.parse(source) as unknown;
}

function isValidRotationAttestation(
  value: unknown,
  now: Date,
): value is RotationAttestation {
  if (!isPlainRecord(value)) return false;
  const keys = Object.keys(value);
  if (keys.length !== 2 || !keys.includes('status') || !keys.includes('timestamp')) {
    return false;
  }
  if (value.status !== 'revoked-and-rotated' || typeof value.timestamp !== 'string') {
    return false;
  }
  if (!RFC3339_PATTERN.test(value.timestamp)) return false;
  const timestamp = Date.parse(value.timestamp);
  return (
    Number.isFinite(timestamp) &&
    Number.isFinite(now.getTime()) &&
    timestamp <= now.getTime()
  );
}

function immutableRuntimeConfig(
  maxCodePoints: number,
  cacheDirectory: string,
  siliconflow: TtsRuntimeConfig['siliconflow'],
): TtsRuntimeConfig {
  return Object.freeze({
    maxCodePoints,
    cacheDirectory,
    siliconflow: Object.freeze(siliconflow),
  });
}

function unavailableRouter(): ModelRouter {
  return ModelRouter.fromJson('{}');
}

class LoadedTtsRuntimeConfig implements TtsRuntimeConfigHandle {
  readonly #runtimeConfig: TtsRuntimeConfig;
  readonly #modelRouter: ModelRouter;
  readonly #languageAvailability: ProviderAvailabilityByLanguage;
  readonly #apiKey: string | null;
  readonly #description: TtsRuntimeConfigDescription;

  constructor(
    runtimeConfig: TtsRuntimeConfig,
    modelRouter: ModelRouter,
    languageAvailability: ProviderAvailabilityByLanguage,
    apiKey: string | null,
  ) {
    this.#runtimeConfig = runtimeConfig;
    this.#modelRouter = modelRouter;
    this.#languageAvailability = languageAvailability;
    this.#apiKey = apiKey;
    this.#description = Object.freeze({
      siliconflow: Object.freeze({
        enabled: runtimeConfig.siliconflow.enabled,
        availability: runtimeConfig.siliconflow.availability,
        languages: languageAvailability,
      }),
    });
    Object.freeze(this);
  }

  get runtimeConfig(): TtsRuntimeConfig {
    return this.#runtimeConfig;
  }

  get modelRouter(): ModelRouter {
    return this.#modelRouter;
  }

  get languageAvailability(): ProviderAvailabilityByLanguage {
    return this.#languageAvailability;
  }

  describeConfig(): TtsRuntimeConfigDescription {
    return this.#description;
  }

  withSiliconFlowSecret<T>(consumer: (apiKey: string) => T): T | null {
    if (!this.#runtimeConfig.siliconflow.availability.available || this.#apiKey === null) {
      return null;
    }
    return consumer(this.#apiKey);
  }

  toJSON(): TtsRuntimeConfigDescription {
    return this.#description;
  }
}

function disabledHandle(
  reason: 'disabled' | 'missing_secret' | 'invalid_host' | 'invalid_routing' | 'invalid_cost_config',
  maxCodePoints: number,
  cacheDirectory: string,
  router = unavailableRouter(),
): TtsRuntimeConfigHandle {
  const availability = unavailable(reason);
  return new LoadedTtsRuntimeConfig(
    immutableRuntimeConfig(maxCodePoints, cacheDirectory, {
      enabled: false,
      availability,
      apiHost: null,
      routingVersion: null,
      timeoutMs: null,
      maxAudioBytes: null,
      costLimits: null,
    }),
    router,
    languageAvailabilityFor(availability),
    null,
  );
}

function validateConfiguredHost(value: string | undefined): boolean {
  if (value === undefined) return true;
  return (
    value.length > 0 &&
    value === value.trim() &&
    !CONTROL_CHARACTER_PATTERN.test(value) &&
    value.toLowerCase() === SILICONFLOW_API_HOST
  );
}

/**
 * Loads one immutable backend-only TTS configuration. SiliconFlow starts
 * unavailable unless every non-secret control, rotation attestation, frozen
 * route, and backend Secret passes validation. Edge configuration is never
 * disabled or mutated by this loader.
 */
export function loadTtsRuntimeConfig(
  options: LoadTtsRuntimeConfigOptions = {},
): TtsRuntimeConfigHandle {
  const env = options.env ?? process.env;
  const dataDirectory = options.dataDirectory ?? getDataDirectory();
  const defaultCacheDirectory = path.join(dataDirectory, 'tts-cache');
  const configuredMaxCodePoints = parseStrictInteger(
    env[TTS_RUNTIME_ENV_KEYS.maxCodePoints],
    TTS_RUNTIME_CONFIG_BOUNDS.maxCodePoints.min,
    TTS_RUNTIME_CONFIG_BOUNDS.maxCodePoints.max,
    TTS_REQUEST_LIMITS.defaultMaxCodePoints,
  );
  const configuredCacheDirectory = parseCacheDirectory(
    env[TTS_RUNTIME_ENV_KEYS.cacheDirectory],
    defaultCacheDirectory,
  );
  const enabledValue = env[TTS_RUNTIME_ENV_KEYS.enabled];

  if (enabledValue === undefined || enabledValue === 'false') {
    return disabledHandle(
      'disabled',
      configuredMaxCodePoints.value,
      configuredCacheDirectory.value,
    );
  }
  if (enabledValue !== 'true') {
    return disabledHandle(
      'disabled',
      configuredMaxCodePoints.value,
      configuredCacheDirectory.value,
    );
  }

  const parsed = parseRuntimeValues(env, defaultCacheDirectory);
  if (!parsed.valid) {
    return disabledHandle(
      'invalid_cost_config',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
    );
  }

  if (!validateConfiguredHost(env[TTS_RUNTIME_ENV_KEYS.apiHost])) {
    return disabledHandle('invalid_host', parsed.maxCodePoints, parsed.cacheDirectory);
  }

  const routingVersion = env[TTS_RUNTIME_ENV_KEYS.routingVersion];
  if (routingVersion === undefined || !ROUTING_VERSION_PATTERN.test(routingVersion)) {
    return disabledHandle('invalid_routing', parsed.maxCodePoints, parsed.cacheDirectory);
  }

  const routingDirectory = options.routingDirectory ?? path.resolve(
    __dirname,
    '..',
    '..',
    '..',
    'config',
    'tts-routing',
  );
  const router = ModelRouter.fromFile(path.join(routingDirectory, `${routingVersion}.json`));
  if (router.routingVersion === null) {
    const routeAvailability = router.isAvailable(TARGET_LANGUAGES[0]);
    const reason =
      !routeAvailability.available && routeAvailability.reason === 'invalid_host'
        ? 'invalid_host'
        : 'invalid_routing';
    return disabledHandle(reason, parsed.maxCodePoints, parsed.cacheDirectory, router);
  }
  if (router.routingVersion !== routingVersion) {
    return disabledHandle(
      'invalid_routing',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }

  const languages = Object.freeze(
    Object.fromEntries(
      TARGET_LANGUAGES.map((language) => [language, router.isAvailable(language)]),
    ) as Record<TargetLanguage, ProviderAvailability>,
  );
  if (!TARGET_LANGUAGES.some((language) => languages[language].available)) {
    return disabledHandle(
      'invalid_routing',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }

  const attestationReference = env[TTS_RUNTIME_ENV_KEYS.rotationAttestationReference];
  if (!isValidReference(attestationReference)) {
    return disabledHandle(
      'missing_secret',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }

  let attestation: unknown;
  try {
    const resolver = options.resolveRotationAttestation ?? defaultAttestationResolver;
    attestation = resolver(attestationReference);
  } catch {
    return disabledHandle(
      'missing_secret',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }
  if (!isValidRotationAttestation(attestation, options.now ?? new Date())) {
    return disabledHandle(
      'missing_secret',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }

  let apiKey: string | undefined;
  try {
    apiKey = options.readSecret
      ? options.readSecret()
      : env[TTS_RUNTIME_ENV_KEYS.apiKey];
  } catch {
    return disabledHandle(
      'missing_secret',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }
  if (!isValidSecret(apiKey)) {
    return disabledHandle(
      'missing_secret',
      parsed.maxCodePoints,
      parsed.cacheDirectory,
      router,
    );
  }

  const runtimeConfig = immutableRuntimeConfig(
    parsed.maxCodePoints,
    parsed.cacheDirectory,
    {
      enabled: true,
      availability: AVAILABLE,
      apiHost: SILICONFLOW_API_HOST,
      routingVersion,
      timeoutMs: parsed.timeoutMs,
      maxAudioBytes: parsed.maxAudioBytes,
      costLimits: parsed.costLimits,
    },
  );

  return new LoadedTtsRuntimeConfig(runtimeConfig, router, languages, apiKey);
}
