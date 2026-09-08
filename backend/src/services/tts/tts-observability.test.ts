import { describe, expect, it } from 'vitest';
import {
  TTS_METRIC_NAMES,
  TtsObservability,
  type TtsMetricPoint,
  type TtsSynthesisEventInput,
} from './tts-observability';

const FIXED_TIME = new Date('2026-08-20T05:30:00.000Z');

function validInput(): TtsSynthesisEventInput {
  return {
    correlationId: 'request-123',
    level: 'info',
    outcome: 'success',
    provider: 'siliconflow',
    fallbackReason: null,
    elapsedMs: 125.4,
    cacheHit: false,
    codePointCount: 12,
    httpStatus: 200,
  };
}

describe('TTS observability', () => {
  it('emits one exact structured JSON shape and bounded request metrics', () => {
    const logs: string[] = [];
    const metrics: TtsMetricPoint[] = [];
    const observability = new TtsObservability({
      clock: () => FIXED_TIME,
      logSink: (line) => {
        logs.push(line);
      },
      metricSink: {
        publish: (point) => {
          metrics.push(point);
        },
      },
    });

    const event = observability.emitSynthesisCompletion(validInput());

    expect(event).toEqual({
      event: 'tts.synthesis.completed',
      timestamp: '2026-08-20T05:30:00.000Z',
      correlationId: 'request-123',
      level: 'info',
      message: 'TTS synthesis completed',
      outcome: 'success',
      provider: 'siliconflow',
      fallbackReason: null,
      elapsedMs: 125,
      cacheHit: false,
      codePointCount: 12,
      httpStatus: 200,
    });
    expect(JSON.parse(logs[0])).toEqual(event);
    expect(Object.keys(JSON.parse(logs[0]))).toEqual([
      'event',
      'timestamp',
      'correlationId',
      'level',
      'message',
      'outcome',
      'provider',
      'fallbackReason',
      'elapsedMs',
      'cacheHit',
      'codePointCount',
      'httpStatus',
    ]);
    expect(metrics).toEqual([
      {
        metric: 'tts_requests_total',
        kind: 'counter',
        value: 1,
        labels: { outcome: 'success', provider: 'siliconflow', reason: 'none' },
      },
      {
        metric: 'tts_request_latency_ms',
        kind: 'histogram',
        value: 125,
        labels: { outcome: 'success', provider: 'siliconflow', reason: 'none' },
      },
    ]);
  });

  it('projects away text, credentials, identity, audio, upstream data, and cache digests', () => {
    const logs: string[] = [];
    const metrics: TtsMetricPoint[] = [];
    const observability = new TtsObservability({
      clock: () => FIXED_TIME,
      correlationIdGenerator: () => 'generated-correlation-id',
      logSink: (line) => {
        logs.push(line);
      },
      metricSink: {
        publish: (point) => {
          metrics.push(point);
        },
      },
    });
    const canaries = [
      'LEARNER_TEXT_CANARY',
      'SECRET_CANARY',
      'AUTHORIZATION_CANARY',
      'COOKIE_CANARY',
      'USER_ID_CANARY',
      'PROFILE_CANARY',
      'AUDIO_BYTES_CANARY',
      'UPSTREAM_BODY_CANARY',
      'MODEL_ERROR_CANARY',
      'FULL_CACHE_DIGEST_CANARY',
    ];
    const input = {
      ...validInput(),
      correlationId: 'invalid correlation SECRET_CANARY',
      provider: 'edge',
      fallbackReason: 'upstream_status',
      text: canaries[0],
      secret: canaries[1],
      authorization: canaries[2],
      cookie: canaries[3],
      userId: canaries[4],
      profile: canaries[5],
      audio: canaries[6],
      upstreamBody: canaries[7],
      modelError: canaries[8],
      cacheDigest: canaries[9],
    } as unknown as TtsSynthesisEventInput;

    const event = observability.emitSynthesisCompletion(input);
    const output = JSON.stringify({ logs, metrics });

    expect(event.correlationId).toBe('generated-correlation-id');
    for (const canary of canaries) expect(output).not.toContain(canary);
    expect(metrics.map((point) => point.metric)).toEqual([
      'tts_requests_total',
      'tts_request_latency_ms',
      'tts_edge_fallbacks_total',
    ]);
    expect(metrics.every((point) => Object.keys(point.labels).join(',') === 'outcome,provider,reason')).toBe(true);
  });

  it('bounds invalid runtime values without copying untrusted dimensions', () => {
    const logs: string[] = [];
    const observability = new TtsObservability({
      clock: () => new Date(Number.NaN),
      correlationIdGenerator: () => 'bounded-id',
      logSink: (line) => {
        logs.push(line);
      },
    });
    const malformed = {
      correlationId: 'bad id',
      level: 'debug-sensitive-value',
      outcome: 'upstream-free-form-outcome',
      provider: 'provider-controlled-value',
      fallbackReason: 'upstream-free-form-reason',
      elapsedMs: Number.MAX_VALUE,
      cacheHit: 'yes',
      codePointCount: Number.MAX_VALUE,
      httpStatus: 999,
    } as unknown as TtsSynthesisEventInput;

    const event = observability.emitSynthesisCompletion(malformed);

    expect(event).toMatchObject({
      timestamp: '1970-01-01T00:00:00.000Z',
      correlationId: 'bounded-id',
      level: 'error',
      outcome: 'internal_error',
      provider: null,
      fallbackReason: null,
      elapsedMs: 86_400_000,
      cacheHit: false,
      codePointCount: 4_000,
      httpStatus: 500,
    });
    expect(logs[0]).not.toContain('sensitive-value');
    expect(logs[0]).not.toContain('upstream-free-form');
    expect(logs[0]).not.toContain('provider-controlled');
  });

  it('emits low-cardinality accepted, quota, concurrency, charged-character, and gauge metrics', () => {
    const metrics: TtsMetricPoint[] = [];
    const observability = new TtsObservability({
      metricSink: {
        publish: (point) => {
          metrics.push(point);
        },
      },
    });

    observability.recordCostGuard({
      decision: 'accepted',
      chargedCodePoints: 27,
      activeConcurrency: 2,
    });
    observability.recordCostGuard({ decision: 'daily_characters' });
    observability.recordCostGuard({ decision: 'concurrency', activeConcurrency: 1000 });

    expect(metrics).toEqual([
      {
        metric: 'tts_siliconflow_starts_total',
        kind: 'counter',
        value: 1,
        labels: { outcome: 'accepted', provider: 'siliconflow', reason: 'none' },
      },
      {
        metric: 'tts_charged_characters_total',
        kind: 'counter',
        value: 27,
        labels: { outcome: 'accepted', provider: 'siliconflow', reason: 'none' },
      },
      {
        metric: 'tts_active_concurrency',
        kind: 'gauge',
        value: 2,
        labels: { outcome: 'accepted', provider: 'siliconflow', reason: 'none' },
      },
      {
        metric: 'tts_quota_denials_total',
        kind: 'counter',
        value: 1,
        labels: { outcome: 'denied', provider: 'none', reason: 'daily_characters' },
      },
      {
        metric: 'tts_concurrency_denials_total',
        kind: 'counter',
        value: 1,
        labels: { outcome: 'denied', provider: 'none', reason: 'concurrency' },
      },
      {
        metric: 'tts_active_concurrency',
        kind: 'gauge',
        value: 100,
        labels: { outcome: 'denied', provider: 'none', reason: 'concurrency' },
      },
    ]);
    expect(metrics.every((point) => TTS_METRIC_NAMES.includes(point.metric))).toBe(true);
  });

  it('keeps metric labels insensitive to raw request content', () => {
    const first: TtsMetricPoint[] = [];
    const second: TtsMetricPoint[] = [];
    const create = (target: TtsMetricPoint[]) =>
      new TtsObservability({
        clock: () => FIXED_TIME,
        metricSink: {
          publish: (point) => {
            target.push(point);
          },
        },
        logSink: () => undefined,
      });

    create(first).emitSynthesisCompletion({
      ...validInput(),
      text: 'FIRST_RAW_TEXT',
    } as unknown as TtsSynthesisEventInput);
    create(second).emitSynthesisCompletion({
      ...validInput(),
      text: 'SECOND_RAW_TEXT',
    } as unknown as TtsSynthesisEventInput);

    expect(first.map((point) => point.labels)).toEqual(
      second.map((point) => point.labels),
    );
    expect(JSON.stringify(first)).not.toContain('FIRST_RAW_TEXT');
    expect(JSON.stringify(second)).not.toContain('SECOND_RAW_TEXT');
  });

  it('does not alter control flow when log or metric sinks fail', async () => {
    const observability = new TtsObservability({
      clock: () => FIXED_TIME,
      logSink: () => {
        throw new Error('log sink unavailable');
      },
      metricSink: {
        publish: () => Promise.reject(new Error('metric sink unavailable')),
      },
    });

    expect(() => observability.emitSynthesisCompletion(validInput())).not.toThrow();
    expect(() => observability.recordCostGuard({ decision: 'concurrency' })).not.toThrow();
    await Promise.resolve();
  });
});
