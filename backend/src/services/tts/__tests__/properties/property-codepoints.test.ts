/**
 * PBT-03 invariants for code-point counting and the Cost Guard's fail-closed
 * configuration boundary.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { countTtsCodePoints, TtsCostGuard } from '../../tts-cost-guard';
import type { TtsCostLimits } from '../../tts-types';
import { PBT_SEED, PBT_NUM_RUNS } from '../arbitraries';

describe('PBT-03 code-point counting', () => {
  it('equals Array.from(...).length and is never negative', () => {
    fc.assert(
      fc.property(fc.fullUnicodeString({ maxLength: 200 }), (s) => {
        const n = countTtsCodePoints(s);
        expect(n).toBe(Array.from(s).length);
        expect(n).toBeGreaterThanOrEqual(0);
      }),
      { seed: PBT_SEED, numRuns: PBT_NUM_RUNS },
    );
  });
});

describe('PBT-03 cost guard fails closed on any invalid limit', () => {
  it('denies reserve whenever any limit is non-positive', () => {
    const positive = fc.integer({ min: 1, max: 1_000_000 });
    const maybeBad = fc.integer({ min: -10, max: 1_000_000 });
    fc.assert(
      fc.property(
        fc.record({
          shortWindowSeconds: maybeBad,
          shortWindowRequests: maybeBad,
          dailyRequests: maybeBad,
          dailyCharacters: maybeBad,
          globalConcurrency: maybeBad,
        }),
        positive,
        (limits: TtsCostLimits, ttl) => {
          const anyInvalid =
            limits.shortWindowSeconds <= 0 ||
            limits.shortWindowRequests <= 0 ||
            limits.dailyRequests <= 0 ||
            limits.dailyCharacters <= 0 ||
            limits.globalConcurrency <= 0;
          if (!anyInvalid) return; // only asserting the invalid branch here
          const guard = new TtsCostGuard({
            database: {} as never, // never reached: invalid config short-circuits
            limits,
            leaseTtlMs: ttl,
          });
          const decision = guard.reserve('user-1', 'hello');
          expect(decision.granted).toBe(false);
          if (!decision.granted) expect(decision.reason).toBe('invalid_cost_config');
        },
      ),
      { seed: PBT_SEED, numRuns: PBT_NUM_RUNS },
    );
  });
});
