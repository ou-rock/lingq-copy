import Database from 'better-sqlite3';
import path from 'path';
import fs from 'fs';
import { getDataDirectory } from '../runtime-paths';

export type { Database } from 'better-sqlite3';

let db: Database.Database | null = null;

const DEFAULT_DB_PATH = path.join(getDataDirectory(), 'lingq.db');

/** Legacy business tables whose NULL owner may be claimed by the first admin. */
export const LEGACY_CLAIMABLE_TABLES = [
  'lessons',
  'words',
  'word_definitions',
  'word_contexts',
  'review_records',
  'phrases',
  'settings',
  'discovery_sources',
  'discovery_tasks',
  'discovery_inbox',
  'writing_records',
  'writing_collection',
  'daily_ai_quota',
] as const;

/** TTS tables are user-owned but never eligible for legacy ownership claiming. */
export const TTS_USER_SCOPED_TABLES = [
  'tts_daily_quota',
  'tts_cost_reservations',
  'tts_cache_grants',
] as const;

/** All tables carrying per-user data, including non-claimable TTS control data. */
export const USER_SCOPED_TABLES = [
  ...LEGACY_CLAIMABLE_TABLES,
  ...TTS_USER_SCOPED_TABLES,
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
  const database = new Database(dbPath, nativeBinding ? { nativeBinding } : undefined);

  try {
    // Enable WAL mode for better concurrent access
    database.pragma('journal_mode = WAL');

    // Enable foreign keys
    database.pragma('foreign_keys = ON');

    // Run schema migration before publishing the singleton. A failed migration
    // closes the connection and cannot leave callers with a partially migrated DB.
    runMigration(database, dbPath);
    db = database;
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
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
  for (const table of LEGACY_CLAIMABLE_TABLES) {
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
    for (const table of LEGACY_CLAIMABLE_TABLES) {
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
  const applySchema = database.transaction(() => database.exec(schema));
  applySchema.immediate();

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
  if (!lessonColumns.includes('translation_pairs')) {
    database.exec('ALTER TABLE lessons ADD COLUMN translation_pairs TEXT');
  }
  if (!lessonColumns.includes('video_id')) {
    database.exec('ALTER TABLE lessons ADD COLUMN video_id TEXT');
  }
  if (!lessonColumns.includes('source_channel_id')) {
    database.exec('ALTER TABLE lessons ADD COLUMN source_channel_id TEXT');
  }
  if (!lessonColumns.includes('caption_track_languages')) {
    database.exec('ALTER TABLE lessons ADD COLUMN caption_track_languages TEXT');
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
  const needsUserMigration = LEGACY_CLAIMABLE_TABLES.some(
    (table) => !tableColumns(database, table).includes('user_id')
  );
  if (needsUserMigration) {
    const backupPath = backupBeforeMigration(database, dbPath);
    if (backupPath) {
      console.log(`[migration] pre-v3 backup written to ${backupPath}`);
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

  // Per-user uniqueness + lookup indexes (created only after user_id exists).
  database.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_words_unique ON words(COALESCE(user_id, ''), text, language);

    CREATE INDEX IF NOT EXISTS idx_lessons_user ON lessons(user_id);
    CREATE INDEX IF NOT EXISTS idx_word_definitions_user ON word_definitions(user_id, word_text, language);
    CREATE INDEX IF NOT EXISTS idx_word_contexts_user ON word_contexts(user_id, word_text, language);
    CREATE INDEX IF NOT EXISTS idx_review_user ON review_records(user_id, language, next_review_date);
    CREATE INDEX IF NOT EXISTS idx_phrases_user ON phrases(user_id);
  `);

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
