import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../server';
import { getDatabase, closeDatabase } from '../db/database';
import { importText } from './import-service';
import { getDueCards } from './review-service';
import { listInbox } from './discovery-service';
import { lookupWord } from './dictionary-service';

vi.mock('./llm-client', async (original) => ({
  ...await original<typeof import('./llm-client')>(),
  chat: vi.fn().mockRejectedValue(new Error('offline fixture')),
}));

let browser: ReturnType<typeof request.agent>;
let owner: string;

beforeEach(async () => {
  getDatabase(':memory:');
  browser = request.agent(app);
  const account = await browser.post('/api/auth/register-first-admin')
    .send({ username: 'learner', password: 'test-only-reader' }).expect(201);
  owner = account.body.user.id;
});
afterEach(closeDatabase);

it('only archives unread items for the displayed language', async () => {
  const db = getDatabase();
  for (const language of ['german', 'japanese']) {
    db.prepare("INSERT INTO discovery_sources (id,user_id,type,name,config,language) VALUES (?,?,'rss',?,'{}',?)")
      .run(language, owner, language, language);
    db.prepare("INSERT INTO discovery_inbox (id,user_id,source_id,url,url_hash,title,summary,difficulty_level,language,content) VALUES (?,?,?,'fixture',?,?,'txt','A1',?,'txt')")
      .run(language, owner, language, language, language, language);
  }
  await browser.post('/api/discovery/inbox/clear-unread').query({ language: 'german' }).expect(200);
  expect(listInbox(owner, undefined, 'unread').map(item => item.language)).toEqual(['japanese']);
  await browser.post('/api/discovery/inbox/clear-unread').expect(400);
});

it('returns only due learning words in the review filter and retains future cards under all', async () => {
  for (const word of ['future', 'today']) {
    await browser.put('/api/words/' + word + '/status').send({ language: 'german', level: 2 }).expect(200);
  }
  const setDate = getDatabase().prepare('UPDATE review_records SET next_review_date=? WHERE word_text=?');
  setDate.run('2099-01-01', 'future');
  setDate.run('2000-01-01', 'today');
  const vocabulary = (await browser.get('/api/vocabulary/german?filter=review').expect(200)).body;
  expect(vocabulary.words.map((word: {text: string}) => word.text)).toEqual(['today']);
  expect(vocabulary.total).toBe(1);
  expect((await browser.get('/api/vocabulary/german').expect(200)).body.total).toBe(2);
});

it.each(['definition', 'status'])('retains the selected lesson occurrence when saving %s', async (operation) => {
  const db = getDatabase();
  const course = importText('Erste Bank. Zweite Bank.', 'german', 'Test', owner);
  const rows = db.prepare("SELECT position FROM lesson_tokens WHERE lesson_id=? AND text='Bank' ORDER BY position").all(course.id) as { position: number }[];
  const origin = { lessonId: course.id, position: rows[1].position };
  for (let i=0;i<2;i++) {
    if (operation === 'definition') await browser.post('/api/words/Bank/definition')
      .send({ language:'german', definition:'银行', origin }).expect(201);
    else await browser.put('/api/words/Bank/status').send({ language:'german', level:2, origin }).expect(200);
  }
  db.prepare("UPDATE review_records SET next_review_date='2000-01-01'").run();
  expect(getDueCards('german', owner)[0].contextSentence).toMatch(/Zweite Bank/);
  expect(db.prepare('SELECT count(*) AS n FROM word_contexts').get()).toEqual({n:1});
});

it('makes a reselected example current without duplicating or losing previous examples', async () => {
  const course = importText('Erste Bank. Zweite Bank.', 'german', 'Test', owner);
  const db = getDatabase();
  const positions = db.prepare("SELECT position FROM lesson_tokens WHERE lesson_id=? AND text='Bank' ORDER BY position")
    .all(course.id) as {position: number}[];
  for (const selected of [positions[0], positions[1], positions[0]]) {
    await browser.put('/api/words/Bank/status').send({
      language: 'german', level: 2, origin: {lessonId: course.id, position: selected.position},
    }).expect(200);
  }
  db.prepare("UPDATE review_records SET next_review_date='2000-01-01'").run();
  expect(getDueCards('german', owner)[0].contextSentence).toBe('Erste Bank.');
  expect(db.prepare('SELECT count(*) AS n FROM word_contexts').get()).toEqual({n:2});
});

it('exposes provider errors separately from savable definitions', async () => {
  const result = (await lookupWord('Bank', 'german')).find(item=> item.type==='api')!;
  expect(result.definitions).toEqual([]);
  expect(result).toHaveProperty('error');
});
