import { describe, it, expect } from 'vitest';
import { romanizeHangul } from './korean-romanizer';

describe('korean-romanizer', () => {
  describe('romanizeHangul', () => {
    it('returns romanization for simple syllables', () => {
      // 한 = ㅎ(h) + ㅏ(a) + ㄴ(n) = 'han'
      // 글 = ㄱ(g) + ㅡ(eu) + ㄹ(l) = 'geul'
      expect(romanizeHangul('한글')).toBe('hangeul');
    });

    it('romanizes 안녕 correctly', () => {
      // 안 = ㅇ('') + ㅏ(a) + ㄴ(n) = 'an'
      // 녕 = ㄴ(n) + ㅕ(yeo) + ㅇ(ng) = 'nyeong'
      expect(romanizeHangul('안녕')).toBe('annyeong');
    });

    it('romanizes 하세요 correctly', () => {
      // 하 = ㅎ(h) + ㅏ(a) + '' = 'ha'
      // 세 = ㅅ(s) + ㅔ(e) + '' = 'se'
      // 요 = ㅇ('') + ㅛ(yo) + '' = 'yo'
      expect(romanizeHangul('하세요')).toBe('haseyo');
    });

    it('romanizes 감사 correctly', () => {
      // 감 = ㄱ(g) + ㅏ(a) + ㅁ(m) = 'gam'
      // 사 = ㅅ(s) + ㅏ(a) + '' = 'sa'
      expect(romanizeHangul('감사')).toBe('gamsa');
    });

    it('romanizes 합니다 correctly', () => {
      // 합 = ㅎ(h) + ㅏ(a) + ㅂ(p) = 'hap'
      // 니 = ㄴ(n) + ㅣ(i) + '' = 'ni'
      // 다 = ㄷ(d) + ㅏ(a) + '' = 'da'
      expect(romanizeHangul('합니다')).toBe('hapnida');
    });

    it('returns null for non-Hangul text', () => {
      expect(romanizeHangul('hello')).toBeNull();
      expect(romanizeHangul('123')).toBeNull();
      expect(romanizeHangul('!@#')).toBeNull();
    });

    it('returns null for empty string', () => {
      expect(romanizeHangul('')).toBeNull();
    });

    it('handles mixed text (Hangul + non-Hangul)', () => {
      // 안녕hello = 'annyeong' + 'hello'
      expect(romanizeHangul('안녕hello')).toBe('annyeonghello');
    });

    it('handles single syllable', () => {
      // 가 = ㄱ(g) + ㅏ(a) + '' = 'ga'
      expect(romanizeHangul('가')).toBe('ga');
    });

    it('handles syllable with no trailing consonant', () => {
      // 나 = ㄴ(n) + ㅏ(a) + '' = 'na'
      expect(romanizeHangul('나')).toBe('na');
    });

    it('handles syllable with silent leading ㅇ', () => {
      // 아 = ㅇ('') + ㅏ(a) + '' = 'a'
      expect(romanizeHangul('아')).toBe('a');
    });
  });
});
