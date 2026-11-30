/**
 * Japanese Tokenizer using kuromoji.js morphological analyzer.
 * Pure JavaScript implementation - no system-level dependencies required.
 * Provides proper morphological analysis for Japanese text including
 * readings, parts of speech, and base forms.
 * Validates: Requirements 8.2
 */

import type * as kuromoji from 'kuromoji';
import path from 'path';
import { Token, Tokenizer } from '../types';

/** Sentence-ending punctuation for Japanese */
const SENTENCE_ENDINGS = new Set(['。', '？', '！', '?', '!', '\n']);

/**
 * Convert katakana string to hiragana.
 */
function katakanaToHiragana(str: string): string {
  if (!str) return '';
  return str.replace(/[\u30A1-\u30F6]/g, (match) =>
    String.fromCharCode(match.charCodeAt(0) - 0x60)
  );
}

/**
 * Japanese tokenizer using kuromoji morphological analyzer.
 * Must be initialized via `init()` before first use (call at app startup).
 */
export class MeCabTokenizer implements Tokenizer {
  private static kuromojiTokenizer: kuromoji.Tokenizer<kuromoji.IpadicFeatures> | null = null;
  private static initPromise: Promise<void> | null = null;

  /**
   * Initialize the kuromoji tokenizer. Must be called once at app startup.
   * Safe to call multiple times - will only build the tokenizer once.
   */
  static async initialize(): Promise<void> {
    if (MeCabTokenizer.kuromojiTokenizer) {
      return;
    }

    if (MeCabTokenizer.initPromise) {
      return MeCabTokenizer.initPromise;
    }

    MeCabTokenizer.initPromise = new Promise<void>((resolve, reject) => {
      const dicPath = path.resolve(path.dirname(require.resolve('kuromoji/package.json')), 'dict');
      const dictionary = require('kuromoji') as typeof kuromoji;
      dictionary.builder({ dicPath }).build((err, tokenizer) => {
        if (err) {
          MeCabTokenizer.initPromise = null;
          reject(new Error(`Failed to initialize kuromoji: ${err.message || err}`));
          return;
        }
        MeCabTokenizer.kuromojiTokenizer = tokenizer;
        resolve();
      });
    });

    return MeCabTokenizer.initPromise;
  }

  /**
   * Check if the tokenizer has been initialized.
   */
  static isInitialized(): boolean {
    return MeCabTokenizer.kuromojiTokenizer !== null;
  }

  tokenize(text: string): Token[] {
    if (!text || text.trim().length === 0) {
      return [];
    }

    if (!MeCabTokenizer.kuromojiTokenizer) {
      throw new Error(
        'Kuromoji tokenizer not initialized. Call MeCabTokenizer.initialize() at startup.'
      );
    }

    return this.tokenizeWithKuromoji(text);
  }

  /**
   * Tokenize using kuromoji morphological analyzer.
   */
  private tokenizeWithKuromoji(text: string): Token[] {
    const kuromojiTokens = MeCabTokenizer.kuromojiTokenizer!.tokenize(text);

    const tokens: Token[] = [];
    let sentenceIndex = 0;
    let position = 0;

    for (const kt of kuromojiTokens) {
      const surface = kt.surface_form;

      // Skip whitespace-only tokens
      if (!surface || surface.trim().length === 0) {
        // But handle newlines as sentence boundaries
        if (surface && surface.includes('\n')) {
          sentenceIndex++;
        }
        continue;
      }

      // Handle tokens that contain newlines (split them)
      if (surface === '\n') {
        sentenceIndex++;
        continue;
      }

      const reading = kt.reading ? katakanaToHiragana(kt.reading) : undefined;
      const partOfSpeech = kt.pos || undefined;
      const baseForm = kt.basic_form && kt.basic_form !== '*' ? kt.basic_form : undefined;

      tokens.push({
        text: surface,
        position,
        sentenceIndex,
        reading,
        partOfSpeech,
        baseForm,
      });

      position++;

      // Check if this token ends a sentence
      const lastChar = surface[surface.length - 1];
      if (SENTENCE_ENDINGS.has(lastChar) || SENTENCE_ENDINGS.has(surface)) {
        sentenceIndex++;
      }
    }

    return tokens;
  }
}
