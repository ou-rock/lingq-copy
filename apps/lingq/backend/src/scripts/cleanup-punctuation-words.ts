/**
 * Cleanup script: Remove punctuation-only entries from the words table,
 * merge words that differ only by trailing/leading punctuation,
 * and re-tokenize old lessons that have dirty tokens.
 * 
 * Run with: npx ts-node-dev src/scripts/cleanup-punctuation-words.ts
 */

import { log } from '../logging';
import { getDatabase } from '../db/database';
import { TokenizerService } from '../tokenizers/tokenizer-service';
import { MeCabTokenizer } from '../tokenizers/mecab-tokenizer';
import { TargetLanguage } from '../types';

const PUNCTUATION_ONLY_REGEX = /^[\s\p{P}\p{S}\d]+$/u;

function isPunctuationOnly(text: string): boolean {
  if (!text || text.trim().length === 0) return true;
  return PUNCTUATION_ONLY_REGEX.test(text);
}

function stripPunctuation(text: string): string {
  return text.replace(/^[\p{P}\p{S}]+|[\p{P}\p{S}]+$/gu, '');
}

async function main() {
  const db = getDatabase();
  const tokenizerService = new TokenizerService();
  
  // Initialize MeCab tokenizer for Japanese
  await MeCabTokenizer.initialize();
  log.debug('OPERATION_TRACE', { operation: 'cleanup-punctuation', reason: 'tokenizer-ready' });

  // ═══════════════════════════════════════════════════════════════════
  // Part 1: Clean up words table
  // ═══════════════════════════════════════════════════════════════════
  const allWords = db.prepare('SELECT text, language, level FROM words').all() as {
    text: string;
    language: string;
    level: number;
  }[];

  let deletedCount = 0;
  let mergedCount = 0;

  const deleteWordStmt = db.prepare('DELETE FROM words WHERE text = ? AND language = ?');
  const updateLevelStmt = db.prepare('UPDATE words SET level = ? WHERE text = ? AND language = ?');

  for (const word of allWords) {
    if (isPunctuationOnly(word.text)) {
      deleteWordStmt.run(word.text, word.language);
      deletedCount++;
      continue;
    }

    const cleaned = stripPunctuation(word.text);
    if (cleaned !== word.text && cleaned.length > 0) {
      const existing = db.prepare(
        'SELECT level FROM words WHERE text = ? AND language = ?'
      ).get(cleaned, word.language) as { level: number } | undefined;

      if (existing) {
        const maxLevel = Math.max(existing.level, word.level);
        updateLevelStmt.run(maxLevel, cleaned, word.language);
      } else {
        db.prepare(`
          INSERT INTO words (text, language, level, created_at, updated_at)
          VALUES (?, ?, ?, datetime('now'), datetime('now'))
          ON CONFLICT(text, language) DO NOTHING
        `).run(cleaned, word.language, word.level);
      }
      deleteWordStmt.run(word.text, word.language);
      mergedCount++;
    }
  }

  log.info('OPERATION_COMPLETED', { operation: 'cleanup-punctuation', reason: 'deleted', count: deletedCount });
  log.info('OPERATION_COMPLETED', { operation: 'cleanup-punctuation', reason: 'merged', count: mergedCount });

  // ═══════════════════════════════════════════════════════════════════
  // Part 2: Re-tokenize all lessons to fix lesson_tokens table
  // ═══════════════════════════════════════════════════════════════════
  const lessons = db.prepare('SELECT id, language, content FROM lessons').all() as {
    id: string;
    language: string;
    content: string;
  }[];

  let retokenizedCount = 0;
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  const deleteTokensStmt = db.prepare('DELETE FROM lesson_tokens WHERE lesson_id = ?');
  const insertTokenStmt = db.prepare(
    'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const insertWordStmt = db.prepare(`
    INSERT INTO words (text, language, level, created_at, updated_at)
    VALUES (?, ?, 1, ?, ?)
    ON CONFLICT(text, language) DO NOTHING
  `);

  for (const lesson of lessons) {
    const language = lesson.language as TargetLanguage;
    const tokens = tokenizerService.tokenize(lesson.content, language);

    // Delete old tokens and re-insert
    deleteTokensStmt.run(lesson.id);

    const insertMany = db.transaction(() => {
      for (const token of tokens) {
        insertTokenStmt.run(
          lesson.id,
          token.text,
          token.position,
          token.sentenceIndex,
          token.reading || null,
          token.partOfSpeech || null,
          token.baseForm || null
        );
      }
    });
    insertMany();

    // Ensure all non-punctuation words exist in words table
    const uniqueWords = new Set(tokens.map(t => t.text).filter(w => !isPunctuationOnly(w)));
    const insertWords = db.transaction(() => {
      for (const word of uniqueWords) {
        insertWordStmt.run(word, language, now, now);
      }
    });
    insertWords();

    retokenizedCount++;
  }

  log.info('OPERATION_COMPLETED', { operation: 'cleanup-punctuation', reason: 'retokenized', count: retokenizedCount });
}

main().catch(() => {
  log.fail('OPERATION_FAILED', { operation: 'cleanup-punctuation' });
  process.exit(1);
});
