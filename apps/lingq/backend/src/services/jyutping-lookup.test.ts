import { describe, expect, it } from 'vitest';
import { lookupJyutping, getJyutpingCharCount } from './jyutping-lookup';
import { parseJyutpingSyllables } from './reading-aid-service';

describe('lookupJyutping', () => {
  it('returns a reading for a single known character', () => {
    expect(lookupJyutping('我')).toBe('ngo5');
  });

  it('concatenates readings for a multi-character word', () => {
    expect(lookupJyutping('科學')).toBe('fo1hok6');
  });

  it('returns null when any character is unknown', () => {
    // Second character is deliberately outside the curated table
    expect(lookupJyutping('我鑫')).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(lookupJyutping('')).toBeNull();
  });

  it('returns null for punctuation', () => {
    expect(lookupJyutping('。')).toBeNull();
  });

  it('has a non-trivial table', () => {
    expect(getJyutpingCharCount()).toBeGreaterThan(100);
  });
});

describe('lookupJyutping integrates with syllable parsing', () => {
  it('produces output that parses back into one syllable per character', () => {
    const word = '科學家';
    const reading = lookupJyutping(word);
    expect(reading).not.toBeNull();

    const syllables = parseJyutpingSyllables(reading!);
    expect(syllables).toHaveLength(word.length);
    // Every syllable carries a valid tone (1-6) and a colour
    for (const syl of syllables) {
      expect(syl.tone).toBeGreaterThanOrEqual(1);
      expect(syl.tone).toBeLessThanOrEqual(6);
      expect(syl.color).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('simplified script normalisation', () => {
  it('resolves simplified characters to the same reading as traditional', () => {
    // Cantonese material appears in both scripts; the table is keyed on
    // traditional forms, so simplified input must normalise first.
    expect(lookupJyutping('饭')).toBe(lookupJyutping('飯'));
    expect(lookupJyutping('铁')).toBe(lookupJyutping('鐵'));
    expect(lookupJyutping('厅')).toBe(lookupJyutping('廳'));
  });

  it('resolves simplified multi-character words', () => {
    expect(lookupJyutping('地铁')).toBe('dei6tit3');
    expect(lookupJyutping('听日')).toBe('ting1jat6');
  });

  it('resolves common simplified conversational vocabulary', () => {
    // These all appeared in real lesson material and previously returned null
    for (const word of ['今日', '天气', '旺角', '茶餐厅', '菠萝油', '奶茶']) {
      expect(lookupJyutping(word), `expected a reading for ${word}`).not.toBeNull();
    }
  });
});

describe('jyutping table integrity', () => {
  it('exposes a non-trivial character table', () => {
    expect(getJyutpingCharCount()).toBeGreaterThan(100);
  });

  it('produces readings that parse into syllables', () => {
    // A reading that cannot be split into toned syllables would render blank
    const reading = lookupJyutping('地铁');
    expect(reading).not.toBeNull();
    expect(parseJyutpingSyllables(reading!)).toHaveLength(2);
  });
});
