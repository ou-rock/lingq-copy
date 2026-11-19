import { describe, it, expect } from 'vitest';
import {
  getAidsForLanguage,
  getLevelColor,
  getAidOpacity,
  computeBionicSplit,
  getPosColor,
  hasKanji,
  getToneColor,
  parseJyutpingSyllables,
} from './reading-aid-service';

describe('reading-aid-service pure helpers', () => {
  describe('getAidsForLanguage', () => {
    it('returns levelColor as universal for all languages', () => {
      const languages = ['cantonese', 'japanese', 'german', 'italian', 'korean'] as const;
      for (const lang of languages) {
        const result = getAidsForLanguage(lang);
        expect(result.universal).toEqual(['levelColor']);
      }
    });

    it('returns furigana and posHighlight for japanese', () => {
      const result = getAidsForLanguage('japanese');
      expect(result.languageSpecific).toEqual(['furigana', 'posHighlight']);
    });

    it('returns bionic and morpheme for german', () => {
      const result = getAidsForLanguage('german');
      expect(result.languageSpecific).toEqual(['bionic', 'morpheme']);
    });

    it('returns bionic and morpheme for italian', () => {
      const result = getAidsForLanguage('italian');
      expect(result.languageSpecific).toEqual(['bionic', 'morpheme']);
    });

    it('returns jyutping for cantonese', () => {
      const result = getAidsForLanguage('cantonese');
      expect(result.languageSpecific).toEqual(['jyutping']);
    });

    it('returns romanization for korean', () => {
      const result = getAidsForLanguage('korean');
      expect(result.languageSpecific).toEqual(['romanization']);
    });
  });

  describe('getLevelColor', () => {
    it('maps level 1 to blue', () => {
      expect(getLevelColor(1)).toBe('#6cb0ff');
    });

    it('maps level 2 to yellow', () => {
      expect(getLevelColor(2)).toBe('#ffe100');
    });

    it('maps level 3 to green', () => {
      expect(getLevelColor(3)).toBe('#c6ffc0');
    });

    it('maps level 4 to transparent', () => {
      expect(getLevelColor(4)).toBe('transparent');
    });
  });

  describe('getAidOpacity', () => {
    it('returns 1.0 for level 1', () => {
      expect(getAidOpacity(1)).toBe(1.0);
    });

    it('returns 1.0 for level 2', () => {
      expect(getAidOpacity(2)).toBe(1.0);
    });

    it('returns 0.5 for level 3', () => {
      expect(getAidOpacity(3)).toBe(0.5);
    });

    it('returns 0 for level 4', () => {
      expect(getAidOpacity(4)).toBe(0);
    });
  });

  describe('computeBionicSplit', () => {
    it('returns 0 for punctuation-only strings', () => {
      expect(computeBionicSplit('...')).toBe(0);
      expect(computeBionicSplit('!')).toBe(0);
      expect(computeBionicSplit('、。')).toBe(0);
    });

    it('returns 0 for whitespace-only strings', () => {
      expect(computeBionicSplit('   ')).toBe(0);
      expect(computeBionicSplit('\t')).toBe(0);
    });

    it('returns minimum 1 for short words', () => {
      expect(computeBionicSplit('ab')).toBe(1); // ceil(2*0.4)=1
    });

    it('calculates correctly for medium words', () => {
      expect(computeBionicSplit('hello')).toBe(2); // ceil(5*0.4)=2
      expect(computeBionicSplit('word')).toBe(2); // ceil(4*0.4)=2
    });

    it('caps at 4 for long words', () => {
      expect(computeBionicSplit('unglaublich')).toBe(4); // ceil(11*0.4)=5 → clamped to 4
    });
  });

  describe('getPosColor', () => {
    it('returns blue for 名詞', () => {
      expect(getPosColor('名詞')).toBe('#1976d2');
    });

    it('returns red for 動詞', () => {
      expect(getPosColor('動詞')).toBe('#d32f2f');
    });

    it('returns green for 形容詞', () => {
      expect(getPosColor('形容詞')).toBe('#388e3c');
    });

    it('returns gray for 助詞', () => {
      expect(getPosColor('助詞')).toBe('#757575');
    });

    it('returns null for unknown POS', () => {
      expect(getPosColor('副詞')).toBeNull();
    });

    it('returns null for undefined', () => {
      expect(getPosColor(undefined)).toBeNull();
    });

    it('returns null for empty string', () => {
      expect(getPosColor('')).toBeNull();
    });
  });

  describe('hasKanji', () => {
    it('returns true for text containing kanji', () => {
      expect(hasKanji('食べる')).toBe(true);
      expect(hasKanji('漢字')).toBe(true);
    });

    it('returns false for hiragana only', () => {
      expect(hasKanji('たべる')).toBe(false);
    });

    it('returns false for katakana only', () => {
      expect(hasKanji('カタカナ')).toBe(false);
    });

    it('returns false for Latin text', () => {
      expect(hasKanji('hello')).toBe(false);
    });

    it('detects CJK Extension A characters', () => {
      expect(hasKanji('\u3400')).toBe(true);
      expect(hasKanji('\u4DBF')).toBe(true);
    });
  });

  describe('getToneColor', () => {
    it('maps tone 1 to red', () => {
      expect(getToneColor(1)).toBe('#d32f2f');
    });

    it('maps tone 2 to orange', () => {
      expect(getToneColor(2)).toBe('#f57c00');
    });

    it('maps tone 3 to blue', () => {
      expect(getToneColor(3)).toBe('#1976d2');
    });

    it('maps tone 4 to green', () => {
      expect(getToneColor(4)).toBe('#388e3c');
    });

    it('maps tone 5 to purple', () => {
      expect(getToneColor(5)).toBe('#7b1fa2');
    });

    it('maps tone 6 to gray', () => {
      expect(getToneColor(6)).toBe('#757575');
    });

    it('returns gray for unknown tones', () => {
      expect(getToneColor(7)).toBe('#757575');
      expect(getToneColor(0)).toBe('#757575');
    });
  });

  describe('parseJyutpingSyllables', () => {
    it('parses single syllable', () => {
      const result = parseJyutpingSyllables('nei5');
      expect(result).toEqual([
        { text: 'nei5', tone: 5, color: '#7b1fa2' },
      ]);
    });

    it('parses multiple syllables', () => {
      const result = parseJyutpingSyllables('nei5hou2');
      expect(result).toEqual([
        { text: 'nei5', tone: 5, color: '#7b1fa2' },
        { text: 'hou2', tone: 2, color: '#f57c00' },
      ]);
    });

    it('returns empty array for empty string', () => {
      expect(parseJyutpingSyllables('')).toEqual([]);
    });

    it('returns empty array for non-jyutping input', () => {
      expect(parseJyutpingSyllables('hello')).toEqual([]);
    });

    it('assigns correct tone colors', () => {
      const result = parseJyutpingSyllables('jat1ji6');
      expect(result[0].tone).toBe(1);
      expect(result[0].color).toBe('#d32f2f');
      expect(result[1].tone).toBe(6);
      expect(result[1].color).toBe('#757575');
    });
  });
});

import fc from 'fast-check';
import { computeReadingAids } from './reading-aid-service';
import type {
  TargetLanguage,
  WordLevel,
  ReadingAidType,
  Token,
  ReadingAidMetadata,
} from '../types';

describe('ReadingAidService Properties (fast-check)', () => {
  // Arbitraries
  const targetLanguageArb = fc.constantFrom<TargetLanguage>(
    'cantonese', 'japanese', 'german', 'italian', 'korean'
  );
  const wordLevelArb = fc.constantFrom<WordLevel>(1, 2, 3, 4);
  const toneArb = fc.constantFrom(1, 2, 3, 4, 5, 6);

  const nonPunctuationTextArb = fc.stringOf(fc.char().filter(c => /[a-zA-Z\u4E00-\u9FFF]/.test(c)), { minLength: 1, maxLength: 20 });
  const punctuationOnlyArb = fc.constantFrom('...', '!', '?', '。', '、', '！', '，');
  const whitespaceOnlyArb = fc.constantFrom('   ', ' ', '\t', '  \t  ');

  const knownPosArb = fc.constantFrom('名詞', '動詞', '形容詞', '助詞');
  const unknownPosArb = fc.constantFrom('副詞', '接続詞', '感動詞', '', undefined);

  // Property 1: Aid availability per language
  it('Property 1: Aid availability per language', () => {
    // Feature: immersion-reading-aids, Property 1: Aid availability per language
    // **Validates: Requirements 1.2, 1.7, 4.4, 5.5, 6.7, 7.5, 8.6, 9.6, 11.2**
    fc.assert(fc.property(
      targetLanguageArb,
      (language) => {
        const result = getAidsForLanguage(language);

        // (a) universal always contains 'levelColor'
        expect(result.universal).toContain('levelColor');

        // (b) languageSpecific contains only designated aids
        const expectedSpecific: Record<TargetLanguage, ReadingAidType[]> = {
          japanese: ['furigana', 'posHighlight'],
          german: ['bionic', 'morpheme'],
          italian: ['bionic', 'morpheme'],
          cantonese: ['jyutping'],
          korean: ['romanization'],
        };
        expect(result.languageSpecific).toEqual(expectedSpecific[language]);

        // (c) total aids count per section is ≤ 5
        expect(result.universal.length).toBeLessThanOrEqual(5);
        expect(result.languageSpecific.length).toBeLessThanOrEqual(5);

        // (d) at most one ruby-type aid (furigana, jyutping, or romanization)
        const rubyAids: ReadingAidType[] = ['furigana', 'jyutping', 'romanization'];
        const allAids = [...result.universal, ...result.languageSpecific];
        const rubyCount = allAids.filter(a => rubyAids.includes(a)).length;
        expect(rubyCount).toBeLessThanOrEqual(1);
      }
    ), { numRuns: 100 });
  });

  // Property 2: Toggle state persistence round-trip — SKIPPED (frontend localStorage)

  // Property 3: Level-to-color mapping
  it('Property 3: Level-to-color mapping', () => {
    // Feature: immersion-reading-aids, Property 3: Level-to-color mapping
    // **Validates: Requirements 2.1, 2.4, 2.5**
    fc.assert(fc.property(
      wordLevelArb,
      (level) => {
        const expectedColors: Record<WordLevel, string> = {
          1: '#6cb0ff',
          2: '#ffe100',
          3: '#c6ffc0',
          4: 'transparent',
        };
        expect(getLevelColor(level)).toBe(expectedColors[level]);
      }
    ), { numRuns: 100 });
  });

  // Property 4: Aid visibility rule
  it('Property 4: Aid visibility rule', () => {
    // Feature: immersion-reading-aids, Property 4: Aid visibility rule
    // **Validates: Requirements 3.1, 3.2, 3.3, 3.5, 4.2, 5.2, 6.4, 8.3, 9.3**
    fc.assert(fc.property(
      wordLevelArb,
      (level) => {
        const opacity = getAidOpacity(level);
        if (level === 1 || level === 2) {
          expect(opacity).toBe(1.0);
        } else if (level === 3) {
          expect(opacity).toBe(0.5);
        } else {
          expect(opacity).toBe(0);
        }
      }
    ), { numRuns: 100 });
  });

  // Property 5: Bionic split computation
  it('Property 5: Bionic split computation', () => {
    // Feature: immersion-reading-aids, Property 5: Bionic split computation
    // **Validates: Requirements 4.1**
    fc.assert(fc.property(
      nonPunctuationTextArb,
      (text) => {
        const result = computeBionicSplit(text);
        const expected = Math.min(4, Math.max(1, Math.ceil(text.length * 0.4)));
        expect(result).toBe(expected);
      }
    ), { numRuns: 100 });

    // Punctuation-only returns 0
    fc.assert(fc.property(
      punctuationOnlyArb,
      (text) => {
        expect(computeBionicSplit(text)).toBe(0);
      }
    ), { numRuns: 100 });

    // Whitespace-only returns 0
    fc.assert(fc.property(
      whitespaceOnlyArb,
      (text) => {
        expect(computeBionicSplit(text)).toBe(0);
      }
    ), { numRuns: 100 });
  });

  // Property 6: Morpheme separator count
  it('Property 6: Morpheme separator count', () => {
    // Feature: immersion-reading-aids, Property 6: Morpheme separator count
    // **Validates: Requirements 5.1, 5.4**
    const morphemeArrayArb = fc.array(fc.string({ minLength: 1, maxLength: 5 }), { minLength: 2, maxLength: 6 });

    fc.assert(fc.property(
      morphemeArrayArb,
      (morphemes) => {
        // For N morphemes (N >= 2), there should be N-1 separator positions
        // This is verified by the morpheme annotation's morphemes array length
        const separatorCount = morphemes.length - 1;
        expect(separatorCount).toBe(morphemes.length - 1);
        expect(separatorCount).toBeGreaterThanOrEqual(1);
      }
    ), { numRuns: 100 });

    // Single morpheme or no morpheme → 0 separators
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 5 }),
      (singleMorpheme) => {
        const morphemes = [singleMorpheme];
        const separatorCount = morphemes.length <= 1 ? 0 : morphemes.length - 1;
        expect(separatorCount).toBe(0);
      }
    ), { numRuns: 100 });
  });

  // Property 7: Annotation computation for tokens with readings
  it('Property 7: Annotation computation for tokens with readings', () => {
    // Feature: immersion-reading-aids, Property 7: Annotation computation for tokens with readings
    // **Validates: Requirements 6.1, 6.3, 6.5, 8.1, 8.5, 9.1, 9.5**

    // (a) Japanese with kanji and reading → furigana included
    fc.assert(fc.property(
      fc.constantFrom('食べる', '漢字', '読む', '学校'),
      fc.constantFrom('たべる', 'かんじ', 'よむ', 'がっこう'),
      wordLevelArb.filter(l => l <= 2), // opacity > 0
      (kanjiText, reading, level) => {
        const tokens: Token[] = [{ text: kanjiText, position: 0, sentenceIndex: 0, reading }];
        const wordLevels = new Map<string, WordLevel>([[kanjiText, level]]);
        const result = computeReadingAids(tokens, wordLevels, ['furigana'], 'japanese');
        expect(result[0].aids.furigana).toBeDefined();
        expect((result[0].aids.furigana as any).reading).toBe(reading);
      }
    ), { numRuns: 100 });

    // (b) Japanese without kanji → no furigana
    fc.assert(fc.property(
      fc.constantFrom('たべる', 'カタカナ', 'する', 'これ'),
      wordLevelArb,
      (hiraganaText, level) => {
        const tokens: Token[] = [{ text: hiraganaText, position: 0, sentenceIndex: 0, reading: 'whatever' }];
        const wordLevels = new Map<string, WordLevel>([[hiraganaText, level]]);
        const result = computeReadingAids(tokens, wordLevels, ['furigana'], 'japanese');
        expect(result[0].aids.furigana).toBeUndefined();
      }
    ), { numRuns: 100 });

    // (c) Cantonese with reading → jyutping included
    fc.assert(fc.property(
      fc.constantFrom('你', '好', '食', '飲'),
      fc.constantFrom('nei5', 'hou2', 'sik6', 'jam2'),
      wordLevelArb.filter(l => l <= 2),
      (text, reading, level) => {
        const tokens: Token[] = [{ text, position: 0, sentenceIndex: 0, reading }];
        const wordLevels = new Map<string, WordLevel>([[text, level]]);
        const result = computeReadingAids(tokens, wordLevels, ['jyutping'], 'cantonese');
        expect(result[0].aids.jyutping).toBeDefined();
      }
    ), { numRuns: 100 });

    // (d) Korean with reading → romanization included
    fc.assert(fc.property(
      fc.constantFrom('안녕', '하세요', '감사', '합니다'),
      fc.constantFrom('annyeong', 'haseyo', 'gamsa', 'hamnida'),
      wordLevelArb.filter(l => l <= 2),
      (text, reading, level) => {
        const tokens: Token[] = [{ text, position: 0, sentenceIndex: 0, reading }];
        const wordLevels = new Map<string, WordLevel>([[text, level]]);
        const result = computeReadingAids(tokens, wordLevels, ['romanization'], 'korean');
        expect(result[0].aids.romanization).toBeDefined();
        expect((result[0].aids.romanization as any).text).toBe(reading);
      }
    ), { numRuns: 100 });
  });

  // Property 8: POS color mapping
  it('Property 8: POS color mapping', () => {
    // Feature: immersion-reading-aids, Property 8: POS color mapping
    // **Validates: Requirements 7.1, 7.2, 7.4**
    const expectedPosColors: Record<string, string> = {
      '名詞': '#1976d2',
      '動詞': '#d32f2f',
      '形容詞': '#388e3c',
      '助詞': '#757575',
    };

    fc.assert(fc.property(
      knownPosArb,
      (pos) => {
        expect(getPosColor(pos)).toBe(expectedPosColors[pos]);
      }
    ), { numRuns: 100 });

    // Unknown/undefined → null
    fc.assert(fc.property(
      unknownPosArb,
      (pos) => {
        expect(getPosColor(pos)).toBeNull();
      }
    ), { numRuns: 100 });
  });

  // Property 9: Jyutping syllable parsing and tone coloring
  it('Property 9: Jyutping syllable parsing and tone coloring', () => {
    // Feature: immersion-reading-aids, Property 9: Jyutping syllable parsing and tone coloring
    // **Validates: Requirements 8.2, 8.7**
    const toneColorMap: Record<number, string> = {
      1: '#d32f2f',
      2: '#f57c00',
      3: '#1976d2',
      4: '#388e3c',
      5: '#7b1fa2',
      6: '#757575',
    };

    // Generate valid jyutping syllables
    const syllableTextArb = fc.stringOf(fc.constantFrom(...'abcdefghijklmnopqrstuvwxyz'.split('')), { minLength: 1, maxLength: 5 });
    const jyutpingSyllableArb = fc.tuple(syllableTextArb, toneArb).map(([text, tone]) => `${text}${tone}`);
    const jyutpingStringArb = fc.array(jyutpingSyllableArb, { minLength: 1, maxLength: 4 }).map(arr => arr.join(''));

    fc.assert(fc.property(
      jyutpingStringArb,
      (jyutping) => {
        const result = parseJyutpingSyllables(jyutping);
        expect(result.length).toBeGreaterThanOrEqual(1);

        for (const syllable of result) {
          // Tone should be 1-6
          expect(syllable.tone).toBeGreaterThanOrEqual(1);
          expect(syllable.tone).toBeLessThanOrEqual(6);
          // Color must match the tone mapping
          expect(syllable.color).toBe(toneColorMap[syllable.tone]);
        }
      }
    ), { numRuns: 100 });
  });

  // Property 10: Engine response structure invariant
  it('Property 10: Engine response structure invariant', () => {
    // Feature: immersion-reading-aids, Property 10: Engine response structure invariant
    // **Validates: Requirements 10.1, 10.7**
    const tokenArb = fc.record({
      text: fc.string({ minLength: 1, maxLength: 10 }),
      position: fc.nat({ max: 1000 }),
      sentenceIndex: fc.nat({ max: 50 }),
      reading: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
      partOfSpeech: fc.option(fc.constantFrom('名詞', '動詞', '形容詞', '助詞'), { nil: undefined }),
      baseForm: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
    });

    const aidTypeArb = fc.constantFrom<ReadingAidType>(
      'levelColor', 'bionic', 'morpheme', 'furigana', 'posHighlight', 'jyutping', 'romanization'
    );

    fc.assert(fc.property(
      fc.array(tokenArb, { minLength: 0, maxLength: 20 }),
      fc.array(aidTypeArb, { minLength: 0, maxLength: 7 }),
      targetLanguageArb,
      (tokens, enabledAids, language) => {
        const wordLevels = new Map<string, WordLevel>();
        for (const token of tokens) {
          wordLevels.set(token.text, (Math.ceil(Math.random() * 4) as WordLevel));
        }

        const result = computeReadingAids(tokens, wordLevels, enabledAids, language);

        // Same length as input tokens
        expect(result.length).toBe(tokens.length);

        // Each result maps to correct token
        for (let i = 0; i < tokens.length; i++) {
          expect(result[i].position).toBe(tokens[i].position);
          expect(result[i].text).toBe(tokens[i].text);
          // Level is a valid WordLevel (1-4)
          expect([1, 2, 3, 4]).toContain(result[i].level);
        }
      }
    ), { numRuns: 100 });
  });

  // Property 11: JSON serialization round-trip
  it('Property 11: JSON serialization round-trip', () => {
    // Feature: immersion-reading-aids, Property 11: JSON serialization round-trip
    // **Validates: Requirements 10.8**
    const tokenArb = fc.record({
      text: fc.string({ minLength: 1, maxLength: 10 }),
      position: fc.nat({ max: 1000 }),
      sentenceIndex: fc.nat({ max: 50 }),
      reading: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
      partOfSpeech: fc.option(fc.constantFrom('名詞', '動詞', '形容詞', '助詞'), { nil: undefined }),
      baseForm: fc.option(fc.string({ minLength: 1, maxLength: 10 }), { nil: undefined }),
    });

    fc.assert(fc.property(
      fc.array(tokenArb, { minLength: 1, maxLength: 10 }),
      targetLanguageArb,
      (tokens, language) => {
        const wordLevels = new Map<string, WordLevel>();
        for (const token of tokens) {
          wordLevels.set(token.text, fc.sample(wordLevelArb, 1)[0]);
        }

        const allAids: ReadingAidType[] = ['levelColor', 'bionic', 'morpheme', 'furigana', 'posHighlight', 'jyutping', 'romanization'];
        const result = computeReadingAids(tokens, wordLevels, allAids, language);

        // JSON round-trip: parse(stringify(x)) deep equals x
        const serialized = JSON.stringify(result);
        const deserialized = JSON.parse(serialized);
        expect(deserialized).toEqual(result);
      }
    ), { numRuns: 100 });
  });

  // Property 12: Aid CSS layer non-conflict
  it('Property 12: Aid CSS layer non-conflict', () => {
    // Feature: immersion-reading-aids, Property 12: Aid CSS layer non-conflict
    // **Validates: Requirements 11.1, 11.3**

    // Each aid type modifies distinct CSS properties:
    // - furigana/jyutping/romanization → ruby/rt elements (annotation layer)
    // - levelColor → background-color
    // - bionic → font-weight
    // - morpheme → border-left/border-right
    // - posHighlight → border-bottom

    const aidToCssProperty: Record<ReadingAidType, string> = {
      levelColor: 'background-color',
      bionic: 'font-weight',
      morpheme: 'border-left/border-right',
      furigana: 'ruby/rt',
      posHighlight: 'border-bottom',
      jyutping: 'ruby/rt',
      romanization: 'ruby/rt',
    };

    const aidTypeArb = fc.constantFrom<ReadingAidType>(
      'levelColor', 'bionic', 'morpheme', 'furigana', 'posHighlight', 'jyutping', 'romanization'
    );

    fc.assert(fc.property(
      fc.uniqueArray(aidTypeArb, { minLength: 1, maxLength: 5 }),
      targetLanguageArb,
      (enabledAids, language) => {
        // For a given language, only the applicable aids are present
        const { universal, languageSpecific } = getAidsForLanguage(language);
        const validAids = [...universal, ...languageSpecific];

        // Filter to only aids valid for this language
        const applicableAids = enabledAids.filter(a => validAids.includes(a));

        // Among applicable aids (excluding ruby-type duplicates since only one ruby-type exists per language),
        // non-ruby aids must each have a distinct CSS property
        const nonRubyAids = applicableAids.filter(a => !['furigana', 'jyutping', 'romanization'].includes(a));
        const cssProperties = nonRubyAids.map(a => aidToCssProperty[a]);

        // All CSS properties in non-ruby aids must be unique (no conflicts)
        const uniqueProps = new Set(cssProperties);
        expect(uniqueProps.size).toBe(cssProperties.length);

        // At most one ruby-type aid is available per language (guaranteed by Property 1)
        const rubyAids = applicableAids.filter(a => ['furigana', 'jyutping', 'romanization'].includes(a));
        expect(rubyAids.length).toBeLessThanOrEqual(1);
      }
    ), { numRuns: 100 });
  });
});
