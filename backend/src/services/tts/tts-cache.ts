import { createHash } from 'crypto';
import { TextDecoder } from 'util';
import {
  MAX_TTS_CODEPOINTS,
  TARGET_LANGUAGES,
  TTS_PROVIDERS,
  type TargetLanguage,
  type TtsProvider,
  type WordTiming,
} from './tts-types';

export const TTS_CACHE_METADATA_SCHEMA_VERSION = 2 as const;
export const MAX_TTS_CACHE_METADATA_BYTES = 1024 * 1024;
export const MAX_TTS_CACHE_AUDIO_BYTES = 64 * 1024 * 1024;
export const MAX_TTS_CACHE_DURATION_MS = 24 * 60 * 60 * 1000;
export const MAX_TTS_CACHE_TIMINGS = 20_000;
export const MAX_TTS_CACHE_ROUTES = 1_000;

const CACHE_IDENTITY_DOMAIN = Buffer.from('lingq-tts-cache-identity-v2', 'utf8');
const CACHE_ID_PATTERN = /^[a-f0-9]{32}$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const RELEASE_IDENTIFIER_PATTERN =
  /^(?:[A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9._-]{0,126}[A-Za-z0-9])$/;
const PROVIDER_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,255}$/;
const CANONICAL_UTC_TIMESTAMP_PATTERN =
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d\.\d{3}Z$/;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001F\u007F-\u009F]/;
const WHITESPACE_ONLY_PATTERN = /^\p{White_Space}+$/u;
const UTF8_BOM = '\uFEFF';

const METADATA_KEYS = [
  'schemaVersion',
  'cacheId',
  'identitySha256',
  'provider',
  'routingVersion',
  'model',
  'voice',
  'language',
  'rate',
  'audioFile',
  'audioBytes',
  'audioSha256',
  'durationMs',
  'timings',
  'createdAt',
] as const;

const TIMING_KEYS = ['text', 'startMs', 'durationMs'] as const;
const TARGET_LANGUAGE_SET = new Set<string>(TARGET_LANGUAGES);
const TTS_PROVIDER_SET = new Set<string>(TTS_PROVIDERS);

export interface CacheIdentityInput {
  readonly provider: TtsProvider;
  readonly routingVersion: string;
  readonly model: string;
  readonly voice: string;
  readonly language: TargetLanguage;
  readonly rate: number;
  readonly normalizedText: string;
}

/** Safe identity projection. The canonical bytes and normalized text never escape. */
export interface CacheIdentity {
  readonly cacheId: string;
  readonly identitySha256: string;
  readonly canonicalRate: string;
}

export interface TtsCacheRoute {
  readonly provider: TtsProvider;
  readonly routingVersion: string;
  readonly model: string;
  readonly voice: string;
  readonly language: TargetLanguage;
}

export interface TtsCacheMetadataV2 {
  readonly schemaVersion: typeof TTS_CACHE_METADATA_SCHEMA_VERSION;
  readonly cacheId: string;
  readonly identitySha256: string;
  readonly provider: TtsProvider;
  readonly routingVersion: string;
  readonly model: string;
  readonly voice: string;
  readonly language: TargetLanguage;
  readonly rate: number;
  readonly audioFile: `${string}.mp3`;
  readonly audioBytes: number;
  readonly audioSha256: string;
  readonly durationMs: number;
  readonly timings: readonly Readonly<WordTiming>[];
  readonly createdAt: string;
}

/**
 * Trusted validation policy supplied by runtime configuration and frozen routes.
 * Metadata is never allowed to establish its own model/voice/routing allowlist.
 */
export interface TtsCacheMetadataValidationPolicy {
  readonly allowedRoutes: readonly TtsCacheRoute[];
  readonly maxAudioBytes: number;
  readonly maxDurationMs: number;
  readonly maxTimings?: number;
  /** Maximum aggregate UTF-8 bytes across all WordTiming.text values. */
  readonly maxTimingTextBytes?: number;
  readonly maxMetadataBytes?: number;
}

interface NormalizedValidationPolicy {
  readonly allowedRoutes: readonly TtsCacheRoute[];
  readonly maxAudioBytes: number;
  readonly maxDurationMs: number;
  readonly maxTimings: number;
  readonly maxTimingTextBytes: number;
  readonly maxMetadataBytes: number;
}

function isTargetLanguage(value: unknown): value is TargetLanguage {
  return typeof value === 'string' && TARGET_LANGUAGE_SET.has(value);
}

function isTtsProvider(value: unknown): value is TtsProvider {
  return typeof value === 'string' && TTS_PROVIDER_SET.has(value);
}

function isReleaseIdentifier(value: unknown): value is string {
  return typeof value === 'string' && RELEASE_IDENTIFIER_PATTERN.test(value);
}

function isProviderIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    PROVIDER_IDENTIFIER_PATTERN.test(value) &&
    !value.toLowerCase().includes('.cn')
  );
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasExactKeys(
  value: Record<string, unknown>,
  expectedKeys: readonly string[],
): boolean {
  const actualKeys = Object.keys(value);
  if (actualKeys.length !== expectedKeys.length) return false;
  const expected = new Set(expectedKeys);
  return actualKeys.every((key) => expected.has(key));
}

function isPositiveSafeInteger(value: unknown, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value > 0 &&
    value <= maximum
  );
}

function isFiniteNonNegative(value: unknown, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    !Object.is(value, -0) &&
    value >= 0 &&
    value <= maximum
  );
}

function isFinitePositive(value: unknown, maximum: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= maximum
  );
}

function isValidRoute(route: unknown): route is TtsCacheRoute {
  return (
    isPlainRecord(route) &&
    isTtsProvider(route.provider) &&
    isReleaseIdentifier(route.routingVersion) &&
    isProviderIdentifier(route.model) &&
    isProviderIdentifier(route.voice) &&
    isTargetLanguage(route.language)
  );
}

function normalizeValidationPolicy(
  policy: TtsCacheMetadataValidationPolicy,
): NormalizedValidationPolicy | null {
  try {
    if (
      !policy ||
      !Array.isArray(policy.allowedRoutes) ||
      policy.allowedRoutes.length < 1 ||
      policy.allowedRoutes.length > MAX_TTS_CACHE_ROUTES ||
      !policy.allowedRoutes.every(isValidRoute) ||
      !isPositiveSafeInteger(policy.maxAudioBytes, MAX_TTS_CACHE_AUDIO_BYTES) ||
      !isFinitePositive(policy.maxDurationMs, MAX_TTS_CACHE_DURATION_MS)
    ) {
      return null;
    }

    const maxTimings = policy.maxTimings ?? MAX_TTS_CACHE_TIMINGS;
    const maxTimingTextBytes =
      policy.maxTimingTextBytes ?? MAX_TTS_CACHE_METADATA_BYTES;
    const maxMetadataBytes = policy.maxMetadataBytes ?? MAX_TTS_CACHE_METADATA_BYTES;

    if (
      !isPositiveSafeInteger(maxTimings, MAX_TTS_CACHE_TIMINGS) ||
      !isPositiveSafeInteger(maxTimingTextBytes, MAX_TTS_CACHE_METADATA_BYTES) ||
      !isPositiveSafeInteger(maxMetadataBytes, MAX_TTS_CACHE_METADATA_BYTES)
    ) {
      return null;
    }

    return {
      allowedRoutes: policy.allowedRoutes,
      maxAudioBytes: policy.maxAudioBytes,
      maxDurationMs: policy.maxDurationMs,
      maxTimings,
      maxTimingTextBytes,
      maxMetadataBytes,
    };
  } catch {
    return null;
  }
}

/**
 * Produces one unambiguous decimal representation for every accepted API rate.
 * Invalid and non-finite values fail before cache identity derivation.
 */
export function canonicalizeCacheRate(rate: number): string {
  if (!Number.isFinite(rate) || rate <= 0.5 || rate > 2 || Object.is(rate, -0)) {
    throw new RangeError('Invalid TTS cache rate');
  }
  return String(rate);
}

function lengthPrefix(value: string): Buffer {
  const encoded = Buffer.from(value, 'utf8');
  const size = Buffer.allocUnsafe(4);
  size.writeUInt32BE(encoded.length, 0);
  return Buffer.concat([size, encoded]);
}

function validateIdentityInput(input: CacheIdentityInput): string {
  if (
    !input ||
    !isTtsProvider(input.provider) ||
    !isReleaseIdentifier(input.routingVersion) ||
    !isProviderIdentifier(input.model) ||
    !isProviderIdentifier(input.voice) ||
    !isTargetLanguage(input.language) ||
    typeof input.normalizedText !== 'string' ||
    input.normalizedText.length === 0 ||
    input.normalizedText.trim() !== input.normalizedText ||
    Array.from(input.normalizedText).length > MAX_TTS_CODEPOINTS
  ) {
    throw new RangeError('Invalid TTS cache identity input');
  }
  return canonicalizeCacheRate(input.rate);
}

/**
 * Derives a provider-aware opaque identity from fixed-order, UTF-8 byte-length-
 * prefixed fields. Only the digest and its URL-compatible prefix are returned.
 */
export function deriveCacheIdentity(input: CacheIdentityInput): CacheIdentity {
  const canonicalRate = validateIdentityInput(input);
  const fields = [
    input.provider,
    input.routingVersion,
    input.model,
    input.voice,
    input.language,
    canonicalRate,
    input.normalizedText,
  ] as const;

  const identitySha256 = createHash('sha256')
    .update(
      Buffer.concat([
        lengthPrefix(CACHE_IDENTITY_DOMAIN.toString('utf8')),
        ...fields.map(lengthPrefix),
      ]),
    )
    .digest('hex');

  return Object.freeze({
    cacheId: identitySha256.slice(0, 32),
    identitySha256,
    canonicalRate,
  });
}

function routeIsAllowed(
  metadata: Readonly<{
    provider: TtsProvider;
    routingVersion: string;
    model: string;
    voice: string;
    language: TargetLanguage;
  }>,
  allowedRoutes: readonly TtsCacheRoute[],
): boolean {
  return allowedRoutes.some(
    (route) =>
      route.provider === metadata.provider &&
      route.routingVersion === metadata.routingVersion &&
      route.model === metadata.model &&
      route.voice === metadata.voice &&
      route.language === metadata.language,
  );
}

function isCanonicalUtcTimestamp(value: unknown): value is string {
  if (typeof value !== 'string' || !CANONICAL_UTC_TIMESTAMP_PATTERN.test(value)) {
    return false;
  }
  const milliseconds = Date.parse(value);
  return Number.isFinite(milliseconds) && new Date(milliseconds).toISOString() === value;
}

function validateTimings(
  value: unknown,
  durationMs: number,
  policy: NormalizedValidationPolicy,
): readonly Readonly<WordTiming>[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > policy.maxTimings) {
    return null;
  }

  const timings: Readonly<WordTiming>[] = [];
  let previousStart = 0;
  let aggregateTextBytes = 0;

  for (const candidate of value) {
    if (!isPlainRecord(candidate) || !hasExactKeys(candidate, TIMING_KEYS)) {
      return null;
    }
    if (
      typeof candidate.text !== 'string' ||
      candidate.text.length === 0 ||
      WHITESPACE_ONLY_PATTERN.test(candidate.text) ||
      CONTROL_CHARACTER_PATTERN.test(candidate.text)
    ) {
      return null;
    }

    const textBytes = Buffer.byteLength(candidate.text, 'utf8');
    aggregateTextBytes += textBytes;
    if (
      textBytes === 0 ||
      aggregateTextBytes > policy.maxTimingTextBytes ||
      !isFiniteNonNegative(candidate.startMs, durationMs) ||
      !isFiniteNonNegative(candidate.durationMs, durationMs) ||
      candidate.startMs < previousStart ||
      candidate.startMs + candidate.durationMs > durationMs
    ) {
      return null;
    }

    timings.push(
      Object.freeze({
        text: candidate.text,
        startMs: candidate.startMs,
        durationMs: candidate.durationMs,
      }),
    );
    previousStart = candidate.startMs;
  }

  return Object.freeze(timings);
}

function validateMetadata(
  value: unknown,
  policy: NormalizedValidationPolicy,
): TtsCacheMetadataV2 | null {
  try {
    if (!isPlainRecord(value) || !hasExactKeys(value, METADATA_KEYS)) return null;
    if (value.schemaVersion !== TTS_CACHE_METADATA_SCHEMA_VERSION) return null;
    if (typeof value.cacheId !== 'string' || !CACHE_ID_PATTERN.test(value.cacheId)) {
      return null;
    }
    if (
      typeof value.identitySha256 !== 'string' ||
      !SHA256_PATTERN.test(value.identitySha256) ||
      value.cacheId !== value.identitySha256.slice(0, 32)
    ) {
      return null;
    }
    if (
      !isTtsProvider(value.provider) ||
      !isReleaseIdentifier(value.routingVersion) ||
      !isProviderIdentifier(value.model) ||
      !isProviderIdentifier(value.voice) ||
      !isTargetLanguage(value.language)
    ) {
      return null;
    }

    let canonicalRate: string;
    try {
      canonicalRate = canonicalizeCacheRate(value.rate as number);
    } catch {
      return null;
    }
    if (Number(canonicalRate) !== value.rate) return null;

    const expectedAudioFile = `${value.cacheId}.mp3` as `${string}.mp3`;
    if (value.audioFile !== expectedAudioFile) return null;
    if (!isPositiveSafeInteger(value.audioBytes, policy.maxAudioBytes)) return null;
    if (typeof value.audioSha256 !== 'string' || !SHA256_PATTERN.test(value.audioSha256)) {
      return null;
    }
    if (!isFinitePositive(value.durationMs, policy.maxDurationMs)) return null;
    if (!isCanonicalUtcTimestamp(value.createdAt)) return null;

    const route = {
      provider: value.provider,
      routingVersion: value.routingVersion,
      model: value.model,
      voice: value.voice,
      language: value.language,
    };
    if (!routeIsAllowed(route, policy.allowedRoutes)) return null;

    const timings = validateTimings(value.timings, value.durationMs, policy);
    if (!timings) return null;

    return Object.freeze({
      schemaVersion: TTS_CACHE_METADATA_SCHEMA_VERSION,
      cacheId: value.cacheId,
      identitySha256: value.identitySha256,
      provider: value.provider,
      routingVersion: value.routingVersion,
      model: value.model,
      voice: value.voice,
      language: value.language,
      rate: value.rate,
      audioFile: expectedAudioFile,
      audioBytes: value.audioBytes,
      audioSha256: value.audioSha256,
      durationMs: value.durationMs,
      timings,
      createdAt: value.createdAt,
    });
  } catch {
    return null;
  }
}

/** Validates an already-decoded unknown value and returns an immutable safe copy. */
export function parseTtsCacheMetadataV2(
  value: unknown,
  policy: TtsCacheMetadataValidationPolicy,
): TtsCacheMetadataV2 | null {
  const normalizedPolicy = normalizeValidationPolicy(policy);
  return normalizedPolicy ? validateMetadata(value, normalizedPolicy) : null;
}

class DuplicateJsonKeyScanner {
  private offset = 0;
  private duplicate = false;

  constructor(private readonly source: string) {}

  hasDuplicate(): boolean {
    this.skipWhitespace();
    this.scanValue();
    this.skipWhitespace();
    if (this.offset !== this.source.length) throw new Error('invalid_json');
    return this.duplicate;
  }

  private scanValue(): void {
    this.skipWhitespace();
    const character = this.source[this.offset];
    if (character === '{') return this.scanObject();
    if (character === '[') return this.scanArray();
    if (character === '"') {
      this.scanString();
      return;
    }
    if (character === 't') return this.scanLiteral('true');
    if (character === 'f') return this.scanLiteral('false');
    if (character === 'n') return this.scanLiteral('null');
    this.scanNumber();
  }

  private scanObject(): void {
    this.expect('{');
    this.skipWhitespace();
    if (this.source[this.offset] === '}') {
      this.offset += 1;
      return;
    }

    const keys = new Set<string>();
    while (this.offset < this.source.length) {
      this.skipWhitespace();
      const key = this.scanString();
      if (keys.has(key)) this.duplicate = true;
      keys.add(key);
      this.skipWhitespace();
      this.expect(':');
      this.scanValue();
      this.skipWhitespace();
      if (this.source[this.offset] === '}') {
        this.offset += 1;
        return;
      }
      this.expect(',');
    }
    throw new Error('invalid_json');
  }

  private scanArray(): void {
    this.expect('[');
    this.skipWhitespace();
    if (this.source[this.offset] === ']') {
      this.offset += 1;
      return;
    }

    while (this.offset < this.source.length) {
      this.scanValue();
      this.skipWhitespace();
      if (this.source[this.offset] === ']') {
        this.offset += 1;
        return;
      }
      this.expect(',');
    }
    throw new Error('invalid_json');
  }

  private scanString(): string {
    const start = this.offset;
    this.expect('"');
    let escaped = false;
    while (this.offset < this.source.length) {
      const character = this.source[this.offset];
      this.offset += 1;
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        return JSON.parse(this.source.slice(start, this.offset)) as string;
      }
    }
    throw new Error('invalid_json');
  }

  private scanLiteral(literal: 'true' | 'false' | 'null'): void {
    if (this.source.slice(this.offset, this.offset + literal.length) !== literal) {
      throw new Error('invalid_json');
    }
    this.offset += literal.length;
  }

  private scanNumber(): void {
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(
      this.source.slice(this.offset),
    );
    if (!match) throw new Error('invalid_json');
    this.offset += match[0].length;
  }

  private expect(character: string): void {
    if (this.source[this.offset] !== character) throw new Error('invalid_json');
    this.offset += 1;
  }

  private skipWhitespace(): void {
    while (/\s/.test(this.source[this.offset] ?? '')) this.offset += 1;
  }
}

function decodeJsonSource(source: string | Buffer, maximumBytes: number): string | null {
  try {
    const byteLength =
      typeof source === 'string' ? Buffer.byteLength(source, 'utf8') : source.byteLength;
    if (byteLength === 0 || byteLength > maximumBytes) return null;

    if (
      typeof source !== 'string' &&
      source.length >= 3 &&
      source[0] === 0xef &&
      source[1] === 0xbb &&
      source[2] === 0xbf
    ) {
      return null;
    }

    const decoded =
      typeof source === 'string'
        ? source
        : new TextDecoder('utf-8', { fatal: true }).decode(source);
    if (decoded.startsWith(UTF8_BOM)) return null;
    return decoded;
  } catch {
    return null;
  }
}

/** Bounded JSON parser. Every malformed or policy-inconsistent input is a miss. */
export function parseTtsCacheMetadataV2Json(
  source: string | Buffer,
  policy: TtsCacheMetadataValidationPolicy,
): TtsCacheMetadataV2 | null {
  const normalizedPolicy = normalizeValidationPolicy(policy);
  if (!normalizedPolicy) return null;

  const decoded = decodeJsonSource(source, normalizedPolicy.maxMetadataBytes);
  if (decoded === null) return null;

  try {
    if (new DuplicateJsonKeyScanner(decoded).hasDuplicate()) return null;
    return validateMetadata(JSON.parse(decoded) as unknown, normalizedPolicy);
  } catch {
    return null;
  }
}

/** Strict serializer: invalid metadata never produces a cache manifest. */
export function serializeTtsCacheMetadataV2(
  value: unknown,
  policy: TtsCacheMetadataValidationPolicy,
): string | null {
  const normalizedPolicy = normalizeValidationPolicy(policy);
  if (!normalizedPolicy) return null;

  const metadata = validateMetadata(value, normalizedPolicy);
  if (!metadata) return null;

  try {
    const serialized = JSON.stringify(metadata);
    return Buffer.byteLength(serialized, 'utf8') <= normalizedPolicy.maxMetadataBytes
      ? serialized
      : null;
  } catch {
    return null;
  }
}


import fs from 'fs';
import path from 'path';
import { randomBytes } from 'crypto';
import type SqliteDatabase from 'better-sqlite3';
import { Mp3Inspector, type Mp3InspectionResult } from './mp3-inspector';

export const TTS_CACHE_STORE_ERROR_CODES = [
  'invalid_configuration',
  'invalid_entry',
  'lock_unavailable',
  'publication_failed',
] as const;

export type TtsCacheStoreErrorCode = (typeof TTS_CACHE_STORE_ERROR_CODES)[number];

/** Bounded cache failure that cannot carry paths, learner text, or file contents. */
export class TtsCacheStoreError extends Error {
  readonly name = 'TtsCacheStoreError';

  constructor(readonly code: TtsCacheStoreErrorCode) {
    super(`TTS cache operation failed: ${code}`);
  }

  toJSON(): Readonly<{ name: string; code: TtsCacheStoreErrorCode }> {
    return { name: this.name, code: this.code };
  }
}

export const CACHE_PUBLICATION_FAILURE_POINTS = [
  'after_audio_temp_open',
  'after_audio_temp_write',
  'after_audio_temp_fsync',
  'after_metadata_temp_open',
  'after_metadata_temp_write',
  'after_metadata_temp_fsync',
  'after_audio_rename',
  'after_manifest_rename',
  'after_directory_fsync',
] as const;

export type CachePublicationFailurePoint =
  (typeof CACHE_PUBLICATION_FAILURE_POINTS)[number];

export interface TtsCacheStoreOptions {
  readonly cacheDirectory: string;
  readonly policy: TtsCacheMetadataValidationPolicy;
  /** Optional SQLite connection used for user-scoped cache grants. */
  readonly database?: SqliteDatabase.Database;
  readonly inspector?: Pick<Mp3Inspector, 'inspect'>;
  readonly clock?: () => Date;
  readonly failureInjector?: (point: CachePublicationFailurePoint) => void;
  readonly lockRetryCount?: number;
  readonly lockRetryDelayMs?: number;
  readonly staleLockMs?: number;
}

export interface TtsCachePublishInput {
  readonly identity: CacheIdentityInput;
  readonly audio: Buffer;
  readonly durationMs: number;
  readonly timings: readonly Readonly<WordTiming>[];
}

/**
 * A store lookup never returns a legacy path or a public authorization decision.
 * The caller must create/check a user cache grant before exposing audioPath.
 */
export interface TtsCacheEntry {
  readonly metadata: TtsCacheMetadataV2;
  readonly audioPath: string;
  readonly migratedFromLegacy: boolean;
}

type GrantCandidate = TtsCacheEntry | string;

interface CacheGrantRow {
  readonly present: number;
}

interface CachePaths {
  readonly audio: string;
  readonly manifest: string;
  readonly lock: string;
}

type BoundedRead =
  | { readonly kind: 'ok'; readonly bytes: Buffer }
  | { readonly kind: 'missing' }
  | { readonly kind: 'invalid' };

type InspectedEntry =
  | { readonly kind: 'hit'; readonly entry: TtsCacheEntry }
  | { readonly kind: 'missing' }
  | { readonly kind: 'invalid' };

interface CacheLock {
  readonly fd: number;
  readonly inode: number;
  readonly path: string;
}

interface LegacyCandidate {
  readonly audio: Buffer;
  readonly durationMs: number;
  readonly timings: readonly Readonly<WordTiming>[];
}

const MANIFEST_SUFFIX = '.json';
const AUDIO_SUFFIX = '.mp3';
const LOCK_SUFFIX = '.lock';
const MP3_DURATION_TOLERANCE_MS = 1;
const DEFAULT_LOCK_RETRY_COUNT = 20;
const DEFAULT_LOCK_RETRY_DELAY_MS = 10;
const DEFAULT_STALE_LOCK_MS = 120_000;

/**
 * Provider-aware immutable cache store. A valid manifest is the sole commit
 * point; an MP3 without that manifest is never returned by lookup.
 */
export class TtsCacheStore {
  private readonly cacheDirectory: string;
  private readonly policy: TtsCacheMetadataValidationPolicy;
  private readonly normalizedPolicy: NormalizedValidationPolicy;
  private readonly database?: SqliteDatabase.Database;
  private readonly inspector: Pick<Mp3Inspector, 'inspect'>;
  private readonly clock: () => Date;
  private readonly failureInjector?: (point: CachePublicationFailurePoint) => void;
  private readonly lockRetryCount: number;
  private readonly lockRetryDelayMs: number;
  private readonly staleLockMs: number;

  constructor(options: TtsCacheStoreOptions) {
    const normalizedPolicy = options?.policy
      ? normalizeValidationPolicy(options.policy)
      : null;
    if (
      !options ||
      typeof options.cacheDirectory !== 'string' ||
      options.cacheDirectory.length === 0 ||
      !normalizedPolicy
    ) {
      throw new TtsCacheStoreError('invalid_configuration');
    }

    this.lockRetryCount = normalizeNonNegativeInteger(
      options.lockRetryCount,
      DEFAULT_LOCK_RETRY_COUNT,
    );
    this.lockRetryDelayMs = normalizeNonNegativeInteger(
      options.lockRetryDelayMs,
      DEFAULT_LOCK_RETRY_DELAY_MS,
    );
    this.staleLockMs = normalizePositiveInteger(
      options.staleLockMs,
      DEFAULT_STALE_LOCK_MS,
    );
    this.cacheDirectory = path.resolve(options.cacheDirectory);
    this.policy = options.policy;
    this.normalizedPolicy = normalizedPolicy;
    this.database = options.database;
    this.inspector = options.inspector ?? new Mp3Inspector({
      maxBytes: normalizedPolicy.maxAudioBytes,
      maxDurationMs: normalizedPolicy.maxDurationMs,
    });
    this.clock = options.clock ?? (() => new Date());
    this.failureInjector = options.failureInjector;

    try {
      fs.mkdirSync(this.cacheDirectory, { recursive: true, mode: 0o700 });
      const directory = fs.lstatSync(this.cacheDirectory);
      if (!directory.isDirectory() || directory.isSymbolicLink()) {
        throw new Error('unsafe_cache_directory');
      }
    } catch {
      throw new TtsCacheStoreError('invalid_configuration');
    }
  }

  /** Bounded, fail-closed lookup with optional one-way legacy Edge migration. */
  lookup(
    identityInput: CacheIdentityInput,
    options: Readonly<{ migrateLegacy?: boolean }> = {},
  ): TtsCacheEntry | null {
    let identity: CacheIdentity;
    try {
      identity = deriveCacheIdentity(identityInput);
      if (!this.identityRouteIsAllowed(identityInput)) return null;
    } catch {
      return null;
    }

    const current = this.inspectV2Entry(identityInput, identity);
    if (current.kind === 'hit') return current.entry;
    if (current.kind === 'invalid') this.invalidateV2IfStillInvalid(identityInput, identity);

    if (options.migrateLegacy === false || identityInput.provider !== 'edge') return null;
    return this.migrateLegacyEdge(identityInput, identity);
  }

  /**
   * Idempotently grants a user access after a lookup has returned a complete
   * cache entry. The artifact is revalidated before the database write so a
   * caller cannot turn a partial or tampered entry into an authorization.
   *
   * A cache ID is accepted as a convenience for route/orchestration callers;
   * it is resolved through the same strict manifest and audio validation.
   */
  grantAfterValidHit(userId: string, candidate: GrantCandidate): boolean {
    return this.grantAfterValidEntry(userId, candidate);
  }

  /**
   * Idempotently grants a user access after a complete cache publication.
   * Publication and grant are deliberately separate: if either validation or
   * SQLite persistence is uncertain, this returns false and never authorizes.
   */
  grantAfterValidCommit(userId: string, candidate: GrantCandidate): boolean {
    return this.grantAfterValidEntry(userId, candidate);
  }

  /**
   * Checks only the parameterized, user-scoped grant row. Invalid identifiers,
   * missing database state and all SQLite errors fail closed as false. The
   * caller must validate the cache manifest/audio separately before serving it.
   */
  hasGrant(userId: string, cacheId: string): boolean {
    if (!isValidGrantUserId(userId) || !isValidCacheId(cacheId) || !this.database) {
      return false;
    }

    try {
      const row = this.database
        .prepare(
          `SELECT 1 AS present
             FROM tts_cache_grants
            WHERE user_id = ? AND cache_id = ?
            LIMIT 1`,
        )
        .get(userId, cacheId) as CacheGrantRow | undefined;
      return row?.present === 1;
    } catch {
      return false;
    }
  }

  /**
   * Authorized read capability for the audio route: the caller must hold a
   * grant and the committed manifest/audio must still validate. Unauthorized,
   * missing, malformed and invalidated identifiers all return null so the route
   * can answer with one non-disclosing 404 shape.
   */
  readAuthorizedEntry(userId: string, cacheId: string): TtsCacheEntry | null {
    if (!this.hasGrant(userId, cacheId)) return null;

    const entry = this.resolveGrantCandidate(cacheId);
    return entry && this.isCompleteEntry(entry) ? entry : null;
  }

  /**
   * Validates the artifact and then inserts the grant using SQLite's
   * user/cache primary key for idempotency. No cache content or user input is
   * interpolated into SQL, and a persistence error cannot be interpreted as a
   * successful authorization.
   */
  private grantAfterValidEntry(userId: string, candidate: GrantCandidate): boolean {
    if (!isValidGrantUserId(userId) || !this.database) return false;

    const entry = this.resolveGrantCandidate(candidate);
    if (!entry || !this.isCompleteEntry(entry)) return false;

    try {
      this.database
        .prepare(
          `INSERT INTO tts_cache_grants (user_id, cache_id, granted_at)
           VALUES (?, ?, ?)
           ON CONFLICT(user_id, cache_id) DO NOTHING`,
        )
        .run(userId, entry.metadata.cacheId, this.validCreationTimestamp());
      return this.hasGrant(userId, entry.metadata.cacheId);
    } catch {
      return false;
    }
  }

  /**
   * Resolves a grant candidate through the committed manifest on disk. An
   * in-memory entry never authorizes itself: its metadata must equal the
   * manifest that was atomically committed for the same cache ID.
   */
  private resolveGrantCandidate(candidate: GrantCandidate): TtsCacheEntry | null {
    const requestedCacheId =
      typeof candidate === 'string' ? candidate : candidate?.metadata?.cacheId;
    if (!isValidCacheId(requestedCacheId)) return null;

    const paths = this.pathsFor(requestedCacheId);
    const manifest = readBoundedRegularFile(
      paths.manifest,
      this.normalizedPolicy.maxMetadataBytes,
    );
    if (manifest.kind !== 'ok') return null;

    const metadata = parseTtsCacheMetadataV2Json(manifest.bytes, this.policy);
    if (!metadata || metadata.cacheId !== requestedCacheId) return null;
    if (
      typeof candidate !== 'string' &&
      !this.metadataEqualsCommitted(candidate.metadata, metadata)
    ) {
      return null;
    }
    return freezeEntry(metadata, paths.audio, false);
  }

  private metadataEqualsCommitted(
    candidate: unknown,
    committed: TtsCacheMetadataV2,
  ): boolean {
    const validated = parseTtsCacheMetadataV2(candidate, this.policy);
    if (!validated) return false;
    try {
      // Both values come from the same fixed-order validator, so a stable
      // serialization comparison covers every persisted field.
      return JSON.stringify(validated) === JSON.stringify(committed);
    } catch {
      return false;
    }
  }

  private isCompleteEntry(entry: TtsCacheEntry): boolean {
    try {
      if (!entry || typeof entry.audioPath !== 'string') return false;
      const metadata = parseTtsCacheMetadataV2(entry.metadata, this.policy);
      if (!metadata || metadata.cacheId !== entry.metadata.cacheId) return false;

      const expectedPath = this.pathsFor(metadata.cacheId).audio;
      if (path.resolve(entry.audioPath) !== path.resolve(expectedPath)) return false;

      const audio = readBoundedRegularFile(
        expectedPath,
        this.normalizedPolicy.maxAudioBytes,
      );
      if (audio.kind !== 'ok') return false;
      if (
        audio.bytes.length !== metadata.audioBytes ||
        sha256(audio.bytes) !== metadata.audioSha256
      ) {
        return false;
      }

      return durationsMatch(this.inspector.inspect(audio.bytes), metadata.durationMs);
    } catch {
      return false;
    }
  }

  /**
   * Validates the complete artifact before writing and atomically commits its
   * manifest last. Existing valid entries are immutable and win every race.
   */
  publish(input: TtsCachePublishInput): TtsCacheEntry {
    const prepared = this.preparePublication(input);
    try {
      return this.withCacheLock(prepared.identity.cacheId, () => {
        const existing = this.inspectV2Entry(input.identity, prepared.identity);
        if (existing.kind === 'hit') return existing.entry;
        if (existing.kind === 'invalid') {
          this.removeEntryFiles(this.pathsFor(prepared.identity.cacheId));
        } else {
          this.removeOrphanAudio(this.pathsFor(prepared.identity.cacheId));
        }

        return this.commitPreparedEntry(prepared.metadata, input.audio);
      });
    } catch (error) {
      // Do not let an unexpected filesystem error from invalid-entry cleanup
      // cross the cache boundary with paths or platform-specific details.
      if (error instanceof TtsCacheStoreError) throw error;
      throw new TtsCacheStoreError('publication_failed');
    }
  }

  /** Computes the exact historical Edge key without trusting a legacy filename. */
  static deriveLegacyEdgeKey(identityInput: CacheIdentityInput): string | null {
    if (identityInput.provider !== 'edge') return null;
    try {
      validateIdentityInput(identityInput);
      return createHash('sha256')
        .update(
          `edge|${identityInput.voice}|${identityInput.rate}|${identityInput.normalizedText}`,
        )
        .digest('hex')
        .slice(0, 32);
    } catch {
      return null;
    }
  }

  private preparePublication(input: TtsCachePublishInput): Readonly<{
    identity: CacheIdentity;
    metadata: TtsCacheMetadataV2;
  }> {
    try {
      if (!input || !Buffer.isBuffer(input.audio) || !this.identityRouteIsAllowed(input.identity)) {
        throw new Error('invalid_entry');
      }
      const identity = deriveCacheIdentity(input.identity);
      if (
        input.audio.length < 1 ||
        input.audio.length > this.normalizedPolicy.maxAudioBytes ||
        !Number.isFinite(input.durationMs) ||
        input.durationMs <= 0
      ) {
        throw new Error('invalid_entry');
      }

      const inspection = this.inspector.inspect(input.audio);
      if (!durationsMatch(inspection, input.durationMs)) {
        throw new Error('invalid_entry');
      }

      const metadataCandidate: TtsCacheMetadataV2 = {
        schemaVersion: TTS_CACHE_METADATA_SCHEMA_VERSION,
        cacheId: identity.cacheId,
        identitySha256: identity.identitySha256,
        provider: input.identity.provider,
        routingVersion: input.identity.routingVersion,
        model: input.identity.model,
        voice: input.identity.voice,
        language: input.identity.language,
        rate: Number(identity.canonicalRate),
        audioFile: `${identity.cacheId}.mp3`,
        audioBytes: input.audio.length,
        audioSha256: sha256(input.audio),
        durationMs: input.durationMs,
        timings: input.timings.map((timing) => ({ ...timing })),
        createdAt: this.validCreationTimestamp(),
      };
      const serialized = serializeTtsCacheMetadataV2(metadataCandidate, this.policy);
      if (serialized === null) throw new Error('invalid_entry');
      const metadata = parseTtsCacheMetadataV2Json(serialized, this.policy);
      if (!metadata) throw new Error('invalid_entry');
      return Object.freeze({ identity, metadata });
    } catch (error) {
      if (error instanceof TtsCacheStoreError) throw error;
      throw new TtsCacheStoreError('invalid_entry');
    }
  }

  private commitPreparedEntry(
    metadata: TtsCacheMetadataV2,
    audio: Buffer,
  ): TtsCacheEntry {
    const paths = this.pathsFor(metadata.cacheId);
    const token = `${process.pid}-${randomBytes(12).toString('hex')}`;
    const audioTemp = path.join(
      this.cacheDirectory,
      `.${metadata.cacheId}.${token}.tmp${AUDIO_SUFFIX}`,
    );
    const manifestTemp = path.join(
      this.cacheDirectory,
      `.${metadata.cacheId}.${token}.tmp${MANIFEST_SUFFIX}`,
    );
    const serialized = serializeTtsCacheMetadataV2(metadata, this.policy);
    if (serialized === null) throw new TtsCacheStoreError('invalid_entry');

    let audioRenamed = false;
    let manifestCommitted = false;
    try {
      this.writeDurableTemp(audioTemp, audio, 'audio');
      this.writeDurableTemp(manifestTemp, Buffer.from(serialized, 'utf8'), 'metadata');

      fs.renameSync(audioTemp, paths.audio);
      audioRenamed = true;
      this.injectFailure('after_audio_rename');

      fs.renameSync(manifestTemp, paths.manifest);
      manifestCommitted = true;
      this.injectFailure('after_manifest_rename');

      this.fsyncCacheDirectory();
      this.injectFailure('after_directory_fsync');
      return freezeEntry(metadata, paths.audio, false);
    } catch {
      safeUnlink(audioTemp);
      safeUnlink(manifestTemp);
      if (!manifestCommitted && audioRenamed) safeUnlink(paths.audio);
      throw new TtsCacheStoreError('publication_failed');
    }
  }

  private writeDurableTemp(
    filePath: string,
    contents: Buffer,
    kind: 'audio' | 'metadata',
  ): void {
    let fd: number | null = null;
    try {
      fd = fs.openSync(
        filePath,
        fs.constants.O_CREAT |
          fs.constants.O_EXCL |
          fs.constants.O_WRONLY |
          (fs.constants.O_NOFOLLOW ?? 0),
        0o600,
      );
      this.injectFailure(kind === 'audio' ? 'after_audio_temp_open' : 'after_metadata_temp_open');
      writeAll(fd, contents);
      this.injectFailure(kind === 'audio' ? 'after_audio_temp_write' : 'after_metadata_temp_write');
      fs.fsyncSync(fd);
      this.injectFailure(kind === 'audio' ? 'after_audio_temp_fsync' : 'after_metadata_temp_fsync');
    } finally {
      if (fd !== null) fs.closeSync(fd);
    }
  }

  private inspectV2Entry(
    identityInput: CacheIdentityInput,
    identity: CacheIdentity,
  ): InspectedEntry {
    const paths = this.pathsFor(identity.cacheId);
    const manifest = readBoundedRegularFile(
      paths.manifest,
      this.normalizedPolicy.maxMetadataBytes,
    );
    if (manifest.kind === 'missing') {
      return pathExists(paths.audio) ? { kind: 'invalid' } : { kind: 'missing' };
    }
    if (manifest.kind === 'invalid') return { kind: 'invalid' };

    const metadata = parseTtsCacheMetadataV2Json(manifest.bytes, this.policy);
    if (!metadata || !metadataMatchesIdentity(metadata, identityInput, identity)) {
      return { kind: 'invalid' };
    }

    const audio = readBoundedRegularFile(paths.audio, this.normalizedPolicy.maxAudioBytes);
    if (audio.kind !== 'ok') return { kind: 'invalid' };
    if (
      audio.bytes.length !== metadata.audioBytes ||
      sha256(audio.bytes) !== metadata.audioSha256
    ) {
      return { kind: 'invalid' };
    }

    try {
      const inspection = this.inspector.inspect(audio.bytes);
      if (!durationsMatch(inspection, metadata.durationMs)) return { kind: 'invalid' };
    } catch {
      return { kind: 'invalid' };
    }

    return { kind: 'hit', entry: freezeEntry(metadata, paths.audio, false) };
  }

  private migrateLegacyEdge(
    identityInput: CacheIdentityInput,
    identity: CacheIdentity,
  ): TtsCacheEntry | null {
    const legacyKey = TtsCacheStore.deriveLegacyEdgeKey(identityInput);
    if (!legacyKey || legacyKey === identity.cacheId) return null;

    const candidate = this.readLegacyCandidate(legacyKey);
    if (!candidate) {
      this.invalidateLegacyIfStillInvalid(legacyKey);
      return null;
    }

    try {
      const entry = this.publish({
        identity: identityInput,
        audio: candidate.audio,
        durationMs: candidate.durationMs,
        timings: candidate.timings,
      });
      return freezeEntry(entry.metadata, entry.audioPath, true);
    } catch {
      return null;
    }
  }

  private readLegacyCandidate(legacyKey: string): LegacyCandidate | null {
    const audioPath = path.join(this.cacheDirectory, `${legacyKey}${AUDIO_SUFFIX}`);
    const metadataPath = path.join(this.cacheDirectory, `${legacyKey}${MANIFEST_SUFFIX}`);
    const audio = readBoundedRegularFile(audioPath, this.normalizedPolicy.maxAudioBytes);
    const legacyMetadata = readBoundedRegularFile(
      metadataPath,
      this.normalizedPolicy.maxMetadataBytes,
    );
    if (audio.kind !== 'ok' || legacyMetadata.kind !== 'ok') return null;

    try {
      const decoded = decodeJsonSource(
        legacyMetadata.bytes,
        this.normalizedPolicy.maxMetadataBytes,
      );
      if (decoded === null || new DuplicateJsonKeyScanner(decoded).hasDuplicate()) return null;
      const timings = JSON.parse(decoded) as unknown;
      const inspection = this.inspector.inspect(audio.bytes);
      const validated = validateTimings(
        timings,
        inspection.durationMs,
        this.normalizedPolicy,
      );
      if (!validated) return null;
      return Object.freeze({
        audio: Buffer.from(audio.bytes),
        durationMs: inspection.durationMs,
        timings: validated,
      });
    } catch {
      return null;
    }
  }

  private invalidateV2IfStillInvalid(
    identityInput: CacheIdentityInput,
    identity: CacheIdentity,
  ): void {
    try {
      this.withCacheLock(identity.cacheId, () => {
        const current = this.inspectV2Entry(identityInput, identity);
        if (current.kind !== 'hit') this.removeEntryFiles(this.pathsFor(identity.cacheId));
      });
    } catch {
      // A miss is safe even when cleanup cannot acquire the bounded lock.
    }
  }

  private invalidateLegacyIfStillInvalid(legacyKey: string): void {
    try {
      this.withCacheLock(legacyKey, () => {
        if (!this.readLegacyCandidate(legacyKey)) {
          safeUnlink(path.join(this.cacheDirectory, `${legacyKey}${MANIFEST_SUFFIX}`));
          safeUnlink(path.join(this.cacheDirectory, `${legacyKey}${AUDIO_SUFFIX}`));
          this.fsyncCacheDirectory();
        }
      });
    } catch {
      // Legacy data is never returned directly, so failed cleanup remains fail-closed.
    }
  }

  private removeEntryFiles(paths: CachePaths): void {
    // Removing the manifest first makes the entry immediately unusable.
    safeUnlink(paths.manifest);
    safeUnlink(paths.audio);
    this.fsyncCacheDirectory();
  }

  private removeOrphanAudio(paths: CachePaths): void {
    if (!pathExists(paths.manifest) && pathExists(paths.audio)) {
      safeUnlink(paths.audio);
      this.fsyncCacheDirectory();
    }
  }

  private identityRouteIsAllowed(input: CacheIdentityInput): boolean {
    return (
      isTtsProvider(input?.provider) &&
      isReleaseIdentifier(input?.routingVersion) &&
      isProviderIdentifier(input?.model) &&
      isProviderIdentifier(input?.voice) &&
      isTargetLanguage(input?.language) &&
      routeIsAllowed(input, this.normalizedPolicy.allowedRoutes)
    );
  }

  private pathsFor(cacheId: string): CachePaths {
    return {
      audio: path.join(this.cacheDirectory, `${cacheId}${AUDIO_SUFFIX}`),
      manifest: path.join(this.cacheDirectory, `${cacheId}${MANIFEST_SUFFIX}`),
      lock: path.join(this.cacheDirectory, `.${cacheId}${LOCK_SUFFIX}`),
    };
  }

  private withCacheLock<T>(cacheId: string, operation: () => T): T {
    const lock = this.acquireCacheLock(cacheId);
    try {
      return operation();
    } finally {
      this.releaseCacheLock(lock);
    }
  }

  private acquireCacheLock(cacheId: string): CacheLock {
    const lockPath = this.pathsFor(cacheId).lock;
    for (let attempt = 0; attempt <= this.lockRetryCount; attempt += 1) {
      let fd: number | null = null;
      try {
        fd = fs.openSync(
          lockPath,
          fs.constants.O_CREAT |
            fs.constants.O_EXCL |
            fs.constants.O_RDWR |
            (fs.constants.O_NOFOLLOW ?? 0),
          0o600,
        );
        const token = Buffer.from(`${process.pid}:${this.clock().getTime()}`, 'ascii');
        writeAll(fd, token);
        fs.fsyncSync(fd);
        const stat = fs.fstatSync(fd);
        return { fd, inode: stat.ino, path: lockPath };
      } catch (error) {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {
            // Best effort for a failed exclusive open path.
          }
        }
        if (!isFileExistsError(error) || !this.removeStaleLock(lockPath)) {
          if (attempt >= this.lockRetryCount) break;
          sleepSync(this.lockRetryDelayMs);
        }
      }
    }
    throw new TtsCacheStoreError('lock_unavailable');
  }

  private removeStaleLock(lockPath: string): boolean {
    try {
      const stat = fs.lstatSync(lockPath);
      if (
        stat.isSymbolicLink() ||
        !stat.isFile() ||
        this.clock().getTime() - stat.mtimeMs <= this.staleLockMs
      ) {
        return false;
      }
      fs.unlinkSync(lockPath);
      return true;
    } catch (error) {
      return isFileMissingError(error);
    }
  }

  private releaseCacheLock(lock: CacheLock): void {
    try {
      fs.closeSync(lock.fd);
    } catch {
      // Continue to inode-checked cleanup.
    }
    try {
      const current = fs.lstatSync(lock.path);
      if (!current.isSymbolicLink() && current.isFile() && current.ino === lock.inode) {
        fs.unlinkSync(lock.path);
      }
    } catch {
      // A stale-lock contender may already have removed it.
    }
  }

  private fsyncCacheDirectory(): void {
    let fd: number | null = null;
    try {
      fd = fs.openSync(this.cacheDirectory, fs.constants.O_RDONLY);
      fs.fsyncSync(fd);
    } finally {
      if (fd !== null) fs.closeSync(fd);
    }
  }

  private validCreationTimestamp(): string {
    const value = this.clock();
    if (!(value instanceof Date) || !Number.isFinite(value.getTime())) {
      throw new TtsCacheStoreError('invalid_configuration');
    }
    return value.toISOString();
  }

  private injectFailure(point: CachePublicationFailurePoint): void {
    this.failureInjector?.(point);
  }
}

function metadataMatchesIdentity(
  metadata: TtsCacheMetadataV2,
  input: CacheIdentityInput,
  identity: CacheIdentity,
): boolean {
  return (
    metadata.cacheId === identity.cacheId &&
    metadata.identitySha256 === identity.identitySha256 &&
    metadata.provider === input.provider &&
    metadata.routingVersion === input.routingVersion &&
    metadata.model === input.model &&
    metadata.voice === input.voice &&
    metadata.language === input.language &&
    canonicalizeCacheRate(metadata.rate) === identity.canonicalRate
  );
}

function freezeEntry(
  metadata: TtsCacheMetadataV2,
  audioPath: string,
  migratedFromLegacy: boolean,
): TtsCacheEntry {
  return Object.freeze({ metadata, audioPath, migratedFromLegacy });
}

function readBoundedRegularFile(filePath: string, maximumBytes: number): BoundedRead {
  let fd: number | null = null;
  try {
    fd = fs.openSync(
      filePath,
      fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0),
    );
    const before = fs.fstatSync(fd);
    if (!before.isFile() || before.size < 1 || before.size > maximumBytes) {
      return { kind: 'invalid' };
    }

    const bytes = Buffer.allocUnsafe(before.size);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
      if (count < 1) return { kind: 'invalid' };
      offset += count;
    }
    const after = fs.fstatSync(fd);
    if (after.size !== before.size || after.mtimeMs !== before.mtimeMs) {
      return { kind: 'invalid' };
    }
    return { kind: 'ok', bytes };
  } catch (error) {
    return isFileMissingError(error) ? { kind: 'missing' } : { kind: 'invalid' };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // The operation remains a miss/invalid result.
      }
    }
  }
}

function writeAll(fd: number, contents: Buffer): void {
  let offset = 0;
  while (offset < contents.length) {
    const count = fs.writeSync(fd, contents, offset, contents.length - offset, offset);
    if (count < 1) throw new Error('short_write');
    offset += count;
  }
}

function durationsMatch(inspection: Mp3InspectionResult, durationMs: number): boolean {
  return (
    Number.isFinite(durationMs) &&
    durationMs > 0 &&
    Math.abs(inspection.durationMs - durationMs) <= MP3_DURATION_TOLERANCE_MS
  );
}

function sha256(value: Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function pathExists(filePath: string): boolean {
  try {
    fs.lstatSync(filePath);
    return true;
  } catch {
    return false;
  }
}

function isValidCacheId(value: unknown): value is string {
  return typeof value === 'string' && CACHE_ID_PATTERN.test(value);
}

function isValidGrantUserId(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    value.length <= 255 &&
    !WHITESPACE_ONLY_PATTERN.test(value) &&
    !CONTROL_CHARACTER_PATTERN.test(value)
  );
}

function safeUnlink(filePath: string): void {
  try {
    fs.unlinkSync(filePath);
  } catch {
    // Cleanup is best effort; no manifest means no usable cache entry.
  }
}

function isFileMissingError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'ENOENT'
  );
}

function isFileExistsError(error: unknown): boolean {
  return (
    error instanceof Error &&
    'code' in error &&
    (error as NodeJS.ErrnoException).code === 'EEXIST'
  );
}

function sleepSync(milliseconds: number): void {
  if (milliseconds <= 0) return;
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function normalizeNonNegativeInteger(value: number | undefined, fallback: number): number {
  const candidate = value ?? fallback;
  if (!Number.isSafeInteger(candidate) || candidate < 0 || candidate > 10_000) {
    throw new TtsCacheStoreError('invalid_configuration');
  }
  return candidate;
}

function normalizePositiveInteger(value: number | undefined, fallback: number): number {
  const candidate = value ?? fallback;
  if (!Number.isSafeInteger(candidate) || candidate <= 0 || candidate > 86_400_000) {
    throw new TtsCacheStoreError('invalid_configuration');
  }
  return candidate;
}
