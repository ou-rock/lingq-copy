/**
 * Tests for the read-along / browser-fallback TTS utilities in
 * frontend/src/utils/tts.ts.
 *
 * `alignTimingsToTokens` is pure and is the bulk of the testable surface; the
 * other exports are time/IO-bound wrappers around `Audio` and the
 * `SpeechSynthesis` global and are covered lightly with mocks.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { alignTimingsToTokens, isTTSAvailable } from './tts';

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('alignTimingsToTokens', () => {
  it('returns all-null for an empty timeline', () => {
    expect(alignTimingsToTokens(['a', 'b'], [])).toEqual([null, null]);
  });

  it('returns all-null for an empty token list', () => {
    expect(alignTimingsToTokens([], [{ text: 'hi', startMs: 0, durationMs: 100 }])).toEqual([]);
  });

  it('maps a single token to the single timing', () => {
    const starts = alignTimingsToTokens(['hello'], [{ text: 'hello', startMs: 50, durationMs: 200 }]);
    expect(starts).toEqual([50]);
  });

  it('spreads word duration across characters in token alignment', () => {
    // timeline says "abcd" starts at 100ms for 400ms; token "ab" should pick the
    // character 0 position = 100ms.
    const starts = alignTimingsToTokens(['ab'], [{ text: 'abcd', startMs: 100, durationMs: 400 }]);
    expect(starts).toEqual([100]);
  });

  it('handles CJK characters (each one is a single code point)', () => {
    const starts = alignTimingsToTokens(
      ['こ', 'ん', 'に', 'ち', 'は'],
      [
        { text: 'こ', startMs: 0, durationMs: 100 },
        { text: 'ん', startMs: 100, durationMs: 100 },
        { text: 'に', startMs: 200, durationMs: 100 },
        { text: 'ち', startMs: 300, durationMs: 100 },
        { text: 'は', startMs: 400, durationMs: 100 },
      ],
    );
    expect(starts).toEqual([0, 100, 200, 300, 400]);
  });

  it('preserves whitespace tokens as null', () => {
    const starts = alignTimingsToTokens(
      ['hello', ' ', 'world'],
      [
        { text: 'hello', startMs: 0, durationMs: 100 },
        { text: 'world', startMs: 200, durationMs: 100 },
      ],
    );
    expect(starts[0]).toBe(0);
    expect(starts[1]).toBeNull();
    expect(starts[2]).toBe(200);
  });

  it('leaves punctuation untimed when the timeline does not contain it', () => {
    const starts = alignTimingsToTokens(
      ['hello', '、', 'world'],
      [
        { text: 'hello', startMs: 0, durationMs: 100 },
        { text: 'world', startMs: 200, durationMs: 100 },
      ],
    );
    expect(starts[0]).toBe(0);
    expect(starts[1]).toBeNull();
    expect(starts[2]).toBe(200);
  });

  it('walks the cursor forward so repeated characters match in order', () => {
    const starts = alignTimingsToTokens(
      ['a', 'b', 'a'],
      [
        { text: 'a', startMs: 0, durationMs: 50 },
        { text: 'b', startMs: 50, durationMs: 50 },
        { text: 'a', startMs: 100, durationMs: 50 },
      ],
    );
    expect(starts).toEqual([0, 50, 100]);
  });

  it('clamps the per-token search to a 12-character lookahead', () => {
    // The first "a" appears 20 characters into the timeline; the per-token
    // search must skip and return null, leaving the cursor for the next token.
    const timeline = 'x'.repeat(20) + 'a';
    const starts = alignTimingsToTokens(
      ['a'],
      [{ text: timeline, startMs: 0, durationMs: 100 }],
    );
    expect(starts).toEqual([null]);
  });
});

describe('isTTSAvailable', () => {
  it('returns true when the Audio constructor is defined', () => {
    const original = (globalThis as { Audio?: unknown }).Audio;
    class FakeAudio {
      // Minimal shape — existence is all the function checks.
    }
    (globalThis as { Audio: unknown }).Audio = FakeAudio;
    try {
      expect(isTTSAvailable()).toBe(true);
    } finally {
      (globalThis as { Audio?: unknown }).Audio = original;
    }
  });

  it('returns false when Audio is undefined', () => {
    const original = (globalThis as { Audio?: unknown }).Audio;
    (globalThis as { Audio?: unknown }).Audio = undefined;
    try {
      expect(isTTSAvailable()).toBe(false);
    } finally {
      (globalThis as { Audio?: unknown }).Audio = original;
    }
  });
});