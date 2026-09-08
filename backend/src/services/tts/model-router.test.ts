import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import {
  ModelRouter,
  computeRoutingManifestDigest,
  loadFrozenRoutingManifestFile,
  validateFrozenRoutingManifestJson,
} from './model-router';
import { TARGET_LANGUAGES, type TargetLanguage } from './tts-types';

type MutableMapping = {
  model: string;
  voice: string;
  evidenceId: string;
  [key: string]: unknown;
};

type MutableManifest = {
  schemaVersion: number;
  routingVersion: string;
  accountScope: string;
  apiHost: string;
  endpointPath: string;
  allowedModels: string[];
  allowedVoices: string[];
  mappings: Record<string, MutableMapping>;
  contentSha256: string;
  [key: string]: unknown;
};

const FIXTURE_PATH = path.join(
  __dirname,
  '__tests__',
  'fixtures',
  'routing',
  'valid-synthetic.json',
);
const SCHEMA_PATH = path.resolve(
  __dirname,
  '..',
  '..',
  '..',
  'config',
  'tts-routing',
  'schema.json',
);

function fixtureText(): string {
  return readFileSync(FIXTURE_PATH, 'utf8');
}

function fixtureManifest(): MutableManifest {
  return JSON.parse(fixtureText()) as MutableManifest;
}

function sign(manifest: MutableManifest): string {
  manifest.contentSha256 = computeRoutingManifestDigest(manifest);
  return JSON.stringify(manifest);
}

function expectOnlyLanguageUnavailable(
  source: string,
  unavailable: TargetLanguage,
  failureCode: string,
): void {
  const validation = validateFrozenRoutingManifestJson(source);
  const router = ModelRouter.fromValidation(validation);

  expect(validation.globalAvailability).toEqual({ available: true });
  expect(validation.languages[unavailable]).toEqual({
    available: false,
    failureCode,
  });
  expect(router.resolve(unavailable)).toBeNull();

  for (const language of TARGET_LANGUAGES) {
    if (language === unavailable) continue;
    expect(router.isAvailable(language)).toEqual({ available: true });
    expect(router.resolve(language)).not.toBeNull();
  }
}

describe('frozen five-language Model Router', () => {
  it('publishes a strict schema for the fixed international endpoint and exactly five languages', () => {
    const schema = JSON.parse(readFileSync(SCHEMA_PATH, 'utf8')) as any;

    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.accountScope.const).toBe('siliconflow-international');
    expect(schema.properties.apiHost.const).toBe('api.siliconflow.com');
    expect(schema.properties.endpointPath.const).toBe('/v1/audio/speech');
    expect(schema.properties.mappings.required).toEqual(TARGET_LANGUAGES);
    expect(schema.properties.mappings.minProperties).toBe(5);
    expect(schema.properties.mappings.maxProperties).toBe(5);
    expect(schema.properties.mappings.additionalProperties).toBe(false);
    expect(schema.properties.contentSha256.pattern).toBe('^[a-f0-9]{64}$');
  });

  it('routes every target language to exactly one allowlisted synthetic mapping', () => {
    const manifest = fixtureManifest();
    const validation = loadFrozenRoutingManifestFile(FIXTURE_PATH);
    const router = ModelRouter.fromValidation(validation);

    expect(validation.globalAvailability).toEqual({ available: true });
    expect(validation.globalFailureCode).toBeNull();
    expect(Object.keys(validation.languages)).toEqual(TARGET_LANGUAGES);

    for (const language of TARGET_LANGUAGES) {
      const route = router.resolve(language);
      expect(route).not.toBeNull();
      expect(route?.routingVersion).toBe(manifest.routingVersion);
      expect(manifest.allowedModels).toContain(route?.model);
      expect(manifest.allowedVoices).toContain(route?.voice);
      expect(route?.evidenceId).toMatch(/^acceptance-[A-Za-z0-9._-]+$/);
    }
  });

  it('disables only a missing language mapping', () => {
    const manifest = fixtureManifest();
    delete manifest.mappings.korean;

    expectOnlyLanguageUnavailable(sign(manifest), 'korean', 'missing_mapping');
  });

  it('detects a duplicate language key before JSON parsing can discard it', () => {
    const manifest = fixtureManifest();
    const duplicate = JSON.stringify(manifest.mappings.japanese);
    const source = fixtureText().replace(
      '"mappings": {',
      `"mappings": {\n    "japanese": ${duplicate},`,
    );

    expectOnlyLanguageUnavailable(source, 'japanese', 'duplicate_mapping');
  });

  it.each([
    ['domestic host', (manifest: MutableManifest) => {
      manifest.apiHost = 'api.siliconflow.cn';
    }, 'invalid_endpoint'],
    ['wrong path', (manifest: MutableManifest) => {
      manifest.endpointPath = '/v1/other';
    }, 'invalid_endpoint'],
    ['wrong account scope', (manifest: MutableManifest) => {
      manifest.accountScope = 'siliconflow-domestic';
    }, 'invalid_scope'],
  ])('globally disables routing for %s', (_name, mutate, failureCode) => {
    const manifest = fixtureManifest();
    mutate(manifest);
    const validation = validateFrozenRoutingManifestJson(sign(manifest));
    const router = ModelRouter.fromValidation(validation);

    expect(validation.globalAvailability.available).toBe(false);
    expect(validation.globalFailureCode).toBe(failureCode);
    for (const language of TARGET_LANGUAGES) {
      expect(router.resolve(language)).toBeNull();
      expect(router.isAvailable(language).available).toBe(false);
    }
  });

  it('globally disables routing when the digest is wrong', () => {
    const manifest = fixtureManifest();
    manifest.contentSha256 = '0'.repeat(64);

    const validation = validateFrozenRoutingManifestJson(JSON.stringify(manifest));

    expect(validation.globalAvailability).toEqual({
      available: false,
      reason: 'invalid_routing',
    });
    expect(validation.globalFailureCode).toBe('digest_mismatch');
  });

  it('globally disables routing for unknown schema fields or domestic allowlist identifiers', () => {
    const extraField = fixtureManifest();
    extraField.unexpected = 'not-allowed';
    expect(validateFrozenRoutingManifestJson(sign(extraField)).globalFailureCode).toBe(
      'invalid_schema',
    );

    const domesticIdentifier = fixtureManifest();
    domesticIdentifier.allowedModels.push('api.siliconflow.cn/model');
    expect(
      validateFrozenRoutingManifestJson(sign(domesticIdentifier)).globalFailureCode,
    ).toBe('invalid_allowlist');
  });

  it.each([
    ['model', (manifest: MutableManifest) => {
      manifest.mappings.german.model = 'fixture-model-not-allowlisted';
    }, 'model_not_allowlisted'],
    ['voice', (manifest: MutableManifest) => {
      manifest.mappings.german.voice = 'fixture-voice-not-allowlisted';
    }, 'voice_not_allowlisted'],
    ['evidence', (manifest: MutableManifest) => {
      manifest.mappings.german.evidenceId = 'unverified';
    }, 'invalid_evidence'],
    ['missing evidence key', (manifest: MutableManifest) => {
      const mapping = manifest.mappings.german as Record<string, unknown>;
      delete mapping.evidenceId;
    }, 'invalid_mapping'],
    ['empty evidence value', (manifest: MutableManifest) => {
      manifest.mappings.german.evidenceId = '';
    }, 'invalid_evidence'],
  ])('disables only the language with an invalid %s', (_name, mutate, failureCode) => {
    const manifest = fixtureManifest();
    mutate(manifest);
    expectOnlyLanguageUnavailable(
      sign(manifest),
      'german',
      failureCode,
    );
  });

  it('disables every language that reuses an evidence ID while preserving other routes', () => {
    const manifest = fixtureManifest();
    manifest.mappings.cantonese.evidenceId = manifest.mappings.japanese.evidenceId;
    const validation = validateFrozenRoutingManifestJson(sign(manifest));
    const router = ModelRouter.fromValidation(validation);

    expect(validation.globalAvailability).toEqual({ available: true });
    expect(validation.languages.japanese).toEqual({
      available: false,
      failureCode: 'duplicate_evidence',
    });
    expect(validation.languages.cantonese).toEqual({
      available: false,
      failureCode: 'duplicate_evidence',
    });
    expect(router.resolve('japanese')).toBeNull();
    expect(router.resolve('cantonese')).toBeNull();
    expect(router.resolve('italian')).not.toBeNull();
  });

  it('ignores environment model and voice values because routing accepts only a language', () => {
    const previousModel = process.env.SILICONFLOW_MODEL;
    const previousVoice = process.env.SILICONFLOW_VOICE;
    process.env.SILICONFLOW_MODEL = 'runtime-override-model';
    process.env.SILICONFLOW_VOICE = 'runtime-override-voice';

    try {
      const router = ModelRouter.fromJson(fixtureText());
      expect(router.resolve('japanese')).toMatchObject({
        model: 'fixture-model-japanese',
        voice: 'fixture-voice-japanese',
      });
    } finally {
      if (previousModel === undefined) delete process.env.SILICONFLOW_MODEL;
      else process.env.SILICONFLOW_MODEL = previousModel;
      if (previousVoice === undefined) delete process.env.SILICONFLOW_VOICE;
      else process.env.SILICONFLOW_VOICE = previousVoice;
    }
  });

  it('fails closed with a bounded code when a manifest file cannot be read', () => {
    const validation = loadFrozenRoutingManifestFile(`${FIXTURE_PATH}.missing`);

    expect(validation.globalAvailability).toEqual({
      available: false,
      reason: 'invalid_routing',
    });
    expect(validation.globalFailureCode).toBe('manifest_read');
  });
});
