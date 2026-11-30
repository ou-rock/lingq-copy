import type Database from 'better-sqlite3';
import { isNonWordToken } from '../shared/token-classify';

export const normalizeLessonText = (text: string) => text.normalize('NFKC').toLowerCase();

/**
 * SQL-only write triggers also cover imports from the standalone seed tools.
 * A changed lesson enters the queue once, regardless of its token count.
 * Imports flush their own lesson inside the write transaction. A summary
 * read also flushes pending changes from older tools in its transaction.
 */
export function refreshCatalog(db: Database.Database, userId?: string, lessonId?: string): void {
  if (!lessonId && !db.prepare('SELECT 1 FROM lesson_catalog_dirty LIMIT 1').get()) return;
  const scope = lessonId ? ' WHERE d.lesson_id = @id' : userId === undefined ? '' : ' WHERE c.user_id = @user';
  const args = lessonId ? { id: lessonId } : userId === undefined ? {} : { user: userId };
  const dirty = `SELECT d.lesson_id FROM lesson_catalog_dirty d
    JOIN lesson_catalog c ON c.lesson_id = d.lesson_id${scope}`;
  if (!db.prepare(`SELECT 1 FROM (${dirty}) LIMIT 1`).get(args)) return;
  db.prepare(`DELETE FROM lesson_catalog_words WHERE lesson_id IN (${dirty})`).run(args);
  db.prepare(`INSERT INTO lesson_catalog_words (lesson_id, text)
    SELECT t.lesson_id, trim(t.text) FROM lesson_tokens t
    WHERE t.lesson_id IN (${dirty}) AND learnable_token(trim(t.text))
    GROUP BY t.lesson_id, trim(t.text)`).run(args);
  db.prepare(`UPDATE lesson_catalog AS c SET
      (title_key, content_key) = (SELECT lesson_normalize(l.title), lesson_normalize(l.content)
        FROM lessons l WHERE l.id = c.lesson_id),
      total = (SELECT count(*) FROM lesson_catalog_words lw WHERE lw.lesson_id = c.lesson_id),
      known = (SELECT count(*) FROM lesson_catalog_words lw CROSS JOIN words w INDEXED BY idx_words_unique
        ON COALESCE(w.user_id,'') = COALESCE(c.user_id,'')
        AND w.language = c.language AND w.text = lw.text AND w.level = 4
        WHERE lw.lesson_id = c.lesson_id)
    WHERE c.lesson_id IN (${dirty})`).run(args);
  db.prepare(`INSERT INTO lesson_catalog_revision(owner, revision)
    SELECT DISTINCT COALESCE(c.user_id,''), 1 FROM lesson_catalog c
    WHERE c.lesson_id IN (${dirty})
    ON CONFLICT(owner) DO UPDATE SET revision = revision + 1`).run(args);
  db.prepare(`DELETE FROM lesson_catalog_dirty WHERE lesson_id IN (${dirty})`).run(args);
}

export function registerCatalogFunctions(db: Database.Database): void {
  db.function('lesson_normalize', { deterministic: true }, normalizeLessonText);
  db.function('learnable_token', { deterministic: true }, (value: string) => Number(!isNonWordToken(value)));
}

export function installLessonCatalog(db: Database.Database): void {
  registerCatalogFunctions(db);
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='lesson_catalog'").get()) return;

  const invalidate = (owner: string) => `INSERT INTO lesson_catalog_revision(owner,revision)
    VALUES(COALESCE(${owner},''),1) ON CONFLICT(owner) DO UPDATE SET revision = revision + 1;`;
  const updateKnown = (word: 'NEW' | 'OLD', delta: number) => `
    UPDATE lesson_catalog SET known = known + (${delta})
    WHERE user_id IS ${word}.user_id AND language = ${word}.language
      AND lesson_id IN (SELECT lesson_id FROM lesson_catalog_words WHERE text = ${word}.text);
    ${invalidate(`${word}.user_id`)}`;
  const setDirty = (id: string) =>
    `INSERT INTO lesson_catalog_dirty(lesson_id) SELECT ${id}
      WHERE EXISTS (SELECT 1 FROM lesson_catalog WHERE lesson_id = ${id}) ON CONFLICT DO NOTHING;`;
  db.transaction(() => {
    db.exec(`
      CREATE TABLE lesson_catalog (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        lesson_id TEXT NOT NULL UNIQUE REFERENCES lessons(id) ON DELETE CASCADE,
        user_id TEXT, language TEXT NOT NULL, imported_at TEXT NOT NULL,
        title_key TEXT NOT NULL DEFAULT '', content_key TEXT NOT NULL DEFAULT '',
        total INTEGER NOT NULL DEFAULT 0, known INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX lesson_catalog_date ON lesson_catalog(user_id, imported_at DESC, seq DESC);
      CREATE INDEX lesson_catalog_language ON lesson_catalog(user_id, language, imported_at DESC, seq DESC);
      CREATE INDEX lesson_catalog_progress ON lesson_catalog(user_id,
        (CASE WHEN total > 0 THEN CAST(known AS REAL) / total * 100 ELSE 0 END) DESC, imported_at DESC, seq DESC);
      CREATE TABLE lesson_catalog_words (
        lesson_id TEXT NOT NULL REFERENCES lesson_catalog(lesson_id) ON DELETE CASCADE, text TEXT NOT NULL,
        PRIMARY KEY(lesson_id,text)
      ) WITHOUT ROWID;
      CREATE INDEX lesson_catalog_reverse_word ON lesson_catalog_words(text,lesson_id);
      CREATE TABLE lesson_catalog_dirty (lesson_id TEXT PRIMARY KEY REFERENCES lesson_catalog(lesson_id) ON DELETE CASCADE) WITHOUT ROWID;
      CREATE TABLE lesson_catalog_revision (owner TEXT PRIMARY KEY, revision INTEGER NOT NULL) WITHOUT ROWID;
      INSERT INTO lesson_catalog(lesson_id,user_id,language,imported_at)
        SELECT id,user_id,language,imported_at FROM lessons ORDER BY rowid;
      INSERT INTO lesson_catalog_dirty SELECT lesson_id FROM lesson_catalog;
      CREATE TRIGGER lesson_catalog_insert AFTER INSERT ON lessons BEGIN
        INSERT INTO lesson_catalog(lesson_id,user_id,language,imported_at)
          VALUES(NEW.id,NEW.user_id,NEW.language,NEW.imported_at);
        ${setDirty('NEW.id')}
      END;
      CREATE TRIGGER lesson_catalog_edit AFTER UPDATE OF title,content,user_id,language,imported_at,source_url,audio_url,source_kind,cefr_level ON lessons BEGIN
        UPDATE lesson_catalog SET user_id=NEW.user_id,language=NEW.language,imported_at=NEW.imported_at WHERE lesson_id=NEW.id;
        ${invalidate('OLD.user_id')}
        ${setDirty('NEW.id')}
      END;
      CREATE TRIGGER lesson_catalog_delete AFTER DELETE ON lessons BEGIN ${invalidate('OLD.user_id')} END;
      CREATE TRIGGER lesson_token_add AFTER INSERT ON lesson_tokens BEGIN ${setDirty('NEW.lesson_id')} END;
      CREATE TRIGGER lesson_token_edit AFTER UPDATE OF lesson_id,text ON lesson_tokens BEGIN
        ${setDirty('NEW.lesson_id')} ${setDirty('OLD.lesson_id')} END;
      CREATE TRIGGER lesson_token_remove AFTER DELETE ON lesson_tokens BEGIN ${setDirty('OLD.lesson_id')} END;
      CREATE TRIGGER catalog_word_add AFTER INSERT ON words WHEN NEW.level=4 BEGIN ${updateKnown('NEW',1)} END;
      CREATE TRIGGER catalog_word_remove AFTER DELETE ON words WHEN OLD.level=4 BEGIN ${updateKnown('OLD',-1)} END;
      CREATE TRIGGER catalog_word_change_old AFTER UPDATE OF level,text,language,user_id ON words
        WHEN OLD.level=4 AND (NEW.level<>4 OR NEW.text<>OLD.text OR NEW.language<>OLD.language OR NEW.user_id IS NOT OLD.user_id)
        BEGIN ${updateKnown('OLD',-1)} END;
      CREATE TRIGGER catalog_word_change_new AFTER UPDATE OF level,text,language,user_id ON words
        WHEN NEW.level=4 AND (OLD.level<>4 OR NEW.text<>OLD.text OR NEW.language<>OLD.language OR NEW.user_id IS NOT OLD.user_id)
        BEGIN ${updateKnown('NEW',1)} END;
    `);
    refreshCatalog(db);
  })();
}
