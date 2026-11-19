/**
 * Unit tests for SpaceTokenizer
 * Validates: Requirements 8.4, 8.5
 */

import { describe, it, expect } from 'vitest';
import { SpaceTokenizer } from './space-tokenizer';

describe('SpaceTokenizer', () => {
  const tokenizer = new SpaceTokenizer();

  describe('basic whitespace splitting', () => {
    it('should split text by single spaces', () => {
      const tokens = tokenizer.tokenize('hello world');
      expect(tokens).toHaveLength(2);
      expect(tokens[0].text).toBe('hello');
      expect(tokens[1].text).toBe('world');
    });

    it('should split text by multiple spaces', () => {
      const tokens = tokenizer.tokenize('hello   world');
      expect(tokens).toHaveLength(2);
      expect(tokens[0].text).toBe('hello');
      expect(tokens[1].text).toBe('world');
    });

    it('should split text by tabs and newlines', () => {
      const tokens = tokenizer.tokenize('hello\tworld\nfoo');
      expect(tokens).toHaveLength(3);
      expect(tokens[0].text).toBe('hello');
      expect(tokens[1].text).toBe('world');
      expect(tokens[2].text).toBe('foo');
    });

    it('should handle leading and trailing whitespace', () => {
      const tokens = tokenizer.tokenize('  hello world  ');
      expect(tokens).toHaveLength(2);
      expect(tokens[0].text).toBe('hello');
      expect(tokens[1].text).toBe('world');
    });
  });

  describe('punctuation separation', () => {
    it('should separate trailing comma from word', () => {
      const tokens = tokenizer.tokenize('Hallo, Welt');
      expect(tokens).toHaveLength(3);
      expect(tokens[0].text).toBe('Hallo');
      expect(tokens[1].text).toBe(',');
      expect(tokens[2].text).toBe('Welt');
    });

    it('should separate trailing period from word', () => {
      const tokens = tokenizer.tokenize('Hallo Welt.');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['Hallo', 'Welt', '.']);
    });

    it('should separate trailing question mark from word', () => {
      const tokens = tokenizer.tokenize('Wie geht?');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['Wie', 'geht', '?']);
    });

    it('should separate trailing exclamation mark from word', () => {
      const tokens = tokenizer.tokenize('Toll!');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['Toll', '!']);
    });

    it('should separate leading punctuation from word', () => {
      const tokens = tokenizer.tokenize('「学校」');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['「', '学校', '」']);
    });

    it('should separate both leading and trailing punctuation', () => {
      const tokens = tokenizer.tokenize('(hello)');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['(', 'hello', ')']);
    });

    it('should handle multiple trailing punctuation chars', () => {
      const tokens = tokenizer.tokenize('What?!');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['What', '?', '!']);
    });

    it('should handle CJK punctuation attached to words', () => {
      const tokens = tokenizer.tokenize('学习：');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['学习', '：']);
    });

    it('should handle CJK quotes around text', () => {
      const tokens = tokenizer.tokenize('『Hello』');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['『', 'Hello', '』']);
    });

    it('should handle all-punctuation chunks as individual tokens', () => {
      const tokens = tokenizer.tokenize('…');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['…']);
    });

    it('should handle em-dash as separate token', () => {
      const tokens = tokenizer.tokenize('word—word');
      // An em-dash joins clauses rather than letters, so it is split out even when
      // it sits between two word characters. Only apostrophes stay word-internal.
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['word', '—', 'word']);
    });

    it('should separate Italian punctuation correctly', () => {
      const tokens = tokenizer.tokenize("L'amore è bello.");
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(["L'amore", 'è', 'bello', '.']);
    });

    it('should not split apostrophes that are inside a word', () => {
      const tokens = tokenizer.tokenize("L'amore");
      const texts = tokens.map((t) => t.text);
      // apostrophe in middle is not leading/trailing punctuation
      expect(texts).toEqual(["L'amore"]);
    });
  });

  describe('position tracking', () => {
    it('should assign sequential 0-based positions', () => {
      const tokens = tokenizer.tokenize('one two three four');
      expect(tokens[0].position).toBe(0);
      expect(tokens[1].position).toBe(1);
      expect(tokens[2].position).toBe(2);
      expect(tokens[3].position).toBe(3);
    });

    it('should assign position 0 to single word', () => {
      const tokens = tokenizer.tokenize('hello');
      expect(tokens[0].position).toBe(0);
    });

    it('should assign sequential positions across separated punctuation', () => {
      const tokens = tokenizer.tokenize('Hallo, Welt.');
      // "Hallo" → pos 0, "," → pos 1, "Welt" → pos 2, "." → pos 3
      expect(tokens[0].position).toBe(0);
      expect(tokens[1].position).toBe(1);
      expect(tokens[2].position).toBe(2);
      expect(tokens[3].position).toBe(3);
    });
  });

  describe('sentence index tracking', () => {
    it('should start with sentenceIndex 0', () => {
      const tokens = tokenizer.tokenize('hello world');
      expect(tokens[0].sentenceIndex).toBe(0);
      expect(tokens[1].sentenceIndex).toBe(0);
    });

    it('should increment sentenceIndex after period', () => {
      const tokens = tokenizer.tokenize('Hello world. Next sentence.');
      // "Hello" → sentence 0, "world" → 0, "." → 0 (chunk "world." ends sentence)
      // "Next" → sentence 1, "sentence" → 1, "." → 1 (chunk "sentence." ends sentence)
      expect(tokens[0].sentenceIndex).toBe(0); // "Hello"
      expect(tokens[1].sentenceIndex).toBe(0); // "world"
      expect(tokens[2].sentenceIndex).toBe(0); // "."
      expect(tokens[3].sentenceIndex).toBe(1); // "Next"
      expect(tokens[4].sentenceIndex).toBe(1); // "sentence"
      expect(tokens[5].sentenceIndex).toBe(1); // "."
    });

    it('should increment sentenceIndex after question mark', () => {
      const tokens = tokenizer.tokenize('How are you? I am fine.');
      expect(tokens[0].sentenceIndex).toBe(0); // "How"
      expect(tokens[1].sentenceIndex).toBe(0); // "are"
      expect(tokens[2].sentenceIndex).toBe(0); // "you"
      expect(tokens[3].sentenceIndex).toBe(0); // "?"
      expect(tokens[4].sentenceIndex).toBe(1); // "I"
      expect(tokens[5].sentenceIndex).toBe(1); // "am"
      expect(tokens[6].sentenceIndex).toBe(1); // "fine"
      expect(tokens[7].sentenceIndex).toBe(1); // "."
    });

    it('should increment sentenceIndex after exclamation mark', () => {
      const tokens = tokenizer.tokenize('Wow! That is great.');
      expect(tokens[0].sentenceIndex).toBe(0); // "Wow"
      expect(tokens[1].sentenceIndex).toBe(0); // "!"
      expect(tokens[2].sentenceIndex).toBe(1); // "That"
      expect(tokens[3].sentenceIndex).toBe(1); // "is"
      expect(tokens[4].sentenceIndex).toBe(1); // "great"
      expect(tokens[5].sentenceIndex).toBe(1); // "."
    });
  });

  describe('multiple sentences', () => {
    it('should correctly track multiple sentences', () => {
      const tokens = tokenizer.tokenize('First. Second. Third.');
      // "First" → 0, "." → 0, "Second" → 1, "." → 1, "Third" → 2, "." → 2
      expect(tokens[0].sentenceIndex).toBe(0); // "First"
      expect(tokens[1].sentenceIndex).toBe(0); // "."
      expect(tokens[2].sentenceIndex).toBe(1); // "Second"
      expect(tokens[3].sentenceIndex).toBe(1); // "."
      expect(tokens[4].sentenceIndex).toBe(2); // "Third"
      expect(tokens[5].sentenceIndex).toBe(2); // "."
    });

    it('should handle mixed punctuation across sentences', () => {
      const tokens = tokenizer.tokenize('Really? Yes! Okay.');
      expect(tokens[0].sentenceIndex).toBe(0); // "Really"
      expect(tokens[1].sentenceIndex).toBe(0); // "?"
      expect(tokens[2].sentenceIndex).toBe(1); // "Yes"
      expect(tokens[3].sentenceIndex).toBe(1); // "!"
      expect(tokens[4].sentenceIndex).toBe(2); // "Okay"
      expect(tokens[5].sentenceIndex).toBe(2); // "."
    });
  });

  describe('German text with umlauts', () => {
    it('should correctly tokenize German text with umlauts', () => {
      const tokens = tokenizer.tokenize('Über die Brücke gehen.');
      expect(tokens).toHaveLength(5);
      expect(tokens[0].text).toBe('Über');
      expect(tokens[1].text).toBe('die');
      expect(tokens[2].text).toBe('Brücke');
      expect(tokens[3].text).toBe('gehen');
      expect(tokens[4].text).toBe('.');
    });

    it('should handle German compound words', () => {
      const tokens = tokenizer.tokenize('Donaudampfschifffahrtsgesellschaft ist ein langes Wort.');
      expect(tokens[0].text).toBe('Donaudampfschifffahrtsgesellschaft');
      expect(tokens[0].position).toBe(0);
      expect(tokens[0].sentenceIndex).toBe(0);
    });

    it('should handle ß and other special German characters', () => {
      const tokens = tokenizer.tokenize('Die Straße ist groß.');
      expect(tokens).toHaveLength(5);
      expect(tokens[0].text).toBe('Die');
      expect(tokens[1].text).toBe('Straße');
      expect(tokens[2].text).toBe('ist');
      expect(tokens[3].text).toBe('groß');
      expect(tokens[4].text).toBe('.');
    });
  });

  describe('Italian text with accented characters', () => {
    it('should correctly tokenize Italian text with accents', () => {
      const tokens = tokenizer.tokenize('Perché non è possibile?');
      expect(tokens).toHaveLength(5);
      expect(tokens[0].text).toBe('Perché');
      expect(tokens[1].text).toBe('non');
      expect(tokens[2].text).toBe('è');
      expect(tokens[3].text).toBe('possibile');
      expect(tokens[4].text).toBe('?');
    });

    it('should handle Italian grave and acute accents', () => {
      const tokens = tokenizer.tokenize('La città è molto più bella.');
      expect(tokens).toHaveLength(7);
      expect(tokens[0].text).toBe('La');
      expect(tokens[1].text).toBe('città');
      expect(tokens[2].text).toBe('è');
      expect(tokens[3].text).toBe('molto');
      expect(tokens[4].text).toBe('più');
      expect(tokens[5].text).toBe('bella');
      expect(tokens[6].text).toBe('.');
    });

    it('should handle Italian contractions with apostrophe', () => {
      const tokens = tokenizer.tokenize("L'amore è bello.");
      expect(tokens[0].text).toBe("L'amore");
      expect(tokens[0].position).toBe(0);
    });
  });

  describe('CJK punctuation handling', () => {
    it('should separate Chinese colon from word', () => {
      const tokens = tokenizer.tokenize('学习：复习');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['学习', '：', '复习']);
    });

    it('should separate Chinese comma from word', () => {
      const tokens = tokenizer.tokenize('你好，世界');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['你好', '，', '世界']);
    });

    it('should handle CJK brackets', () => {
      const tokens = tokenizer.tokenize('【重要】');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['【', '重要', '】']);
    });

    it('should handle CJK angle brackets', () => {
      const tokens = tokenizer.tokenize('《标题》');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['《', '标题', '》']);
    });

    it('should handle ellipsis as separate token', () => {
      const tokens = tokenizer.tokenize('等一下…');
      const texts = tokens.map((t) => t.text);
      expect(texts).toEqual(['等一下', '…']);
    });

    it('should detect CJK sentence endings', () => {
      const tokens = tokenizer.tokenize('你好。世界');
      expect(tokens[0].sentenceIndex).toBe(0); // "你好"
      expect(tokens[1].sentenceIndex).toBe(0); // "。"
      expect(tokens[2].sentenceIndex).toBe(1); // "世界"
    });
  });

  describe('empty input', () => {
    it('should return empty array for empty string', () => {
      const tokens = tokenizer.tokenize('');
      expect(tokens).toEqual([]);
    });

    it('should return empty array for whitespace-only string', () => {
      const tokens = tokenizer.tokenize('   \t\n  ');
      expect(tokens).toEqual([]);
    });
  });

  describe('single word input', () => {
    it('should return single token for one word', () => {
      const tokens = tokenizer.tokenize('hello');
      expect(tokens).toHaveLength(1);
      expect(tokens[0]).toEqual({
        text: 'hello',
        position: 0,
        sentenceIndex: 0,
      });
    });

    it('should separate punctuation from single word', () => {
      const tokens = tokenizer.tokenize('hello.');
      expect(tokens).toHaveLength(2);
      expect(tokens[0]).toEqual({
        text: 'hello',
        position: 0,
        sentenceIndex: 0,
      });
      expect(tokens[1]).toEqual({
        text: '.',
        position: 1,
        sentenceIndex: 0,
      });
    });
  });
});
