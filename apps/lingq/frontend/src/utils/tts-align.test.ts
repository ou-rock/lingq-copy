/**
 * Aligning the synthesizer's word timeline onto our tokens.
 *
 * The two segmentations differ: the TTS service splits by its own rules while
 * tokens come from MeCab/jieba. Read-along highlighting depends on mapping one
 * onto the other, so this is where tracking accuracy actually lives.
 */

import { describe, it, expect } from 'vitest';
import { alignTimingsToTokens } from './tts';
import type { WordTiming } from '../api/client';

const t = (text: string, startMs: number, durationMs = 300): WordTiming => ({
  text,
  startMs,
  durationMs,
});

describe('alignTimingsToTokens', () => {
  it('maps tokens that match the timeline exactly', () => {
    const tokens = ['今日は', '風見', 'さん'];
    const timings = [t('今日は', 133), t('風見', 619), t('さん', 1092)];
    expect(alignTimingsToTokens(tokens, timings)).toEqual([133, 619, 1092]);
  });

  it('splits a timed word across finer tokens', () => {
    // The synthesizer said "さんち" as one word; MeCab gives two tokens.
    // Both must get a time, and the second must come later than the first.
    const starts = alignTimingsToTokens(['さん', 'ち'], [t('さんち', 1000, 300)]);
    expect(starts[0]).toBe(1000);
    expect(starts[1]).not.toBeNull();
    expect(starts[1]!).toBeGreaterThan(starts[0]!);
  });

  it('leaves punctuation untimed rather than shifting later words', () => {
    // Punctuation is usually absent from the timeline.
    const tokens = ['今日は', '。', '風見'];
    const starts = alignTimingsToTokens(tokens, [t('今日は', 100), t('風見', 600)]);
    expect(starts[0]).toBe(100);
    expect(starts[2]).toBe(600);
  });

  it('handles space-separated languages', () => {
    const tokens = ['Guten', 'Morgen', 'Herr'];
    const timings = [t('Guten', 100), t('Morgen', 500), t('Herr', 900)];
    expect(alignTimingsToTokens(tokens, timings)).toEqual([100, 500, 900]);
  });

  it('returns all nulls when there is no timeline', () => {
    expect(alignTimingsToTokens(['a', 'b'], [])).toEqual([null, null]);
  });

  it('produces one entry per token', () => {
    const tokens = ['一', '二', '三', '四', '五'];
    const starts = alignTimingsToTokens(tokens, [t('一', 0), t('二', 100)]);
    expect(starts).toHaveLength(tokens.length);
  });

  it('never goes backwards in time for matched tokens', () => {
    const tokens = ['大根', 'と', '牛肉', 'の', 'スープ'];
    const timings = [
      t('大根', 1675), t('と', 2203), t('牛肉', 2356), t('の', 2953), t('スープ', 3106),
    ];
    const starts = alignTimingsToTokens(tokens, timings).filter((s): s is number => s !== null);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]).toBeGreaterThanOrEqual(starts[i - 1]);
    }
  });

  it('does not mis-align on a repeated word', () => {
    // "失敗" appears twice; the second occurrence must take the later time.
    const tokens = ['失敗', 'し', 'ちゃっ', 'て', '失敗'];
    const timings = [
      t('失敗', 100), t('し', 400), t('ちゃっ', 600), t('て', 800), t('失敗', 1000),
    ];
    const starts = alignTimingsToTokens(tokens, timings);
    expect(starts[0]).toBe(100);
    expect(starts[4]).toBe(1000);
  });

  it('skips whitespace tokens', () => {
    const starts = alignTimingsToTokens(['Guten', ' ', 'Morgen'], [t('Guten', 0), t('Morgen', 500)]);
    expect(starts[0]).toBe(0);
    expect(starts[2]).toBe(500);
  });

  it('handles a token absent from the timeline without derailing the rest', () => {
    const tokens = ['今日は', 'ZZZ', '風見'];
    const starts = alignTimingsToTokens(tokens, [t('今日は', 100), t('風見', 600)]);
    expect(starts[0]).toBe(100);
    expect(starts[2]).toBe(600);
  });
});

/**
 * Doubao returns PER-CHARACTER timings while Edge returns per-word, so the same
 * aligner has to cope with a timeline finer than the tokens.
 */
describe('alignTimingsToTokens with per-character timings (Doubao)', () => {
  it('maps multi-character tokens onto character-level timings', () => {
    // Real Doubao output for 今日は風見さん…
    const timings = [
      t('今', 105, 130), t('日', 235, 60), t('は', 295, 30),
      t('風', 305, 60), t('見', 365, 60), t('さ', 425, 60), t('ん', 485, 60),
    ];
    // MeCab groups these differently from the synthesizer.
    const starts = alignTimingsToTokens(['今日', 'は', '風見', 'さん'], timings);
    expect(starts[0]).toBe(105); // 今日 starts at 今
    expect(starts[1]).toBe(295); // は
    expect(starts[2]).toBe(305); // 風見 starts at 風
    expect(starts[3]).toBe(425); // さん starts at さ
  });

  it('stays monotonic across a long character timeline', () => {
    const chars = '今日は風見さんちで大根と牛肉'.split('');
    const timings = chars.map((c, i) => t(c, i * 100, 100));
    const tokens = ['今日', 'は', '風見', 'さん', 'ち', 'で', '大根', 'と', '牛肉'];
    const starts = alignTimingsToTokens(tokens, timings).filter((s): s is number => s !== null);
    for (let i = 1; i < starts.length; i++) {
      expect(starts[i]).toBeGreaterThan(starts[i - 1]);
    }
  });

  it('handles punctuation bundled into a timing entry', () => {
    // Doubao returns "好。" as a single unit.
    const starts = alignTimingsToTokens(['好', '。'], [t('好。', 1135, 690)]);
    expect(starts[0]).toBe(1135);
  });

  it('aligns German words that arrive with trailing punctuation', () => {
    // Doubao returns "Morgen，" including a full-width comma.
    const timings = [t('Guten', 0, 425), t('Morgen，', 425, 500), t('Herr', 925, 210)];
    const starts = alignTimingsToTokens(['Guten', 'Morgen', ',', 'Herr'], timings);
    expect(starts[0]).toBe(0);
    expect(starts[1]).toBe(425);
    expect(starts[3]).toBe(925);
  });
});
