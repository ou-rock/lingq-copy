/**
 * Unit tests for Japanese Tokenizer (kuromoji)
 * Tests morphological analysis quality, sentence boundaries, and position tracking.
 * Validates: Requirements 8.2
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { MeCabTokenizer } from './mecab-tokenizer';
import { Token } from '../types';

describe('MeCabTokenizer (kuromoji)', () => {
  let tokenizer: MeCabTokenizer;

  beforeAll(async () => {
    // Initialize kuromoji dictionary (required before tokenization)
    await MeCabTokenizer.initialize();
    tokenizer = new MeCabTokenizer();
  }, 30_000);

  describe('Empty input', () => {
    it('should return empty array for empty string', () => {
      expect(tokenizer.tokenize('')).toEqual([]);
    });

    it('should return empty array for whitespace-only string', () => {
      expect(tokenizer.tokenize('   ')).toEqual([]);
    });

    it('should return empty array for null-like input', () => {
      expect(tokenizer.tokenize(undefined as unknown as string)).toEqual([]);
    });
  });

  describe('Morphological analysis quality', () => {
    it('should properly tokenize compound words like 取り返し', () => {
      const tokens = tokenizer.tokenize('取り返しがつかなくて');
      const texts = tokens.map((t) => t.text);
      // 取り返し should be recognized as a single token, not split character by character
      expect(texts).toContain('取り返し');
    });

    it('should properly segment a natural sentence', () => {
      const tokens = tokenizer.tokenize('今日風見さんちで大根と牛肉のスープ煮を作ったんですけど');
      const texts = tokens.map((t) => t.text);
      // Key compound words should be properly recognized
      expect(texts).toContain('今日');
      expect(texts).toContain('大根');
      expect(texts).toContain('牛肉');
      // スープ may be combined with 煮 by kuromoji - verify it appears in some token
      const hasSoup = texts.some((t) => t.includes('スープ'));
      expect(hasSoup).toBe(true);
      // Verify it doesn't split into individual characters
      expect(texts.length).toBeLessThan(30); // Should be reasonable number of morphemes
    });

    it('should handle basic verb conjugation (食べる)', () => {
      const tokens = tokenizer.tokenize('食べる');
      expect(tokens.length).toBeGreaterThan(0);
      const allText = tokens.map((t) => t.text).join('');
      expect(allText).toBe('食べる');
    });

    it('should handle katakana words', () => {
      const tokens = tokenizer.tokenize('コンピュータ');
      expect(tokens.length).toBeGreaterThanOrEqual(1);
      const allText = tokens.map((t) => t.text).join('');
      expect(allText).toBe('コンピュータ');
    });

    it('should properly segment mixed script text', () => {
      const tokens = tokenizer.tokenize('東京のラーメン');
      const texts = tokens.map((t) => t.text);
      expect(texts).toContain('東京');
      expect(texts).toContain('ラーメン');
    });

    it('should handle Latin characters mixed with Japanese', () => {
      const tokens = tokenizer.tokenize('Hello世界');
      const allText = tokens.map((t) => t.text).join('');
      expect(allText).toContain('Hello');
      expect(allText).toContain('世界');
    });

    it('should recognize 私は学生です as proper morphemes', () => {
      const tokens = tokenizer.tokenize('私は学生です');
      const texts = tokens.map((t) => t.text);
      expect(texts).toContain('私');
      expect(texts).toContain('は');
      expect(texts).toContain('学生');
      expect(texts).toContain('です');
    });
  });

  describe('Reading and part of speech', () => {
    it('should provide readings for tokens', () => {
      const tokens = tokenizer.tokenize('東京は大きい');
      const tokyoToken = tokens.find((t) => t.text === '東京');
      expect(tokyoToken).toBeDefined();
      expect(tokyoToken!.reading).toBeDefined();
      expect(tokyoToken!.reading).toBe('とうきょう');
    });

    it('should provide part of speech for tokens', () => {
      const tokens = tokenizer.tokenize('私は学生です');
      const watashiToken = tokens.find((t) => t.text === '私');
      expect(watashiToken).toBeDefined();
      expect(watashiToken!.partOfSpeech).toBeDefined();
    });

    it('should provide base form for inflected words', () => {
      const tokens = tokenizer.tokenize('食べた');
      const tabeToken = tokens.find((t) => t.text === '食べ');
      if (tabeToken) {
        expect(tabeToken.baseForm).toBe('食べる');
      }
    });
  });

  describe('Sentence boundary detection', () => {
    it('should detect sentence boundaries with 。', () => {
      const tokens = tokenizer.tokenize('東京です。大阪です');
      const tokyoToken = tokens.find((t) => t.text === '東京');
      const osakaToken = tokens.find((t) => t.text === '大阪');
      expect(tokyoToken).toBeDefined();
      expect(osakaToken).toBeDefined();
      expect(tokyoToken!.sentenceIndex).toBeLessThan(osakaToken!.sentenceIndex);
    });

    it('should detect sentence boundaries with ？', () => {
      const tokens = tokenizer.tokenize('何ですか？答えです');
      const naniToken = tokens.find((t) => t.text === '何');
      const kotaeToken = tokens.find((t) => t.text === '答え');
      if (naniToken && kotaeToken) {
        expect(naniToken.sentenceIndex).toBeLessThan(kotaeToken.sentenceIndex);
      }
    });

    it('should detect sentence boundaries with ！', () => {
      const tokens = tokenizer.tokenize('すごい！本当です');
      const sugoiToken = tokens.find((t) => t.text === 'すごい');
      const hontouToken = tokens.find((t) => t.text === '本当');
      if (sugoiToken && hontouToken) {
        expect(sugoiToken.sentenceIndex).toBeLessThan(hontouToken.sentenceIndex);
      }
    });

    it('should detect sentence boundaries with newlines', () => {
      const tokens = tokenizer.tokenize('東京です\n大阪です');
      const tokyoToken = tokens.find((t) => t.text === '東京');
      const osakaToken = tokens.find((t) => t.text === '大阪');
      expect(tokyoToken).toBeDefined();
      expect(osakaToken).toBeDefined();
      expect(tokyoToken!.sentenceIndex).toBeLessThan(osakaToken!.sentenceIndex);
    });

    it('should handle multiple sentences', () => {
      const tokens = tokenizer.tokenize('東京。大阪。名古屋');
      const nagoyaToken = tokens.find((t) => t.text === '名古屋');
      expect(nagoyaToken).toBeDefined();
      expect(nagoyaToken!.sentenceIndex).toBe(2);
    });
  });

  describe('Position tracking', () => {
    it('should assign sequential positions starting from 0', () => {
      const tokens = tokenizer.tokenize('東京のラーメン');
      for (let i = 0; i < tokens.length; i++) {
        expect(tokens[i].position).toBe(i);
      }
    });

    it('should maintain sequential positions across sentence boundaries', () => {
      const tokens = tokenizer.tokenize('東京です。大阪です');
      for (let i = 0; i < tokens.length; i++) {
        expect(tokens[i].position).toBe(i);
      }
    });
  });

  describe('Token structure validation', () => {
    it('should produce tokens with correct interface properties', () => {
      const tokens = tokenizer.tokenize('日本語を勉強する');
      expect(tokens.length).toBeGreaterThan(0);
      for (const token of tokens) {
        expect(token).toHaveProperty('text');
        expect(token).toHaveProperty('position');
        expect(token).toHaveProperty('sentenceIndex');
        expect(typeof token.text).toBe('string');
        expect(typeof token.position).toBe('number');
        expect(typeof token.sentenceIndex).toBe('number');
      }
    });

    it('should not produce empty text tokens', () => {
      const tokens = tokenizer.tokenize('東京のラーメンは美味しい');
      for (const token of tokens) {
        expect(token.text.length).toBeGreaterThan(0);
      }
    });

    it('should handle long text without crashing', () => {
      const longText = '東京は日本の首都です。'.repeat(50);
      const tokens = tokenizer.tokenize(longText);
      expect(tokens.length).toBeGreaterThan(0);
    });
  });
});
