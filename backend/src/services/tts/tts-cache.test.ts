import { describe, expect, it } from 'vitest';
import {
  MAX_TTS_CACHE_METADATA_BYTES,
  canonicalizeCacheRate,
  deriveCacheIdentity,
  parseTtsCacheMetadataV2,
  parseTtsCacheMetadataV2Json,
  serializeTtsCacheMetadataV2,
  type CacheIdentityInput,
  type TtsCacheMetadataV2,
  type TtsCacheMetadataValidationPolicy,
  type TtsCacheRoute,
} from './tts-cache';

const ROUTE: TtsCacheRoute = Object.freeze({
  provider: 'siliconflow',
  routingVersion: 'fixture-route-v2',
  model: 'fixture/model-japanese',
  voice: 'fixture-voice-japanese',
  language: 'japanese',
});

const POLICY: TtsCacheMetadataValidationPolicy = Object.freeze({
  allowedRoutes: Object.freeze([ROUTE]),
  maxAudioBytes: 2 * 1024 * 1024,
  maxDurationMs: 60_000,
  maxTimings: 100,
  maxTimingTextBytes: 16 * 1024,
  maxMetadataBytes: MAX_TTS_CACHE_METADATA_BYTES,
});

const IDENTITY_INPUT: CacheIdentityInput = Object.freeze({
  ...ROUTE,
  rate: 1,
  normalizedText: '非敏感な合成テキスト',
});

function validMetadata(): TtsCacheMetadataV2 {
  const identity = deriveCacheIdentity(IDENTITY_INPUT);
  return {
    schemaVersion: 2,
    cacheId: identity.cacheId,
    identitySha256: identity.identitySha256,
    provider: ROUTE.provider,
    routingVersion: ROUTE.routingVersion,
    model: ROUTE.model,
    voice: ROUTE.voice,
    language: ROUTE.language,
    rate: 1,
    audioFile: `${identity.cacheId}.mp3`,
    audioBytes: 12_345,
    audioSha256: 'a'.repeat(64),
    durationMs: 1_000,
    timings: [
      { text: '日本語', startMs: 0, durationMs: 500 },
      { text: '、', startMs: 0, durationMs: 0 },
      { text: 'です', startMs: 500, durationMs: 500 },
    ],
    createdAt: '2026-08-20T05:00:00.000Z',
  };
}

function cloneMetadata(): Record<string, any> {
  return JSON.parse(JSON.stringify(validMetadata())) as Record<string, any>;
}

describe('TTS cache identity', () => {
  it('derives a stable full digest and a 32-character opaque external ID', () => {
    const first = deriveCacheIdentity(IDENTITY_INPUT);
    const second = deriveCacheIdentity({ ...IDENTITY_INPUT });

    expect(second).toEqual(first);
    expect(first.identitySha256).toMatch(/^[a-f0-9]{64}$/);
    expect(first.cacheId).toMatch(/^[a-f0-9]{32}$/);
    expect(first.cacheId).toBe(first.identitySha256.slice(0, 32));
    expect(first.canonicalRate).toBe('1');
  });

  it('changes the full digest when any output-affecting dimension changes', () => {
    const variants: CacheIdentityInput[] = [
      IDENTITY_INPUT,
      { ...IDENTITY_INPUT, provider: 'edge' },
      { ...IDENTITY_INPUT, routingVersion: 'fixture-route-v3' },
      { ...IDENTITY_INPUT, model: 'fixture/model-japanese-v2' },
      { ...IDENTITY_INPUT, voice: 'fixture-voice-japanese-v2' },
      { ...IDENTITY_INPUT, language: 'korean' },
      { ...IDENTITY_INPUT, rate: 1.25 },
      { ...IDENTITY_INPUT, normalizedText: '別の非敏感テキスト' },
    ];

    const digests = variants.map((variant) => deriveCacheIdentity(variant).identitySha256);
    expect(new Set(digests).size).toBe(variants.length);
  });

  it('uses UTF-8 byte lengths so adjacent field boundaries cannot collide', () => {
    const first = deriveCacheIdentity({
      ...IDENTITY_INPUT,
      routingVersion: 'a',
      model: 'bc',
      normalizedText: 'é界',
    });
    const second = deriveCacheIdentity({
      ...IDENTITY_INPUT,
      routingVersion: 'ab',
      model: 'c',
      normalizedText: 'é界',
    });

    expect(first.identitySha256).not.toBe(second.identitySha256);
    expect(deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText: 'é界' })).toEqual(
      deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText: 'é界' }),
    );
  });

  it('never returns normalized text or a canary credential fragment', () => {
    const normalizedText = 'private learner text SECRET_CANARY_VALUE';
    const identity = deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText });
    const serialized = JSON.stringify(identity);

    expect(serialized).not.toContain(normalizedText);
    expect(serialized).not.toContain('private learner text');
    expect(serialized).not.toContain('SECRET_CANARY_VALUE');
  });

  it.each([
    [1, '1'],
    [1.25, '1.25'],
    [2, '2'],
    [0.5000000000000001, '0.5000000000000001'],
  ])('canonicalizes accepted rate %s as %s', (rate, expected) => {
    expect(canonicalizeCacheRate(rate)).toBe(expected);
  });

  it.each([0.5, 0, -1, 2.0000001, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects non-canonical or out-of-range rate %s',
    (rate) => {
      expect(() => canonicalizeCacheRate(rate)).toThrow(RangeError);
    },
  );

  it('rejects text that is empty, not normalized, or outside the request bound', () => {
    expect(() => deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText: '' })).toThrow(
      RangeError,
    );
    expect(() =>
      deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText: ' padded ' }),
    ).toThrow(RangeError);
    expect(() =>
      deriveCacheIdentity({ ...IDENTITY_INPUT, normalizedText: '界'.repeat(4_001) }),
    ).toThrow(RangeError);
  });
});

describe('TTS cache metadata v2', () => {
  it('strictly serializes and parses a valid metadata round trip', () => {
    const metadata = validMetadata();
    const serialized = serializeTtsCacheMetadataV2(metadata, POLICY);

    expect(serialized).not.toBeNull();
    const parsed = parseTtsCacheMetadataV2Json(serialized!, POLICY);
    expect(parsed).toEqual(metadata);
    expect(Object.isFrozen(parsed)).toBe(true);
    expect(Object.isFrozen(parsed?.timings)).toBe(true);
    expect(parsed?.timings.every(Object.isFrozen)).toBe(true);
  });

  it('accepts only the exact schema and rejects missing, extra, or mistyped fields', () => {
    const missing = cloneMetadata();
    delete missing.audioSha256;

    const extra = cloneMetadata();
    extra.normalizedText = 'must-not-be-persisted';

    const wrongSchema = cloneMetadata();
    wrongSchema.schemaVersion = 1;

    const wrongType = cloneMetadata();
    wrongType.audioBytes = '12345';

    for (const candidate of [missing, extra, wrongSchema, wrongType, [], null]) {
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
      expect(serializeTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('rejects duplicate JSON keys at the top level or inside timings', () => {
    const serialized = JSON.stringify(validMetadata());
    const duplicateTopLevel = serialized.replace(
      '"schemaVersion":2',
      '"schemaVersion":2,"schemaVersion":2',
    );
    const duplicateTiming = serialized.replace(
      '"text":"日本語"',
      '"text":"日本語","text":"上書き"',
    );

    expect(parseTtsCacheMetadataV2Json(duplicateTopLevel, POLICY)).toBeNull();
    expect(parseTtsCacheMetadataV2Json(duplicateTiming, POLICY)).toBeNull();
  });

  it('requires exact provider, language, and trusted frozen-route membership', () => {
    const invalidProvider = cloneMetadata();
    invalidProvider.provider = 'other';

    const invalidLanguage = cloneMetadata();
    invalidLanguage.language = 'english';

    const untrustedModel = cloneMetadata();
    untrustedModel.model = 'fixture/model-not-allowlisted';

    const domesticModel = cloneMetadata();
    domesticModel.model = 'api.siliconflow.cn/model';

    for (const candidate of [
      invalidProvider,
      invalidLanguage,
      untrustedModel,
      domesticModel,
    ]) {
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('enforces the full-digest collision guard and exact opaque MP3 filename', () => {
    const wrongPrefix = cloneMetadata();
    wrongPrefix.cacheId = 'b'.repeat(32);
    wrongPrefix.audioFile = `${wrongPrefix.cacheId}.mp3`;

    const uppercaseDigest = cloneMetadata();
    uppercaseDigest.identitySha256 = uppercaseDigest.identitySha256.toUpperCase();

    const traversalFile = cloneMetadata();
    traversalFile.audioFile = `../${traversalFile.cacheId}.mp3`;

    const uppercaseAudioHash = cloneMetadata();
    uppercaseAudioHash.audioSha256 = uppercaseAudioHash.audioSha256.toUpperCase();

    for (const candidate of [
      wrongPrefix,
      uppercaseDigest,
      traversalFile,
      uppercaseAudioHash,
    ]) {
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('rejects non-finite, unsafe, and out-of-policy audio numeric values', () => {
    const mutations: Array<(metadata: Record<string, any>) => void> = [
      (metadata) => {
        metadata.rate = 0.5;
      },
      (metadata) => {
        metadata.rate = Number.NaN;
      },
      (metadata) => {
        metadata.audioBytes = 0;
      },
      (metadata) => {
        metadata.audioBytes = POLICY.maxAudioBytes + 1;
      },
      (metadata) => {
        metadata.durationMs = 0;
      },
      (metadata) => {
        metadata.durationMs = Number.POSITIVE_INFINITY;
      },
      (metadata) => {
        metadata.durationMs = POLICY.maxDurationMs + 1;
      },
    ];

    for (const mutate of mutations) {
      const candidate = cloneMetadata();
      mutate(candidate);
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('rejects malformed, unordered, unbounded, or structurally loose timelines', () => {
    const mutations: Array<(metadata: Record<string, any>) => void> = [
      (metadata) => {
        metadata.timings = [];
      },
      (metadata) => {
        metadata.timings[1].startMs = -1;
      },
      (metadata) => {
        metadata.timings[2].startMs = 400;
        metadata.timings[2].durationMs = 700;
      },
      (metadata) => {
        metadata.timings[0].text = '   ';
      },
      (metadata) => {
        metadata.timings[0].durationMs = Number.NaN;
      },
      (metadata) => {
        metadata.timings[0].unexpected = true;
      },
    ];

    for (const mutate of mutations) {
      const candidate = cloneMetadata();
      mutate(candidate);
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('requires a real canonical UTC creation timestamp', () => {
    for (const createdAt of [
      '2026-08-20T05:00:00Z',
      '2026-08-20T05:00:00.000+00:00',
      '2026-02-30T05:00:00.000Z',
      'not-a-date',
    ]) {
      const candidate = cloneMetadata();
      candidate.createdAt = createdAt;
      expect(parseTtsCacheMetadataV2(candidate, POLICY)).toBeNull();
    }
  });

  it('fails closed for malformed, oversized, BOM-prefixed, or invalid UTF-8 JSON', () => {
    const oversized = `{${' '.repeat(MAX_TTS_CACHE_METADATA_BYTES)}}`;
    const bomPrefixed = Buffer.concat([
      Buffer.from([0xef, 0xbb, 0xbf]),
      Buffer.from(JSON.stringify(validMetadata()), 'utf8'),
    ]);
    const invalidUtf8 = Buffer.from([0x7b, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d]);

    expect(parseTtsCacheMetadataV2Json('{', POLICY)).toBeNull();
    expect(parseTtsCacheMetadataV2Json(oversized, POLICY)).toBeNull();
    expect(parseTtsCacheMetadataV2Json(bomPrefixed, POLICY)).toBeNull();
    expect(parseTtsCacheMetadataV2Json(invalidUtf8, POLICY)).toBeNull();
  });

  it('fails closed when runtime bounds or trusted routes are invalid', () => {
    const metadata = validMetadata();
    expect(
      parseTtsCacheMetadataV2(metadata, { ...POLICY, allowedRoutes: [] }),
    ).toBeNull();
    expect(
      parseTtsCacheMetadataV2(metadata, { ...POLICY, maxAudioBytes: 0 }),
    ).toBeNull();
    expect(
      serializeTtsCacheMetadataV2(metadata, { ...POLICY, maxDurationMs: Infinity }),
    ).toBeNull();
  });
});


import fs from 'fs';
import os from 'os';
import path from 'path';
import { createHash } from 'crypto';
import { afterEach } from 'vitest';
import { inspectMp3 } from './mp3-inspector';
import {
  CACHE_PUBLICATION_FAILURE_POINTS,
  TtsCacheStore,
  TtsCacheStoreError,
  type CachePublicationFailurePoint,
} from './tts-cache';

const EDGE_ROUTE: TtsCacheRoute = Object.freeze({
  provider: 'edge',
  routingVersion: 'edge-route-v2',
  model: 'edge-neural-v1',
  voice: 'ja-JP-NanamiNeural',
  language: 'japanese',
});

const STORE_POLICY: TtsCacheMetadataValidationPolicy = Object.freeze({
  ...POLICY,
  allowedRoutes: Object.freeze([ROUTE, EDGE_ROUTE]),
});

const EDGE_IDENTITY_INPUT: CacheIdentityInput = Object.freeze({
  ...EDGE_ROUTE,
  rate: 1,
  normalizedText: '移行用の非機密テキスト',
});

const temporaryDirectories: string[] = [];

function makeTemporaryCacheDirectory(): string {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-tts-cache-test-'));
  temporaryDirectories.push(directory);
  return directory;
}

function makeSyntheticMp3(payloadByte = 0): Buffer {
  const frameLength = Math.floor((144 * 128 * 1000) / 44_100);
  const makeFrame = (): Buffer => {
    const frame = Buffer.alloc(frameLength, payloadByte);
    frame[0] = 0xff;
    frame[1] = 0xfb;
    frame[2] = 0x90;
    frame[3] = 0;
    return frame;
  };
  return Buffer.concat([makeFrame(), makeFrame()]);
}

const STORE_AUDIO = makeSyntheticMp3();
const STORE_DURATION_MS = inspectMp3(STORE_AUDIO).durationMs;
const STORE_TIMINGS = Object.freeze([
  Object.freeze({ text: '移行', startMs: 0, durationMs: STORE_DURATION_MS / 2 }),
  Object.freeze({
    text: 'テスト',
    startMs: STORE_DURATION_MS / 2,
    durationMs: STORE_DURATION_MS / 2,
  }),
]);

function createStore(
  cacheDirectory: string,
  overrides: Partial<ConstructorParameters<typeof TtsCacheStore>[0]> = {},
): TtsCacheStore {
  return new TtsCacheStore({
    cacheDirectory,
    policy: STORE_POLICY,
    clock: () => new Date('2026-08-20T06:00:00.000Z'),
    lockRetryCount: 1,
    lockRetryDelayMs: 0,
    ...overrides,
  });
}

function publishStoreEntry(
  store: TtsCacheStore,
  identity: CacheIdentityInput = IDENTITY_INPUT,
  audio = STORE_AUDIO,
) {
  return store.publish({
    identity,
    audio,
    durationMs: inspectMp3(audio).durationMs,
    timings: STORE_TIMINGS,
  });
}

function storePaths(directory: string, input: CacheIdentityInput = IDENTITY_INPUT) {
  const identity = deriveCacheIdentity(input);
  return {
    identity,
    audio: path.join(directory, `${identity.cacheId}.mp3`),
    manifest: path.join(directory, `${identity.cacheId}.json`),
    lock: path.join(directory, `.${identity.cacheId}.lock`),
  };
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

describe('TtsCacheStore lookup and publication', () => {
  it('publishes manifest-last and returns a fully validated immutable hit', () => {
    const directory = makeTemporaryCacheDirectory();
    const store = createStore(directory);
    const published = publishStoreEntry(store);
    const hit = store.lookup(IDENTITY_INPUT);

    expect(hit).toEqual(published);
    expect(hit?.metadata.audioBytes).toBe(STORE_AUDIO.length);
    expect(hit?.metadata.audioSha256).toMatch(/^[a-f0-9]{64}$/);
    expect(fs.readFileSync(hit!.audioPath)).toEqual(STORE_AUDIO);
    expect(Object.isFrozen(hit)).toBe(true);
    expect(fs.readdirSync(directory).filter((name) => name.includes('.tmp'))).toEqual([]);
  });

  it.each(['size', 'hash', 'mp3'] as const)(
    'treats %s corruption as a miss and safely removes the unusable entry',
    (corruption) => {
      const directory = makeTemporaryCacheDirectory();
      const store = createStore(directory);
      publishStoreEntry(store);
      const paths = storePaths(directory);

      if (corruption === 'size') {
        fs.appendFileSync(paths.audio, Buffer.from([0]));
      } else if (corruption === 'hash') {
        const changed = Buffer.from(STORE_AUDIO);
        changed[10] ^= 0x01;
        fs.writeFileSync(paths.audio, changed);
      } else {
        const manifest = JSON.parse(fs.readFileSync(paths.manifest, 'utf8'));
        const invalidAudio = Buffer.alloc(STORE_AUDIO.length, 0);
        manifest.audioSha256 = createHash('sha256').update(invalidAudio).digest('hex');
        fs.writeFileSync(paths.audio, invalidAudio);
        fs.writeFileSync(paths.manifest, JSON.stringify(manifest));
      }

      expect(store.lookup(IDENTITY_INPUT, { migrateLegacy: false })).toBeNull();
      expect(fs.existsSync(paths.manifest)).toBe(false);
      expect(fs.existsSync(paths.audio)).toBe(false);
    },
  );

  it('rejects a truncated-ID collision guard mismatch and never returns another identity', () => {
    const directory = makeTemporaryCacheDirectory();
    const store = createStore(directory);
    publishStoreEntry(store);
    const paths = storePaths(directory);
    const manifest = JSON.parse(fs.readFileSync(paths.manifest, 'utf8'));
    manifest.identitySha256 = `${manifest.cacheId}${'b'.repeat(32)}`;
    fs.writeFileSync(paths.manifest, JSON.stringify(manifest));

    expect(store.lookup(IDENTITY_INPUT, { migrateLegacy: false })).toBeNull();
    expect(fs.existsSync(paths.manifest)).toBe(false);
    expect(fs.existsSync(paths.audio)).toBe(false);
  });

  it('keeps the first complete entry immutable when another publisher races with it', () => {
    const directory = makeTemporaryCacheDirectory();
    const firstStore = createStore(directory);
    const secondStore = createStore(directory);
    const first = publishStoreEntry(firstStore);
    const differentValidAudio = makeSyntheticMp3(7);
    const second = publishStoreEntry(secondStore, IDENTITY_INPUT, differentValidAudio);

    expect(second.metadata.audioSha256).toBe(first.metadata.audioSha256);
    expect(fs.readFileSync(first.audioPath)).toEqual(STORE_AUDIO);
    expect(secondStore.lookup(IDENTITY_INPUT)).toEqual(first);
  });

  it('recovers a stale cross-process publication lock within bounded retries', () => {
    const directory = makeTemporaryCacheDirectory();
    const paths = storePaths(directory);
    fs.writeFileSync(paths.lock, 'stale');
    fs.utimesSync(paths.lock, new Date(0), new Date(0));
    const store = createStore(directory, {
      staleLockMs: 1,
      lockRetryCount: 1,
      clock: () => new Date('2026-08-20T06:00:00.000Z'),
    });

    expect(publishStoreEntry(store).metadata.cacheId).toBe(paths.identity.cacheId);
    expect(fs.existsSync(paths.lock)).toBe(false);
  });
});

describe('TtsCacheStore failure boundaries', () => {
  it.each(CACHE_PUBLICATION_FAILURE_POINTS)(
    'never exposes a partial entry when failure is injected at %s',
    (failurePoint: CachePublicationFailurePoint) => {
      const directory = makeTemporaryCacheDirectory();
      const store = createStore(directory, {
        failureInjector: (point) => {
          if (point === failurePoint) throw new Error('synthetic publication failure');
        },
      });

      expect(() => publishStoreEntry(store)).toThrow(TtsCacheStoreError);
      const reader = createStore(directory);
      const hit = reader.lookup(IDENTITY_INPUT, { migrateLegacy: false });
      const committed =
        failurePoint === 'after_manifest_rename' ||
        failurePoint === 'after_directory_fsync';

      expect(hit !== null).toBe(committed);
      expect(fs.readdirSync(directory).some((name) => name.includes('.tmp'))).toBe(false);
      expect(fs.readdirSync(directory).some((name) => name.endsWith('.lock'))).toBe(false);
      if (hit) expect(fs.readFileSync(hit.audioPath)).toEqual(STORE_AUDIO);
    },
  );
});

describe('TtsCacheStore controlled legacy migration-on-read', () => {
  it('validates an Edge legacy pair and publishes only a provider-aware v2 entry', () => {
    const directory = makeTemporaryCacheDirectory();
    const store = createStore(directory);
    const legacyKey = TtsCacheStore.deriveLegacyEdgeKey(EDGE_IDENTITY_INPUT)!;
    const current = storePaths(directory, EDGE_IDENTITY_INPUT);
    fs.writeFileSync(path.join(directory, `${legacyKey}.mp3`), STORE_AUDIO);
    fs.writeFileSync(path.join(directory, `${legacyKey}.json`), JSON.stringify(STORE_TIMINGS));

    const migrated = store.lookup(EDGE_IDENTITY_INPUT);

    expect(migrated?.migratedFromLegacy).toBe(true);
    expect(path.basename(migrated!.audioPath)).toBe(`${current.identity.cacheId}.mp3`);
    expect(current.identity.cacheId).not.toBe(legacyKey);
    expect(migrated?.metadata.provider).toBe('edge');
    expect(migrated?.metadata.identitySha256).toBe(current.identity.identitySha256);
    expect(store.lookup(EDGE_IDENTITY_INPUT, { migrateLegacy: false })?.migratedFromLegacy).toBe(
      false,
    );
  });

  it('never uses an Edge legacy pair for a SiliconFlow identity', () => {
    const directory = makeTemporaryCacheDirectory();
    const store = createStore(directory);
    const legacyKey = TtsCacheStore.deriveLegacyEdgeKey(EDGE_IDENTITY_INPUT)!;
    fs.writeFileSync(path.join(directory, `${legacyKey}.mp3`), STORE_AUDIO);
    fs.writeFileSync(path.join(directory, `${legacyKey}.json`), JSON.stringify(STORE_TIMINGS));

    expect(store.lookup(IDENTITY_INPUT)).toBeNull();
    expect(fs.existsSync(storePaths(directory).manifest)).toBe(false);
  });

  it('invalidates a corrupt legacy pair instead of trusting its filename', () => {
    const directory = makeTemporaryCacheDirectory();
    const store = createStore(directory);
    const legacyKey = TtsCacheStore.deriveLegacyEdgeKey(EDGE_IDENTITY_INPUT)!;
    const legacyAudio = path.join(directory, `${legacyKey}.mp3`);
    const legacyMetadata = path.join(directory, `${legacyKey}.json`);
    fs.writeFileSync(legacyAudio, Buffer.from('not an mp3'));
    fs.writeFileSync(legacyMetadata, JSON.stringify(STORE_TIMINGS));

    expect(store.lookup(EDGE_IDENTITY_INPUT)).toBeNull();
    expect(fs.existsSync(legacyAudio)).toBe(false);
    expect(fs.existsSync(legacyMetadata)).toBe(false);
  });
});
