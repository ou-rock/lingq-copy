/**
 * Tokenizer Service - dispatches to the correct tokenizer based on target language.
 * Routes: cantonese → JiebaTokenizer, japanese → MeCabTokenizer (kuromoji),
 *         german → SpaceTokenizer, italian → SpaceTokenizer
 * Validates: Requirements 8.1
 */

import { TargetLanguage, Token, Tokenizer } from '../types';
import { SpaceTokenizer } from './space-tokenizer';
import { JiebaTokenizer } from './jieba-tokenizer';
import { MeCabTokenizer } from './mecab-tokenizer';

export class TokenizerService {
  private spaceTokenizer: SpaceTokenizer;
  private jiebaTokenizer: JiebaTokenizer;
  private mecabTokenizer: MeCabTokenizer;

  constructor() {
    this.spaceTokenizer = new SpaceTokenizer();
    this.jiebaTokenizer = new JiebaTokenizer();
    this.mecabTokenizer = new MeCabTokenizer();
  }

  /**
   * Initialize all tokenizers that require async setup.
   * Must be called once at app startup before processing requests.
   */
  async initialize(): Promise<void> {
    await MeCabTokenizer.initialize();
  }

  /**
   * Get the appropriate tokenizer for the given language.
   */
  getTokenizer(language: TargetLanguage): Tokenizer {
    switch (language) {
      case 'cantonese':
        return this.jiebaTokenizer;
      case 'japanese':
        return this.mecabTokenizer;
      case 'german':
        return this.spaceTokenizer;
      case 'italian':
        return this.spaceTokenizer;
      case 'korean':
        return this.spaceTokenizer;
    }
  }

  /**
   * Tokenize text using the appropriate tokenizer for the given language.
   */
  tokenize(text: string, language: TargetLanguage): Token[] {
    const tokenizer = this.getTokenizer(language);
    return tokenizer.tokenize(text);
  }
}

/**
 * Initialize all tokenizers that require async setup.
 * Call this before the server starts listening.
 */
export async function initializeTokenizers(): Promise<void> {
  await MeCabTokenizer.initialize();
  console.log('Japanese tokenizer (kuromoji) initialized successfully');
}
