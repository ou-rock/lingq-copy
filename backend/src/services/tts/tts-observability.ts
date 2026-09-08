import { randomUUID } from 'node:crypto';
import {
  COST_DENIAL_REASONS,
  FALLBACK_REASONS,
  MAX_TTS_CODEPOINTS,
  TTS_PROVIDERS,
  type CostDenialReason,
  type FallbackReason,
  type TtsProvider,
} from './tts-types';

export const TTS_LOG_LEVELS = ['info', 'warn', 'error'] as const;
export type TtsLogLevel = (typeof TTS_LOG_LEVELS)[number];

export const TTS_OUTCOMES = [
  'success',
  'validation_error',
  'authentication_error',
  'authorization_error',
  'unavailable',
  'cancelled',
  'internal_error',
] as const;
export type TtsOutcome = (typeof TTS_OUTCOMES)[number];

export const TTS_METRIC_NAMES = [
  'tts_requests_total',
  'tts_request_latency_ms',
  'tts_cache_hits_total',
  'tts_siliconflow_starts_total',
  'tts_edge_fallbacks_total',
  'tts_quota_denials_total',
  'tts_concurrency_denials_total',
  'tts_charged_characters_total',
  'tts_active_concurrency',
] as const;
export type TtsMetricName = (typeof TTS_METRIC_NAMES)[number];

export type TtsMetricKind = 'counter' | 'histogram' | 'gauge';
export type TtsMetricOutcome = TtsOutcome | 'accepted' | 'denied';
export type TtsMetricProvider = TtsProvider | 'none';
export type TtsMetricReason = FallbackReason | 'none';

export interface TtsMetricLabels {
  readonly outcome: TtsMetricOutcome;
  readonly provider: TtsMetricProvider;
  readonly reason: TtsMetricReason;
}

export interface TtsMetricPoint {
  readonly metric: TtsMetricName;
  readonly kind: TtsMetricKind;
  readonly value: number;
  readonly labels: TtsMetricLabels;
}

export interface TtsMetricSink {
  publish(point: TtsMetricPoint): void | Promise<void>;
}

export type TtsLogSink = (serializedEvent: string) => void | Promise<void>;
export type TtsObservabilityClock = () => Date;
export type TtsCorrelationIdGenerator = () => string;

export interface TtsSynthesisEventInput {
  readonly correlationId?: unknown;
  readonly level: TtsLogLevel;
  readonly outcome: TtsOutcome;
  readonly provider: TtsProvider | null;
  readonly fallbackReason: FallbackReason | null;
  readonly elapsedMs: number;
  readonly cacheHit: boolean;
  readonly codePointCount: number;
  readonly httpStatus: number;
}

/**
 * Exact event projection. The interface intentionally has no message-detail,
 * user, text, model, cache-identity, headers, body, audio, or error fields.
 */
export interface TtsSynthesisEvent {
  readonly event: 'tts.synthesis.completed';
  readonly timestamp: string;
  readonly correlationId: string;
  readonly level: TtsLogLevel;
  readonly message: 'TTS synthesis completed';
  readonly outcome: TtsOutcome;
  readonly provider: TtsProvider | null;
  readonly fallbackReason: FallbackReason | null;
  readonly elapsedMs: number;
  readonly cacheHit: boolean;
  readonly codePointCount: number;
  readonly httpStatus: number;
}

export type TtsCostGuardMetricDecision = 'accepted' | CostDenialReason;

export interface TtsCostGuardMetricInput {
  readonly decision: TtsCostGuardMetricDecision;
  /** Charged Unicode code points. Omit for a pre-start reservation. */
  readonly chargedCodePoints?: number;
  /** Current global active lease count after the decision. */
  readonly activeConcurrency?: number;
}

export interface TtsObservabilityOptions {
  readonly logSink?: TtsLogSink;
  readonly metricSink?: TtsMetricSink;
  readonly clock?: TtsObservabilityClock;
  readonly correlationIdGenerator?: TtsCorrelationIdGenerator;
}

const CORRELATION_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;
const MAX_OBSERVABLE_ELAPSED_MS = 86_400_000;
const MAX_ACTIVE_CONCURRENCY = 100;
const UNIX_EPOCH = '1970-01-01T00:00:00.000Z';

const DEFAULT_LOG_SINK: TtsLogSink = (serializedEvent) => {
  process.stdout.write(`${serializedEvent}\n`);
};

const NOOP_METRIC_SINK: TtsMetricSink = Object.freeze({
  publish: () => undefined,
});

/**
 * Accept a bounded incoming correlation ID or replace it with a generated ID.
 * Invalid input is never copied into logs.
 */
export function resolveTtsCorrelationId(
  candidate: unknown,
  generator: TtsCorrelationIdGenerator = randomUUID,
): string {
  if (isValidCorrelationId(candidate)) return candidate;

  try {
    const generated = generator();
    if (isValidCorrelationId(generated)) return generated;
  } catch {
    // Fall through to the process-local secure generator.
  }

  return randomUUID();
}

/**
 * TTS-scoped structured observability with fixed event/metric shapes.
 *
 * All output is projected from bounded enums and numbers. Unknown enumerable
 * properties on caller objects are ignored, so raw learner/provider data can
 * never be forwarded accidentally. Sink failures are isolated because
 * observability is non-authoritative and must not affect TTS safety controls.
 */
export class TtsObservability {
  private readonly logSink: TtsLogSink;
  private readonly metricSink: TtsMetricSink;
  private readonly clock: TtsObservabilityClock;
  private readonly correlationIdGenerator: TtsCorrelationIdGenerator;

  constructor(options: TtsObservabilityOptions = {}) {
    this.logSink = options.logSink ?? DEFAULT_LOG_SINK;
    this.metricSink = options.metricSink ?? NOOP_METRIC_SINK;
    this.clock = options.clock ?? (() => new Date());
    this.correlationIdGenerator = options.correlationIdGenerator ?? randomUUID;
  }

  emitSynthesisCompletion(input: TtsSynthesisEventInput): TtsSynthesisEvent {
    const event = Object.freeze<TtsSynthesisEvent>({
      event: 'tts.synthesis.completed',
      timestamp: this.readTimestamp(),
      correlationId: resolveTtsCorrelationId(
        input.correlationId,
        this.correlationIdGenerator,
      ),
      level: boundedValue(input.level, TTS_LOG_LEVELS, 'error'),
      message: 'TTS synthesis completed',
      outcome: boundedValue(input.outcome, TTS_OUTCOMES, 'internal_error'),
      provider: nullableBoundedValue(input.provider, TTS_PROVIDERS),
      fallbackReason: nullableBoundedValue(input.fallbackReason, FALLBACK_REASONS),
      elapsedMs: boundedInteger(input.elapsedMs, 0, MAX_OBSERVABLE_ELAPSED_MS, 0),
      cacheHit: input.cacheHit === true,
      codePointCount: boundedInteger(input.codePointCount, 0, MAX_TTS_CODEPOINTS, 0),
      httpStatus: boundedHttpStatus(input.httpStatus),
    });

    this.publishLog(JSON.stringify(event));

    const labels = labelsForEvent(event);
    this.publishMetric(metricPoint('tts_requests_total', 'counter', 1, labels));
    this.publishMetric(
      metricPoint('tts_request_latency_ms', 'histogram', event.elapsedMs, labels),
    );

    if (event.cacheHit) {
      this.publishMetric(metricPoint('tts_cache_hits_total', 'counter', 1, labels));
    }

    if (event.provider === 'edge' && event.fallbackReason !== null) {
      this.publishMetric(metricPoint('tts_edge_fallbacks_total', 'counter', 1, labels));
    }

    return event;
  }

  /** Emit only aggregate, low-cardinality Cost Guard metrics. */
  recordCostGuard(input: TtsCostGuardMetricInput): readonly TtsMetricPoint[] {
    const decision = boundedValue(
      input.decision,
      ['accepted', ...COST_DENIAL_REASONS] as const,
      'invalid_cost_config',
    );
    const points: TtsMetricPoint[] = [];

    if (decision === 'accepted') {
      const labels = metricLabels('accepted', 'siliconflow', 'none');
      points.push(metricPoint('tts_siliconflow_starts_total', 'counter', 1, labels));

      const chargedCodePoints = boundedInteger(
        input.chargedCodePoints,
        0,
        MAX_TTS_CODEPOINTS,
        0,
      );
      if (chargedCodePoints > 0) {
        points.push(
          metricPoint(
            'tts_charged_characters_total',
            'counter',
            chargedCodePoints,
            labels,
          ),
        );
      }
    } else {
      const labels = metricLabels('denied', 'none', decision);
      points.push(
        metricPoint(
          decision === 'concurrency'
            ? 'tts_concurrency_denials_total'
            : 'tts_quota_denials_total',
          'counter',
          1,
          labels,
        ),
      );
    }

    if (input.activeConcurrency !== undefined) {
      points.push(
        metricPoint(
          'tts_active_concurrency',
          'gauge',
          boundedInteger(
            input.activeConcurrency,
            0,
            MAX_ACTIVE_CONCURRENCY,
            0,
          ),
          metricLabels(
            decision === 'accepted' ? 'accepted' : 'denied',
            decision === 'accepted' ? 'siliconflow' : 'none',
            decision === 'accepted' ? 'none' : decision,
          ),
        ),
      );
    }

    for (const point of points) this.publishMetric(point);
    return Object.freeze(points);
  }

  private readTimestamp(): string {
    try {
      const value = this.clock();
      if (value instanceof Date && Number.isFinite(value.getTime())) {
        return value.toISOString();
      }
    } catch {
      // A broken telemetry clock cannot affect TTS control flow.
    }
    return UNIX_EPOCH;
  }

  private publishLog(serializedEvent: string): void {
    try {
      ignoreRejectedPromise(this.logSink(serializedEvent));
    } catch {
      // Logging is non-authoritative and must not fail the synthesis request.
    }
  }

  private publishMetric(point: TtsMetricPoint): void {
    try {
      ignoreRejectedPromise(this.metricSink.publish(point));
    } catch {
      // Non-security metric sink failure must not alter TTS control flow.
    }
  }
}

export function createTtsObservability(
  options: TtsObservabilityOptions = {},
): TtsObservability {
  return new TtsObservability(options);
}

function isValidCorrelationId(value: unknown): value is string {
  return typeof value === 'string' && CORRELATION_ID_PATTERN.test(value);
}

function boundedValue<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
  fallback: T[number],
): T[number] {
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T[number])
    : fallback;
}

function nullableBoundedValue<const T extends readonly string[]>(
  value: unknown,
  allowed: T,
): T[number] | null {
  if (value === null) return null;
  return typeof value === 'string' && (allowed as readonly string[]).includes(value)
    ? (value as T[number])
    : null;
}

function boundedHttpStatus(value: unknown): number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 100 && value <= 599
    ? value
    : 500;
}

function boundedInteger(
  value: unknown,
  minimum: number,
  maximum: number,
  fallback: number,
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(maximum, Math.max(minimum, Math.round(value)));
}

function labelsForEvent(event: TtsSynthesisEvent): TtsMetricLabels {
  return metricLabels(
    event.outcome,
    event.provider ?? 'none',
    event.fallbackReason ?? 'none',
  );
}

function metricLabels(
  outcome: TtsMetricOutcome,
  provider: TtsMetricProvider,
  reason: TtsMetricReason,
): TtsMetricLabels {
  return Object.freeze({ outcome, provider, reason });
}

function metricPoint(
  metric: TtsMetricName,
  kind: TtsMetricKind,
  value: number,
  labels: TtsMetricLabels,
): TtsMetricPoint {
  return Object.freeze({ metric, kind, value, labels });
}

function ignoreRejectedPromise(result: void | Promise<void>): void {
  if (result && typeof result.then === 'function') {
    void result.catch(() => undefined);
  }
}
