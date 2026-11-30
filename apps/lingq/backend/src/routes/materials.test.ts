import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import express from 'express';
import request from 'supertest';
import JSZip from 'jszip';
import Database from 'better-sqlite3';
import { getLesson } from '../services/lesson-service';
import { getDatabase, closeDatabase } from '../db/database';
import { attachUserContext, requireSession } from '../middleware/auth';
import { createUser, createSession } from '../services/auth-service';
import lessonsRouter from './lessons';
import vocabularyRouter from './vocabulary';

const html = `<!doctype html><html><head><title>Im Park</title></head><body>
<article><h1>Im Park</h1><p>Wir gehen am Samstag in den Park und essen zusammen. Die Kinder spielen draußen. Mia bringt einen Ball mit und Ben holt Wasser für alle.</p>
<p>Danach setzen wir uns auf eine Bank. Dort warten wir auf Nora, denn sie kommt direkt von der Arbeit.</p></article><script>window.hiddenContent = 'never import this';</script>
</body></html>`;

vi.mock('node:dns/promises', async importOriginal => ({
  ...await importOriginal<typeof import('node:dns/promises')>(),
  lookup: vi.fn(async () => [{ address: '93.184.216.34', family: 4 }]),
}));

vi.mock('node:https', async importOriginal => ({
  ...await importOriginal<typeof import('node:https')>(),
  request: (_options: unknown, onResponse: (response: unknown) => void) => {
    const outgoing = new EventEmitter();
    return Object.assign(outgoing, {
      end: () => onResponse(Object.assign(Readable.from([Buffer.from(html)]), {
        statusCode: 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      })),
    });
  },
}));

vi.mock('../services/llm-client', () => ({
  chat: vi.fn(async () => ({
    content: '今日は友だちと図書館へ行きます。いっしょに本を読みます。',
    provider: 'fixture', model: 'fixture', finishReason: 'stop',
  })),
}));

async function sampleEpub(): Promise<Buffer> {
  const zip = new JSZip();
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });
  zip.file('META-INF/container.xml', '<container><rootfiles><rootfile full-path="package.opf"/></rootfiles></container>');
  zip.file('package.opf', '<package><manifest><item id="chapter" href="chapter.xhtml" media-type="application/xhtml+xml"/></manifest><spine><itemref idref="chapter"/></spine></package>');
  zip.file('chapter.xhtml', '<html><body><p>Der Regen hört auf. Wir gehen in den Park.</p></body></html>');
  return zip.generateAsync({ type: 'nodebuffer' });
}

describe('Reader material import and private catalog', () => {
  let directory: string;
  let owner: { id: string; cookie: string };
  let otherCookie: string;
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(attachUserContext);
  app.use('/api/lessons', requireSession, lessonsRouter);
  app.use('/api', requireSession, vocabularyRouter);

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-materials-'));
    getDatabase(path.join(directory, 'reader.db'));
    const u = createUser('material_owner', 'passphrase123', 'admin');
    owner = { id: u.id, cookie: `lingq_session=${createSession(u.id)}` };
    const other = createUser('material_other', 'passphrase123', 'member');
    otherCookie = `lingq_session=${createSession(other.id)}`;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('adds all five sources through the Reader with searchable metadata and stable detail IDs', async () => {
    const add = (suffix = '') => request(app).post(`/api/lessons${suffix}`).set('Cookie', owner.cookie);
    const pub = 'https://example.com/article';
    const variants = [
      { title: 'Notiz: erste Schritte', source: 'manual', language: 'german', level: 'A1', needle: 'Wasser',
        send: () => add().send({format: 'txt', text: 'Ich trinke Wasser und lese ein Buch.', language: 'german', level: 'A1', title: 'Notiz: erste Schritte', source: 'ai'}) },
      { title: 'Textdatei: erste Schritte', source: 'file', language: 'german', level: 'A2', needle: 'laufen',
        send: () => add().field('format', 'txt').field('language', 'german').field('level', 'A2').field('title', 'Textdatei: erste Schritte').attach('file', Buffer.from('Wir laufen in den Park.'), 'test.txt') },
      { title: 'Buch: erste Schritte', source: 'file', language: 'german', level: 'B1', needle: 'Regen',
        send: async () => add().field('format', 'epub').field('language', 'german').field('level', 'B1').field('title', 'Buch: erste Schritte').attach('file', await sampleEpub(), { filename: 'test.epub', contentType: 'application/epub+zip' }) },
      { title: 'Web: erste Schritte', source: 'web', language: 'german', level: 'B2', needle: 'Samstag',
        send: () => add('/import-url').send({ url: pub, language: 'german', level: 'B2', title: 'Web: erste Schritte' }) },
      { title: 'HTML: erste Schritte', source: 'html', language: 'german', level: 'C1', needle: 'Samstag',
        send: () => add().send({format: 'html', text: html, language: 'german', level: 'C1', title: 'HTML: erste Schritte'}) },
      { title: 'HTML-Datei', source: 'html', language: 'german', level: 'unknown', needle: 'Samstag',
        send: () => add().field('format', 'html').field('language', 'german').field('title', 'HTML-Datei').attach('file', Buffer.from(html), {filename: 'test.html', contentType: 'text/html'}) },
      { title: '図書館', source: 'ai', language: 'japanese', level: 'A1', needle: '図書館',
        send: () => add('/generate').send({prompt: '図書館で本を読む短い場面', language: 'japanese', level: 'A1', title: '図書館'}) },
    ] as const;
    for (const variant of variants) {
      const added = await variant.send();
      expect(added.status, JSON.stringify(added.body)).toBe(201);
      const fields = { title: variant.title, language: variant.language, source: variant.source, level: variant.level };
      expect(added.body).toMatchObject({ ...fields, id: expect.any(String), partCount: 1 });
      expect(added.body.content).toContain(variant.needle);
      expect(added.body.content).not.toContain('never import this');
      if (variant.source === 'web') expect(added.body.sourceUrl).toBe(pub);
      const own = await request(app).get(`/api/lessons/${added.body.id}`).set('Cookie', owner.cookie);
      expect(own.body).toMatchObject({ ...fields, id: added.body.id, tokens: expect.any(Array) });
      await request(app).get(`/api/lessons/${added.body.id}`).set('Cookie', otherCookie).expect(404);
      const { body } = await request(app).get('/api/lessons').set('Cookie', owner.cookie)
        .query({ source: variant.source, level: variant.level, language: variant.language, q: variant.title }).expect(200);
      expect(body.map((record: { id: string }) => record.id)).toEqual([added.body.id]);
    }
    const result = await request(app).get('/api/lessons').set('Cookie', owner.cookie).query({q: 'Erste Schritte', language: 'german'});
    expect(result.body).toHaveLength(5);
    const foreign = await request(app).get('/api/lessons').set('Cookie', otherCookie).query({q: 'Schritte', level: 'A1'});
    expect(foreign.body).toEqual([]);
    await request(app).get('/api/lessons').expect(401);
  });

  it('returns just the selected lesson vocabulary with original case and private ordered definitions', async () => {
    const add = (text: string, cookie = owner.cookie) => request(app).post('/api/lessons').set('Cookie', cookie)
      .send({ format: 'txt', language: 'german', text });
    const target = (await add('Bank bank Bank.')).body.id;
    await add('Papier.');
    await add('Bank.', otherCookie);
    const put = (cookie: string, definition: string) => request(app).post('/api/words/Bank/definition')
      .set('Cookie', cookie).send({ language: 'german', definition }).expect(201);
    await put(owner.cookie, 'first');
    await put(otherCookie, 'private');
    await put(owner.cookie, 'second');
    const read = (cookie: string, language = 'german') => request(app).get('/api/words/' + language)
      .set('Cookie', cookie).query({ lessonId: target });
    const { body } = await read(owner.cookie).expect(200);
    expect(body.map((w: { text: string }) => w.text).sort()).toEqual(['Bank', 'bank']);
    expect(body.find((w: { text: string }) => w.text === 'Bank').definitions).toEqual(['first', 'second']);
    await read(otherCookie).expect(404);
    await read(owner.cookie, 'italian').expect(404);
  });

  it('keeps long imports atomic across connections, retries, and a failed later part', async () => {
    const db = getDatabase();
    const text = 'Das Kind liest. '.repeat(1400);
    const post = (content = text, cookie = owner.cookie) => request(app).post('/api/lessons')
      .set('Cookie', cookie).set('Idempotency-Key', 'long-retry')
      .send({ format: 'txt', language: 'german', text: content });
    db.exec(`CREATE TRIGGER fail_second BEFORE INSERT ON lessons WHEN NEW.title LIKE '% (2/%'
      BEGIN SELECT RAISE(ABORT, 'test interrupted'); END`);
    await post().expect(500);
    for (const table of ['lessons', 'lesson_tokens', 'words', 'material_import_receipts']) {
      expect(db.prepare('SELECT count(*) FROM ' + table).pluck().get()).toBe(0);
    }
    db.exec('DROP TRIGGER fail_second');
    const observed: number[] = [];
    const timer = setInterval(() => observed.push(db.prepare('SELECT count(*) FROM lessons').pluck().get() as number), 10);
    try {
      const [a, b] = await Promise.all([post().expect(201), post().expect(201)]);
      const count = a.body.partCount;
      expect(count).toBeGreaterThan(1);
      expect(b.body).toEqual(a.body);
      expect(observed.length).toBeGreaterThan(0);
      expect(observed.every(n => n === 0 || n === count)).toBe(true);
      expect(db.prepare('SELECT count(*) FROM lessons').pluck().get()).toBe(count);
      expect(db.prepare('SELECT count(*) FROM lesson_catalog_dirty').pluck().get()).toBe(0);
      await post('Other input.').expect(409);
      await post('Other user.', otherCookie).expect(201);
      expect((await post().expect(201)).body).toEqual(a.body);
    } finally { clearInterval(timer); }
  }, 30_000);

  it('matches the legacy exact surface forms, saved phrases, and historical whitespace keys', async () => {
    const db = getDatabase();
    // These records predate the scoped reader. All vocabulary rows are exact,
    // case-sensitive text, even when the reader trims a displayed token.
    const examples = [
      { language: 'german', tokens: ['Haus', 'Häuser', 'HAUS'], phrase: 'Haus Häuser' },
      { language: 'italian', tokens: ["L'amore", 'amori'], phrase: "L'amore amori" },
      { language: 'japanese', tokens: ['読む', '読んだ'], phrase: '読む読んだ' },
      { language: 'cantonese', tokens: ['我', '哋'], phrase: '我哋' },
      { language: 'korean', tokens: ['책을', '읽어요'], phrase: '책을 읽어요' },
    ];
    for (const { language, tokens, phrase } of examples) {
      const id = 'legacy-' + language;
      db.prepare('INSERT INTO lessons(id,user_id,language,title,content) VALUES(?,?,?,?,?)')
        .run(id, owner.id, language, id, tokens.join(' '));
      tokens.forEach((text, index) => db.prepare('INSERT INTO lesson_tokens(lesson_id,text,position,sentence_index) VALUES(?,?,?,0)')
        .run(id, text, index));
      for (const text of [...tokens, '\u3000' + tokens[0] + '\u00a0', phrase, 'Other']) {
        db.prepare('INSERT INTO words(user_id,text,language,level) VALUES(?,?,?,3)').run(owner.id, text, language);
        db.prepare('INSERT INTO word_definitions(user_id,word_text,language,definition) VALUES(?,?,?,?)').run(owner.id, text, language, text);
      }
      const get = () => request(app).get('/api/words/' + language).set('Cookie', owner.cookie);
      const legacy = (await get().expect(200)).body;
      const before = (await get().query({ lessonId: id }).expect(200)).body;
      expect(before).toEqual(legacy.filter((w: { text: string }) => tokens.includes(w.text.trim())));
      await request(app).post('/api/phrases').set('Cookie', owner.cookie)
        .send({ lessonId: id, language, startPosition: 0, endPosition: 1 }).expect(201);
      const scoped = await get().query({ lessonId: id }).expect(200);
      expect(scoped.body).toEqual(legacy.filter((w: { text: string }) => [...tokens, phrase].includes(w.text.trim())));
      await request(app).put('/api/words/' + encodeURIComponent(tokens[0]) + '/status').set('Cookie', owner.cookie)
        .send({ language, level: 4 }).expect(200);
      const after = await get().query({ lessonId: id }).set('If-None-Match', scoped.headers.etag).expect(200);
      expect(after.body.find((w: { text: string }) => w.text === tokens[0]).level).toBe(4);
      expect(after.headers['cache-control']).toBe('private, no-cache');
    }
  });

  it('serves private lightweight pages, counts and stale-cursor responses through the authenticated routes', async () => {
    const add = getDatabase().prepare("INSERT INTO lessons(id,user_id,title,language,content) VALUES(?,?,'日本語','japanese','図書館')");
    for (const id of ['a','b','c']) add.run(id,owner.id);
    const read = (cookie:string) => request(app).get('/api/lessons/summary').set('Cookie',cookie);
    await request(app).get('/api/lessons/summary').expect(401);
    await read(owner.cookie).query({limit:0}).expect(400);
    await read(owner.cookie).query({cursor:'broken'}).expect(400);
    const {body} = await read(owner.cookie).query({limit:1,q:'図'}).expect(200);
    expect(body.items).toHaveLength(1);
    expect(body.items[0]).toMatchObject({id:'c',totalWords:0,knownWords:0,progress:0});
    expect(body.items[0]).not.toHaveProperty('content');
    const {body:second} = await read(owner.cookie).query({limit:1,q:'図',cursor:body.nextCursor}).expect(200);
    expect(second.items[0].id).toBe('b');
    await read(otherCookie).query({limit:1,q:'図',cursor:body.nextCursor}).expect(409);
    expect((await read(otherCookie)).body).toEqual({items:[],nextCursor:null});
    expect((await request(app).get('/api/lessons/counts').set('Cookie',owner.cookie)).body).toEqual({japanese:3});
    add.run('d',owner.id);
    await read(owner.cookie).query({q:'図',cursor:body.nextCursor}).expect(409);
  });

  it('keeps old IDs and leaves unlabelled lessons and URLs distinguishable', async () => {
    const insert = getDatabase().prepare('INSERT INTO lessons (id,user_id,title,language,content,source_url) VALUES (?,?,?,?,?,?)');
    insert.run('manual-or-file', owner.id, 'Unbestimmt', 'german', 'Das ist ein Text.', null);
    insert.run('historical-url', owner.id, 'Webtext', 'german', 'Das ist ein Webtext.', 'https://example.com/old');
    const unknown = await request(app).get('/api/lessons').set('Cookie', owner.cookie).query({level:'unknown',source:'unknown'});
    expect(unknown.body.map((lesson: { id: string }) => lesson.id)).toEqual(['manual-or-file']);
    const legacy = await request(app).get('/api/lessons/historical-url').set('Cookie', owner.cookie);
    expect(legacy.body).toMatchObject({id:'historical-url',source:'web',level:'unknown',sourceUrl:'https://example.com/old'});
  });

  it('migrates an actual old lesson table without changing IDs, owner, text or timestamp', () => {
    closeDatabase();
    const oldPath = path.join(directory, 'old-reader.db');
    const old = new Database(oldPath);
    const existing = {
      id: 'stable-old-lesson', user_id: owner.id, title: 'Vor dem Update',
      language: 'german', content: 'Ich lese ein Buch.', imported_at: '2026-03-02 10:11:12',
      source_url: 'https://example.com/old-reading', audio_url: null,
    };
    try {
      old.exec(`
        CREATE TABLE lessons (
          id TEXT PRIMARY KEY, user_id TEXT, title TEXT NOT NULL, language TEXT NOT NULL,
          content TEXT NOT NULL, imported_at TEXT NOT NULL, source_url TEXT, audio_url TEXT
        )
      `);
      old.prepare(`
        INSERT INTO lessons (id,user_id,title,language,content,imported_at,source_url,audio_url)
        VALUES (@id,@user_id,@title,@language,@content,@imported_at,@source_url,@audio_url)
      `).run(existing);
    } finally {
      old.close();
    }

    for (let pass = 0; pass < 2; pass += 1) {
      const migrated = getDatabase(oldPath);
      expect(migrated.prepare('SELECT * FROM lessons WHERE id=?').get(existing.id))
        .toEqual({ ...existing, source_kind: null, cefr_level: null, last_read_at: null, folder_id: null });
      expect(getLesson(existing.id, owner.id)).toMatchObject({ id: existing.id, source: 'web', level: 'unknown' });
      expect(getLesson(existing.id, 'different-person')).toBeNull();
      closeDatabase();
    }
  });

  it('rejects invalid selection without writing malformed imports', async () => {
    await request(app).post('/api/lessons').set('Cookie', owner.cookie)
      .send({format:'txt', text:'Test.', language:'german', level:'A9'}).expect(400);
    await request(app).post('/api/lessons/generate').set('Cookie', owner.cookie)
      .send({prompt:' ',language:'japanese',level:'A1'}).expect(400);
    await request(app).get('/api/lessons').set('Cookie', owner.cookie).query({source:'other'}).expect(400);
    const { body } = await request(app).get('/api/lessons').set('Cookie', owner.cookie);
    expect(body).toEqual([]);
  });
});
