/**
 * Canonical key for looking a word up in the level / definition maps.
 *
 * Case is significant: "Roma" and "roma" are tracked as separate entries, which
 * matches how the backend stores words (the `words` table is keyed on the exact
 * text). Readers can tell casing apart at a glance, so folding case would only
 * blur distinctions like proper nouns vs. common words.
 *
 * Only surrounding whitespace is trimmed so the key matches the token text.
 */
export function wordKey(word: string): string {
  return word.trim();
}
