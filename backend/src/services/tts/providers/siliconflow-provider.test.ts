import { readFileSync } from 'fs';
import path from 'path';
import { describe, expect, it, vi } from 'vitest';
import { ModelRouter } from '../model-router';
import type { Mp3InspectionResult } from '../mp3-inspector';
import type { TimelineEstimationResult } from '../timeline-estimator';
import type {
  TtsRuntimeConfigDescription,
  TtsRuntimeConfigHandle,
} from '../tts-config';
import {
  ProviderFailure,
  TARGET_LANGUAGES,
  type ProviderAvailability,
  type ProviderRequest,
  type TargetLanguage,
  type TtsRuntimeConfig,
} from '../tts-types';
import {
  SiliconFlowHttpError,
  type SiliconFlowHttpResponse,
} from './siliconflow-http';
import {
  SiliconFlowProvider,
  type SiliconFlowMp3Inspector,
  type SiliconFlowSpeechTransport,
  type SiliconFlowTimelineEstimator,
} from './siliconflow-provider';

const ROUTING_FIXTURE_PATH = path.join(
  __dirname,
  '..',
  '__tests__',
  'fixtures',
  'routing',
  'valid-synthetic.json',
);
const ROUTING_SOURCE = readFileSync(ROUTING_FIXTURE_PATH, 'utf8');
const SYNTHETIC_SECRET = 'synthetic-provider-test-secret';
const UPSTREAM_CANARY = 'UNTRUSTED_UPSTREAM_BODY_CANARY';
const LEARNER_TEXT_CANARY = 'PRIVATE_LEARNER_TEXT_CANARY';
const MAX_AUDIO_BYTES = 1_048_576;

interface ConfigOptions {
  readonly secret?: string | null;
  readonly enabled?: boolean;
  readonly availability?: ProviderAvailability;
  readonly apiHost?: 'api.siliconflow.com' | null;
  readonly maxAudioBytes?: number | null;
  readonly languageAvailability?: Partial<
    Readonly<Record<TargetLanguage, ProviderAvailability>>
  >;
}

function createConfig(options: ConfigOptions = {}): TtsRuntimeConfigHandle {
  const router = ModelRouter.fromJson(ROUTING_SOURCE);
  if (router.routingVersion === null) throw new Error('invalid synthetic route fixture');
  const availability = options.availability ?? ({ available: true } as const);
  const languageAvailability = Object.freeze(
    Object.fromEntries(
      TARGET_LANGUAGES.map((language) => [
        language,
        options.languageAvailability?.[language] ?? availability,
      ]),
    ) as Record<TargetLanguage, ProviderAvailability>,
  );
  const runtimeConfig: TtsRuntimeConfig = Object.freeze({
    maxCodePoints: 4_000,
    cacheDirectory: '/synthetic/unused-cache',
    siliconflow: Object.freeze({
      enabled: options.enabled ?? true,
      availability,
      apiHost:
        options.apiHost === undefined ? 'api.siliconflow.com' : options.apiHost,
      routingVersion: router.routingVersion,
      timeoutMs: 1_000,
      maxAudioBytes:
        options.maxAudioBytes === undefined
          ? MAX_AUDIO_BYTES
          : options.maxAudioBytes,
      costLimits: Object.freeze({
        shortWindowSeconds: 60,
        shortWindowRequests: 10,
        dailyRequests: 100,
        dailyCharacters: 100_000,
        globalConcurrency: 5,
      }),
    }),
  });
  const description: TtsRuntimeConfigDescription = Object.freeze({
    siliconflow: Object.freeze({
      enabled: runtimeConfig.siliconflow.enabled,
      availability,
      languages: languageAvailability,
    }),
  });
  const secret = options.secret === undefined ? SYNTHETIC_SECRET : options.secret;

  return Object.freeze({
    runtimeConfig,
    modelRouter: router,
    languageAvailability,
    describeConfig: () => description,
    withSiliconFlowSecret: <T>(consumer: (apiKey: string) => T): T | null =>
      secret === null ? null : consumer(secret),
    toJSON: () => description,
  });
}

function makeMpeg1Layer3Frame(): Buffer {
  const bitrateKbps = 128;
  const sampleRateHz = 44_100;
  const length = Math.floor((144 * bitrateKbps * 1_000) / sampleRateHz);
  const frame = Buffer.alloc(length);
  frame[0] = 0xff;
  frame[1] = 0xfb;
  frame[2] = 0x90;
  frame[3] = 0;
  return frame;
}

function validMp3(): Buffer {
  const frame = makeMpeg1Layer3Frame();
  return Buffer.concat([frame, frame]);
}

function validInspection(durationMs = 1_000): Mp3InspectionResult {
  return {
    durationMs,
    frameCount: 2,
    mpegVersion: '1',
    sampleRateHz: 44_100,
    variableBitrate: false,
    audioStart: 0,
    audioEnd: 8,
    hasId3v2: false,
    hasId3v1: false,
  };
}

function validTimeline(text: string, durationMs: number): TimelineEstimationResult {
  return {
    ok: true,
    durationMs,
    coverage: 1,
    units: [
      {
        text,
        startOffset: 0,
        endOffset: text.length,
        kind: 'speakable',
        graphemeCount: 1,
        weight: 1,
      },
    ],
    timings: [{ text, startMs: 0, durationMs }],
  };
}

function response(
  overrides: Partial<SiliconFlowHttpResponse> = {},
): SiliconFlowHttpResponse {
  return {
    statusCode: 200,
    contentType: 'audio/mpeg',
    body: validMp3(),
    ...overrides,
  };
}

function request(overrides: Partial<ProviderRequest> = {}): ProviderRequest {
  return {
    text: 'Hallo',
    language: 'german',
    rate: 1,
    correlationId: 'correlation-fixture-1',
    ...overrides,
  };
}

function fakeTransport(
  implementation: SiliconFlowSpeechTransport['postSpeech'] = async () => response(),
): SiliconFlowSpeechTransport & {
  postSpeech: ReturnType<typeof vi.fn<SiliconFlowSpeechTransport['postSpeech']>>;
} {
  return { postSpeech: vi.fn(implementation) };
}

function isolatedProvider(
  transport: SiliconFlowSpeechTransport,
  overrides: Readonly<{
    config?: TtsRuntimeConfigHandle;
    inspector?: SiliconFlowMp3Inspector;
    estimator?: SiliconFlowTimelineEstimator;
  }> = {},
): SiliconFlowProvider {
  return new SiliconFlowProvider({
    config: overrides.config ?? createConfig(),
    transport,
    mp3Inspector:
      overrides.inspector ?? { inspect: () => validInspection() },
    timelineEstimator:
      overrides.estimator ?? {
        estimate: (text, _language, durationMs) =>
          validTimeline(text, durationMs),
      },
  });
}

async function expectFailure(
  operation: Promise<unknown>,
  reason: ProviderFailure['reason'],
): Promise<ProviderFailure> {
  const error = await operation.then(
    () => null,
    (failure: unknown) => failure,
  );
  expect(error).toBeInstanceOf(ProviderFailure);
  expect(error).toMatchObject({
    provider: 'siliconflow',
    reason,
    retryable: true,
  });
  return error as ProviderFailure;
}

describe('SiliconFlowProvider request and response boundary', () => {
  it('uses only frozen routing fields and accepts an offline MP3 through the real inspector and estimator', async () => {
    const transport = fakeTransport(async () =>
      response({ contentType: 'Audio/MPEG; codecs="mp3"' }),
    );
    const provider = new SiliconFlowProvider({
      config: createConfig(),
      transport,
    });
    const audio = validMp3();
    transport.postSpeech.mockResolvedValueOnce(
      response({ body: audio, contentType: 'Audio/MPEG; codecs="mp3"' }),
    );

    const result = await provider.synthesize(
      request({ text: 'Hallo Welt.', rate: 1.25 }),
      new AbortController().signal,
    );

    expect(transport.postSpeech).toHaveBeenCalledTimes(1);
    const outbound = transport.postSpeech.mock.calls[0][0];
    expect(outbound.apiKey).toBe(SYNTHETIC_SECRET);
    expect(outbound.signal).toBeInstanceOf(AbortSignal);
    const payload = JSON.parse(outbound.body.toString('utf8')) as Record<
      string,
      unknown
    >;
    expect(payload).toEqual({
      model: 'fixture-model-german',
      voice: 'fixture-voice-german',
      input: 'Hallo Welt.',
      response_format: 'mp3',
      speed: 1.25,
    });
    expect(Object.keys(payload)).toEqual([
      'model',
      'voice',
      'input',
      'response_format',
      'speed',
    ]);
    expect(outbound.body.toString('utf8')).not.toContain('correlation-fixture-1');
    expect(result).toMatchObject({
      provider: 'siliconflow',
      model: 'fixture-model-german',
      voice: 'fixture-voice-german',
      routingVersion: 'fixture-2026-08-19',
      audio,
    });
    expect(result.durationMs).toBeGreaterThan(0);
    expect(result.timings.length).toBeGreaterThan(0);
  });

  it.each([
    ['provider', 'edge'],
    ['url', 'https://api.siliconflow.cn/v1/audio/speech'],
    ['model', 'client-model'],
    ['voice', 'client-voice'],
    ['voiceClone', 'client-clone'],
  ])('rejects a client %s override before Secret access or transport', async (key, value) => {
    const transport = fakeTransport();
    const secretConsumer = vi.fn(() => SYNTHETIC_SECRET);
    const config = createConfig();
    const guardedConfig: TtsRuntimeConfigHandle = {
      ...config,
      withSiliconFlowSecret: <T>(_consumer: (apiKey: string) => T): T | null => {
        secretConsumer();
        return null;
      },
    };
    const provider = isolatedProvider(transport, { config: guardedConfig });

    await expectFailure(
      provider.synthesize(
        { ...request(), [key]: value } as ProviderRequest,
        new AbortController().signal,
      ),
      'invalid_routing',
    );

    expect(secretConsumer).not.toHaveBeenCalled();
    expect(transport.postSpeech).not.toHaveBeenCalled();
  });

  it.each([
    ['unnormalized text', request({ text: ' Hallo' })],
    ['unsupported language', request({ language: 'english' as TargetLanguage })],
    ['non-finite speed', request({ rate: Number.NaN })],
    ['lower speed boundary', request({ rate: 0.5 })],
    ['speed above maximum', request({ rate: 2.01 })],
    ['control character in correlation ID', request({ correlationId: 'bad\ncorrelation' })],
  ])('rejects %s before transport', async (_name, invalidRequest) => {
    const transport = fakeTransport();
    const provider = isolatedProvider(transport);

    await expectFailure(
      provider.synthesize(invalidRequest, new AbortController().signal),
      'invalid_routing',
    );
    expect(transport.postSpeech).not.toHaveBeenCalled();
  });

  it('fails closed when the frozen route is unavailable or the Secret is absent', async () => {
    const transport = fakeTransport();
    const unavailableProvider = isolatedProvider(transport, {
      config: createConfig({
        languageAvailability: {
          german: { available: false, reason: 'invalid_routing' },
        },
      }),
    });
    await expectFailure(
      unavailableProvider.synthesize(request(), new AbortController().signal),
      'invalid_routing',
    );

    const missingSecretProvider = isolatedProvider(transport, {
      config: createConfig({ secret: null }),
    });
    await expectFailure(
      missingSecretProvider.synthesize(request(), new AbortController().signal),
      'missing_secret',
    );
    expect(transport.postSpeech).not.toHaveBeenCalled();
  });

  it.each([
    [400, 'upstream_model'],
    [401, 'upstream_auth'],
    [403, 'upstream_auth'],
    [404, 'upstream_model'],
    [422, 'upstream_model'],
    [429, 'upstream_status'],
    [500, 'upstream_status'],
  ] as const)('maps upstream status %s to bounded reason %s', async (statusCode, reason) => {
    const transport = fakeTransport(async () => response({ statusCode }));
    const provider = isolatedProvider(transport);

    await expectFailure(
      provider.synthesize(request(), new AbortController().signal),
      reason,
    );
  });

  it.each([
    null,
    'audio/wav',
    'audio/mpeg, text/plain',
    'audio/mpeg; charset',
    'audio/mpeg; charset=binary; charset=other',
    `audio/mpeg; canary=${'x'.repeat(300)}`,
  ])('rejects non-MPEG or malformed content type %j', async (contentType) => {
    const provider = isolatedProvider(
      fakeTransport(async () => response({ contentType })),
    );

    await expectFailure(
      provider.synthesize(request(), new AbortController().signal),
      'invalid_content_type',
    );
  });

  it('rejects empty and oversized response bodies before MP3 inspection', async () => {
    const inspector = { inspect: vi.fn(() => validInspection()) };
    for (const body of [Buffer.alloc(0), Buffer.alloc(MAX_AUDIO_BYTES + 1)]) {
      const provider = isolatedProvider(
        fakeTransport(async () => response({ body })),
        { inspector },
      );
      await expectFailure(
        provider.synthesize(request(), new AbortController().signal),
        'invalid_audio',
      );
    }
    expect(inspector.inspect).not.toHaveBeenCalled();
  });

  it('maps MP3 parse failures and invalid measured durations without leaking parser detail', async () => {
    const transport = fakeTransport(async () => response({ body: Buffer.from('bad-mp3') }));
    const parseFailureProvider = isolatedProvider(transport, {
      inspector: {
        inspect: () => {
          throw new Error(UPSTREAM_CANARY);
        },
      },
    });
    const parseError = await expectFailure(
      parseFailureProvider.synthesize(request(), new AbortController().signal),
      'invalid_audio',
    );
    expect(JSON.stringify(parseError)).not.toContain(UPSTREAM_CANARY);

    for (const durationMs of [0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const invalidDurationProvider = isolatedProvider(transport, {
        inspector: { inspect: () => validInspection(durationMs) },
      });
      await expectFailure(
        invalidDurationProvider.synthesize(request(), new AbortController().signal),
        'invalid_duration',
      );
    }
  });

  it('rejects estimator failures and malformed successful timelines', async () => {
    const transport = fakeTransport();
    const invalidResultProvider = isolatedProvider(transport, {
      estimator: {
        estimate: () => ({ ok: false, reason: 'invalid_timeline' }),
      },
    });
    await expectFailure(
      invalidResultProvider.synthesize(request(), new AbortController().signal),
      'invalid_timeline',
    );

    const thrownProvider = isolatedProvider(transport, {
      estimator: {
        estimate: () => {
          throw new Error(UPSTREAM_CANARY);
        },
      },
    });
    const thrownError = await expectFailure(
      thrownProvider.synthesize(request(), new AbortController().signal),
      'invalid_timeline',
    );
    expect(JSON.stringify(thrownError)).not.toContain(UPSTREAM_CANARY);

    const malformedProvider = isolatedProvider(transport, {
      estimator: {
        estimate: (text, _language, durationMs) => ({
          ...validTimeline(text, durationMs),
          coverage: 0.94,
        } as TimelineEstimationResult),
      },
    });
    await expectFailure(
      malformedProvider.synthesize(request(), new AbortController().signal),
      'invalid_timeline',
    );
  });

  it.each([
    ['timeout', 'timeout'],
    ['aborted', 'timeout'],
    ['invalid_endpoint', 'invalid_host'],
    ['forbidden_address', 'invalid_host'],
    ['invalid_request', 'invalid_routing'],
    ['response_too_large', 'invalid_audio'],
    ['redirect', 'upstream_status'],
    ['network_failure', 'upstream_status'],
  ] as const)('maps transport %s to bounded reason %s', async (code, reason) => {
    const provider = isolatedProvider(
      fakeTransport(async () => {
        throw new SiliconFlowHttpError(code);
      }),
    );

    await expectFailure(
      provider.synthesize(request(), new AbortController().signal),
      reason,
    );
  });

  it('redacts arbitrary transport errors, learner text, and the Secret', async () => {
    const provider = isolatedProvider(
      fakeTransport(async () => {
        throw new Error(`${UPSTREAM_CANARY}:${SYNTHETIC_SECRET}`);
      }),
    );
    const error = await expectFailure(
      provider.synthesize(
        request({ text: LEARNER_TEXT_CANARY }),
        new AbortController().signal,
      ),
      'upstream_status',
    );
    const serialized = JSON.stringify(error);

    expect(serialized).not.toContain(UPSTREAM_CANARY);
    expect(serialized).not.toContain(SYNTHETIC_SECRET);
    expect(serialized).not.toContain(LEARNER_TEXT_CANARY);
  });

  it('rejects an already-aborted operation without reading the Secret or calling transport', async () => {
    const transport = fakeTransport();
    const controller = new AbortController();
    controller.abort();
    const provider = isolatedProvider(transport);

    await expectFailure(provider.synthesize(request(), controller.signal), 'timeout');
    expect(transport.postSpeech).not.toHaveBeenCalled();
  });
});
