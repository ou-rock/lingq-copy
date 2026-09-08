import { beforeAll, describe, expect, it } from 'vitest';
import { initializeTokenizer } from '../../tokenizers/tokenizer-service';
import type { TargetLanguage } from './tts-types';
import {
  TimelineEstimator,
  estimateTimeline,
  extractSpeakableUnits,
  type SpeakableTokenizer,
  type TimelineEstimationResult,
} from './timeline-estimator';

const EMPTY_TOKENIZER: SpeakableTokenizer = {
  tokenize: () => [],
};

function expectSuccess(
  result: TimelineEstimationResult,
): Extract<TimelineEstimationResult, { ok: true }> {
  expect(result.ok).toBe(true);
  if (!result.ok) throw new Error(`Expected timeline, received ${result.reason}`);
  return result;
}

describe('TimelineEstimator', () => {
  beforeAll(async () => {
    await initializeTokenizer('japanese');
  }, 30_000);

  it.each<readonly [TargetLanguage, string]>([
    ['japanese', '私は日本語を勉強します。'],
    ['cantonese', '我鍾意學廣東話。'],
    ['german', 'Hallo, Welt!'],
    ['italian', "L'amore è bello."],
    ['korean', '안녕하세요, 세계!'],
  ])('extracts ordered, source-aligned %s units', (language, text) => {
    const result = expectSuccess(estimateTimeline(text, language, 2_000));

    expect(result.coverage).toBe(1);
    expect(result.units.map((unit) => unit.text).join('')).toBe(
      text.replace(/\p{White_Space}/gu, ''),
    );
    expect(result.timings.map((timing) => timing.text)).toEqual(
      result.units.map((unit) => unit.text),
    );

    for (let index = 0; index < result.units.length; index += 1) {
      const unit = result.units[index];
      expect(text.slice(unit.startOffset, unit.endOffset)).toBe(unit.text);
      if (index > 0) {
        expect(unit.startOffset).toBeGreaterThanOrEqual(
          result.units[index - 1].endOffset,
        );
      }
    }
  });

  it('uses grapheme clusters for combining marks and surrogate pairs', () => {
    const text = 'A e\u0301 😀';
    const units = extractSpeakableUnits(text, 'italian', EMPTY_TOKENIZER);

    expect(units.map((unit) => unit.text)).toEqual(['A', 'e\u0301', '😀']);
    expect(units.map((unit) => [unit.startOffset, unit.endOffset])).toEqual([
      [0, 1],
      [2, 4],
      [5, 7],
    ]);
    expect(units.map((unit) => unit.graphemeCount)).toEqual([1, 1, 1]);
  });

  it('fills tokenizer gaps without losing source graphemes', () => {
    const tokenizer: SpeakableTokenizer = {
      tokenize: () => [{ text: 'Welt' }],
    };
    const text = 'Hi 😀 Welt';
    const result = expectSuccess(
      estimateTimeline(text, 'german', 1_000, { tokenizer }),
    );

    expect(result.units.map((unit) => unit.text)).toEqual([
      'H',
      'i',
      '😀',
      'Welt',
    ]);
    expect(result.coverage).toBe(1);
  });

  it('falls back to graphemes when the existing tokenizer fails', () => {
    const tokenizer: SpeakableTokenizer = {
      tokenize: () => {
        throw new Error('synthetic tokenizer failure');
      },
    };
    const result = expectSuccess(
      estimateTimeline('東京', 'japanese', 800, { tokenizer }),
    );

    expect(result.units.map((unit) => unit.text)).toEqual(['東', '京']);
    expect(result.coverage).toBe(1);
  });

  it('aligns repeated tokenizer output to successive source occurrences', () => {
    const units = extractSpeakableUnits('ciao ciao ciao', 'italian');
    const words = units.filter((unit) => unit.kind === 'speakable');

    expect(words.map((unit) => unit.text)).toEqual(['ciao', 'ciao', 'ciao']);
    expect(words.map((unit) => unit.startOffset)).toEqual([0, 5, 10]);
  });

  it('retains punctuation at zero duration without shifting later speech', () => {
    const withPunctuation = expectSuccess(
      estimateTimeline('Hallo, Welt', 'german', 900),
    );
    const withoutPunctuation = expectSuccess(
      estimateTimeline('Hallo Welt', 'german', 900),
    );

    const helloIndex = withPunctuation.units.findIndex(
      (unit) => unit.text === 'Hallo',
    );
    const commaIndex = withPunctuation.units.findIndex(
      (unit) => unit.text === ',',
    );
    const worldIndex = withPunctuation.units.findIndex(
      (unit) => unit.text === 'Welt',
    );
    const worldWithoutPunctuationIndex = withoutPunctuation.units.findIndex(
      (unit) => unit.text === 'Welt',
    );

    expect(withPunctuation.units[commaIndex].kind).toBe('punctuation');
    expect(withPunctuation.timings[commaIndex]).toMatchObject({
      startMs: withPunctuation.timings[helloIndex].startMs,
      durationMs: 0,
    });
    expect(withPunctuation.timings[worldIndex].startMs).toBe(
      withoutPunctuation.timings[worldWithoutPunctuationIndex].startMs,
    );
  });

  it('omits whitespace and gives leading punctuation a zero start', () => {
    const result = expectSuccess(
      estimateTimeline('  「 안녕 」  ', 'korean', 600),
    );

    expect(result.units.some((unit) => /^\p{White_Space}+$/u.test(unit.text))).toBe(
      false,
    );
    expect(result.units[0].kind).toBe('punctuation');
    expect(result.timings[0]).toMatchObject({ startMs: 0, durationMs: 0 });
  });

  it.each([0, -1, Number.NaN, Number.POSITIVE_INFINITY])(
    'returns invalid_duration for unusable duration %s',
    (durationMs) => {
      expect(estimateTimeline('Hallo', 'german', durationMs)).toEqual({
        ok: false,
        reason: 'invalid_duration',
      });
    },
  );

  it.each(['', '   ', '？！…']) (
    'returns invalid_timeline when no speakable grapheme exists in %j',
    (text) => {
      expect(estimateTimeline(text, 'cantonese', 1_000)).toEqual({
        ok: false,
        reason: 'invalid_timeline',
      });
    },
  );

  it('produces finite monotonic values bounded by measured duration', () => {
    const durationMs = 1_234.75;
    const result = expectSuccess(
      new TimelineEstimator().estimate('안녕 안녕, 세상!', 'korean', durationMs),
    );

    let previousStart = 0;
    for (const timing of result.timings) {
      expect(Number.isFinite(timing.startMs)).toBe(true);
      expect(Number.isFinite(timing.durationMs)).toBe(true);
      expect(timing.startMs).toBeGreaterThanOrEqual(previousStart);
      expect(timing.startMs).toBeGreaterThanOrEqual(0);
      expect(timing.durationMs).toBeGreaterThanOrEqual(0);
      expect(timing.startMs + timing.durationMs).toBeLessThanOrEqual(durationMs);
      previousStart = timing.startMs;
    }

    let finalSpeakableIndex = -1;
    for (let index = 0; index < result.units.length; index += 1) {
      if (result.units[index].kind === 'speakable') finalSpeakableIndex = index;
    }
    const finalSpeakable = result.timings[finalSpeakableIndex];
    const finalEnd = finalSpeakable.startMs + finalSpeakable.durationMs;
    expect(durationMs - finalEnd).toBeLessThan(1);
  });

  it.each<readonly [TargetLanguage, string]>([
    ['japanese', '今日は天気がいいですね。本当にいい天気です！'],
    ['cantonese', '我鍾意學廣東話，真係好鍾意！'],
    ['german', 'Hallo Welt, hallo Welt!'],
    ['italian', 'Ciao mondo, ciao mondo!'],
    ['korean', '안녕 세상, 안녕 세상!'],
  ])('upholds every timeline invariant for %s with repeats and mixed punctuation', (language, text) => {
    const durationMs = 2_468.5;
    const result = expectSuccess(estimateTimeline(text, language, durationMs));

    expect(result.coverage).toBeGreaterThanOrEqual(0.95);

    let previousStart = 0;
    let finalSpeakableEnd = 0;
    for (let index = 0; index < result.units.length; index += 1) {
      const timing = result.timings[index];
      expect(Number.isFinite(timing.startMs)).toBe(true);
      expect(Number.isFinite(timing.durationMs)).toBe(true);
      expect(timing.startMs).toBeGreaterThanOrEqual(0);
      expect(timing.durationMs).toBeGreaterThanOrEqual(0);
      expect(timing.startMs).toBeGreaterThanOrEqual(previousStart);
      expect(timing.startMs + timing.durationMs).toBeLessThanOrEqual(durationMs);
      previousStart = timing.startMs;
      if (result.units[index].kind === 'speakable') {
        finalSpeakableEnd = timing.startMs + timing.durationMs;
      }
    }

    const tolerance = Math.max(250, durationMs * 0.05);
    expect(Math.abs(durationMs - finalSpeakableEnd)).toBeLessThanOrEqual(tolerance);
  });

  it.each([0.4, 1, 250, 1_000, 4_321.75, 60_000])(
    'ends the final speakable within tolerance for duration %s',
    (durationMs) => {
      const result = expectSuccess(
        estimateTimeline('私は日本語を勉強します。', 'japanese', durationMs),
      );

      let finalEnd = 0;
      for (let index = 0; index < result.units.length; index += 1) {
        if (result.units[index].kind !== 'speakable') continue;
        const timing = result.timings[index];
        finalEnd = timing.startMs + timing.durationMs;
      }

      const tolerance = Math.max(250, durationMs * 0.05);
      expect(Math.abs(durationMs - finalEnd)).toBeLessThanOrEqual(tolerance);
    },
  );

  it('keeps source alignment when an injected tokenizer emits unusable tokens', () => {
    const hostile: SpeakableTokenizer = {
      tokenize: () => [
        { text: 'not-present-in-source' },
        { text: '' },
        { text: '世' },
        { text: 'こんにちは' },
      ],
    };
    const text = 'こんにちは、世界！';
    const result = expectSuccess(
      estimateTimeline(text, 'japanese', 1_500, { tokenizer: hostile }),
    );

    expect(result.coverage).toBe(1);
    expect(result.units.map((unit) => unit.text).join('')).toBe(text);

    let previousEnd = 0;
    for (const unit of result.units) {
      expect(unit.startOffset).toBeGreaterThanOrEqual(previousEnd);
      expect(text.slice(unit.startOffset, unit.endOffset)).toBe(unit.text);
      previousEnd = unit.endOffset;
    }
  });

  it.each<readonly [TargetLanguage, string]>([
    ['japanese', 'こんにちは、世界！'],
    ['cantonese', '你好，世界！'],
    ['german', 'Hallo, Welt!'],
    ['italian', 'Ciao, mondo!'],
    ['korean', '안녕, 세계!'],
  ])('gives %s punctuation zero duration inheriting the previous speakable start', (language, text) => {
    const result = expectSuccess(
      estimateTimeline(text, language, 1_200, { tokenizer: EMPTY_TOKENIZER }),
    );

    let previousSpeakableStart = 0;
    let sawPunctuation = false;
    for (let index = 0; index < result.units.length; index += 1) {
      const unit = result.units[index];
      const timing = result.timings[index];
      if (unit.kind === 'speakable') {
        previousSpeakableStart = timing.startMs;
        continue;
      }
      sawPunctuation = true;
      expect(timing.durationMs).toBe(0);
      expect(timing.startMs).toBe(previousSpeakableStart);
    }
    expect(sawPunctuation).toBe(true);
  });
});
