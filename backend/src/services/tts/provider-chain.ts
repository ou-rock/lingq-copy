/**
 * Server-side provider chain.
 *
 * The chain owns one decision only: which server provider actually produces
 * the artifact for a request. It orders candidates as `SiliconFlow -> Edge`,
 * skips a candidate whose configuration or language routing is unavailable,
 * converts every bounded SiliconFlow failure and every cost denial into an
 * Edge attempt inside the same request, and reports a sanitized retryable
 * failure when both server providers fail. The browser provider is a frontend
 * concern and never appears here.
 *
 * Two invariants matter for the layers above:
 * - the returned artifact is validated against the candidate that produced it,
 *   so `provider`, `voice` and `model` always describe the real audio;
 * - a failed attempt's artifact is dropped before the next candidate runs, so
 *   nothing can be reused across providers.
 *
 * Cache identity, Cost Guard construction, user grants and observability are
 * deliberately out of scope; the chain exposes injectable seams instead.
 */

import type { TtsProviderAdapter } from './providers/tts-provider';
import {
  ProviderFailure,
  RetryableTtsUnavailableError,
  TARGET_LANGUAGES,
  TTS_PROVIDERS,
  type FallbackReason,
  type ProviderArtifact,
  type ProviderAvailability,
  type ProviderRequest,
  type TargetLanguage,
  type TtsLease,
  type TtsLeaseDecision,
  type TtsProvider,
  type WordTiming,
} from './tts-types';

/** Fixed server-provider preference. Browser fallback stays in the frontend. */
export const PROVIDER_PRIORITY = ['siliconflow', 'edge'] as const satisfies
  readonly TtsProvider[];

const TARGET_LANGUAGE_SET: ReadonlySet<string> = new Set<string>(TARGET_LANGUAGES);
const PROVIDER_SET: ReadonlySet<string> = new Set<string>(TTS_PROVIDERS);
const MAX_IDENTIFIER_LENGTH = 128;
const CONTROL_CHARACTER_PATTERN = /[\u0000-\u001f\u007f]/u;

export type ProviderChainOutcome = 'succeeded' | 'skipped' | 'failed';

/** One bounded, log-safe record of what happened to a candidate. */
export interface ProviderChainAttempt {
  readonly provider: TtsProvider;
  readonly outcome: ProviderChainOutcome;
  /** Bounded reason code for skip/failure; `null` on success. */
  readonly reason: FallbackReason | null;
}

export interface ProviderChainResult {
  readonly artifact: ProviderArtifact;
  /** Candidate history in execution order, ending with the successful one. */
  readonly attempts: readonly ProviderChainAttempt[];
}

export interface ProviderChainPlan {
  /** Providers that may run, in priority order. */
  readonly candidates: readonly TtsProvider[];
  /** Candidates already excluded, with their bounded reason. */
  readonly skipped: readonly ProviderChainAttempt[];
}

/**
 * Cost/concurrency seam. `reserve` returns `null` for an unmetered provider,
 * a granted lease for an accepted attempt, or a bounded denial that must send
 * the request to the next candidate rather than to the client. Task 7.2 backs
 * this with the SQLite Cost Guard; the chain only needs reserve/release.
 */
export interface TtsCostGate {
  reserve(
    provider: TtsProvider,
    request: ProviderRequest,
  ): TtsLeaseDecision | null | Promise<TtsLeaseDecision | null>;
}

export interface ProviderChainOptions {
  /** Adapters in any order; the chain applies `PROVIDER_PRIORITY` itself. */
  readonly providers: readonly TtsProviderAdapter[];
  readonly costGate?: TtsCostGate;
}

function attempt(
  provider: TtsProvider,
  outcome: ProviderChainOutcome,
  reason: FallbackReason | null,
): ProviderChainAttempt {
  return Object.freeze({ provider, outcome, reason });
}

function isTargetLanguage(value: unknown): value is TargetLanguage {
  return typeof value === 'string' && TARGET_LANGUAGE_SET.has(value);
}

function isBoundedIdentifier(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length >= 1 &&
    value.length <= MAX_IDENTIFIER_LENGTH &&
    !CONTROL_CHARACTER_PATTERN.test(value)
  );
}

/**
 * Translate any thrown value into one allowlisted reason code. Unexpected
 * errors are treated as that provider's retryable failure: control-plane
 * uncertainty must move to the next candidate, never bypass a control.
 */
function boundedReason(error: unknown, provider: TtsProvider): FallbackReason {
  if (error instanceof ProviderFailure) return error.reason;
  return provider === 'edge' ? 'edge_failure' : 'upstream_status';
}

/**
 * Accept a provider artifact only when it fully describes its own audio, then
 * copy the timeline so a provider cannot mutate a published result. The
 * candidate identity is checked here, which is what keeps the reported
 * provider/voice/model consistent with the returned bytes.
 */
function validateArtifact(
  candidate: TtsProvider,
  produced: unknown,
): ProviderArtifact {
  if (produced === null || typeof produced !== 'object') {
    throw new ProviderFailure(candidate, 'invalid_audio');
  }
  const artifact = produced as Partial<ProviderArtifact>;

  if (
    artifact.provider !== candidate ||
    !PROVIDER_SET.has(candidate) ||
    !isBoundedIdentifier(artifact.model) ||
    !isBoundedIdentifier(artifact.voice) ||
    !isBoundedIdentifier(artifact.routingVersion)
  ) {
    throw new ProviderFailure(candidate, 'invalid_routing');
  }
  if (!Buffer.isBuffer(artifact.audio) || artifact.audio.length === 0) {
    throw new ProviderFailure(candidate, 'invalid_audio');
  }
  if (
    typeof artifact.durationMs !== 'number' ||
    !Number.isFinite(artifact.durationMs) ||
    artifact.durationMs < 0
  ) {
    throw new ProviderFailure(candidate, 'invalid_duration');
  }
  if (!Array.isArray(artifact.timings)) {
    throw new ProviderFailure(candidate, 'invalid_timeline');
  }

  const timings: WordTiming[] = [];
  for (const timing of artifact.timings) {
    if (
      timing === null ||
      typeof timing !== 'object' ||
      typeof timing.text !== 'string' ||
      typeof timing.startMs !== 'number' ||
      typeof timing.durationMs !== 'number' ||
      !Number.isFinite(timing.startMs) ||
      !Number.isFinite(timing.durationMs) ||
      timing.startMs < 0 ||
      timing.durationMs < 0
    ) {
      throw new ProviderFailure(candidate, 'invalid_timeline');
    }
    timings.push({
      text: timing.text,
      startMs: timing.startMs,
      durationMs: timing.durationMs,
    });
  }

  return Object.freeze({
    provider: candidate,
    model: artifact.model,
    voice: artifact.voice,
    routingVersion: artifact.routingVersion,
    audio: artifact.audio,
    durationMs: artifact.durationMs,
    timings: Object.freeze(timings) as WordTiming[],
  });
}

/** Fail-closed availability: an adapter that throws is treated unavailable. */
function safeAvailability(
  adapter: TtsProviderAdapter,
  language: TargetLanguage,
): ProviderAvailability {
  let availability: unknown;
  try {
    availability = adapter.isAvailable(language);
  } catch {
    return { available: false, reason: 'invalid_routing' };
  }
  if (
    availability === null ||
    typeof availability !== 'object' ||
    (availability as ProviderAvailability).available !== true
  ) {
    const reason = (availability as { reason?: unknown } | null)?.reason;
    return {
      available: false,
      reason:
        reason === 'disabled' ||
        reason === 'missing_secret' ||
        reason === 'invalid_host' ||
        reason === 'invalid_cost_config'
          ? reason
          : 'invalid_routing',
    };
  }
  return { available: true };
}

/**
 * Ordered `SiliconFlow -> Edge` execution with bounded fallback reasons.
 * A chain built without the SiliconFlow adapter (the default kill-switch-off
 * deployment) behaves exactly like the previous Edge-only path.
 */
export class ProviderChain {
  private readonly adapters: ReadonlyMap<TtsProvider, TtsProviderAdapter>;
  private readonly costGate: TtsCostGate | null;

  constructor(options: ProviderChainOptions) {
    if (options === null || typeof options !== 'object') {
      throw new TypeError('ProviderChain requires options');
    }
    if (!Array.isArray(options.providers)) {
      throw new TypeError('ProviderChain requires a provider list');
    }

    const adapters = new Map<TtsProvider, TtsProviderAdapter>();
    for (const adapter of options.providers) {
      if (
        adapter === null ||
        typeof adapter !== 'object' ||
        typeof adapter.synthesize !== 'function' ||
        typeof adapter.isAvailable !== 'function' ||
        !PROVIDER_SET.has(adapter.id)
      ) {
        throw new TypeError('ProviderChain received an invalid adapter');
      }
      if (adapters.has(adapter.id)) {
        throw new TypeError(`Duplicate TTS provider adapter: ${adapter.id}`);
      }
      adapters.set(adapter.id, adapter);
    }

    this.adapters = adapters;
    this.costGate = options.costGate ?? null;
    Object.freeze(this);
  }

  /** Registered providers in priority order, regardless of availability. */
  get registered(): readonly TtsProvider[] {
    return PROVIDER_PRIORITY.filter((provider) => this.adapters.has(provider));
  }

  /**
   * Candidate order for one language. Unregistered providers report
   * `disabled`, which is what a closed kill switch looks like from here.
   */
  resolveCandidates(language: unknown): ProviderChainPlan {
    const candidates: TtsProvider[] = [];
    const skipped: ProviderChainAttempt[] = [];

    for (const provider of PROVIDER_PRIORITY) {
      const adapter = this.adapters.get(provider);
      if (adapter === undefined) {
        skipped.push(attempt(provider, 'skipped', 'disabled'));
        continue;
      }
      if (!isTargetLanguage(language)) {
        skipped.push(attempt(provider, 'skipped', 'invalid_routing'));
        continue;
      }
      const availability = safeAvailability(adapter, language);
      if (availability.available) candidates.push(provider);
      else skipped.push(attempt(provider, 'skipped', availability.reason));
    }

    return Object.freeze({
      candidates: Object.freeze(candidates) as readonly TtsProvider[],
      skipped: Object.freeze(skipped) as readonly ProviderChainAttempt[],
    });
  }

  /**
   * Run candidates in order until one returns a valid artifact.
   *
   * @throws RetryableTtsUnavailableError when no candidate produces audio; the
   * façade and route project it as the sanitized 503 `{ error, message }`.
   */
  async synthesize(
    request: ProviderRequest,
    signal: AbortSignal,
  ): Promise<ProviderChainResult> {
    const plan = this.resolveCandidates(request?.language);
    const attempts: ProviderChainAttempt[] = [...plan.skipped];

    for (const provider of plan.candidates) {
      const adapter = this.adapters.get(provider);
      if (adapter === undefined) continue;

      const decision = await this.reserve(provider, request);
      if (decision.denied !== null) {
        attempts.push(attempt(provider, 'skipped', decision.denied));
        continue;
      }

      const produced = await this.runCandidate(
        adapter,
        provider,
        request,
        signal,
        decision.lease,
      );
      if (produced.artifact !== null) {
        attempts.push(attempt(provider, 'succeeded', null));
        return Object.freeze({
          artifact: produced.artifact,
          attempts: Object.freeze(attempts) as readonly ProviderChainAttempt[],
        });
      }
      // The failed attempt's output is dropped here, so the next candidate
      // starts from nothing and no artifact can cross providers.
      attempts.push(attempt(provider, 'failed', produced.reason));
    }

    throw new RetryableTtsUnavailableError();
  }

  /** Reserve budget for a metered candidate; denials are bounded skips. */
  private async reserve(
    provider: TtsProvider,
    request: ProviderRequest,
  ): Promise<{ lease: TtsLease | null; denied: FallbackReason | null }> {
    if (this.costGate === null) return { lease: null, denied: null };

    let decision: TtsLeaseDecision | null;
    try {
      decision = await this.costGate.reserve(provider, request);
    } catch {
      // Quota persistence uncertainty must skip the provider, never fail open.
      return { lease: null, denied: 'invalid_cost_config' };
    }
    if (decision === null || decision === undefined) {
      return { lease: null, denied: null };
    }
    if (decision.granted !== true) {
      return { lease: null, denied: decision.reason };
    }
    return { lease: decision.lease, denied: null };
  }

  /**
   * Execute one candidate under a request-scoped abort controller so timers,
   * sockets, streams and the reserved lease are released on every terminal
   * path, including repeated abort/stream events.
   */
  private async runCandidate(
    adapter: TtsProviderAdapter,
    provider: TtsProvider,
    request: ProviderRequest,
    signal: AbortSignal,
    lease: TtsLease | null,
  ): Promise<{ artifact: ProviderArtifact | null; reason: FallbackReason | null }> {
    const controller = new AbortController();
    const forwardAbort = (): void => controller.abort();
    const parentSignal = isAbortSignal(signal) ? signal : null;

    try {
      if (parentSignal === null) controller.abort();
      else if (parentSignal.aborted) controller.abort();
      else parentSignal.addEventListener('abort', forwardAbort, { once: true });

      // Charge the metered reservation exactly once, immediately before the
      // upstream transport writes. A lease that cannot transition to started
      // (stale reservation, or a limit reduced under us) fails closed to the
      // next candidate rather than issuing an uncounted upstream request. An
      // unmetered candidate has no lease and skips this.
      if (lease !== null && !safeMarkStarted(lease)) {
        return { artifact: null, reason: 'invalid_cost_config' };
      }

      const artifact = validateArtifact(
        provider,
        await adapter.synthesize(request, controller.signal),
      );
      return { artifact, reason: null };
    } catch (error) {
      return { artifact: null, reason: boundedReason(error, provider) };
    } finally {
      parentSignal?.removeEventListener('abort', forwardAbort);
      // Both calls are idempotent: adapters already clean up their own
      // terminal path, and a lease ignores repeated releases.
      controller.abort();
      safeRelease(lease);
    }
  }
}

function safeMarkStarted(lease: TtsLease): boolean {
  try {
    return lease.markStarted() === true;
  } catch {
    // A persistence error during charge must not authorize an upstream call.
    return false;
  }
}

function safeRelease(lease: TtsLease | null): void {
  if (lease === null) return;
  try {
    lease.release();
  } catch {
    // Releasing must never replace the artifact or the bounded failure.
  }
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
