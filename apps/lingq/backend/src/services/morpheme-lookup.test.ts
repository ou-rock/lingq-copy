import { describe, expect, it } from 'vitest';
import { getMorphemeLookup } from './morpheme-lookup';
import { findMorphemes } from './reading-aid-service';

const lookup = getMorphemeLookup();

describe('findMorphemes', () => {
  it('finds an exact match', () => {
    expect(findMorphemes('Wissenschaftler', lookup)).toEqual(['Wissen', 'schaft', 'ler']);
  });

  it('matches regardless of case', () => {
    // Sentence-initial or lowercased occurrences must still resolve
    expect(findMorphemes('wissenschaftler', lookup)).toEqual(['wissen', 'schaft', 'ler']);
  });

  it('preserves the token original letters when case differs', () => {
    const result = findMorphemes('WISSENSCHAFTLER', lookup);
    expect(result).not.toBeNull();
    // Segments must reconstruct the token exactly, not the dictionary casing
    expect(result!.join('')).toBe('WISSENSCHAFTLER');
  });

  it('segments always reconstruct the input text', () => {
    for (const word of ['Wissenschaftler', 'rivoluzionaria', 'Freundschaft']) {
      const result = findMorphemes(word, lookup);
      expect(result).not.toBeNull();
      expect(result!.join('')).toBe(word);
    }
  });

  it('returns null for an unknown word', () => {
    expect(findMorphemes('xyzzyplugh', lookup)).toBeNull();
  });

  it('returns null when no lookup table is supplied', () => {
    expect(findMorphemes('Wissenschaftler', undefined)).toBeNull();
  });

  it('returns null for empty input', () => {
    expect(findMorphemes('', lookup)).toBeNull();
  });
});

describe('morpheme table integrity', () => {
  it('every entry has segments that sum to the word length', () => {
    // findMorphemes discards a decomposition whose segment lengths do not add up
    // to the token, so a miscounted entry would silently never annotate.
    const mismatched: string[] = [];
    for (const [word, morphemes] of lookup) {
      if (morphemes.join('').length !== word.length) {
        mismatched.push(`${word} -> ${morphemes.join('+')}`);
      }
    }
    expect(mismatched).toEqual([]);
  });

  it('every entry has at least two morphemes', () => {
    // Single-morpheme entries are dead weight: the aid requires 2 or more.
    const tooFew = [...lookup.entries()]
      .filter(([, morphemes]) => morphemes.length < 2)
      .map(([word]) => word);
    expect(tooFew).toEqual([]);
  });

  it('resolves every entry through findMorphemes', () => {
    const unresolved = [...lookup.keys()].filter((w) => findMorphemes(w, lookup) === null);
    expect(unresolved).toEqual([]);
  });
});
