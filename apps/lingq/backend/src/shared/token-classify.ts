/**
 * Classifies lesson tokens for both the reader and course progress.
 *
 * A "non-word" token is anything that carries no vocabulary learning value and
 * therefore should never be highlighted, leveled, counted in statistics, or
 * listed in the vocabulary panel:
 *   - punctuation and symbols            ("," "。" "?" "€")
 *   - pure numbers, incl. formatted ones ("1" "1000" "1,27" "3.14" "１０００")
 *   - numbers with attached units/currency/ordinals ("1000€" "1st" "20%" "5kg")
 */

// Digits: ASCII plus full-width forms used in CJK text
const DIGIT_CLASS = '0-9\\uFF10-\\uFF19';

// Separators allowed inside a number: , . ' space (thousands / decimals)
const NUMBER_SEPARATORS = "\\s,.'\u00A0";

/** Pure punctuation or symbols only. */
const PUNCT_ONLY = /^[\s\p{P}\p{S}]+$/u;

/** A number, optionally with separators and a trailing unit/suffix. */
const NUMERIC_LIKE = new RegExp(
  `^[\\p{Sc}\\p{P}]*` +                            // optional leading $ € # -
  `[${DIGIT_CLASS}]` +                             // must contain a digit
  `[${DIGIT_CLASS}${NUMBER_SEPARATORS}]*` +        // digits + separators
  `[\\p{Sc}\\p{P}]*` +                             // optional trailing symbol
  `(?:st|nd|rd|th|%|°|℃|℉|[a-z]{1,3})?$`,          // optional short unit/ordinal
  'iu'
);

/**
 * Returns true if the token should be treated as plain, non-learnable text.
 */
export function isNonWordToken(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  if (PUNCT_ONLY.test(trimmed)) return true;

  // Must contain at least one digit to be considered numeric
  if (!new RegExp(`[${DIGIT_CLASS}]`, 'u').test(trimmed)) return false;

  // Reject only if the token has no letters beyond a short trailing unit,
  // so real words containing digits (e.g. "COVID19") stay learnable.
  return NUMERIC_LIKE.test(trimmed);
}

/** Reassemble the same readable example for the reader and its saved flashcard. */
export function joinExampleSentence(tokens: { text: string }[], language: string): string {
  const spaced = language === 'german' || language === 'italian' || language === 'korean';
  return tokens.map(({ text }, index) =>
    spaced && index > 0 && !PUNCT_ONLY.test(text) ? ' ' + text : text
  ).join('');
}
