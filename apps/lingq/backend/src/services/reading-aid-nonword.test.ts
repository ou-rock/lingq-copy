import { describe, expect, it } from 'vitest';
import { computeReadingAids, isNonLearnableToken } from './reading-aid-service';
import type { Token, WordLevel } from '../types';

describe('isNonLearnableToken', () => {
  it('treats punctuation as non-learnable', () => {
    for (const t of ['.', ',', '?', '。', '，', '：', '…', '—']) {
      expect(isNonLearnableToken(t)).toBe(true);
    }
  });

  it('treats bare and formatted numbers as non-learnable', () => {
    for (const t of ['1', '1000', '1,27', '3.14', '787', '１０００']) {
      expect(isNonLearnableToken(t)).toBe(true);
    }
  });

  it('treats numbers with a currency or unit as non-learnable', () => {
    for (const t of ['1000€', '20%', '5kg', '1st']) {
      expect(isNonLearnableToken(t)).toBe(true);
    }
  });

  it('treats real words as learnable', () => {
    for (const t of ['Euro', 'dollari', 'cambiare', '科學', '発見']) {
      expect(isNonLearnableToken(t)).toBe(false);
    }
  });

  it('treats whitespace as non-learnable', () => {
    expect(isNonLearnableToken('   ')).toBe(true);
    expect(isNonLearnableToken('')).toBe(true);
  });
});

describe('computeReadingAids levelColor gating', () => {
  function tok(text: string, position: number): Token {
    return { text, position, sentenceIndex: 0 };
  }

  it('omits levelColor for punctuation and numbers but keeps it for words', () => {
    const tokens = [tok('Vorrei', 0), tok('1000', 1), tok('euro', 2), tok('.', 3)];
    const wordLevels = new Map<string, WordLevel>([
      ['Vorrei', 2],
      ['euro', 1],
    ]);

    const result = computeReadingAids(tokens, wordLevels, ['levelColor'], 'italian');

    expect(result[0].aids.levelColor).toBeDefined();
    expect(result[1].aids.levelColor).toBeUndefined(); // 1000
    expect(result[2].aids.levelColor).toBeDefined();
    expect(result[3].aids.levelColor).toBeUndefined(); // .
  });

  it('still reports position, text and level for every token', () => {
    const tokens = [tok('ciao', 0), tok('.', 1)];
    const result = computeReadingAids(tokens, new Map(), ['levelColor'], 'italian');

    expect(result).toHaveLength(2);
    expect(result[1]).toMatchObject({ position: 1, text: '.', level: 1 });
  });
});
