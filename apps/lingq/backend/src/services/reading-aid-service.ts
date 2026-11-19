/**
 * Reading Aid Service — Pure helper functions for computing reading aid metadata.
 * These functions are stateless and side-effect-free, making them easy to test and cache.
 */

import type {
  TargetLanguage,
  WordLevel,
  ReadingAidType,
  Token,
  ReadingAidMetadata,
  AidAnnotation,
} from '../types';
import { romanizeHangul } from './korean-romanizer';

/**
 * Returns the available reading aids for a given language, split into universal and language-specific.
 */
export function getAidsForLanguage(language: TargetLanguage): {
  universal: ReadingAidType[];
  languageSpecific: ReadingAidType[];
} {
  const universal: ReadingAidType[] = ['levelColor'];

  const languageSpecificMap: Record<TargetLanguage, ReadingAidType[]> = {
    japanese: ['furigana', 'posHighlight'],
    german: ['bionic', 'morpheme'],
    italian: ['bionic', 'morpheme'],
    cantonese: ['jyutping'],
    korean: ['romanization'],
  };

  return {
    universal,
    languageSpecific: languageSpecificMap[language],
  };
}

/**
 * Maps a word level to its corresponding highlight color.
 */
export function getLevelColor(level: WordLevel): string {
  const colorMap: Record<WordLevel, string> = {
    1: '#6cb0ff',
    2: '#ffe100',
    3: '#c6ffc0',
    4: 'transparent',
    5: 'rgba(120,120,120,0.12)', // ignored — faint gray, distinguishable from known
  };
  return colorMap[level];
}

/**
 * Returns the opacity for annotation-type aids based on word level.
 * L1/L2 → full opacity, L3 → half opacity, L4 → hidden.
 */
export function getAidOpacity(level: WordLevel): number {
  if (level === 1 || level === 2) return 1.0;
  if (level === 3) return 0.5;
  return 0;
}

/**
 * Computes how many leading characters to bold for Bionic Reading style.
 * Returns 0 for punctuation-only or whitespace-only strings.
 * For normal text: ceil(length * 0.4), clamped to [1, 4].
 */
export function computeBionicSplit(tokenText: string): number {
  // Punctuation-only or whitespace-only → no bold
  if (/^[\s\p{P}]+$/u.test(tokenText)) {
    return 0;
  }
  return Math.min(4, Math.max(1, Math.ceil(tokenText.length * 0.4)));
}

/**
 * Maps a Japanese part-of-speech string to its underline color.
 * Returns null for unknown or undefined POS values.
 */
export function getPosColor(partOfSpeech: string | undefined): string | null {
  if (!partOfSpeech) return null;

  const posColorMap: Record<string, string> = {
    '名詞': '#1976d2',
    '動詞': '#d32f2f',
    '形容詞': '#388e3c',
    '助詞': '#757575',
  };

  return posColorMap[partOfSpeech] ?? null;
}

/**
 * Checks whether a string contains any kanji characters.
 * Covers CJK Unified Ideographs (U+4E00–U+9FFF) and Extension A (U+3400–U+4DBF).
 */
export function hasKanji(text: string): boolean {
  return /[\u4E00-\u9FFF\u3400-\u4DBF]/.test(text);
}

/**
 * Maps a Jyutping tone number (1-6) to its display color.
 * Unknown tones default to gray.
 */
export function getToneColor(tone: number): string {
  const toneColorMap: Record<number, string> = {
    1: '#d32f2f',
    2: '#f57c00',
    3: '#1976d2',
    4: '#388e3c',
    5: '#7b1fa2',
    6: '#757575',
  };
  return toneColorMap[tone] ?? '#757575';
}

/**
 * Parses a Jyutping romanization string into individual syllables with tone info.
 * Each syllable matches the pattern: one or more lowercase letters followed by a tone digit (1-6).
 */
export function parseJyutpingSyllables(jyutping: string): { text: string; tone: number; color: string }[] {
  const syllablePattern = /[a-z]+[1-6]/gi;
  const matches = jyutping.match(syllablePattern);

  if (!matches) return [];

  return matches.map((syllable) => {
    const tone = parseInt(syllable[syllable.length - 1], 10);
    return {
      text: syllable,
      tone,
      color: getToneColor(tone),
    };
  });
}


/**
 * True for tokens that carry no vocabulary learning value: punctuation, symbols,
 * and pure numbers (including formatted ones like "1,27" or full-width digits).
 * Mirrors the frontend's token classification so both sides agree on what counts
 * as a word.
 */
export function isNonLearnableToken(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;

  // Punctuation / symbols only
  if (/^[\s\p{P}\p{S}]+$/u.test(trimmed)) return true;

  // Must contain a digit to be considered numeric
  if (!/[0-9\uFF10-\uFF19]/u.test(trimmed)) return false;

  // Digits with separators, optional currency/sign, optional short unit or ordinal
  return /^[\p{Sc}\p{P}]*[0-9\uFF10-\uFF19][0-9\uFF10-\uFF19\s,.'\u00A0]*[\p{Sc}\p{P}]*(?:st|nd|rd|th|%|°|℃|℉|[a-z]{1,3})?$/iu.test(
    trimmed
  );
}

/**
 * Looks up a word's morpheme decomposition, tolerating case differences.
 *
 * The lookup table stores words in their dictionary casing (e.g. German nouns are
 * capitalized), but a token may appear with different casing in the text — for
 * instance at the start of a sentence or in an all-caps heading. When a
 * case-insensitive match is found, the segments are re-sliced from the token's own
 * text so the rendered word keeps its original letters.
 *
 * Returns null when there is no match.
 */
export function findMorphemes(
  tokenText: string,
  morphemeLookup?: Map<string, string[]>
): string[] | null {
  if (!morphemeLookup || !tokenText) return null;

  // Exact hit is the common case
  const exact = morphemeLookup.get(tokenText);
  if (exact && exact.length >= 2) return exact;

  const target = tokenText.toLowerCase();
  for (const [word, morphemes] of morphemeLookup) {
    if (word.toLowerCase() !== target || morphemes.length < 2) continue;

    // Re-slice the segments out of the token so the displayed text is unchanged
    const result: string[] = [];
    let offset = 0;
    for (const morpheme of morphemes) {
      result.push(tokenText.slice(offset, offset + morpheme.length));
      offset += morpheme.length;
    }
    // Only trust the result if the lengths line up exactly
    return offset === tokenText.length ? result : null;
  }
  return null;
}

/**
 * Computes reading aid metadata for an array of tokens.
 * Orchestrates all aid computation based on language, word levels, and enabled aids.
 */
export function computeReadingAids(
  tokens: Token[],
  wordLevels: Map<string, WordLevel>,
  enabledAids: ReadingAidType[],
  language: TargetLanguage,
  morphemeLookup?: Map<string, string[]>
): ReadingAidMetadata[] {
  return tokens.map((token) => {
    // Look up word level; default to Level 1 if not found
    const level: WordLevel = wordLevels.get(token.text) ?? 1;
    const opacity = getAidOpacity(level);

    const aids: Partial<Record<ReadingAidType, AidAnnotation>> = {};

    for (const aidType of enabledAids) {
      switch (aidType) {
        case 'levelColor': {
          // Punctuation, symbols and bare numbers aren't vocabulary, so they
          // shouldn't be tinted by learning level.
          if (!isNonLearnableToken(token.text)) {
            aids.levelColor = {
              type: 'levelColor',
              color: getLevelColor(level),
            };
          }
          break;
        }

        case 'bionic': {
          // Only for german/italian AND opacity > 0 (level 1-2)
          if ((language === 'german' || language === 'italian') && opacity > 0) {
            const boldCount = computeBionicSplit(token.text);
            if (boldCount > 0) {
              aids.bionic = {
                type: 'bionic',
                boldCount,
              };
            }
          }
          break;
        }

        case 'morpheme': {
          // Only for german/italian AND opacity > 0
          if ((language === 'german' || language === 'italian') && opacity > 0) {
            const morphemes = findMorphemes(token.text, morphemeLookup);
            if (morphemes && morphemes.length >= 2) {
              aids.morpheme = {
                type: 'morpheme',
                morphemes,
                opacity,
              };
            }
          }
          break;
        }

        case 'furigana': {
          // Only for japanese AND hasKanji AND token.reading exists AND opacity > 0
          if (
            language === 'japanese' &&
            hasKanji(token.text) &&
            token.reading &&
            opacity > 0
          ) {
            aids.furigana = {
              type: 'furigana',
              reading: token.reading,
              opacity,
            };
          }
          break;
        }

        case 'posHighlight': {
          // Only for japanese AND token.partOfSpeech exists (NO opacity restriction)
          if (language === 'japanese' && token.partOfSpeech) {
            aids.posHighlight = {
              type: 'posHighlight',
              color: getPosColor(token.partOfSpeech),
            };
          }
          break;
        }

        case 'jyutping': {
          // Only for cantonese AND token.reading exists AND opacity > 0
          if (language === 'cantonese' && token.reading && opacity > 0) {
            aids.jyutping = {
              type: 'jyutping',
              syllables: parseJyutpingSyllables(token.reading),
              opacity,
            };
          }
          break;
        }

        case 'romanization': {
          // Only for korean AND opacity > 0
          if (language === 'korean' && opacity > 0) {
            const romanText = token.reading || romanizeHangul(token.text);
            if (romanText) {
              aids.romanization = {
                type: 'romanization',
                text: romanText,
                opacity,
              };
            }
          }
          break;
        }
      }
    }

    return {
      position: token.position,
      text: token.text,
      level,
      aids,
    };
  });
}
