import type { TtsRuntimeConfigHandle } from '../tts-config';
import { SILICONFLOW_API_HOST } from '../model-router';
import { Mp3Inspector, type Mp3InspectionResult } from '../mp3-inspector';
import {
  TimelineEstimator,
  type TimelineEstimationResult,
} from '../timeline-estimator';
import {
  ProviderFailure,
  TARGET_LANGUAGES,
  type AvailabilityReason,
  type FallbackReason,
  type ProviderArtifact,
  type ProviderAvailability,
  type ProviderRequest,
  type TargetLanguage,
  type WordTiming,
} from '../tts-types';
import {
  MAX_SILICONFLOW_REQUEST_BYTES,
  SiliconFlowHttpError,
  type SiliconFlowHttpRequest,
  type SiliconFlowHttpResponse,
} from './siliconflow-http';
import type { TtsProviderAdapter } from './tts-provider';

const AVAILABLE = Object.freeze({ available: true } as const);
const REQUEST_KEYS = new Set(['text', 'language', 'rate', 'correlationId']);
const TARGET_LANGUAGE_SET = new Set<string>(TARGET_LANGUAGES);
const MIN_SPEED = 0.5;
const MAX_SPEED = 2;
const MAX_CORRELATION_ID_LENGTH = 128;
const MAX_CONTENT_TYPE_LENGTH = 256;
const MIN_TIMELINE_COVERAGE = 0.95;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;
const EDGE_UNICODE_WHITESPACE = /^\p{White_Space}+|\p{White_Space}+$/gu;
const MEDIA_TYPE_TOKEN = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/u;
const PARAMETER_VALUE = /^(?:[!#$%&'*+.^_`|~0-9A-Za-z-]+|"[^"\r\n]*")$/u;

export interface SiliconFlowSpeechTransport {
  postSpeech(request: SiliconFlowHttpRequest): Promise<SiliconFlowHttpResponse>;
}

export interface SiliconFlowMp3Inspector {
  inspect(audio: Buffer): Mp3InspectionResult;
}

export interface SiliconFlowTimelineEstimator {
  estimate(
    sourceText: string,
    language: TargetLanguage,
    durationMs: number,
  ): TimelineEstimationResult;
}

export interface SiliconFlowProviderOptions {
  readonly config: TtsRuntimeConfigHandle;
  readonly transport: SiliconFlowSpeechTransport;
  readonly mp3Inspector?: SiliconFlowMp3Inspector;
  readonly timelineEstimator?: SiliconFlowTimelineEstimator;
}

interface ValidatedProviderRequest {
  readonly text: string;
  readonly language: TargetLanguage;
  readonly rate: number;
  readonly correlationId: string;
}

interface FrozenSpeechPayload {
  readonly model: string;
  readonly voice: string;
  readonly input: string;
  readonly response_format: 'mp3';
  readonly speed: number;
}

/**
 * SiliconFlow's provider boundary. The only routing input is TargetLanguage;
 * model and voice always come from the validated frozen ModelRouter. The
 * provider accepts no URL, model, voice, provider, or cloning options.
 */
export class SiliconFlowProvider implements TtsProviderAdapter {
  readonly id = 'siliconflow' as const;

  private readonly config: TtsRuntimeConfigHandle;
  private readonly transport: SiliconFlowSpeechTransport;
  private readonly mp3Inspector: SiliconFlowMp3Inspector;
  private readonly timelineEstimator: SiliconFlowTimelineEstimator;

  constructor(options: SiliconFlowProviderOptions) {
    this.config = options.config;
    this.transport = options.transport;
    this.mp3Inspector =
      options.mp3Inspector ??
      new Mp3Inspector({
        maxBytes:
          options.config.runtimeConfig.siliconflow.maxAudioBytes ?? undefined,
      });
    this.timelineEstimator = options.timelineEstimator ?? new TimelineEstimator();
  }

  isAvailable(language: TargetLanguage): ProviderAvailability {
    if (!TARGET_LANGUAGE_SET.has(language)) return unavailable('invalid_routing');

    const runtime = this.config.runtimeConfig.siliconflow;
    if (!runtime.availability.available) return runtime.availability;
    if (!runtime.enabled) return unavailable('disabled');
    if (runtime.apiHost !== SILICONFLOW_API_HOST) {
      return unavailable('invalid_host');
    }
    if (
      !Number.isSafeInteger(runtime.timeoutMs) ||
      (runtime.timeoutMs ?? 0) <= 0 ||
      !Number.isSafeInteger(runtime.maxAudioBytes) ||
      (runtime.maxAudioBytes ?? 0) <= 0
    ) {
      return unavailable('invalid_cost_config');
    }

    const languageAvailability = this.config.languageAvailability[language];
    if (!languageAvailability?.available) {
      return languageAvailability ?? unavailable('invalid_routing');
    }

    const route = this.config.modelRouter.resolve(language);
    if (
      route === null ||
      runtime.routingVersion === null ||
      route.routingVersion !== runtime.routingVersion
    ) {
      return unavailable('invalid_routing');
    }

    return AVAILABLE;
  }

  async synthesize(
    request: ProviderRequest,
    signal: AbortSignal,
  ): Promise<ProviderArtifact> {
    const validated = this.validateRequest(request, signal);
    const availability = this.isAvailable(validated.language);
    if (!availability.available) {
      throw new ProviderFailure(this.id, availability.reason);
    }

    const route = this.config.modelRouter.resolve(validated.language);
    if (route === null) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }

    const maxAudioBytes = this.config.runtimeConfig.siliconflow.maxAudioBytes;
    if (
      typeof maxAudioBytes !== 'number' ||
      !Number.isSafeInteger(maxAudioBytes) ||
      maxAudioBytes <= 0
    ) {
      throw new ProviderFailure(this.id, 'invalid_cost_config');
    }

    const body = Buffer.from(
      JSON.stringify({
        model: route.model,
        voice: route.voice,
        input: validated.text,
        response_format: 'mp3',
        speed: validated.rate,
      } satisfies FrozenSpeechPayload),
      'utf8',
    );
    if (body.length === 0 || body.length > MAX_SILICONFLOW_REQUEST_BYTES) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }

    let response: SiliconFlowHttpResponse;
    try {
      const operation = this.config.withSiliconFlowSecret((apiKey) =>
        this.transport.postSpeech({ apiKey, body, signal }),
      );
      if (operation === null) {
        throw new ProviderFailure(this.id, 'missing_secret');
      }
      response = await operation;
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      throw new ProviderFailure(this.id, mapTransportFailure(error, signal));
    }

    throwIfAborted(signal);
    validateSuccessfulStatus(response?.statusCode);
    if (!isAudioMpegContentType(response?.contentType)) {
      throw new ProviderFailure(this.id, 'invalid_content_type');
    }
    if (
      !Buffer.isBuffer(response?.body) ||
      response.body.length === 0 ||
      response.body.length > maxAudioBytes
    ) {
      throw new ProviderFailure(this.id, 'invalid_audio');
    }

    const audio = Buffer.from(response.body);
    let inspection: Mp3InspectionResult;
    try {
      inspection = this.mp3Inspector.inspect(audio);
    } catch {
      throw new ProviderFailure(this.id, 'invalid_audio');
    }
    if (!hasFinitePositiveDuration(inspection)) {
      throw new ProviderFailure(this.id, 'invalid_duration');
    }

    throwIfAborted(signal);
    let timeline: TimelineEstimationResult;
    try {
      timeline = this.timelineEstimator.estimate(
        validated.text,
        validated.language,
        inspection.durationMs,
      );
    } catch {
      throw new ProviderFailure(this.id, 'invalid_timeline');
    }
    if (!timeline || timeline.ok !== true) {
      const reason =
        timeline?.ok === false &&
        (timeline.reason === 'invalid_duration' ||
          timeline.reason === 'invalid_timeline')
          ? timeline.reason
          : 'invalid_timeline';
      throw new ProviderFailure(this.id, reason);
    }

    const timings = copyAcceptedTimings(
      timeline,
      validated.text,
      inspection.durationMs,
    );
    if (timings === null) {
      throw new ProviderFailure(this.id, 'invalid_timeline');
    }

    throwIfAborted(signal);
    return {
      provider: this.id,
      model: route.model,
      voice: route.voice,
      routingVersion: route.routingVersion,
      audio,
      durationMs: inspection.durationMs,
      timings,
    };
  }

  private validateRequest(
    request: ProviderRequest,
    signal: AbortSignal,
  ): ValidatedProviderRequest {
    if (!isAbortSignal(signal)) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }
    throwIfAborted(signal);

    if (!isPlainRecordWithExactKeys(request, REQUEST_KEYS)) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }
    if (
      typeof request.text !== 'string' ||
      request.text.length === 0 ||
      request.text.replace(EDGE_UNICODE_WHITESPACE, '') !== request.text
    ) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }

    const codePointCount = Array.from(request.text).length;
    if (
      codePointCount < 1 ||
      !Number.isSafeInteger(this.config.runtimeConfig.maxCodePoints) ||
      codePointCount > this.config.runtimeConfig.maxCodePoints
    ) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }
    if (!TARGET_LANGUAGE_SET.has(request.language)) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }
    if (
      typeof request.rate !== 'number' ||
      !Number.isFinite(request.rate) ||
      request.rate <= MIN_SPEED ||
      request.rate > MAX_SPEED
    ) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }
    if (
      typeof request.correlationId !== 'string' ||
      request.correlationId.length < 1 ||
      request.correlationId.length > MAX_CORRELATION_ID_LENGTH ||
      CONTROL_CHARACTER_PATTERN.test(request.correlationId)
    ) {
      throw new ProviderFailure(this.id, 'invalid_routing');
    }

    return {
      text: request.text,
      language: request.language as TargetLanguage,
      rate: request.rate,
      correlationId: request.correlationId,
    };
  }
}

function unavailable(reason: AvailabilityReason): ProviderAvailability {
  return Object.freeze({ available: false, reason });
}

function isPlainRecordWithExactKeys(
  value: unknown,
  allowedKeys: ReadonlySet<string>,
): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const keys = Reflect.ownKeys(value);
  return (
    keys.length === allowedKeys.size &&
    keys.every((key) => typeof key === 'string' && allowedKeys.has(key))
  );
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as AbortSignal).aborted === 'boolean' &&
    typeof (value as AbortSignal).addEventListener === 'function' &&
    typeof (value as AbortSignal).removeEventListener === 'function'
  );
}

function throwIfAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new ProviderFailure('siliconflow', 'timeout');
}

function mapTransportFailure(error: unknown, signal: AbortSignal): FallbackReason {
  if (signal.aborted) return 'timeout';
  if (!(error instanceof SiliconFlowHttpError)) return 'upstream_status';

  switch (error.code) {
    case 'timeout':
    case 'aborted':
      return 'timeout';
    case 'invalid_configuration':
    case 'invalid_endpoint':
    case 'forbidden_address':
      return 'invalid_host';
    case 'invalid_request':
      return 'invalid_routing';
    case 'response_too_large':
      return 'invalid_audio';
    case 'dns_failure':
    case 'redirect':
    case 'network_failure':
    case 'invalid_response':
      return 'upstream_status';
  }
}

function validateSuccessfulStatus(statusCode: unknown): void {
  if (
    !Number.isSafeInteger(statusCode) ||
    (statusCode as number) < 100 ||
    (statusCode as number) > 599
  ) {
    throw new ProviderFailure('siliconflow', 'upstream_status');
  }
  const status = statusCode as number;
  if (status >= 200 && status < 300) return;
  if (status === 401 || status === 403) {
    throw new ProviderFailure('siliconflow', 'upstream_auth');
  }
  if (status === 400 || status === 404 || status === 422) {
    throw new ProviderFailure('siliconflow', 'upstream_model');
  }
  throw new ProviderFailure('siliconflow', 'upstream_status');
}

function isAudioMpegContentType(value: unknown): boolean {
  if (
    typeof value !== 'string' ||
    value.length < 1 ||
    value.length > MAX_CONTENT_TYPE_LENGTH ||
    CONTROL_CHARACTER_PATTERN.test(value)
  ) {
    return false;
  }

  const segments = value.split(';');
  if (segments.shift()?.trim().toLowerCase() !== 'audio/mpeg') return false;

  const parameterNames = new Set<string>();
  for (const segment of segments) {
    const separator = segment.indexOf('=');
    if (separator <= 0) return false;
    const name = segment.slice(0, separator).trim().toLowerCase();
    const parameterValue = segment.slice(separator + 1).trim();
    if (
      !MEDIA_TYPE_TOKEN.test(name) ||
      !PARAMETER_VALUE.test(parameterValue) ||
      parameterNames.has(name)
    ) {
      return false;
    }
    parameterNames.add(name);
  }

  return true;
}

function hasFinitePositiveDuration(
  inspection: unknown,
): inspection is Mp3InspectionResult {
  return (
    inspection !== null &&
    typeof inspection === 'object' &&
    Number.isFinite((inspection as Mp3InspectionResult).durationMs) &&
    (inspection as Mp3InspectionResult).durationMs > 0
  );
}

function copyAcceptedTimings(
  timeline: Extract<TimelineEstimationResult, { ok: true }>,
  sourceText: string,
  measuredDurationMs: number,
): WordTiming[] | null {
  if (
    !Number.isFinite(timeline.durationMs) ||
    timeline.durationMs !== measuredDurationMs ||
    !Number.isFinite(timeline.coverage) ||
    timeline.coverage < MIN_TIMELINE_COVERAGE ||
    timeline.coverage > 1 ||
    !Array.isArray(timeline.units) ||
    !Array.isArray(timeline.timings) ||
    timeline.units.length === 0 ||
    timeline.units.length !== timeline.timings.length
  ) {
    return null;
  }

  const copied: WordTiming[] = [];
  let previousSourceEnd = 0;
  let previousStart = 0;
  let previousSpeakableStart = 0;
  let lastSpeakableEnd: number | null = null;

  for (let index = 0; index < timeline.units.length; index += 1) {
    const unit = timeline.units[index];
    const timing = timeline.timings[index];
    if (
      unit === null ||
      typeof unit !== 'object' ||
      typeof unit.text !== 'string' ||
      !Number.isSafeInteger(unit.startOffset) ||
      !Number.isSafeInteger(unit.endOffset) ||
      unit.startOffset < previousSourceEnd ||
      unit.endOffset <= unit.startOffset ||
      unit.endOffset > sourceText.length ||
      sourceText.slice(unit.startOffset, unit.endOffset) !== unit.text ||
      (unit.kind !== 'speakable' && unit.kind !== 'punctuation') ||
      !Number.isSafeInteger(unit.graphemeCount) ||
      unit.graphemeCount < 0 ||
      !Number.isSafeInteger(unit.weight) ||
      unit.weight < 0 ||
      timing === null ||
      typeof timing !== 'object' ||
      timing.text !== unit.text ||
      !Number.isFinite(timing.startMs) ||
      !Number.isFinite(timing.durationMs) ||
      timing.startMs < 0 ||
      timing.durationMs < 0 ||
      timing.startMs < previousStart ||
      timing.startMs + timing.durationMs > measuredDurationMs
    ) {
      return null;
    }

    if (unit.kind === 'punctuation') {
      if (
        unit.graphemeCount !== 0 ||
        unit.weight !== 0 ||
        timing.durationMs !== 0 ||
        timing.startMs !== previousSpeakableStart
      ) {
        return null;
      }
    } else {
      if (
        unit.graphemeCount < 1 ||
        unit.weight !== unit.graphemeCount
      ) {
        return null;
      }
      previousSpeakableStart = timing.startMs;
      lastSpeakableEnd = timing.startMs + timing.durationMs;
    }

    copied.push({
      text: timing.text,
      startMs: timing.startMs,
      durationMs: timing.durationMs,
    });
    previousSourceEnd = unit.endOffset;
    previousStart = timing.startMs;
  }

  if (lastSpeakableEnd === null) return null;
  const finalEndTolerance = Math.max(250, measuredDurationMs * 0.05);
  if (Math.abs(measuredDurationMs - lastSpeakableEnd) > finalEndTolerance) {
    return null;
  }

  return copied;
}
