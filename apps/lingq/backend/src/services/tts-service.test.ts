/**
 * TTS timing parsing.
 *
 * The read-along bug this supports: browser SpeechSynthesis `boundary` events
 * are unreliable (Chrome emits them sparsely for CJK, Edge per word), so
 * timings now come from the server. Parsing them correctly is what makes
 * highlighting identical across browsers.
 */

import { describe, it, expect } from 'vitest';
import { parseTimings, VOICES, MAX_TTS_CHARS } from './tts-service';

/** Build a metadata frame in the shape the service returns. */
function frame(entries: { text: string; offset: number; duration: number }[]): Buffer {
  return Buffer.from(
    JSON.stringify({
      Metadata: entries.map((e) => ({
        Type: 'WordBoundary',
        Data: {
          Offset: e.offset,
          Duration: e.duration,
          text: { Text: e.text, Length: e.text.length, BoundaryType: 'WordBoundary' },
        },
      })),
    }),
    'utf-8'
  );
}

describe('parseTimings', () => {
  it('converts 100-nanosecond ticks to milliseconds', () => {
    // 1,250,000 ticks = 125ms
    const t = parseTimings([frame([{ text: '今日は', offset: 1_250_000, duration: 4_250_000 }])]);
    expect(t).toHaveLength(1);
    expect(t[0]).toEqual({ text: '今日は', startMs: 125, durationMs: 425 });
  });

  it('reads multiple concatenated frames', () => {
    // The service pushes one frame per word; they arrive concatenated.
    const buf = Buffer.concat([
      frame([{ text: '今日は', offset: 1_250_000, duration: 4_250_000 }]),
      frame([{ text: '風見', offset: 5_625_000, duration: 4_125_000 }]),
      frame([{ text: 'さん', offset: 9_875_000, duration: 2_125_000 }]),
    ]);
    const t = parseTimings([buf]);
    expect(t.map((x) => x.text)).toEqual(['今日は', '風見', 'さん']);
  });

  it('preserves multi-byte characters when frames are split mid-character', () => {
    // Decoding each chunk separately would corrupt Japanese into mojibake, so
    // the parser must concatenate before decoding.
    const whole = frame([{ text: '風見さんち', offset: 0, duration: 1_000_000 }]);
    const cut = Math.floor(whole.length / 2);
    const t = parseTimings([whole.subarray(0, cut), whole.subarray(cut)]);
    expect(t).toHaveLength(1);
    expect(t[0].text).toBe('風見さんち');
  });

  it('sorts by start time', () => {
    const buf = Buffer.concat([
      frame([{ text: 'b', offset: 20_000_000, duration: 1_000_000 }]),
      frame([{ text: 'a', offset: 1_000_000, duration: 1_000_000 }]),
    ]);
    expect(parseTimings([buf]).map((x) => x.text)).toEqual(['a', 'b']);
  });

  it('ignores sentence boundaries so words are not double counted', () => {
    const buf = Buffer.from(
      JSON.stringify({
        Metadata: [
          { Type: 'SentenceBoundary', Data: { Offset: 0, Duration: 100, text: { Text: 'whole sentence' } } },
          { Type: 'WordBoundary', Data: { Offset: 0, Duration: 100, text: { Text: 'word' } } },
        ],
      }),
      'utf-8'
    );
    const t = parseTimings([buf]);
    expect(t).toHaveLength(1);
    expect(t[0].text).toBe('word');
  });

  it('returns an empty timeline for no metadata', () => {
    expect(parseTimings([])).toEqual([]);
  });

  it('skips malformed frames instead of failing the request', () => {
    // Audio is still usable when one frame is unparseable.
    const buf = Buffer.concat([
      Buffer.from('{not json}', 'utf-8'),
      frame([{ text: 'ok', offset: 1_000_000, duration: 1_000_000 }]),
    ]);
    const t = parseTimings([buf]);
    expect(t.map((x) => x.text)).toContain('ok');
  });

  it('tolerates entries with no text', () => {
    const buf = Buffer.from(
      JSON.stringify({ Metadata: [{ Type: 'WordBoundary', Data: { Offset: 0, Duration: 1 } }] }),
      'utf-8'
    );
    expect(parseTimings([buf])).toEqual([]);
  });
});

describe('voice configuration', () => {
  it('maps every target language to a neural voice', () => {
    for (const lang of ['japanese', 'cantonese', 'german', 'italian', 'korean']) {
      expect(VOICES[lang]).toBeTruthy();
      // Neural voices are the quality tier Edge's Read Aloud uses.
      expect(VOICES[lang]).toMatch(/Neural$/);
    }
  });

  it('uses a locale matching each language', () => {
    expect(VOICES.japanese).toMatch(/^ja-JP/);
    expect(VOICES.cantonese).toMatch(/^zh-HK/);
    expect(VOICES.german).toMatch(/^de-DE/);
    expect(VOICES.italian).toMatch(/^it-IT/);
    expect(VOICES.korean).toMatch(/^ko-KR/);
  });

  it('caps request length', () => {
    expect(MAX_TTS_CHARS).toBeGreaterThan(0);
  });
});
