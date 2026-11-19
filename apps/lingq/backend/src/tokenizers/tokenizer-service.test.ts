/**
 * Unit tests for TokenizerService dispatcher
 * Validates: Requirements 8.1
 */

import { describe, it, expect, beforeAll } from 'vitest';
import { TokenizerService } from './tokenizer-service';
import { JiebaTokenizer } from './jieba-tokenizer';
import { MeCabTokenizer } from './mecab-tokenizer';
import { SpaceTokenizer } from './space-tokenizer';

describe('TokenizerService', () => {
  const service = new TokenizerService();

  beforeAll(async () => {
    await service.initialize();
  });

  describe('getTokenizer routing', () => {
    it('routes cantonese to JiebaTokenizer', () => {
      const tokenizer = service.getTokenizer('cantonese');
      expect(tokenizer).toBeInstanceOf(JiebaTokenizer);
    });

    it('routes japanese to MeCabTokenizer', () => {
      const tokenizer = service.getTokenizer('japanese');
      expect(tokenizer).toBeInstanceOf(MeCabTokenizer);
    });

    it('routes german to SpaceTokenizer', () => {
      const tokenizer = service.getTokenizer('german');
      expect(tokenizer).toBeInstanceOf(SpaceTokenizer);
    });

    it('routes italian to SpaceTokenizer', () => {
      const tokenizer = service.getTokenizer('italian');
      expect(tokenizer).toBeInstanceOf(SpaceTokenizer);
    });
  });

  describe('tokenize method', () => {
    it('tokenizes Cantonese text via JiebaTokenizer', () => {
      const tokens = service.tokenize('你好世界', 'cantonese');
      expect(tokens.length).toBeGreaterThan(0);
      // Jieba should segment the text into meaningful tokens
      const combined = tokens.map((t) => t.text).join('');
      expect(combined).toBe('你好世界');
    });

    it('tokenizes Japanese text via MeCabTokenizer', () => {
      const tokens = service.tokenize('東京は大きい', 'japanese');
      expect(tokens.length).toBeGreaterThan(0);
      // All token texts joined should reconstruct the original (without spaces)
      const combined = tokens.map((t) => t.text).join('');
      expect(combined).toBe('東京は大きい');
    });

    it('tokenizes German text via SpaceTokenizer', () => {
      const tokens = service.tokenize('Guten Morgen Deutschland', 'german');
      expect(tokens).toHaveLength(3);
      expect(tokens[0].text).toBe('Guten');
      expect(tokens[1].text).toBe('Morgen');
      expect(tokens[2].text).toBe('Deutschland');
    });

    it('tokenizes Italian text via SpaceTokenizer', () => {
      const tokens = service.tokenize('Buongiorno a tutti', 'italian');
      expect(tokens).toHaveLength(3);
      expect(tokens[0].text).toBe('Buongiorno');
      expect(tokens[1].text).toBe('a');
      expect(tokens[2].text).toBe('tutti');
    });

    it('returns empty array for empty text in cantonese', () => {
      expect(service.tokenize('', 'cantonese')).toEqual([]);
    });

    it('returns empty array for empty text in japanese', () => {
      expect(service.tokenize('', 'japanese')).toEqual([]);
    });

    it('returns empty array for empty text in german', () => {
      expect(service.tokenize('', 'german')).toEqual([]);
    });

    it('returns empty array for empty text in italian', () => {
      expect(service.tokenize('', 'italian')).toEqual([]);
    });

    it('returns empty array for whitespace-only text in all languages', () => {
      expect(service.tokenize('   ', 'cantonese')).toEqual([]);
      expect(service.tokenize('   ', 'japanese')).toEqual([]);
      expect(service.tokenize('   ', 'german')).toEqual([]);
      expect(service.tokenize('   ', 'italian')).toEqual([]);
    });
  });
});
