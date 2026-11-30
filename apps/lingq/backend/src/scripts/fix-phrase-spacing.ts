/**
 * Fix script: Re-generate phrase text for space-separated languages
 * (German, Italian, Korean) where tokens were incorrectly joined without spaces.
 *
 * Run with: npx ts-node src/scripts/fix-phrase-spacing.ts
 */

import { log } from '../logging';
import { getDatabase } from '../db/database';

const SPACE_LANGUAGES = new Set(['german', 'italian', 'korean']);

function main() {
  const db = getDatabase();

  // Fetch all phrases for space-separated languages
  const phrases = db
    .prepare(
      `SELECT id, text, language, lesson_id, start_position, end_position
       FROM phrases
       WHERE language IN ('german', 'italian', 'korean')`
    )
    .all() as {
    id: string;
    text: string;
    language: string;
    lesson_id: string;
    start_position: number;
    end_position: number;
  }[];

  log.debug('OPERATION_TRACE', { operation: 'fix-phrase-spacing', count: phrases.length });

  const updateStmt = db.prepare(`UPDATE phrases SET text = ? WHERE id = ?`);

  let fixedCount = 0;
  let skippedCount = 0;

  const fixAll = db.transaction(() => {
    for (const phrase of phrases) {
      // Re-fetch tokens for this phrase range
      const tokens = db
        .prepare(
          `SELECT text FROM lesson_tokens
           WHERE lesson_id = ? AND position >= ? AND position <= ?
           ORDER BY position ASC`
        )
        .all(phrase.lesson_id, phrase.start_position, phrase.end_position) as {
        text: string;
      }[];

      if (tokens.length === 0) {
        log.debug('OPERATION_TRACE', { operation: 'fix-phrase-spacing', reason: 'missing-tokens' });
        skippedCount++;
        continue;
      }

      // Re-join with spaces, then clean up space before punctuation
      // e.g. "wie geht es Ihnen ?" → "wie geht es Ihnen?"
      const rejoined = tokens
        .map((t) => t.text)
        .join(' ')
        .replace(/ ([?!.,;:»"')\]])/g, '$1')
        .replace(/(["'(\[«]) /g, '$1');

      if (rejoined === phrase.text) {
        skippedCount++;
        continue;
      }

      updateStmt.run(rejoined, phrase.id);
      fixedCount++;
    }
  });

  fixAll();

  log.info('OPERATION_COMPLETED', { operation: 'fix-phrase-spacing', reason: 'fixed', count: fixedCount });
  log.info('OPERATION_COMPLETED', { operation: 'fix-phrase-spacing', reason: 'skipped', count: skippedCount });
}

main();
