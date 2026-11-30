import { afterEach, expect, it, vi } from 'vitest';
import Database from 'better-sqlite3';
import { closeDatabase, getDatabase } from '../db/database';
import { installLessonCatalog } from '../db/lesson-catalog';
import { listLessons } from './lesson-service';
import { countLessonsByLanguage, listLessonSummaries } from './lesson-summary';

afterEach(closeDatabase);

function seed() {
  const db = getDatabase(':memory:');
  const lesson = db.prepare(`INSERT INTO lessons(id,user_id,language,title,content,imported_at,source_url)
    VALUES(?,?,'german',?,?,'2025-01-01',?)`);
  const token = db.prepare('INSERT INTO lesson_tokens(lesson_id,text,position,sentence_index) VALUES(?,?,?,0)');
  for (const owner of ['alice', 'bob']) {
    for (let i = 0; i < 33; i++) {
      const id = owner + i;
      lesson.run(id,owner,'Ｔｉｔｌｅ '+i, i % 2 ? '図書館３５％_É' : 'Fuß', i % 2 ? 'https://example.com' : ' ');
      const tokens = i === 0 ? [' Haus ', ' Haus ', '5kg'] : i === 2 ? ['…'] : ['Haus','Tor',' Tor','!'];
      tokens.forEach((word, position) => token.run(id, word, position));
    }
  }
  db.prepare("INSERT INTO words(user_id,text,language,level) VALUES('alice','Haus','german',4)").run();
  return db;
}

it('paginates the complete filtered order and returns exactly the legacy summary fields', () => {
  seed();
  for (const sort of ['date','progress'] as const) {
    for (const q of ['', 'title', '図', '３５', '%', '_', 'é', 'Fuß', 'does not exist']) {
      const filters = { q };
      const expected = listLessons('german', sort, 'alice', filters).map(({content, ...summary}) => summary);
      const seen = [];
      let cursor: string | null = null;
      do {
        const page = listLessonSummaries('alice', { language:'german', sort, ...filters, limit: 4, cursor: cursor ?? undefined });
        seen.push(...page.items); cursor = page.nextCursor;
      } while (cursor);
      expect(seen).toEqual(expected);
    }
  }
  expect(listLessonSummaries('alice', {sort:'progress'}).items[0]).toMatchObject({ id:'alice0', progress:100, totalWords:1 });
  expect(listLessonSummaries('alice',{source:'web',level:'unknown'}).items).toHaveLength(16);
  expect(listLessonSummaries('alice',{source:'unknown',level:'unknown'}).items).toHaveLength(17);
  expect(countLessonsByLanguage('alice')).toEqual({german:33});
});

it('invalidates stale pages after import, removal, retokenization and entering/leaving level 4, isolated by owner', () => {
  const db = seed();
  const first = (owner: string) => listLessonSummaries(owner, { sort:'progress' }).nextCursor!;
  const next = (owner: string, cursor: string) => listLessonSummaries(owner, {sort:'progress', cursor});
  const foreign = first('bob');
  let cursor = first('alice');
  expect(() => next('bob', cursor)).toThrow('列表已更新');
  expect(() => listLessonSummaries('alice',{q:'new',cursor})).toThrow('列表已更新');
  expect(() => next('alice','broken-cursor')).toThrow('翻页参数无效');
  for (const sql of [
    "INSERT INTO lessons(id,user_id,title,language,content) VALUES('extra','alice','Extra','german','abc')",
    "DELETE FROM lessons WHERE id='extra'",
    "UPDATE words SET level=1 WHERE user_id='alice'",
    "UPDATE words SET level=4 WHERE user_id='alice'",
    "DELETE FROM lesson_tokens WHERE lesson_id='alice0'",
  ]) {
    db.exec(sql);
    expect(() => next('alice',cursor)).toThrow('列表已更新');
    cursor = first('alice');
    expect(listLessonSummaries('alice',{sort:'progress'}).items[0].progress)
      .toBe(listLessons('german','progress','alice')[0].progress);
  }
  expect(next('bob',foreign).items).toHaveLength(9);
  expect(listLessonSummaries('bob',{sort:'progress'}).items.every(row => row.progress === 0)).toBe(true);
});

it('uses ordered indexes for the real date and progress page queries, including tie breakers', () => {
  const db = seed();
  listLessonSummaries('alice');
  const prepare = vi.spyOn(db,'prepare');
  try {
    for (const sort of ['date','progress'] as const) {
      listLessonSummaries('alice',{sort});
      const sql = [...prepare.mock.calls].reverse().find(([sql])=>sql.includes('SELECT c.lesson_id AS id'))![0];
      const plan = db.prepare('EXPLAIN QUERY PLAN '+sql).all({userId:'alice',take:25}) as {detail:string}[];
      expect(plan.map(r=>r.detail).join('\n')).toContain('lesson_catalog_'+sort+' (user_id=?)');
      expect(plan.map(r=>r.detail).join('\n')).not.toContain('TEMP B-TREE');
    }
  } finally { prepare.mockRestore(); }
});

it('backfills records in historical rowid order, normalizes content and indexes date pagination without a sort', () => {
  const legacy = new Database(':memory:');
  try {
    legacy.exec(`CREATE TABLE lessons(id TEXT PRIMARY KEY,user_id,title,language,content,imported_at,source_url,audio_url,source_kind,cefr_level);
      CREATE TABLE lesson_tokens(lesson_id,text);
      CREATE TABLE words(user_id,text,language,level);
      CREATE UNIQUE INDEX idx_words_unique ON words(COALESCE(user_id,''),text,language);
      INSERT INTO lessons VALUES('older','a','Ａ','de','昔の本','t',NULL,NULL,NULL,NULL),
      ('newer','a','Ｂ','de','ＢＯＯＫ','t',NULL,NULL,NULL,NULL);
      INSERT INTO lesson_tokens VALUES('older',' Wort '),('older','5kg'),('newer','…');
      INSERT INTO words VALUES('a','Wort','de',4),('b','…','de',4);`);
    installLessonCatalog(legacy);
    const sql = 'SELECT lesson_id,content_key,total,known FROM lesson_catalog WHERE user_id=? ORDER BY imported_at DESC,seq DESC LIMIT 2';
    expect(legacy.prepare(sql).all('a')).toEqual([
      {lesson_id:'newer',content_key:'book',total:0,known:0},
      {lesson_id:'older',content_key:'昔の本',total:1,known:1},
    ]);
    expect(legacy.prepare('EXPLAIN QUERY PLAN '+sql).all('a')).toEqual([expect.objectContaining({detail:expect.stringContaining('lesson_catalog_date')})]);
    legacy.exec('VACUUM');
    expect(legacy.prepare(sql).all('a')).toHaveLength(2);
  } finally { legacy.close(); }
});

it('uses idx_lesson_closures_lookup without SCAN lc or TEMP B-TREE for all closureStage filters and keeps unclosed items clean', () => {
  const db = seed();
  db.prepare(
    `INSERT INTO lesson_closures (id, lesson_id, user_id, stage, closed_at)
     VALUES ('c-1', 'alice0', 'alice', 1, '2025-01-02 00:00:00'),
            ('c-2', 'alice1', 'alice', 2, '2025-01-03 00:00:00'),
            ('c-3', 'alice2', 'alice', 3, '2025-01-04 00:00:00')`
  ).run();

  const unread = listLessonSummaries('alice', { closureStage: 'unread', limit: 100 });
  expect(unread.items.some((item) => item.id === 'alice0')).toBe(false);
  const sampleUnclosed = unread.items.find((item) => item.id === 'alice3')!;
  expect(sampleUnclosed).toBeDefined();
  expect('closure' in sampleUnclosed).toBe(false);

  const prepare = vi.spyOn(db, 'prepare');
  try {
    for (const closureStage of ['unread', 'closed', 'stage1', 'stage2', 'stage3', 'revisit'] as const) {
      prepare.mockClear();
      listLessonSummaries('alice', { closureStage, sort: 'date', limit: 10 });
      const sql = [...prepare.mock.calls].reverse().find(([q]) => q.includes('SELECT c.lesson_id AS id'))![0];
      const plan = db.prepare('EXPLAIN QUERY PLAN ' + sql).all({
        userId: 'alice',
        take: 11,
        ...(closureStage.startsWith('stage') ? { targetStage: Number(closureStage.slice(-1)) } : {}),
      }) as { detail: string }[];
      const planText = plan.map((r) => r.detail).join('\n');
      expect(planText).not.toMatch(/SCAN lc\b/);
      expect(planText).not.toContain('USE TEMP B-TREE');
      expect(planText).toContain('idx_lesson_closures_lookup');
    }
  } finally {
    prepare.mockRestore();
  }
});

it('breaks same-second closed_at ties identically between listLessonSummaries stage filters and closure summaries', () => {
  const db = seed();
  db.prepare(
    `INSERT INTO lesson_closures (id, lesson_id, user_id, stage, closed_at)
     VALUES ('c-tie-1', 'alice4', 'alice', 1, '2026-11-29 10:00:00'),
            ('c-tie-2', 'alice4', 'alice', 2, '2026-11-29 10:00:00')`
  ).run();

  const stage1 = listLessonSummaries('alice', { closureStage: 'stage1', limit: 100 });
  const stage2 = listLessonSummaries('alice', { closureStage: 'stage2', limit: 100 });
  expect(stage1.items.some((item) => item.id === 'alice4')).toBe(false);
  const foundInStage2 = stage2.items.find((item) => item.id === 'alice4');
  expect(foundInStage2).toBeDefined();
  expect(foundInStage2?.closure?.id).toBe('c-tie-2');
  expect(foundInStage2?.closure?.stage).toBe(2);
});
