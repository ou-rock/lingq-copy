/**
 * Korean Romanizer — Converts Hangul syllable blocks to Revised Romanization of Korean.
 * Used by reading-aid-service to generate romanization annotations when the tokenizer
 * does not provide a `reading` field (e.g., SpaceTokenizer for Korean).
 */

/** Leading consonants (초성) — 19 entries */
const LEADING = [
  'g', 'kk', 'n', 'd', 'tt', 'r', 'm', 'b', 'pp',
  's', 'ss', '', 'j', 'jj', 'ch', 'k', 't', 'p', 'h',
];

/** Vowels (중성) — 21 entries */
const VOWEL = [
  'a', 'ae', 'ya', 'yae', 'eo', 'e', 'yeo', 'ye',
  'o', 'wa', 'wae', 'oe', 'yo', 'u', 'wo', 'we',
  'wi', 'yu', 'eu', 'ui', 'i',
];

/** Trailing consonants (종성) — 28 entries (index 0 = no trailing consonant) */
const TRAILING = [
  '', 'k', 'kk', 'ks', 'n', 'nj', 'nh', 't',
  'l', 'lk', 'lm', 'lb', 'ls', 'lt', 'lp', 'lh',
  'm', 'p', 'ps', 's', 'ss', 'ng', 'j', 'ch',
  'k', 't', 'p', 'h',
];

/** Start of Hangul syllable block range */
const HANGUL_START = 0xAC00;

/** End of Hangul syllable block range */
const HANGUL_END = 0xD7A3;

/**
 * Checks whether a code point is a Hangul syllable block (U+AC00–U+D7A3).
 */
function isHangulSyllable(codePoint: number): boolean {
  return codePoint >= HANGUL_START && codePoint <= HANGUL_END;
}

/**
 * Converts a string containing Hangul to its Revised Romanization.
 *
 * - If the text contains no Hangul syllable blocks, returns null.
 * - Non-Hangul characters are kept as-is in the output.
 * - Each Hangul syllable block is decomposed into leading + vowel + trailing
 *   and mapped to romanization using standard tables.
 *
 * @param text - Input string potentially containing Hangul
 * @returns Romanized string, or null if no Hangul was found
 */
export function romanizeHangul(text: string): string | null {
  if (!text) return null;

  // Check if text contains any Hangul syllable blocks
  let hasHangul = false;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (isHangulSyllable(code)) {
      hasHangul = true;
      break;
    }
  }

  if (!hasHangul) return null;

  let result = '';

  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);

    if (isHangulSyllable(code)) {
      const index = code - HANGUL_START;
      const leadingIndex = Math.floor(index / 588);
      const vowelIndex = Math.floor((index % 588) / 28);
      const trailingIndex = index % 28;

      result += LEADING[leadingIndex] + VOWEL[vowelIndex] + TRAILING[trailingIndex];
    } else {
      result += text[i];
    }
  }

  return result;
}
