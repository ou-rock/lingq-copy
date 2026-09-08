import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  computeRoutingManifestDigest,
  type FrozenRoutingManifest,
} from './model-router';
import {
  TTS_RUNTIME_CONFIG_BOUNDS,
  TTS_RUNTIME_ENV_KEYS,
  loadTtsRuntimeConfig,
  type LoadTtsRuntimeConfigOptions,
  type TtsRuntimeConfigHandle,
} from './tts-config';
import { TARGET_LANGUAGES } from './tts-types';

const FIXTURE_PATH = path.join(
  __dirname,
  '__tests__',
  'fixtures',
  'routing',
  'valid-synthetic.json',
);
const ROUTING_VERSION = 'fixture-2026-08-19';
const SECRET_CANARY = 'CANARY_SECRET_MUST_NOT_BE_SERIALIZED';
const ATTESTATION_REFERENCE = 'attestation://rotation-fixture';
const NOW = new Date('2026-08-20T00:00:00Z');

type MutableManifest = Omit<FrozenRoutingManifest, 'mappings' | 'contentSha256'> & {
  mappings: Record<string, {
    model: string;
    voice: string;
    evidenceId: string;
  }>;
  contentSha256: string;
};

const temporaryDirectories: string[] = [];

function temporaryDirectory(): string {
  const directory = mkdtempSync(path.join(tmpdir(), 'lingq-tts-config-'));
  temporaryDirectories.push(directory);
  return directory;
}

function fixtureManifest(): MutableManifest {
  return JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as MutableManifest;
}

function sign(manifest: MutableManifest): string {
  manifest.contentSha256 = computeRoutingManifestDigest(manifest);
  return JSON.stringify(manifest);
}

function createRoutingDirectory(
  mutate?: (manifest: MutableManifest) => void,
  filenameVersion = ROUTING_VERSION,
): string {
  const directory = temporaryDirectory();
  const manifest = fixtureManifest();
  mutate?.(manifest);
  writeFileSync(
    path.join(directory, `${filenameVersion}.json`),
    sign(manifest),
    'utf8',
  );
  return directory;
}

function validEnvironment(): Record<string, string> {
  return {
    [TTS_RUNTIME_ENV_KEYS.enabled]: 'true',
    [TTS_RUNTIME_ENV_KEYS.apiHost]: 'api.siliconflow.com',
    [TTS_RUNTIME_ENV_KEYS.routingVersion]: ROUTING_VERSION,
    [TTS_RUNTIME_ENV_KEYS.rotationAttestationReference]: ATTESTATION_REFERENCE,
    [TTS_RUNTIME_ENV_KEYS.timeoutMs]: '1000',
    [TTS_RUNTIME_ENV_KEYS.maxAudioBytes]: '1048576',
    [TTS_RUNTIME_ENV_KEYS.maxCodePoints]: '4000',
    [TTS_RUNTIME_ENV_KEYS.shortWindowSeconds]: '1',
    [TTS_RUNTIME_ENV_KEYS.shortWindowRequests]: '1',
    [TTS_RUNTIME_ENV_KEYS.dailyRequests]: '1',
    [TTS_RUNTIME_ENV_KEYS.dailyCharacters]: '1',
    [TTS_RUNTIME_ENV_KEYS.globalConcurrency]: '1',
  };
}

function validOptions(overrides: Partial<LoadTtsRuntimeConfigOptions> = {}) {
  return {
    env: validEnvironment(),
    routingDirectory: createRoutingDirectory(),
    dataDirectory: temporaryDirectory(),
    readSecret: () => SECRET_CANARY,
    resolveRotationAttestation: () => ({
      status: 'revoked-and-rotated',
      timestamp: '2026-08-19T00:00:00Z',
    }),
    now: NOW,
    ...overrides,
  } satisfies LoadTtsRuntimeConfigOptions;
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe('backend-only TTS runtime configuration', () => {
  it('defaults SiliconFlow off without reading a Secret or control-plane evidence', () => {
    const readSecret = vi.fn(() => {
      throw new Error('must not run');
    });
    const resolveRotationAttestation = vi.fn(() => {
      throw new Error('must not run');
    });

    const configuredCacheDirectory = temporaryDirectory();
    const handle = loadTtsRuntimeConfig({
      env: {
        [TTS_RUNTIME_ENV_KEYS.maxCodePoints]: '1234',
        [TTS_RUNTIME_ENV_KEYS.cacheDirectory]: configuredCacheDirectory,
      },
      dataDirectory: temporaryDirectory(),
      readSecret,
      resolveRotationAttestation,
    });

    expect(handle.runtimeConfig.maxCodePoints).toBe(1234);
    expect(handle.runtimeConfig.cacheDirectory).toBe(configuredCacheDirectory);
    expect(handle.runtimeConfig.siliconflow).toMatchObject({
      enabled: false,
      availability: { available: false, reason: 'disabled' },
    });
    expect(handle.withSiliconFlowSecret(() => 'unexpected')).toBeNull();
    expect(readSecret).not.toHaveBeenCalled();
    expect(resolveRotationAttestation).not.toHaveBeenCalled();
    for (const language of TARGET_LANGUAGES) {
      expect(handle.languageAvailability[language]).toEqual({
        available: false,
        reason: 'disabled',
      });
    }
  });

  it('enables only an immutable valid international configuration and keeps routing frozen', () => {
    const env = validEnvironment();
    env.SILICONFLOW_MODEL = 'runtime-model-override';
    env.SILICONFLOW_VOICE = 'runtime-voice-override';
    env.SILICONFLOW_API_URL = 'https://override.invalid/v1/audio/speech';
    const handle = loadTtsRuntimeConfig(validOptions({ env }));

    expect(handle.runtimeConfig).toEqual({
      maxCodePoints: 4000,
      cacheDirectory: expect.stringContaining('tts-cache'),
      siliconflow: {
        enabled: true,
        availability: { available: true },
        apiHost: 'api.siliconflow.com',
        routingVersion: ROUTING_VERSION,
        timeoutMs: 1000,
        maxAudioBytes: 1048576,
        costLimits: {
          shortWindowSeconds: 1,
          shortWindowRequests: 1,
          dailyRequests: 1,
          dailyCharacters: 1,
          globalConcurrency: 1,
        },
      },
    });
    expect(Object.isFrozen(handle.runtimeConfig)).toBe(true);
    expect(Object.isFrozen(handle.runtimeConfig.siliconflow.costLimits)).toBe(true);
    expect(handle.withSiliconFlowSecret((secret) => secret === SECRET_CANARY)).toBe(true);
    expect(handle.modelRouter.resolve('japanese')).toMatchObject({
      model: 'fixture-model-japanese',
      voice: 'fixture-voice-japanese',
    });
    expect(handle.modelRouter.resolve('japanese')).not.toMatchObject({
      model: env.SILICONFLOW_MODEL,
      voice: env.SILICONFLOW_VOICE,
    });
  });

  it('serializes only availability and never the Secret, route values, URL override, or internal paths', () => {
    const env = validEnvironment();
    env.SILICONFLOW_API_URL = 'https://override.invalid/private';
    const handle = loadTtsRuntimeConfig(validOptions({ env }));
    const serialized = JSON.stringify(handle);

    expect(JSON.parse(serialized)).toEqual(handle.describeConfig());
    expect(serialized).not.toContain(SECRET_CANARY);
    expect(serialized).not.toContain(ROUTING_VERSION);
    expect(serialized).not.toContain('fixture-model');
    expect(serialized).not.toContain('fixture-voice');
    expect(serialized).not.toContain(env.SILICONFLOW_API_URL);
    expect(serialized).not.toContain(handle.runtimeConfig.cacheDirectory);
  });

  it('supports process-environment Secret injection and strict local attestation resolution', () => {
    const directory = temporaryDirectory();
    const attestationPath = path.join(directory, 'rotation-attestation.json');
    writeFileSync(
      attestationPath,
      JSON.stringify({
        status: 'revoked-and-rotated',
        timestamp: '2026-08-19T12:00:00Z',
      }),
      'utf8',
    );
    const env = validEnvironment();
    env[TTS_RUNTIME_ENV_KEYS.apiKey] = SECRET_CANARY;
    env[TTS_RUNTIME_ENV_KEYS.rotationAttestationReference] = attestationPath;

    const handle = loadTtsRuntimeConfig({
      env,
      routingDirectory: createRoutingDirectory(),
      dataDirectory: temporaryDirectory(),
      now: NOW,
    });

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({ available: true });
    expect(handle.withSiliconFlowSecret((secret) => secret.length)).toBe(
      SECRET_CANARY.length,
    );
  });

  it.each([
    ['missing Secret', undefined, undefined],
    ['blank Secret', () => ' ', undefined],
    ['Secret retrieval error', () => { throw new Error('secret backend unavailable'); }, undefined],
  ])('fails closed for %s without exposing retrieval details', (_name, readSecret) => {
    const handle = loadTtsRuntimeConfig(validOptions({ readSecret }));

    expect(handle.runtimeConfig.siliconflow).toMatchObject({
      enabled: false,
      availability: { available: false, reason: 'missing_secret' },
    });
    expect(handle.withSiliconFlowSecret(() => 'unexpected')).toBeNull();
    expect(JSON.stringify(handle)).not.toContain('secret backend unavailable');
  });

  it.each([
    ['missing reference', undefined, () => ({ status: 'revoked-and-rotated', timestamp: '2026-08-19T00:00:00Z' })],
    ['wrong status', ATTESTATION_REFERENCE, () => ({ status: 'pending', timestamp: '2026-08-19T00:00:00Z' })],
    ['future timestamp', ATTESTATION_REFERENCE, () => ({ status: 'revoked-and-rotated', timestamp: '2026-08-21T00:00:00Z' })],
    ['resolver failure', ATTESTATION_REFERENCE, () => { throw new Error('private attestation path'); }],
  ])('fails closed for %s before reading the Secret', (_name, reference, resolver) => {
    const env = validEnvironment();
    if (reference === undefined) {
      delete env[TTS_RUNTIME_ENV_KEYS.rotationAttestationReference];
    } else {
      env[TTS_RUNTIME_ENV_KEYS.rotationAttestationReference] = reference;
    }
    const readSecret = vi.fn(() => SECRET_CANARY);
    const handle = loadTtsRuntimeConfig(validOptions({
      env,
      readSecret,
      resolveRotationAttestation: resolver,
    }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'missing_secret',
    });
    expect(readSecret).not.toHaveBeenCalled();
    expect(JSON.stringify(handle)).not.toContain('private attestation path');
  });

  it.each([
    [TTS_RUNTIME_ENV_KEYS.timeoutMs, '999'],
    [TTS_RUNTIME_ENV_KEYS.maxAudioBytes, '67108865'],
    [TTS_RUNTIME_ENV_KEYS.maxCodePoints, '4001'],
    [TTS_RUNTIME_ENV_KEYS.shortWindowSeconds, '0'],
    [TTS_RUNTIME_ENV_KEYS.shortWindowRequests, '101'],
    [TTS_RUNTIME_ENV_KEYS.dailyRequests, '1.5'],
    [TTS_RUNTIME_ENV_KEYS.dailyCharacters, '10000001'],
    [TTS_RUNTIME_ENV_KEYS.globalConcurrency, '+1'],
  ])('strictly rejects invalid bounded setting %s=%s', (key, value) => {
    const env = validEnvironment();
    env[key] = value;
    const readSecret = vi.fn(() => SECRET_CANARY);
    const resolveRotationAttestation = vi.fn();
    const handle = loadTtsRuntimeConfig(validOptions({
      env,
      readSecret,
      resolveRotationAttestation,
    }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_cost_config',
    });
    expect(readSecret).not.toHaveBeenCalled();
    expect(resolveRotationAttestation).not.toHaveBeenCalled();
  });

  it('requires every cost threshold when enabled but keeps the safe code-point default', () => {
    const env = validEnvironment();
    delete env[TTS_RUNTIME_ENV_KEYS.shortWindowRequests];
    delete env[TTS_RUNTIME_ENV_KEYS.maxCodePoints];
    const handle = loadTtsRuntimeConfig(validOptions({ env }));

    expect(handle.runtimeConfig.maxCodePoints).toBe(4000);
    expect(handle.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_cost_config',
    });
  });

  it.each([
    'api.siliconflow.cn',
    'api.siliconflow.com.attacker.invalid',
    'https://api.siliconflow.com',
    'api.siliconflow.com:443',
  ])('rejects configured host %s before resolving routing or Secret', (apiHost) => {
    const env = validEnvironment();
    env[TTS_RUNTIME_ENV_KEYS.apiHost] = apiHost;
    const readSecret = vi.fn(() => SECRET_CANARY);
    const handle = loadTtsRuntimeConfig(validOptions({ env, readSecret }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_host',
    });
    expect(readSecret).not.toHaveBeenCalled();
  });

  it('accepts the configured host case-insensitively as a full-name match', () => {
    const env = validEnvironment();
    env[TTS_RUNTIME_ENV_KEYS.apiHost] = 'API.SILICONFLOW.COM';
    const handle = loadTtsRuntimeConfig(validOptions({ env }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({ available: true });
    expect(handle.runtimeConfig.siliconflow.apiHost).toBe('api.siliconflow.com');
  });

  it('fails closed for an invalid frozen host or version and does not read the Secret', () => {
    const readSecret = vi.fn(() => SECRET_CANARY);
    const invalidHost = loadTtsRuntimeConfig(validOptions({
      routingDirectory: createRoutingDirectory((manifest) => {
        (manifest as MutableManifest & { apiHost: string }).apiHost = 'api.siliconflow.cn';
      }),
      readSecret,
    }));
    expect(invalidHost.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_host',
    });

    const env = validEnvironment();
    env[TTS_RUNTIME_ENV_KEYS.routingVersion] = '../escape';
    const invalidVersion = loadTtsRuntimeConfig(validOptions({ env, readSecret }));
    expect(invalidVersion.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_routing',
    });
    expect(readSecret).not.toHaveBeenCalled();
  });

  it('preserves valid per-language routes while disabling only a bad mapping', () => {
    const routingDirectory = createRoutingDirectory((manifest) => {
      delete manifest.mappings.korean;
    });
    const handle = loadTtsRuntimeConfig(validOptions({ routingDirectory }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({ available: true });
    expect(handle.languageAvailability.korean).toEqual({
      available: false,
      reason: 'invalid_routing',
    });
    expect(handle.modelRouter.resolve('korean')).toBeNull();
    for (const language of TARGET_LANGUAGES.filter((value) => value !== 'korean')) {
      expect(handle.languageAvailability[language]).toEqual({ available: true });
      expect(handle.modelRouter.resolve(language)).not.toBeNull();
    }
  });
});

type BoundedSetting = keyof typeof TTS_RUNTIME_CONFIG_BOUNDS;

const COST_LIMIT_KEYS = [
  'shortWindowSeconds',
  'shortWindowRequests',
  'dailyRequests',
  'dailyCharacters',
  'globalConcurrency',
] as const;

const BOUNDARY_SETTINGS: readonly BoundedSetting[] = [
  'timeoutMs',
  'maxAudioBytes',
  'maxCodePoints',
  ...COST_LIMIT_KEYS,
];

function environmentKey(setting: BoundedSetting): string {
  return TTS_RUNTIME_ENV_KEYS[setting];
}

function configuredValue(
  handle: TtsRuntimeConfigHandle,
  setting: BoundedSetting,
): number {
  if (setting === 'maxCodePoints') return handle.runtimeConfig.maxCodePoints;
  if (setting === 'timeoutMs') return handle.runtimeConfig.siliconflow.timeoutMs as number;
  if (setting === 'maxAudioBytes') {
    return handle.runtimeConfig.siliconflow.maxAudioBytes as number;
  }
  return handle.runtimeConfig.siliconflow.costLimits?.[setting] as number;
}

interface BoundaryCase {
  readonly setting: BoundedSetting;
  readonly label: string;
  readonly value: string;
  readonly accepted: boolean;
  readonly expected?: number;
}

function boundaryCases(): BoundaryCase[] {
  const cases: BoundaryCase[] = [];
  const seen = new Set<string>();
  const push = (entry: BoundaryCase): void => {
    const identity = `${entry.setting}:${entry.value}`;
    if (seen.has(identity)) return;
    seen.add(identity);
    cases.push(entry);
  };

  for (const setting of BOUNDARY_SETTINGS) {
    const { min, max } = TTS_RUNTIME_CONFIG_BOUNDS[setting];
    push({ setting, label: '最小值', value: String(min), accepted: true, expected: min });
    push({ setting, label: '最大值', value: String(max), accepted: true, expected: max });
    push({ setting, label: '刚低于最小值', value: String(min - 1), accepted: false });
    push({ setting, label: '刚高于最大值', value: String(max + 1), accepted: false });
    push({ setting, label: '零', value: '0', accepted: false });
    push({ setting, label: '负值', value: '-1', accepted: false });
    push({ setting, label: '非整数', value: '1.5', accepted: false });
    push({ setting, label: '带符号整数', value: '+1', accepted: false });
    push({ setting, label: '前导零', value: '01', accepted: false });
  }
  return cases;
}

describe('cost threshold boundary matrix', () => {
  it.each(boundaryCases())(
    'treats $setting $label ($value) as $accepted',
    ({ setting, value, accepted, expected }) => {
      const env = validEnvironment();
      env[environmentKey(setting)] = value;
      const readSecret = vi.fn(() => SECRET_CANARY);
      const handle = loadTtsRuntimeConfig(validOptions({ env, readSecret }));

      if (accepted) {
        expect(handle.runtimeConfig.siliconflow.availability).toEqual({
          available: true,
        });
        expect(configuredValue(handle, setting)).toBe(expected);
        return;
      }

      expect(handle.runtimeConfig.siliconflow.availability).toEqual({
        available: false,
        reason: 'invalid_cost_config',
      });
      expect(readSecret).not.toHaveBeenCalled();
      expect(JSON.stringify(handle)).not.toContain(SECRET_CANARY);
    },
  );

  it('keeps Edge-style defaults usable while every SiliconFlow threshold fails closed', () => {
    const env = validEnvironment();
    for (const setting of BOUNDARY_SETTINGS) {
      env[environmentKey(setting)] = 'not-a-number';
    }
    const handle = loadTtsRuntimeConfig(validOptions({ env }));

    expect(handle.runtimeConfig.siliconflow.availability).toEqual({
      available: false,
      reason: 'invalid_cost_config',
    });
    // 非法上限退到安全最小值而非默认值，保持 fail-safe。
    expect(handle.runtimeConfig.maxCodePoints).toBe(
      TTS_RUNTIME_CONFIG_BOUNDS.maxCodePoints.min,
    );
    expect(handle.describeConfig().siliconflow.enabled).toBe(false);
  });
});
