/**
 * Unit tests for JiebaTokenizer (Cantonese/Chinese word segmentation)
 * Validates: Requirements 8.3
 */

import { describe, it, expect } from 'vitest';
import { JiebaTokenizer } from './jieba-tokenizer';

describe('JiebaTokenizer', () => {
  const tokenizer = new JiebaTokenizer();

  describe('Basic Chinese text segmentation', () => {
    it('should segment a simple Chinese sentence into words', () => {
      const tokens = tokenizer.tokenize('我喜欢学习粤语');
      expect(tokens.length).toBeGreaterThan(0);
      // All token texts joined should reconstruct the original (without whitespace)
      const reconstructed = tokens.map((t) => t.text).join('');
      expect(reconstructed).toBe('我喜欢学习粤语');
    });

    it('should segment multi-word Chinese text correctly', () => {
      const tokens = tokenizer.tokenize('今天天气很好');
      expect(tokens.length).toBeGreaterThan(1);
      const reconstructed = tokens.map((t) => t.text).join('');
      expect(reconstructed).toBe('今天天气很好');
    });

    it('should keep punctuation as tokens', () => {
      const tokens = tokenizer.tokenize('你好，世界！');
      const texts = tokens.map((t) => t.text);
      // The punctuation should appear in the token list
      expect(texts.join('')).toBe('你好，世界！');
      // Comma and exclamation mark should be present
      expect(texts.some((t) => t.includes('，') || t.includes('！'))).toBe(true);
    });
  });

  describe('Sentence boundary detection', () => {
    it('should detect sentence boundary with 。', () => {
      const tokens = tokenizer.tokenize('第一句话。第二句话');
      // Tokens after 。 should have a higher sentenceIndex
      const periodToken = tokens.find((t) => t.text.includes('。'));
      expect(periodToken).toBeDefined();

      const tokensAfterPeriod = tokens.filter(
        (t) => t.position > periodToken!.position
      );
      expect(tokensAfterPeriod.length).toBeGreaterThan(0);
      expect(tokensAfterPeriod[0].sentenceIndex).toBeGreaterThan(
        periodToken!.sentenceIndex
      );
    });

    it('should detect sentence boundary with ？', () => {
      const tokens = tokenizer.tokenize('你好吗？我很好');
      const questionToken = tokens.find((t) => t.text.includes('？'));
      expect(questionToken).toBeDefined();

      const tokensAfter = tokens.filter(
        (t) => t.position > questionToken!.position
      );
      expect(tokensAfter.length).toBeGreaterThan(0);
      expect(tokensAfter[0].sentenceIndex).toBeGreaterThan(
        questionToken!.sentenceIndex
      );
    });

    it('should detect sentence boundary with ！', () => {
      const tokens = tokenizer.tokenize('太好了！继续努力');
      const exclamToken = tokens.find((t) => t.text.includes('！'));
      expect(exclamToken).toBeDefined();

      const tokensAfter = tokens.filter(
        (t) => t.position > exclamToken!.position
      );
      expect(tokensAfter.length).toBeGreaterThan(0);
      expect(tokensAfter[0].sentenceIndex).toBeGreaterThan(
        exclamToken!.sentenceIndex
      );
    });

    it('should detect sentence boundary with newline', () => {
      const tokens = tokenizer.tokenize('第一行\n第二行');
      // Tokens on the second line should have sentenceIndex > 0
      const secondLineTokens = tokens.filter((t) => t.sentenceIndex > 0);
      expect(secondLineTokens.length).toBeGreaterThan(0);
    });

    it('should track multiple sentence boundaries', () => {
      const tokens = tokenizer.tokenize('句一。句二？句三！句四');
      const sentenceIndices = new Set(tokens.map((t) => t.sentenceIndex));
      // Should have at least 4 different sentence indices (0, 1, 2, 3)
      expect(sentenceIndices.size).toBeGreaterThanOrEqual(4);
    });
  });

  describe('Position tracking', () => {
    it('should assign sequential positions starting from 0', () => {
      const tokens = tokenizer.tokenize('我爱中国');
      expect(tokens[0].position).toBe(0);
      for (let i = 1; i < tokens.length; i++) {
        expect(tokens[i].position).toBe(tokens[i - 1].position + 1);
      }
    });

    it('should maintain sequential positions even across sentences', () => {
      const tokens = tokenizer.tokenize('你好。世界');
      for (let i = 0; i < tokens.length; i++) {
        expect(tokens[i].position).toBe(i);
      }
    });
  });

  describe('Mixed Chinese/English text', () => {
    it('should handle mixed Chinese and English text', () => {
      const tokens = tokenizer.tokenize('我喜欢Python语言');
      expect(tokens.length).toBeGreaterThan(0);
      const texts = tokens.map((t) => t.text);
      // Should contain both Chinese and English parts
      expect(texts.join('')).toBe('我喜欢Python语言');
    });

    it('should handle text with numbers', () => {
      const tokens = tokenizer.tokenize('2024年很好');
      expect(tokens.length).toBeGreaterThan(0);
      const reconstructed = tokens.map((t) => t.text).join('');
      expect(reconstructed).toBe('2024年很好');
    });
  });

  describe('Empty input', () => {
    it('should return empty array for empty string', () => {
      expect(tokenizer.tokenize('')).toEqual([]);
    });

    it('should return empty array for whitespace-only string', () => {
      expect(tokenizer.tokenize('   ')).toEqual([]);
    });

    it('should return empty array for newline-only string', () => {
      expect(tokenizer.tokenize('\n\n')).toEqual([]);
    });
  });

  describe('Whitespace filtering', () => {
    it('should filter out pure whitespace tokens', () => {
      const tokens = tokenizer.tokenize('你好 世界');
      // No token should be pure whitespace
      for (const token of tokens) {
        expect(token.text.trim().length).toBeGreaterThan(0);
      }
    });

    it('should keep all non-whitespace content', () => {
      const text = '你好 世界';
      const tokens = tokenizer.tokenize(text);
      const reconstructed = tokens.map((t) => t.text).join('');
      // Should contain all non-whitespace characters from the original
      expect(reconstructed).toBe('你好世界');
    });
  });
});
