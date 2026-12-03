import { log } from '../logging';
import type Database from 'better-sqlite3';
import { TimedDatabase } from './timed-database';
import { readerWordKeySql } from './reader-word-key';
import { installLessonCatalog } from './lesson-catalog';
import path from 'path';
import fs from 'fs';
import { getDataDirectory } from '../runtime-paths';

export type { Database } from 'better-sqlite3';

let db: Database.Database | null = null;

const DEFAULT_DB_PATH = path.join(getDataDirectory(), 'lingq.db');

/** Business tables that carry per-user data (v3.0). */
export const USER_SCOPED_TABLES = [
  'lessons',
  'words',
  'word_definitions',
  'word_contexts',
  'review_records',
  'listening_time_events',
  'phrases',
  'settings',
  'discovery_sources',
  'discovery_tasks',
  'discovery_inbox',
  'writing_records',
  'writing_collection',
  'daily_ai_quota',
  'lesson_closures',
  'seed_journal',
  'aha_events',
  'vocab_snapshot_state',
  'lesson_blocker_snapshots',
  'blocker_recompute_queue',
] as const;


/**
 * Get or create the SQLite database instance.
 * On first creation, runs the schema migration and enables WAL mode.
 */
export function getDatabase(dbPath: string = DEFAULT_DB_PATH): Database.Database {
  if (db) {
    return db;
  }

  // Ensure the data directory exists
  const dir = path.dirname(dbPath);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const nativeBinding = process.env.BETTER_SQLITE3_NATIVE_BINDING?.trim();
  db = new TimedDatabase(dbPath, nativeBinding ? { nativeBinding } : undefined);

  // Enable WAL mode and busy_timeout for concurrent reader/importer access
  db.pragma('journal_mode = WAL');
  db.pragma('busy_timeout = 5000');
  db.pragma('synchronous = NORMAL');

  // Enable foreign keys
  db.pragma('foreign_keys = ON');

  // Run schema migration
  runMigration(db, dbPath);

  return db;
}

function tableColumns(database: Database.Database, table: string): string[] {
  const columns = database.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[];
  return columns.map((c) => c.name);
}

function tableExists(database: Database.Database, table: string): boolean {
  const row = database
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(table) as { name: string } | undefined;
  return !!row;
}

/**
 * True when any business row still has no owner (legacy single-user data that
 * has not been claimed by a first admin yet).
 */
export function hasUnclaimedData(database: Database.Database): boolean {
  for (const table of USER_SCOPED_TABLES) {
    if (!tableExists(database, table)) continue;
    const row = database
      .prepare(`SELECT 1 AS x FROM ${table} WHERE user_id IS NULL LIMIT 1`)
      .get() as { x: number } | undefined;
    if (row) return true;
  }
  return false;
}

/**
 * Claim all legacy (user_id IS NULL) rows for the given user.
 * Idempotent: when nothing is unclaimed every UPDATE touches 0 rows.
 * Runs inside a transaction so a failure leaves the old database untouched.
 */
export function claimLegacyData(
  database: Database.Database,
  userId: string
): Record<string, number> {
  const counts: Record<string, number> = {};
  const run = database.transaction(() => {
    for (const table of USER_SCOPED_TABLES) {
      const info = database
        .prepare(`UPDATE ${table} SET user_id = ? WHERE user_id IS NULL`)
        .run(userId);
      counts[table] = info.changes;
    }
  });
  run();
  return counts;
}

/** Count rows per business table — used by upgrade acceptance checks. */
export function countBusinessRecords(database: Database.Database): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const table of [...USER_SCOPED_TABLES, 'lesson_tokens', 'writing_feedback_items']) {
    if (!tableExists(database, table)) continue;
    const row = database.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number };
    counts[table] = row.n;
  }
  return counts;
}

/**
 * Back up a file-backed database before the multi-user migration alters it.
 * Returns the backup file path, or null for in-memory / empty databases.
 */
function backupBeforeMigration(database: Database.Database, dbPath: string): string | null {
  if (dbPath === ':memory:') return null;
  const hasRows = USER_SCOPED_TABLES.some((table) => {
    if (!tableExists(database, table)) return false;
    const row = database.prepare(`SELECT 1 AS x FROM ${table} LIMIT 1`).get() as
      | { x: number }
      | undefined;
    return !!row;
  });
  if (!hasRows) return null;

  // Flush WAL so the main file is a complete, consistent copy.
  database.pragma('wal_checkpoint(FULL)');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupDir = path.join(path.dirname(dbPath), 'backups');
  fs.mkdirSync(backupDir, { recursive: true });
  const backupPath = path.join(backupDir, `lingq-pre-v3-${stamp}.db`);
  fs.copyFileSync(dbPath, backupPath);
  return backupPath;
}

/**
 * Run the schema.sql migration to create tables and indexes,
 * then upgrade legacy single-user databases to the multi-user shape.
 */
function runMigration(database: Database.Database, dbPath: string): void {
  const schemaPath = path.join(__dirname, 'schema.sql');
  const schema = fs.readFileSync(schemaPath, 'utf-8');
  database.exec(schema);

  // OAuth accounts do not receive a usable password until an administrator
  // explicitly sets one. Existing password accounts remain enabled.
  const userColumns = tableColumns(database, 'users');
  if (!userColumns.includes('password_enabled')) {
    database.exec(
      'ALTER TABLE users ADD COLUMN password_enabled INTEGER NOT NULL DEFAULT 1 CHECK (password_enabled IN (0, 1))'
    );
  }

  // Migration: Add new columns to lesson_tokens if they don't exist
  const columnNames = tableColumns(database, 'lesson_tokens');

  if (!columnNames.includes('reading')) {
    database.exec('ALTER TABLE lesson_tokens ADD COLUMN reading TEXT');
  }
  if (!columnNames.includes('part_of_speech')) {
    database.exec('ALTER TABLE lesson_tokens ADD COLUMN part_of_speech TEXT');
  }
  if (!columnNames.includes('base_form')) {
    database.exec('ALTER TABLE lesson_tokens ADD COLUMN base_form TEXT');
  }
  if (!columnNames.includes('start_time')) {
    database.exec('ALTER TABLE lesson_tokens ADD COLUMN start_time REAL');
  }
  if (!columnNames.includes('end_time')) {
    database.exec('ALTER TABLE lesson_tokens ADD COLUMN end_time REAL');
  }


  const lessonColumns = tableColumns(database, 'lessons');
  if (!lessonColumns.includes('source_url')) {
    database.exec('ALTER TABLE lessons ADD COLUMN source_url TEXT');
  }
  if (!lessonColumns.includes('audio_url')) {
    database.exec('ALTER TABLE lessons ADD COLUMN audio_url TEXT');
  }
  if (!lessonColumns.includes('source_kind') || !lessonColumns.includes('cefr_level')) {
    database.transaction(() => {
      if (!lessonColumns.includes('source_kind')) {
        database.exec("ALTER TABLE lessons ADD COLUMN source_kind TEXT CHECK (source_kind IN ('manual', 'file', 'web', 'html', 'ai', 'unknown'))");
      }
      if (!lessonColumns.includes('cefr_level')) {
        database.exec("ALTER TABLE lessons ADD COLUMN cefr_level TEXT CHECK (cefr_level IN ('A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unknown'))");
      }
    })();
  }

  if (tableExists(database, 'discovery_inbox')) {
    const inboxColumns = tableColumns(database, 'discovery_inbox');
    if (!inboxColumns.includes('image_url')) {
      database.exec('ALTER TABLE discovery_inbox ADD COLUMN image_url TEXT');
    }
    if (!inboxColumns.includes('audio_url')) {
      database.exec('ALTER TABLE discovery_inbox ADD COLUMN audio_url TEXT');
    }
  }




  // ─── v3.0 multi-user migration ───────────────────────────────────────────
  // Legacy databases predate the user_id column. The schema upgrade itself is
  // additive and transactional; ownership of existing rows is assigned later
  // by claimLegacyData() when the first admin is created (see routes/auth.ts).
  const needsUserMigration = USER_SCOPED_TABLES.some(
    (table) => !tableColumns(database, table).includes('user_id')
  );
  if (needsUserMigration) {
    const backupPath = backupBeforeMigration(database, dbPath);
    if (backupPath) {
      log.info('OPERATION_COMPLETED', { operation: 'migration-backup' });
    }

    const migrate = database.transaction(() => {
      // Simple additive columns first.
      for (const table of [
        'lessons',
        'word_definitions',
        'word_contexts',
        'review_records',
        'phrases',
      ]) {
        if (!tableColumns(database, table).includes('user_id')) {
          database.exec(`ALTER TABLE ${table} ADD COLUMN user_id TEXT`);
        }
      }

      // words carries a table-level UNIQUE(text, language) constraint that
      // would collide across users, so the table is rebuilt without it.
      if (!tableColumns(database, 'words').includes('user_id')) {
        database.exec(`
          CREATE TABLE words_v3 (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id TEXT,
            text TEXT NOT NULL,
            language TEXT NOT NULL,
            level INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL DEFAULT (datetime('now')),
            updated_at TEXT NOT NULL DEFAULT (datetime('now'))
          );
          INSERT INTO words_v3 (id, user_id, text, language, level, created_at, updated_at)
            SELECT id, NULL, text, language, level, created_at, updated_at FROM words;
          DROP TABLE words;
          ALTER TABLE words_v3 RENAME TO words;
        `);
      }

      // settings gains user_id as part of its primary key — needs a rebuild.
      if (!tableColumns(database, 'settings').includes('user_id')) {
        database.exec(`
          CREATE TABLE settings_v3 (
            user_id TEXT,
            key TEXT NOT NULL,
            value TEXT NOT NULL,
            PRIMARY KEY (user_id, key)
          );
          INSERT INTO settings_v3 (user_id, key, value)
            SELECT NULL, key, value FROM settings;
          DROP TABLE settings;
          ALTER TABLE settings_v3 RENAME TO settings;
        `);
      }
    });
    migrate();
  }

  // Progressive reading & fluency spectrum migration for existing words tables
  const wordColumns = tableColumns(database, 'words');
  let addedFluencyColumn = false;
  if (!wordColumns.includes('fluency_stage')) {
    database.exec(
      "ALTER TABLE words ADD COLUMN fluency_stage TEXT NOT NULL DEFAULT 'blind' CHECK (fluency_stage IN ('blind', 'recognizable', 'fluent', 'active'))"
    );
    addedFluencyColumn = true;
  }
  if (!wordColumns.includes('silent_exposures')) {
    database.exec('ALTER TABLE words ADD COLUMN silent_exposures INTEGER NOT NULL DEFAULT 0');
  }
  if (!wordColumns.includes('last_silent_lesson_id')) {
    database.exec('ALTER TABLE words ADD COLUMN last_silent_lesson_id TEXT');
  }
  if (!wordColumns.includes('lookup_count')) {
    database.exec('ALTER TABLE words ADD COLUMN lookup_count INTEGER NOT NULL DEFAULT 0');
  }
  if (!wordColumns.includes('seed_priority')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_priority REAL NOT NULL DEFAULT 0');
  }
  if (!wordColumns.includes('seed_context')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_context TEXT');
  }
  if (!wordColumns.includes('seed_lesson_id')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_lesson_id TEXT');
  }
  // Seed companion lifecycle columns (PRD §8.1). seed_state has no DB-level
  // CHECK: the six-state whitelist is validated server-side, matching the
  // unconstrained style of the other seed_* columns.
  if (!wordColumns.includes('seed_state')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_state TEXT');
  }
  if (!wordColumns.includes('seed_carried_at')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_carried_at TEXT');
  }
  if (!wordColumns.includes('seed_met_count')) {
    database.exec('ALTER TABLE words ADD COLUMN seed_met_count INTEGER NOT NULL DEFAULT 0');
  }
  // Backfill legacy carried seeds (seed_priority > 0 but no lifecycle state yet)
  // so long-idle seeds enter the awaiting/reunion track instead of dangling.
  // Failure degrades to a skip and never blocks startup.
  if (wordColumns.includes('seed_state') && wordColumns.includes('seed_carried_at')) {
    try {
      database.exec(`
        UPDATE words
        SET seed_state = 'carried', seed_carried_at = COALESCE(seed_carried_at, updated_at)
        WHERE seed_priority > 0 AND seed_state IS NULL
      `);
    } catch (err) {
      log.warn('OPERATION_DEGRADED', { operation: 'seed-backfill', reason: String(err) });
    }
  }
  if (addedFluencyColumn) {
    database.exec(`
      UPDATE words
      SET fluency_stage = CASE level
        WHEN 2 THEN 'recognizable'
        WHEN 3 THEN 'fluent'
        WHEN 4 THEN 'active'
        ELSE 'blind'
      END
      WHERE level IN (2, 3, 4)
    `);
  }

  // Reader library organization (recently-read + folders): idempotent column/table adds.
  const lessonCols = tableColumns(database, 'lessons');
  if (!lessonCols.includes('last_read_at')) {
    database.exec('ALTER TABLE lessons ADD COLUMN last_read_at TEXT');
  }
  if (!lessonCols.includes('folder_id')) {
    database.exec('ALTER TABLE lessons ADD COLUMN folder_id TEXT');
  }
  database.exec(`
    CREATE TABLE IF NOT EXISTS folders (
      id TEXT PRIMARY KEY,
      user_id TEXT,
      name TEXT NOT NULL,
      position INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE INDEX IF NOT EXISTS idx_folders_user ON folders(COALESCE(user_id, ''), position, created_at);
    CREATE INDEX IF NOT EXISTS idx_lessons_folder ON lessons(folder_id);
  `);

  // Upgrade legacy idx_lesson_closures_lookup if it lacks trailing `id DESC` tie-breaker
  const existingClosureLookupIdx = database
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_lesson_closures_lookup'")
    .get() as { sql: string | null } | undefined;
  if (existingClosureLookupIdx?.sql && !/\bid\s+desc\b/i.test(existingClosureLookupIdx.sql)) {
    database.exec('DROP INDEX IF EXISTS idx_lesson_closures_lookup');
  }

  // Per-user uniqueness + lookup indexes (created only after user_id exists).
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_words_unique ON words(COALESCE(user_id, ''), text, language);
    CREATE INDEX IF NOT EXISTS idx_words_reader_key ON words(COALESCE(user_id, ''), language, ${readerWordKeySql('text')});

    CREATE INDEX IF NOT EXISTS idx_lessons_user ON lessons(user_id);
    CREATE INDEX IF NOT EXISTS idx_word_definitions_user ON word_definitions(user_id, word_text, language);
    CREATE INDEX IF NOT EXISTS idx_word_contexts_user ON word_contexts(user_id, word_text, language);
    CREATE INDEX IF NOT EXISTS idx_review_user ON review_records(user_id, language, next_review_date);
    CREATE INDEX IF NOT EXISTS idx_phrases_user ON phrases(user_id);
    CREATE INDEX IF NOT EXISTS idx_lesson_closures_lookup ON lesson_closures(lesson_id, COALESCE(user_id, ''), closed_at DESC, id DESC);
  `);

  installLessonCatalog(database);

  // Migration: de-duplicate phrases, then enforce uniqueness per lesson+span.
  // Runs before the index is created, otherwise existing duplicates would make
  // the CREATE UNIQUE INDEX fail and block startup.
  database.exec(`
    DELETE FROM phrases WHERE id NOT IN (
      SELECT MIN(id) FROM phrases
      GROUP BY lesson_id, text, start_position, end_position
    )
  `);
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_phrases_unique
    ON phrases(lesson_id, text, start_position, end_position)
  `);

  // Migration: backfill review records for words already sitting in the
  // flashcard range (level 2-3). Review scheduling was previously never wired
  // up, so these words have no record and could never become due.
  // Schedule from the word's own updated_at so long-idle words come up promptly
  // instead of all being pushed a full interval into the future.
  database.exec(`
    INSERT INTO review_records (
      user_id, word_text, language, next_review_date,
      consecutive_correct, consecutive_wrong, last_reviewed_at
    )
    SELECT w.user_id, w.text, w.language,
           datetime(w.updated_at, '+' || CASE w.level WHEN 2 THEN 3 ELSE 7 END || ' days'),
           0, 0, NULL
    FROM words w
    WHERE w.level IN (2, 3)
      AND NOT EXISTS (
        SELECT 1 FROM review_records rr
        WHERE rr.word_text = w.text AND rr.language = w.language
          AND (rr.user_id = w.user_id OR (rr.user_id IS NULL AND w.user_id IS NULL))
      )
  `);

  // Recover any interrupted background blocker recompute jobs from an unclean shutdown.
  if (tableExists(database, 'blocker_recompute_queue')) {
    database.exec(`
      UPDATE blocker_recompute_queue
      SET status = 'pending', updated_at = datetime('now')
      WHERE status = 'running'
    `);
  }
}

/**
 * Close the database connection and reset the singleton.
 * Useful for testing and graceful shutdown.
 */
export function closeDatabase(): void {
  if (db) {
    db.close();
    db = null;
  }
}
