/**
 * PBT-02 (round trip) + PBT-03 (invariants) for cache identity.
 *
 * - Round trip: a valid canonical rate serializes to a string that parses back
 *   to the identical number.
 * - Invariants: `deriveCacheIdentity` is a total, deterministic function whose
 *   output always has the fixed 32-hex cacheId / 64-hex sha shape, and whose
 *   cacheId changes when the normalized text changes.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { canonicalizeCacheRate, deriveCacheIdentity } from '../../tts-cache';
import { cacheIdentityInputArb, pbtAssert, rateArb, PBT_SEED, PBT_NUM_RUNS } from '../arbitraries';

describe('PBT-02 cache identity round trip', () => {
  it('canonical rate round-trips to the same number', () => {
    pbtAssert(rateArb, (rate) => {
      expect(Number(canonicalizeCacheRate(rate))).toBe(rate);
    });
  });
});

describe('PBT-03 cache identity invariants', () => {
  it('always yields a 32-hex cacheId and 64-hex identity sha', () => {
    pbtAssert(cacheIdentityInputArb, (input) => {
      const id = deriveCacheIdentity(input);
      expect(id.cacheId).toMatch(/^[a-f0-9]{32}$/);
      expect(id.identitySha256).toMatch(/^[a-f0-9]{64}$/);
    });
  });

  it('is deterministic for identical input', () => {
    pbtAssert(cacheIdentityInputArb, (input) => {
      expect(deriveCacheIdentity(input).cacheId).toBe(deriveCacheIdentity(input).cacheId);
    });
  });

  it('changes the cacheId when the normalized text changes', () => {
    fc.assert(
      fc.property(cacheIdentityInputArb, (input) => {
        const a = deriveCacheIdentity(input).cacheId;
        const b = deriveCacheIdentity({ ...input, normalizedText: input.normalizedText + 'x' }).cacheId;
        expect(a).not.toBe(b);
      }),
      { seed: PBT_SEED, numRuns: PBT_NUM_RUNS },
    );
  });
});
