/**
 * Backfill script: populate lesson_tokens.reading for lessons imported before
 * their language's reading lookup existed or covered the text.
 *
 * Reading aids (jyutping for Cantonese, furigana for Japanese) only render when
 * the token row carries a reading. Readings are written at import time, so
 * lessons imported earlier keep a NULL reading forever and the aid silently
 * produces nothing even after the lookup table is fixed.
 *
 * Only the reading column is touched. Token text, positions and the words table
 * are left alone so existing vocabulary progress is preserved.
 *
 * Run with: npx ts-node src/scripts/backfill-token-readings.ts
 */

import { log } from '../logging';
import { getDatabase, closeDatabase } from '../db/database';
import { lookupJyutping } from '../services/jyutping-lookup';
import { MeCabTokenizer } from '../tokenizers/mecab-tokenizer';

/** Languages whose reading aids depend on a stored reading. */
const SUPPORTED = new Set(['cantonese', 'japanese']);

async function main() {
  const db = getDatabase();
  await MeCabTokenizer.initialize();

  const lessons = db
    .prepare('SELECT id, title, language FROM lessons WHERE language IN (?, ?)')
    .all('cantonese', 'japanese') as { id: string; title: string; language: string }[];

  if (lessons.length === 0) {
    log.info('OPERATION_COMPLETED', { operation: 'backfill-readings', reason: 'no-lessons' });
    return;
  }

  const updateReading = db.prepare('UPDATE lesson_tokens SET reading = ? WHERE id = ?');
  const mecab = new MeCabTokenizer();
  let totalFilled = 0;

  for (const lesson of lessons) {
    if (!SUPPORTED.has(lesson.language)) continue;

    const rows = db
      .prepare('SELECT id, text, reading FROM lesson_tokens WHERE lesson_id = ? ORDER BY position')
      .all(lesson.id) as { id: number; text: string; reading: string | null }[];

    let filled = 0;

    const run = db.transaction(() => {
      for (const row of rows) {
        if (row.reading) continue; // already has one, leave it

        let reading: string | null = null;

        if (lesson.language === 'cantonese') {
          reading = lookupJyutping(row.text);
        } else {
          // Re-tokenising the single word recovers the kana reading without
          // disturbing the lesson's existing token boundaries.
          const combined = mecab
            .tokenize(row.text)
            .map((t) => t.reading || '')
            .join('');
          reading = combined.length > 0 ? combined : null;
        }

        if (reading) {
          updateReading.run(reading, row.id);
          filled += 1;
        }
      }
    });
    run();

    totalFilled += filled;
    log.debug('OPERATION_TRACE', { operation: 'backfill-readings', reason: 'filled', count: filled });
  }

  log.info('OPERATION_COMPLETED', { operation: 'backfill-readings', count: totalFilled });
}

main()
  .catch(() => {
    log.fail('OPERATION_FAILED', { operation: 'backfill-readings' });
    process.exit(1);
  })
  .finally(() => {
    closeDatabase();
  });
