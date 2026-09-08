/**
 * Reusable fast-check domain generators and a reproducible runner config for
 * the SiliconFlow TTS property tests (PBT-07 / PBT-08 / PBT-09).
 *
 * - PBT-07: generators for the domain values (target language, rate, normalized
 *   text, cache identity input, timings) that include the required boundary
 *   values — empty string, a max-length string, Unicode, and all five target
 *   languages.
 * - PBT-08: shrinking stays enabled (fast-check default) and every run uses a
 *   fixed, logged seed so a failure is reproducible.
 * - PBT-09: built on the existing `fast-check` (^3.23) + Vitest stack; no new
 *   dependency is introduced.
 */
import fc from 'fast-check';
import {
  MAX_TTS_CODEPOINTS,
  TARGET_LANGUAGES,
  TTS_PROVIDERS,
  type TargetLanguage,
  type TtsProvider,
} from '../tts-types';
import type { CacheIdentityInput } from '../tts-cache';

/** Fixed seed so any counterexample is reproducible; matches the U3 PBT seed. */
export const PBT_SEED = 20260807;
export const PBT_NUM_RUNS = 100;

/** Central assertion wrapper: fixed seed, shrinking on, seed printed on failure. */
export function pbtAssert<T>(arb: fc.Arbitrary<T>, predicate: (value: T) => boolean | void): void {
  fc.assert(fc.property(arb, predicate), { seed: PBT_SEED, numRuns: PBT_NUM_RUNS });
}

export const targetLanguageArb: fc.Arbitrary<TargetLanguage> = fc.constantFrom(
  ...TARGET_LANGUAGES,
);

export const providerArb: fc.Arbitrary<TtsProvider> = fc.constantFrom(...TTS_PROVIDERS);

/** Valid speaking rate: finite, in the open-closed interval (0.5, 2]. */
export const rateArb: fc.Arbitrary<number> = fc
  .double({ min: 0.5, max: 2, noNaN: true, noDefaultInfinity: true })
  .filter((r) => r > 0.5 && r <= 2);

/** Representative non-empty text per target language, for realistic coverage. */
const LANGUAGE_SAMPLES: Record<TargetLanguage, string[]> = {
  japanese: ['今日はいい天気です。', 'こんにちは、風見さん。'],
  cantonese: ['你好嗎？', '我今日好開心。'],
  german: ['Guten Tag, wie geht es Ihnen?', 'Das ist ein Test.'],
  italian: ['Buongiorno a tutti!', 'Questo è un esempio.'],
  korean: ['안녕하세요, 반갑습니다.', '오늘 날씨가 좋네요.'],
};

/**
 * Text generator that spans the required boundary values: empty, a
 * max-code-point string, arbitrary Unicode, and real five-language samples.
 */
export const textArb: fc.Arbitrary<string> = fc.oneof(
  fc.constant(''),
  fc.constant('A'.repeat(MAX_TTS_CODEPOINTS)), // exactly the limit
  fc.constant('字'.repeat(MAX_TTS_CODEPOINTS)), // limit, multi-byte
  fc.constantFrom(...Object.values(LANGUAGE_SAMPLES).flat()),
  fc.fullUnicodeString({ maxLength: 64 }),
  fc.string({ maxLength: 64 }),
);

/** Non-empty, within-limit text — for paths that require valid input. */
export const validTextArb: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom(...Object.values(LANGUAGE_SAMPLES).flat()),
    fc.fullUnicodeString({ minLength: 1, maxLength: 64 }),
  )
  .filter((s) => Array.from(s.trim()).length >= 1 && Array.from(s).length <= MAX_TTS_CODEPOINTS);

/** Finite, positive audio duration in milliseconds. */
export const durationMsArb: fc.Arbitrary<number> = fc.double({
  min: 1,
  max: 3_600_000,
  noNaN: true,
  noDefaultInfinity: true,
});

/**
 * A bounded identifier for model/voice/routingVersion. Pure alphanumeric so it
 * satisfies both the provider identifier pattern and the stricter routing
 * version pattern (which requires an alphanumeric first and last character).
 */
const identifierArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'.split('')), {
    minLength: 1,
    maxLength: 32,
  })
  .map((chars) => chars.join(''));

export const cacheIdentityInputArb: fc.Arbitrary<CacheIdentityInput> = fc.record({
  provider: providerArb,
  routingVersion: identifierArb,
  model: identifierArb,
  voice: identifierArb,
  language: targetLanguageArb,
  rate: rateArb,
  normalizedText: validTextArb,
});
