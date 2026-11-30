/**
 * CJK Tokenizer for Cantonese using jieba-wasm
 * Uses jieba-wasm (WASM binding to jieba-rs) for Chinese word segmentation.
 * Validates: Requirements 8.3
 */

import { Token, Tokenizer } from '../types';
import { lookupJyutping } from '../services/jyutping-lookup';

/** Chinese sentence-ending punctuation characters and newline */
const SENTENCE_ENDINGS = new Set(['。', '？', '！', '\n']);

/** Comprehensive punctuation set for post-processing jieba output */
const PUNCTUATION_CHARS = new Set(
  // prettier-ignore
  ',.!?;:\'"()[]{}–—，。！？、；：\u201c\u201d\u2018\u2019（）【】《》…·「」『』〈〉'
    .split('')
);

/**
 * Post-process a jieba segment to strip any leading/trailing punctuation
 * that jieba might have attached to a word.
 * Example: "学习：" → ["学习", "："]
 */
function stripAttachedPunctuation(segment: string): string[] {
  if (segment.length === 0) return [];

  // If the entire segment is punctuation characters, return each as individual token
  let allPunct = true;
  for (const ch of segment) {
    if (!PUNCTUATION_CHARS.has(ch)) {
      allPunct = false;
      break;
    }
  }
  if (allPunct) {
    // Return each punctuation char individually
    return [...segment];
  }

  // Find leading punctuation
  let leadEnd = 0;
  while (leadEnd < segment.length && PUNCTUATION_CHARS.has(segment[leadEnd])) {
    leadEnd++;
  }

  // Find trailing punctuation
  let trailStart = segment.length;
  while (trailStart > leadEnd && PUNCTUATION_CHARS.has(segment[trailStart - 1])) {
    trailStart--;
  }

  const parts: string[] = [];

  // Emit each leading punctuation char as a separate token
  for (let i = 0; i < leadEnd; i++) {
    parts.push(segment[i]);
  }

  // Emit core text (if any)
  const core = segment.slice(leadEnd, trailStart);
  if (core.length > 0) {
    parts.push(core);
  }

  // Emit each trailing punctuation char as a separate token
  for (let i = trailStart; i < segment.length; i++) {
    parts.push(segment[i]);
  }

  return parts;
}

/**
 * Jieba-based tokenizer for Cantonese (Chinese) text.
 *
 * Behavior:
 * - Uses jieba-wasm `cut` function for word segmentation with HMM enabled
 * - Post-processes segments to strip any attached leading/trailing punctuation
 * - Position is a 0-based sequential index of each token (excluding pure whitespace)
 * - Sentence boundaries are detected by Chinese punctuation: 。？！ and newline
 * - Pure whitespace tokens are filtered out
 * - Punctuation is kept as individual tokens
 */
export class JiebaTokenizer implements Tokenizer {
  tokenize(text: string): Token[] {
    if (!text || text.trim().length === 0) {
      return [];
    }

    // Use jieba to segment the text with HMM enabled for better accuracy
    const { cut } = require('jieba-wasm') as typeof import('jieba-wasm');
    const segments = cut(text, true);

    const tokens: Token[] = [];
    let sentenceIndex = 0;
    let position = 0;

    for (const segment of segments) {
      // Skip pure whitespace tokens (spaces, tabs, etc.)
      // but keep punctuation and meaningful characters
      if (/^\s+$/.test(segment)) {
        // Check if the whitespace contains newlines (sentence boundary)
        if (segment.includes('\n')) {
          sentenceIndex++;
        }
        continue;
      }

      // Post-process: strip any attached punctuation from the segment
      const parts = stripAttachedPunctuation(segment);

      for (const part of parts) {
        // Attach Jyutping as the token's reading so the jyutping reading aid has
        // data to work with. Words missing from the lookup get no reading, and
        // the aid is then simply omitted for them.
        const reading = lookupJyutping(part);

        tokens.push({
          text: part,
          position: position,
          sentenceIndex,
          ...(reading ? { reading } : {}),
        });

        position++;

        // Check if this token is sentence-ending punctuation
        const lastChar = part[part.length - 1];
        if (SENTENCE_ENDINGS.has(lastChar)) {
          sentenceIndex++;
        }
      }
    }

    return tokens;
  }
}
