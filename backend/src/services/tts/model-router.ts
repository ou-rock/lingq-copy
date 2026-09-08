import { createHash, timingSafeEqual } from 'crypto';
import { readFileSync, statSync } from 'fs';
import {
  TARGET_LANGUAGES,
  type ProviderAvailability,
  type TargetLanguage,
} from './tts-types';

export const FROZEN_ROUTING_SCHEMA_VERSION = 1 as const;
export const SILICONFLOW_INTERNATIONAL_SCOPE = 'siliconflow-international' as const;
export const SILICONFLOW_API_HOST = 'api.siliconflow.com' as const;
export const SILICONFLOW_SPEECH_PATH = '/v1/audio/speech' as const;
export const MAX_ROUTING_MANIFEST_BYTES = 64 * 1024;

const MAX_ALLOWLIST_ITEMS = 100;
const PROVIDER_IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,255}$/;
const RELEASE_IDENTIFIER_PATTERN =
  /^(?:[A-Za-z0-9]|[A-Za-z0-9][A-Za-z0-9._-]{0,126}[A-Za-z0-9])$/;
const SHA256_PATTERN = /^[a-f0-9]{64}$/;
const PLACEHOLDER_SEGMENT_PATTERN =
  /(?:^|[._:/@+\-])(?:placeholder|unverified|unknown|changeme|todo|tbd)(?:$|[._:/@+\-])/i;

const TOP_LEVEL_KEYS = [
  'schemaVersion',
  'routingVersion',
  'accountScope',
  'apiHost',
  'endpointPath',
  'allowedModels',
  'allowedVoices',
  'mappings',
  'contentSha256',
] as const;

const MAPPING_KEYS = ['model', 'voice', 'evidenceId'] as const;
const TARGET_LANGUAGE_SET = new Set<string>(TARGET_LANGUAGES);

export interface FrozenRoutingMapping {
  readonly model: string;
  readonly voice: string;
  readonly evidenceId: string;
}

export interface FrozenRoutingManifest {
  readonly schemaVersion: typeof FROZEN_ROUTING_SCHEMA_VERSION;
  readonly routingVersion: string;
  readonly accountScope: typeof SILICONFLOW_INTERNATIONAL_SCOPE;
  readonly apiHost: typeof SILICONFLOW_API_HOST;
  readonly endpointPath: typeof SILICONFLOW_SPEECH_PATH;
  readonly allowedModels: readonly string[];
  readonly allowedVoices: readonly string[];
  readonly mappings: Readonly<Record<TargetLanguage, FrozenRoutingMapping>>;
  readonly contentSha256: string;
}

export interface ResolvedFrozenRoute extends FrozenRoutingMapping {
  readonly routingVersion: string;
}

export const ROUTING_GLOBAL_FAILURE_CODES = [
  'manifest_read',
  'manifest_too_large',
  'invalid_json',
  'duplicate_global_key',
  'invalid_schema',
  'invalid_scope',
  'invalid_endpoint',
  'invalid_allowlist',
  'digest_mismatch',
] as const;
export type RoutingGlobalFailureCode = (typeof ROUTING_GLOBAL_FAILURE_CODES)[number];

export const ROUTING_LANGUAGE_FAILURE_CODES = [
  'global_manifest',
  'missing_mapping',
  'duplicate_mapping',
  'invalid_mapping',
  'model_not_allowlisted',
  'voice_not_allowlisted',
  'invalid_evidence',
  'duplicate_evidence',
] as const;
export type RoutingLanguageFailureCode =
  (typeof ROUTING_LANGUAGE_FAILURE_CODES)[number];

export type RoutingLanguageResult =
  | {
      readonly available: true;
      readonly mapping: FrozenRoutingMapping;
    }
  | {
      readonly available: false;
      readonly failureCode: RoutingLanguageFailureCode;
    };

/**
 * A bounded validation result. It intentionally excludes parser messages,
 * source paths, manifest text, and all other unbounded configuration detail.
 */
export interface FrozenRoutingValidationResult {
  readonly globalAvailability: ProviderAvailability;
  readonly globalFailureCode: RoutingGlobalFailureCode | null;
  readonly routingVersion: string | null;
  readonly languages: Readonly<Record<TargetLanguage, RoutingLanguageResult>>;
}

type JsonPrimitive = null | boolean | number | string;
type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
type JsonRecord = { [key: string]: JsonValue };

const AVAILABLE = Object.freeze({ available: true } as const);

function isTargetLanguage(value: string): value is TargetLanguage {
  return TARGET_LANGUAGE_SET.has(value);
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

function isPlaceholder(value: string): boolean {
  return (
    PLACEHOLDER_SEGMENT_PATTERN.test(value) ||
    value.includes('${') ||
    value.includes('<') ||
    value.includes('>')
  );
}

function referencesDomesticScope(value: string): boolean {
  const normalized = value.toLowerCase();
  return (
    normalized.includes('.cn') ||
    normalized.includes('siliconflow-cn') ||
    normalized.includes('siliconflow_cn')
  );
}

function isProviderIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    PROVIDER_IDENTIFIER_PATTERN.test(value) &&
    !isPlaceholder(value) &&
    !referencesDomesticScope(value)
  );
}

function isReleaseIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    RELEASE_IDENTIFIER_PATTERN.test(value) &&
    !isPlaceholder(value)
  );
}

function isAllowlist(value: unknown): value is string[] {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_ALLOWLIST_ITEMS) {
    return false;
  }
  if (!value.every(isProviderIdentifier)) return false;
  return new Set(value).size === value.length;
}

function canonicalizeJson(value: JsonValue): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map(canonicalizeJson).join(',')}]`;
  }
  return `{${Object.keys(value)
    .sort()
    .map((key) => `${JSON.stringify(key)}:${canonicalizeJson(value[key])}`)
    .join(',')}}`;
}

/**
 * Computes the manifest digest over canonical JSON with the contentSha256 field
 * omitted. Object keys are sorted recursively; array order remains significant.
 */
export function computeRoutingManifestDigest(
  manifest: Readonly<Record<string, unknown>>,
): string {
  const content: JsonRecord = Object.create(null) as JsonRecord;
  for (const [key, value] of Object.entries(manifest)) {
    if (key === 'contentSha256') continue;
    content[key] = value as JsonValue;
  }
  return createHash('sha256')
    .update(canonicalizeJson(content), 'utf8')
    .digest('hex');
}

function digestMatches(expected: string, actual: string): boolean {
  if (!SHA256_PATTERN.test(expected) || !SHA256_PATTERN.test(actual)) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(actual, 'hex'));
}

function unavailableLanguages(): Readonly<
  Record<TargetLanguage, RoutingLanguageResult>
> {
  return Object.freeze(
    Object.fromEntries(
      TARGET_LANGUAGES.map((language) => [
        language,
        Object.freeze({ available: false, failureCode: 'global_manifest' } as const),
      ]),
    ) as Record<TargetLanguage, RoutingLanguageResult>,
  );
}

function globalFailure(
  failureCode: RoutingGlobalFailureCode,
): FrozenRoutingValidationResult {
  const reason = failureCode === 'invalid_endpoint' ? 'invalid_host' : 'invalid_routing';
  return Object.freeze({
    globalAvailability: Object.freeze({ available: false, reason }),
    globalFailureCode: failureCode,
    routingVersion: null,
    languages: unavailableLanguages(),
  });
}

class DuplicateKeyScanner {
  private offset = 0;
  private readonly duplicates: string[][] = [];

  constructor(private readonly source: string) {}

  scan(): readonly string[][] {
    this.skipWhitespace();
    this.scanValue([]);
    this.skipWhitespace();
    if (this.offset !== this.source.length) throw new Error('invalid_json');
    return this.duplicates;
  }

  private scanValue(path: string[]): void {
    this.skipWhitespace();
    const character = this.source[this.offset];
    if (character === '{') {
      this.scanObject(path);
      return;
    }
    if (character === '[') {
      this.scanArray(path);
      return;
    }
    if (character === '"') {
      this.scanString();
      return;
    }
    if (character === 't') {
      this.scanLiteral('true');
      return;
    }
    if (character === 'f') {
      this.scanLiteral('false');
      return;
    }
    if (character === 'n') {
      this.scanLiteral('null');
      return;
    }
    this.scanNumber();
  }

  private scanObject(path: string[]): void {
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
      if (keys.has(key)) this.duplicates.push([...path, key]);
      keys.add(key);
      this.skipWhitespace();
      this.expect(':');
      this.scanValue([...path, key]);
      this.skipWhitespace();
      const separator = this.source[this.offset];
      if (separator === '}') {
        this.offset += 1;
        return;
      }
      this.expect(',');
    }
    throw new Error('invalid_json');
  }

  private scanArray(path: string[]): void {
    this.expect('[');
    this.skipWhitespace();
    if (this.source[this.offset] === ']') {
      this.offset += 1;
      return;
    }

    let index = 0;
    while (this.offset < this.source.length) {
      this.scanValue([...path, String(index)]);
      index += 1;
      this.skipWhitespace();
      const separator = this.source[this.offset];
      if (separator === ']') {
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
        continue;
      }
      if (character === '\\') {
        escaped = true;
        continue;
      }
      if (character === '"') {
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
    const remainder = this.source.slice(this.offset);
    const match = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/.exec(remainder);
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

function validateMapping(
  value: unknown,
  allowedModels: ReadonlySet<string>,
  allowedVoices: ReadonlySet<string>,
): RoutingLanguageResult {
  if (!isPlainRecord(value) || !hasExactKeys(value, MAPPING_KEYS)) {
    return Object.freeze({ available: false, failureCode: 'invalid_mapping' });
  }

  if (!isProviderIdentifier(value.model)) {
    return Object.freeze({ available: false, failureCode: 'invalid_mapping' });
  }
  if (!allowedModels.has(value.model)) {
    return Object.freeze({ available: false, failureCode: 'model_not_allowlisted' });
  }
  if (!isProviderIdentifier(value.voice)) {
    return Object.freeze({ available: false, failureCode: 'invalid_mapping' });
  }
  if (!allowedVoices.has(value.voice)) {
    return Object.freeze({ available: false, failureCode: 'voice_not_allowlisted' });
  }
  if (!isReleaseIdentifier(value.evidenceId)) {
    return Object.freeze({ available: false, failureCode: 'invalid_evidence' });
  }

  return Object.freeze({
    available: true,
    mapping: Object.freeze({
      model: value.model,
      voice: value.voice,
      evidenceId: value.evidenceId,
    }),
  });
}

/**
 * Parses and validates a frozen routing manifest without accepting any runtime
 * model or voice override. A global field failure disables all languages;
 * failures confined to mappings.<target-language> disable only that language.
 */
export function validateFrozenRoutingManifestJson(
  source: string,
): FrozenRoutingValidationResult {
  if (Buffer.byteLength(source, 'utf8') > MAX_ROUTING_MANIFEST_BYTES) {
    return globalFailure('manifest_too_large');
  }

  let duplicatePaths: readonly string[][];
  let parsed: unknown;
  try {
    duplicatePaths = new DuplicateKeyScanner(source).scan();
    parsed = JSON.parse(source) as unknown;
  } catch {
    return globalFailure('invalid_json');
  }

  const duplicateLanguages = new Set<TargetLanguage>();
  for (const path of duplicatePaths) {
    if (path[0] === 'mappings' && path.length >= 2 && isTargetLanguage(path[1])) {
      duplicateLanguages.add(path[1]);
    } else {
      return globalFailure('duplicate_global_key');
    }
  }

  if (!isPlainRecord(parsed) || !hasExactKeys(parsed, TOP_LEVEL_KEYS)) {
    return globalFailure('invalid_schema');
  }
  if (parsed.schemaVersion !== FROZEN_ROUTING_SCHEMA_VERSION) {
    return globalFailure('invalid_schema');
  }
  if (!isReleaseIdentifier(parsed.routingVersion)) {
    return globalFailure('invalid_schema');
  }
  if (parsed.accountScope !== SILICONFLOW_INTERNATIONAL_SCOPE) {
    return globalFailure('invalid_scope');
  }
  if (
    parsed.apiHost !== SILICONFLOW_API_HOST ||
    parsed.endpointPath !== SILICONFLOW_SPEECH_PATH
  ) {
    return globalFailure('invalid_endpoint');
  }
  if (!isAllowlist(parsed.allowedModels) || !isAllowlist(parsed.allowedVoices)) {
    return globalFailure('invalid_allowlist');
  }
  if (!isPlainRecord(parsed.mappings)) {
    return globalFailure('invalid_schema');
  }
  if (Object.keys(parsed.mappings).some((key) => !isTargetLanguage(key))) {
    return globalFailure('invalid_schema');
  }
  if (typeof parsed.contentSha256 !== 'string' || !SHA256_PATTERN.test(parsed.contentSha256)) {
    return globalFailure('invalid_schema');
  }

  let actualDigest: string;
  try {
    actualDigest = computeRoutingManifestDigest(parsed);
  } catch {
    return globalFailure('invalid_schema');
  }
  if (!digestMatches(parsed.contentSha256, actualDigest)) {
    return globalFailure('digest_mismatch');
  }

  const allowedModels = new Set(parsed.allowedModels);
  const allowedVoices = new Set(parsed.allowedVoices);
  const languageResults = {} as Record<TargetLanguage, RoutingLanguageResult>;

  for (const language of TARGET_LANGUAGES) {
    if (duplicateLanguages.has(language)) {
      languageResults[language] = Object.freeze({
        available: false,
        failureCode: 'duplicate_mapping',
      });
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(parsed.mappings, language)) {
      languageResults[language] = Object.freeze({
        available: false,
        failureCode: 'missing_mapping',
      });
      continue;
    }
    languageResults[language] = validateMapping(
      parsed.mappings[language],
      allowedModels,
      allowedVoices,
    );
  }

  const evidenceOwners = new Map<string, TargetLanguage[]>();
  for (const language of TARGET_LANGUAGES) {
    const result = languageResults[language];
    if (!result.available) continue;
    const owners = evidenceOwners.get(result.mapping.evidenceId) ?? [];
    owners.push(language);
    evidenceOwners.set(result.mapping.evidenceId, owners);
  }
  for (const owners of evidenceOwners.values()) {
    if (owners.length < 2) continue;
    for (const language of owners) {
      languageResults[language] = Object.freeze({
        available: false,
        failureCode: 'duplicate_evidence',
      });
    }
  }

  return Object.freeze({
    globalAvailability: AVAILABLE,
    globalFailureCode: null,
    routingVersion: parsed.routingVersion,
    languages: Object.freeze(languageResults),
  });
}

/** Loads one immutable manifest file and fails closed on every file-system error. */
export function loadFrozenRoutingManifestFile(
  manifestPath: string,
): FrozenRoutingValidationResult {
  try {
    const metadata = statSync(manifestPath);
    if (!metadata.isFile()) return globalFailure('manifest_read');
    if (metadata.size > MAX_ROUTING_MANIFEST_BYTES) {
      return globalFailure('manifest_too_large');
    }
    return validateFrozenRoutingManifestJson(readFileSync(manifestPath, 'utf8'));
  } catch {
    return globalFailure('manifest_read');
  }
}

/**
 * Language-only routing API. There is deliberately no provider, model, voice,
 * URL, or environment parameter that a client could use to override routing.
 */
export class ModelRouter {
  readonly routingVersion: string | null;
  private readonly validation: FrozenRoutingValidationResult;

  private constructor(validation: FrozenRoutingValidationResult) {
    this.validation = validation;
    this.routingVersion = validation.routingVersion;
    Object.freeze(this);
  }

  static fromValidation(validation: FrozenRoutingValidationResult): ModelRouter {
    return new ModelRouter(validation);
  }

  static fromJson(source: string): ModelRouter {
    return new ModelRouter(validateFrozenRoutingManifestJson(source));
  }

  static fromFile(manifestPath: string): ModelRouter {
    return new ModelRouter(loadFrozenRoutingManifestFile(manifestPath));
  }

  isAvailable(language: TargetLanguage): ProviderAvailability {
    if (!this.validation.globalAvailability.available) {
      return this.validation.globalAvailability;
    }
    return this.validation.languages[language].available
      ? AVAILABLE
      : Object.freeze({ available: false, reason: 'invalid_routing' });
  }

  resolve(language: TargetLanguage): ResolvedFrozenRoute | null {
    if (!this.validation.globalAvailability.available || this.routingVersion === null) {
      return null;
    }
    const result = this.validation.languages[language];
    if (!result.available) return null;
    return Object.freeze({
      routingVersion: this.routingVersion,
      ...result.mapping,
    });
  }
}
