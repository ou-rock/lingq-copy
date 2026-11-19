/**
 * Space Tokenizer for European languages (German, Italian) and Korean.
 * Splits text by whitespace, separates punctuation from words, tracks position
 * and sentence boundaries.
 * Validates: Requirements 8.4, 8.5
 */

import { Token, Tokenizer } from '../types';

/** Sentence-ending punctuation characters (Western and CJK) */
const SENTENCE_ENDINGS = new Set(['.', '?', '!', '。', '？', '！']);

/** Comprehensive punctuation set including Western and CJK punctuation */
const PUNCTUATION_CHARS = new Set(
  // prettier-ignore
  ',.!?;:\'"()[]{}–—，。！？、；：\u201c\u201d\u2018\u2019（）【】《》…·「」『』〈〉'
    .split('')
);

/**
 * Characters that act as punctuation at a word's edge but belong inside a word when
 * surrounded by letters. Italian elisions ("L'amore") and English possessives
 * ("don't") must stay a single token.
 */
const WORD_INTERNAL_PUNCTUATION = new Set(["'", '\u2019']);

/** True when text[i] is punctuation that sits between two word characters. */
function isWordInternal(text: string, i: number): boolean {
  if (!WORD_INTERNAL_PUNCTUATION.has(text[i])) return false;
  if (i === 0 || i === text.length - 1) return false;
  const before = text[i - 1];
  const after = text[i + 1];
  return !PUNCTUATION_CHARS.has(before) && !PUNCTUATION_CHARS.has(after);
}

/**
 * Split a chunk so that every punctuation character becomes its own token and the
 * runs of text between them stay intact.
 *
 * Punctuation is split wherever it occurs, not just at the chunk edges: CJK text
 * contains no spaces, so a string like "你好，世界" arrives as a single chunk with
 * the comma in the middle. Edge-only trimming would leave it glued together.
 *
 * Example: "「Hello!」" → ["「", "Hello", "!", "」"]
 * Example: "你好，世界"  → ["你好", "，", "世界"]
 */
function splitPunctuation(chunk: string): string[] {
  if (chunk.length === 0) return [];

  const parts: string[] = [];
  let current = '';

  for (let i = 0; i < chunk.length; i++) {
    const char = chunk[i];
    if (PUNCTUATION_CHARS.has(char) && !isWordInternal(chunk, i)) {
      // Flush the text accumulated before this punctuation mark
      if (current.length > 0) {
        parts.push(current);
        current = '';
      }
      parts.push(char);
    } else {
      current += char;
    }
  }

  if (current.length > 0) {
    parts.push(current);
  }

  return parts;
}

/**
 * Space-based tokenizer for languages that use whitespace to separate words.
 * Suitable for German, Italian, and Korean.
 *
 * Behavior:
 * - Splits text by whitespace (one or more spaces, tabs, newlines)
 * - For each chunk, separates leading/trailing punctuation into individual tokens
 * - Position is a 0-based sequential index of each token
 * - Sentence boundaries are detected by checking if the last character of the
 *   original chunk ends with sentence-ending punctuation (. ? ! 。 ？ ！)
 *   The sentenceIndex increments for the NEXT token after such punctuation.
 */
export class SpaceTokenizer implements Tokenizer {
  tokenize(text: string): Token[] {
    if (!text || text.trim().length === 0) {
      return [];
    }

    const chunks = text.split(/\s+/).filter((chunk) => chunk.length > 0);
    const tokens: Token[] = [];
    let sentenceIndex = 0;
    let position = 0;

    for (let i = 0; i < chunks.length; i++) {
      const chunk = chunks[i];
      const parts = splitPunctuation(chunk);

      for (const part of parts) {
        tokens.push({
          text: part,
          position,
          sentenceIndex,
        });
        position++;

        // Advance the sentence after emitting the terminator itself, so the
        // punctuation stays with the sentence it closes. Checked per token rather
        // than per chunk because CJK text has no spaces, which means a terminator
        // can appear in the middle of a chunk.
        if (SENTENCE_ENDINGS.has(part[part.length - 1])) {
          sentenceIndex++;
        }
      }
    }

    return tokens;
  }
}
