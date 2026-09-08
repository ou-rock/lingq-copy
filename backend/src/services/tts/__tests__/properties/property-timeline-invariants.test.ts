/**
 * PBT-03 invariants for the timeline estimator.
 *
 * For any five-language text and finite positive duration the estimator is
 * total (never throws) and either returns a well-formed timeline — code-point
 * ordered, non-negative, monotonic, bounded by the audio duration, coverage in
 * [0,1] — or a typed fallback. An invalid duration always fails closed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { estimateTimeline, type SpeakableTokenizer } from '../../timeline-estimator';
import { durationMsArb, targetLanguageArb, validTextArb, PBT_SEED, PBT_NUM_RUNS } from '../arbitraries';

// Force the grapheme-fill path so the property is deterministic and needs no
// async dictionary load.
const EMPTY_TOKENIZER: SpeakableTokenizer = { tokenize: () => [] };

describe('PBT-03 timeline invariants', () => {
  it('is total and well-formed for any valid text + finite duration', () => {
    fc.assert(
      fc.property(validTextArb, targetLanguageArb, durationMsArb, (text, language, durationMs) => {
        const result = estimateTimeline(text, language, durationMs, { tokenizer: EMPTY_TOKENIZER });
        if (!result.ok) {
          expect(['invalid_duration', 'invalid_timeline']).toContain(result.reason);
          return;
        }
        expect(result.coverage).toBeGreaterThanOrEqual(0);
        expect(result.coverage).toBeLessThanOrEqual(1);
        let prevStart = -1;
        for (const t of result.timings) {
          expect(t.startMs).toBeGreaterThanOrEqual(0);
          expect(t.durationMs).toBeGreaterThanOrEqual(0);
          expect(t.startMs).toBeGreaterThanOrEqual(prevStart); // monotonic
          expect(t.startMs + t.durationMs).toBeLessThanOrEqual(result.durationMs + 1); // bounded
          prevStart = t.startMs;
        }
      }),
      { seed: PBT_SEED, numRuns: PBT_NUM_RUNS },
    );
  });

  it('fails closed on a non-finite or non-positive duration', () => {
    fc.assert(
      fc.property(
        validTextArb,
        targetLanguageArb,
        fc.constantFrom(0, -1, -1000, Number.NaN, Number.POSITIVE_INFINITY),
        (text, language, badDuration) => {
          const result = estimateTimeline(text, language, badDuration, { tokenizer: EMPTY_TOKENIZER });
          expect(result.ok).toBe(false);
        },
      ),
      { seed: PBT_SEED, numRuns: PBT_NUM_RUNS },
    );
  });
});
