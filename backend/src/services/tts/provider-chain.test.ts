import { describe, expect, it, vi } from 'vitest';
import { ProviderChain } from './provider-chain';
import {
  ProviderFailure,
  RetryableTtsUnavailableError,
  TARGET_LANGUAGES,
  type FallbackReason,
  type ProviderArtifact,
  type ProviderAvailability,
  type ProviderRequest,
  type TargetLanguage,
  type TtsLease,
  type TtsLeaseDecision,
  type TtsProvider,
  type TtsProviderAdapter,
} from './tts-types';

const ALL_LANGUAGES: readonly TargetLanguage[] = TARGET_LANGUAGES;

function makeRequest(language: TargetLanguage = 'japanese'): ProviderRequest {
  return Object.freeze({
    text: 'こんにちは',
    language,
    rate: 1.0,
    correlationId: 'corr-test',
  });
}

function makeAdapter(
  id: TtsProvider,
  overrides: Partial<TtsProviderAdapter> = {},
): TtsProviderAdapter {
  const availability: ProviderAvailability = { available: true };
  return {
    id,
    isAvailable: overrides.isAvailable ?? vi.fn(() => availability),
    synthesize:
      overrides.synthesize ??
      vi.fn(async (): Promise<ProviderArtifact> => {
        throw new Error('not used');
      }),
  };
}

function makeArtifact(provider: TtsProvider): ProviderArtifact {
  return Object.freeze({
    provider,
    model: 'synthetic-model',
    voice: 'synthetic-voice',
    routingVersion: 'rv-1',
    audio: Buffer.from([0x00,0x01,0x02]),
    durationMs: 100,
    timings: Object.freeze([{ text: 'x', startMs: 0, durationMs: 100 }]),
  });
}

describe('ProviderChain — construction', () => {
  it('rejects null / non-object options', () => {
    // @ts-expect-error — runtime null guard
    expect(() => new ProviderChain(null)).toThrow(TypeError);
    // @ts-expect-error — primitive guard
    expect(() => new ProviderChain(42)).toThrow(TypeError);
  });

  it('rejects options without a provider list', () => {
    expect(
      // @ts-expect-error — missing providers array
      () => new ProviderChain({}),
    ).toThrow(TypeError);
  });

  it('rejects adapters that are missing required methods', () => {
    expect(
      () =>
        new ProviderChain({
          providers: [
            // @ts-expect-error — bad adapter shape
            { id: 'siliconflow' },
          ],
        }),
    ).toThrow(TypeError);
  });

  it('rejects adapters whose id is not in TTS_PROVIDERS', () => {
    expect(
      () =>
        new ProviderChain({
          providers: [
            // @ts-expect-error — bogus provider id
            { id: 'mystery', isAvailable: () => null, synthesize: async () => null },
          ],
        }),
    ).toThrow(TypeError);
  });

  it('rejects duplicate adapter ids', () => {
    expect(
      () =>
        new ProviderChain({
          providers: [makeAdapter('edge'), makeAdapter('edge')],
        }),
    ).toThrow(TypeError);
  });
});

describe('ProviderChain.registered', () => {
  it('returns priority order, missing providers omitted', () => {
    const chain = new ProviderChain({
      providers: [makeAdapter('edge')],
    });
    expect(chain.registered).toEqual(['edge']);

    const both = new ProviderChain({
      providers: [makeAdapter('edge'), makeAdapter('siliconflow')],
    });
    expect(both.registered).toEqual(['siliconflow', 'edge']);
  });
});

describe('ProviderChain.resolveCandidates', () => {
  const chain = new ProviderChain({
    providers: [makeAdapter('siliconflow'), makeAdapter('edge')],
  });

  it('returns SiliconFlow first, Edge second when both available', () => {
    for (const language of ALL_LANGUAGES) {
      const plan = chain.resolveCandidates(language);
      expect(plan.candidates).toEqual(['siliconflow', 'edge']);
      expect(plan.skipped).toEqual([]);
    }
  });

  it('skips SiliconFlow as disabled when not registered', () => {
    const edgeOnly = new ProviderChain({ providers: [makeAdapter('edge')] });
    for (const language of ALL_LANGUAGES) {
      const plan = edgeOnly.resolveCandidates(language);
      expect(plan.candidates).toEqual(['edge']);
      expect(plan.skipped).toEqual([
        Object.freeze({ provider: 'siliconflow', outcome: 'skipped', reason: 'disabled' }),
      ]);
    }
  });

  it('skips adapter that returns missing_secret availability', () => {
    const adapter = makeAdapter('siliconflow', {
      isAvailable: vi.fn(() => ({ available: false, reason: 'missing_secret' })),
    });
    const c = new ProviderChain({ providers: [adapter, makeAdapter('edge')] });
    const plan = c.resolveCandidates('japanese');
    expect(plan.candidates).toEqual(['edge']);
    expect(plan.skipped).toEqual([
      Object.freeze({ provider: 'siliconflow', outcome: 'skipped', reason: 'missing_secret' }),
    ]);
  });

  it('treats throwing isAvailable as invalid_routing (fail-closed)', () => {
    const adapter = makeAdapter('siliconflow', {
      isAvailable: vi.fn(() => {
        throw new Error('boom');
      }),
    });
    const c = new ProviderChain({ providers: [adapter, makeAdapter('edge')] });
    const plan = c.resolveCandidates('japanese');
    expect(plan.candidates).toEqual(['edge']);
    expect(plan.skipped[0]).toEqual({
      provider: 'siliconflow',
      outcome: 'skipped',
      reason: 'invalid_routing',
    });
  });

  it('maps unknown availability reasons to invalid_routing', () => {
    const adapter = makeAdapter('siliconflow', {
      isAvailable: vi.fn(() => ({ available: false, reason: 'something-weird' })),
    });
    const c = new ProviderChain({ providers: [adapter, makeAdapter('edge')] });
    const plan = c.resolveCandidates('japanese');
    expect(plan.skipped[0]?.reason).toBe('invalid_routing');
  });

  it('skips everything when language is not in TARGET_LANGUAGES', () => {
    const plan = chain.resolveCandidates('klingon');
    expect(plan.candidates).toEqual([]);
    expect(plan.skipped).toHaveLength(2);
    for (const skip of plan.skipped) {
      expect(skip.outcome).toBe('skipped');
      expect(skip.reason).toBe('invalid_routing');
    }
  });
});

describe('ProviderChain.synthesize', () => {
  it('returns the first candidate artifact and freezes the result', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);

    expect(sf.synthesize).toHaveBeenCalledTimes(1);
    expect(edge.synthesize).not.toHaveBeenCalled();
    expect(result.artifact.provider).toBe('siliconflow');
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.attempts)).toBe(true);
    expect(result.attempts[result.attempts.length - 1]).toEqual({
      provider: 'siliconflow',
      outcome: 'succeeded',
      reason: null,
    });
  });

  it('falls back to Edge when SiliconFlow raises ProviderFailure(invalid_audio)', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => {
        throw new ProviderFailure('siliconflow', 'invalid_audio');
      }),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);

    expect(edge.synthesize).toHaveBeenCalledTimes(1);
    expect(result.artifact.provider).toBe('edge');
    const sfAttempt = result.attempts.find((a) => a.provider === 'siliconflow');
    expect(sfAttempt).toEqual({ provider: 'siliconflow', outcome: 'failed', reason: 'invalid_audio' });
  });

  it('throws RetryableTtsUnavailableError when both candidates fail', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => {
        throw new ProviderFailure('siliconflow', 'upstream_status');
      }),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => {
        throw new ProviderFailure('edge', 'edge_failure');
      }),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });

    await expect(
      chain.synthesize(makeRequest(), new AbortController().signal),
    ).rejects.toBeInstanceOf(RetryableTtsUnavailableError);
  });

  it('rejects artifact whose provider does not match the candidate', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('edge')), // lying about identity
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(result.artifact.provider).toBe('edge');
    expect(sf.synthesize).toHaveBeenCalledTimes(1);
  });

  it('treats unexpected thrown values as upstream_status / edge_failure', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    const sfAttempt = result.attempts.find((a) => a.provider === 'siliconflow');
    expect(sfAttempt?.reason).toBe('upstream_status');

    const edgeOnly = new ProviderChain({
      providers: [
        makeAdapter('edge', {
          synthesize: vi.fn(async () => {
            throw new Error('boom');
          }),
        }),
      ],
    });
    await expect(
      edgeOnly.synthesize(makeRequest(), new AbortController().signal),
    ).rejects.toBeInstanceOf(RetryableTtsUnavailableError);
  });

  it('releases the lease exactly once on every terminal path', async () => {
    const release = vi.fn(() => true);
    const lease: TtsLease = {
      id: 'lease-1',
      get state() {
        return 'reserved';
      },
      markStarted: () => true,
      release,
    };
    const decision: TtsLeaseDecision = { granted: true, lease };

    const costGate = {
      reserve: vi.fn(async () => decision),
    };

    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const chain = new ProviderChain({
      providers: [sf, makeAdapter('edge')],
      costGate,
    });

    await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(release).toHaveBeenCalledTimes(1);
  });

  it('charges the lease (markStarted) before the provider synthesizes', async () => {
    const order: string[] = [];
    const lease: TtsLease = {
      id: 'lease-order',
      get state() { return 'reserved'; },
      markStarted: () => { order.push('markStarted'); return true; },
      release: () => { order.push('release'); return true; },
    };
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => { order.push('synthesize'); return makeArtifact('siliconflow'); }),
    });
    const chain = new ProviderChain({
      providers: [sf, makeAdapter('edge')],
      costGate: { reserve: vi.fn(async () => ({ granted: true, lease })) },
    });

    await chain.synthesize(makeRequest(), new AbortController().signal);
    // markStarted must precede the upstream call; release runs last.
    expect(order).toEqual(['markStarted', 'synthesize', 'release']);
  });

  it('fails closed to the next candidate when markStarted returns false', async () => {
    const release = vi.fn(() => true);
    const lease: TtsLease = {
      id: 'lease-stale',
      get state() { return 'expired'; },
      markStarted: () => false, // reservation went stale / limit reduced
      release,
    };
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({
      providers: [sf, edge],
      costGate: {
        reserve: vi.fn(async (provider: TtsProvider): Promise<TtsLeaseDecision | null> =>
          provider === 'siliconflow' ? { granted: true, lease } : null),
      },
    });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(sf.synthesize).not.toHaveBeenCalled(); // never issued an uncounted call
    expect(release).toHaveBeenCalledTimes(1);      // stale lease still released
    expect(edge.synthesize).toHaveBeenCalledTimes(1);
    expect(result.artifact.provider).toBe('edge');
    expect(result.attempts.find((a) => a.provider === 'siliconflow')).toEqual({
      provider: 'siliconflow', outcome: 'failed', reason: 'invalid_cost_config',
    });
  });

  it('treats a throwing markStarted as a fail-closed skip', async () => {
    const lease: TtsLease = {
      id: 'lease-throw',
      get state() { return 'reserved'; },
      markStarted: () => { throw new Error('db gone'); },
      release: () => true,
    };
    const sf = makeAdapter('siliconflow', { synthesize: vi.fn(async () => makeArtifact('siliconflow')) });
    const edge = makeAdapter('edge', { synthesize: vi.fn(async () => makeArtifact('edge')) });
    const chain = new ProviderChain({
      providers: [sf, edge],
      costGate: {
        reserve: vi.fn(async (provider: TtsProvider): Promise<TtsLeaseDecision | null> =>
          provider === 'siliconflow' ? { granted: true, lease } : null),
      },
    });
    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(sf.synthesize).not.toHaveBeenCalled();
    expect(result.artifact.provider).toBe('edge');
  });

  it('treats cost-gate denial as a bounded skip, then continues', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const costGate = {
      reserve: vi.fn(async (provider: TtsProvider): Promise<TtsLeaseDecision | null> => {
        if (provider === 'siliconflow') {
          return { granted: false, reason: 'short_window' };
        }
        return null;
      }),
    };
    const chain = new ProviderChain({ providers: [sf, edge], costGate });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(sf.synthesize).not.toHaveBeenCalled();
    expect(edge.synthesize).toHaveBeenCalledTimes(1);
    expect(result.artifact.provider).toBe('edge');
    expect(
      result.attempts.find((a) => a.provider === 'siliconflow'),
    ).toEqual({ provider: 'siliconflow', outcome: 'skipped', reason: 'short_window' });
  });

  it('treats a throwing cost-gate as invalid_cost_config skip', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const costGate = {
      reserve: vi.fn(async (provider: TtsProvider) => {
        if (provider === 'siliconflow') throw new Error('db gone');
        return null; // edge is unmetered here, so it still runs
      }),
    };
    const chain = new ProviderChain({ providers: [sf, edge], costGate });

    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(sf.synthesize).not.toHaveBeenCalled();
    expect(edge.synthesize).toHaveBeenCalledTimes(1);
    expect(result.artifact.provider).toBe('edge');
    expect(
      result.attempts.find((a) => a.provider === 'siliconflow'),
    ).toEqual({ provider: 'siliconflow', outcome: 'skipped', reason: 'invalid_cost_config' });
  });

  it('returns null cost gate decision as no-op (moves to synthesize)', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => makeArtifact('siliconflow')),
    });
    const costGate = {
      reserve: vi.fn(async () => null),
    };
    const chain = new ProviderChain({ providers: [sf], costGate });
    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(result.artifact.provider).toBe('siliconflow');
    expect(costGate.reserve).toHaveBeenCalledTimes(1);
  });
});

describe('ProviderChain — artifact validation', () => {
  it('rejects artifact with empty audio buffer', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => ({
        ...makeArtifact('siliconflow'),
        audio: Buffer.alloc(0),
      })),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });
    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    expect(result.artifact.provider).toBe('edge');
  });

  it('rejects artifact with negative duration', async () => {
    const sf = makeAdapter('siliconflow', {
      synthesize: vi.fn(async () => ({
        ...makeArtifact('siliconflow'),
        durationMs: -1,
      })),
    });
    const edge = makeAdapter('edge', {
      synthesize: vi.fn(async () => makeArtifact('edge')),
    });
    const chain = new ProviderChain({ providers: [sf, edge] });
    const result = await chain.synthesize(makeRequest(), new AbortController().signal);
    const sfAttempt = result.attempts.find((a) => a.provider === 'siliconflow');
    expect(sfAttempt?.reason as FallbackReason | null | undefined).toBe('invalid_duration');
  });
});