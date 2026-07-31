/**
 * Multi-user Authorization & Data Isolation Tests
 * Validates that User B cannot read, modify, or delete User A's data,
 * returning 404/403 and leaving the database completely unchanged.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import lessonsRouter from './lessons';
import vocabularyRouter from './vocabulary';
import reviewRouter from './review';
import statisticsRouter from './statistics';
import settingsRouter from './settings';
import readingAidsRouter from './reading-aids';
import authRouter from './auth';
import { attachUserContext } from '../middleware/auth';
import { createUser, createSession } from '../services/auth-service';
import { importText } from '../services/import-service';
import { updateWordStatus, addDefinition } from '../services/vocabulary-service';
import { createPhrase } from '../services/phrase-service';
import { setImmersionSettings } from '../services/immersion-service';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/auth', authRouter);
  app.use('/api/lessons', lessonsRouter);
  app.use('/api', vocabularyRouter);
  app.use('/api/review', reviewRouter);
  app.use('/api/stats', statisticsRouter);
  app.use('/api/settings', settingsRouter);
  app.use('/api', readingAidsRouter);
  return app;
}

describe('Cross-User Authorization & Data Isolation (12+ Journeys)', () => {
  let dbPath: string;
  let userA: { id: string; cookie: string };
  let userB: { id: string; cookie: string };

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-iso-test-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);

    // Register User A (Admin) and User B (Member)
    const uA = createUser('user_a', 'password123', 'admin');
    const tokenA = createSession(uA.id);
    userA = { id: uA.id, cookie: `lingq_session=${tokenA}` };

    const uB = createUser('user_b', 'password123', 'member');
    const tokenB = createSession(uB.id);
    userB = { id: uB.id, cookie: `lingq_session=${tokenB}` };
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  // Test 1: User B cannot GET User A's lesson
  it('1. GET /api/lessons/:id — User B cannot read User A lesson (returns 404)', async () => {
    const app = makeApp();
    const lessonA = importText('Das ist ein Test.', 'german', 'Lesson A', userA.id);

    const res = await request(app)
      .get(`/api/lessons/${lessonA.id}`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(404);
    expect(res.body.error).toContain('未找到');
  });

  it('1b. GET /api/lessons/:id/reading-aids — User B cannot read User A lesson tokens', async () => {
    const app = makeApp();
    const lessonA = importText('Das ist ein geheimer Test.', 'german', 'Private Lesson', userA.id);

    const res = await request(app)
      .get(`/api/lessons/${lessonA.id}/reading-aids?aids=levelColor`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(404);
    expect(res.body).toHaveProperty('error');
  });

  // Test 2: User B cannot DELETE User A's lesson
  it('2. DELETE /api/lessons/:id — User B cannot delete User A lesson (returns 404, DB unchanged)', async () => {
    const app = makeApp();
    const lessonA = importText('Das ist ein Test.', 'german', 'Lesson A', userA.id);
    const db = getDatabase();

    const res = await request(app)
      .delete(`/api/lessons/${lessonA.id}`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(404);

    // DB verification: Lesson A still exists
    const stillExists = db.prepare('SELECT id FROM lessons WHERE id = ?').get(lessonA.id);
    expect(stillExists).toBeDefined();
  });

  // Test 3: User B's lesson list does NOT contain User A's lessons
  it('3. GET /api/lessons — User B lesson list is isolated from User A', async () => {
    const app = makeApp();
    importText('Content A', 'german', 'Title A', userA.id);
    importText('Content B', 'german', 'Title B', userB.id);

    const res = await request(app).get('/api/lessons').set('Cookie', userB.cookie);

    expect(res.status).toBe(200);
    expect(res.body.length).toBe(1);
    expect(res.body[0].title).toBe('Title B');
  });

  // Test 4: User B cannot simplify User A's lesson
  it('4. POST /api/lessons/:id/simplify — User B cannot AI-rewrite User A lesson', async () => {
    const app = makeApp();
    const lessonA = importText('Komplizierter Satz.', 'german', 'Title A', userA.id);

    const res = await request(app)
      .post(`/api/lessons/${lessonA.id}/simplify`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(404);
  });

  // Test 5: User B updating word status does NOT alter User A's word level
  it('5. PUT /api/words/:word/status — User B updating word status leaves User A word unchanged', async () => {
    const app = makeApp();
    updateWordStatus('Buch', 'german', 3, userA.id);

    const res = await request(app)
      .put('/api/words/Buch/status')
      .set('Cookie', userB.cookie)
      .send({ language: 'german', level: 1 });

    expect(res.status).toBe(200);
    expect(res.body.level).toBe(1);

    // DB verification: User A's word is still level 3
    const db = getDatabase();
    const rowA = db
      .prepare('SELECT level FROM words WHERE text = ? AND user_id = ?')
      .get('Buch', userA.id) as any;
    expect(rowA.level).toBe(3);
  });

  // Test 6: User B adding definition does not affect User A's definitions
  it('6. POST /api/words/:word/definition — User B definition isolation', async () => {
    const app = makeApp();
    addDefinition('Buch', 'german', 'Book (User A)', userA.id);

    await request(app)
      .post('/api/words/Buch/definition')
      .set('Cookie', userB.cookie)
      .send({ language: 'german', definition: 'Book (User B)' });

    const db = getDatabase();
    const defsA = db
      .prepare('SELECT definition FROM word_definitions WHERE word_text = ? AND user_id = ?')
      .all('Buch', userA.id) as any[];

    expect(defsA.length).toBe(1);
    expect(defsA[0].definition).toBe('Book (User A)');
  });

  // Test 7: User B vocabulary list does not leak User A words
  it('7. GET /api/vocabulary/:language — User B vocabulary view excludes User A words', async () => {
    const app = makeApp();
    addDefinition('Apfel', 'german', 'Apple', userA.id);
    addDefinition('Birne', 'german', 'Pear', userB.id);

    const res = await request(app)
      .get('/api/vocabulary/german')
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(200);
    expect(res.body.words.length).toBe(1);
    expect(res.body.words[0].text).toBe('Birne');
  });

  // Test 8: User B cannot create phrase in User A's lesson
  it('8. POST /api/phrases — User B phrase creation fails for User A lesson', async () => {
    const app = makeApp();
    const lessonA = importText('Ein schöner Tag.', 'german', 'Title A', userA.id);

    const res = await request(app)
      .post('/api/phrases')
      .set('Cookie', userB.cookie)
      .send({
        lessonId: lessonA.id,
        startPosition: 0,
        endPosition: 1,
        language: 'german',
      });

    // Returns error because lessonA tokens are not owned by userB or query checks
    expect([400, 404, 500].includes(res.status)).toBe(true);
  });

  // Test 9: User B phrase query returns 0 phrases for User A lesson
  it('9. GET /api/phrases/:lessonId — User B gets empty list for User A lesson', async () => {
    const app = makeApp();
    const lessonA = importText('Ein schöner Tag.', 'german', 'Title A', userA.id);
    createPhrase(lessonA.id, 0, 1, 'german', userA.id);

    const res = await request(app)
      .get(`/api/phrases/${lessonA.id}`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(200);
    expect(res.body.length).toBe(0);
  });

  // Test 10: User B cannot DELETE User A's phrase
  it('10. DELETE /api/phrases/:phraseId — User B cannot delete User A phrase', async () => {
    const app = makeApp();
    const lessonA = importText('Ein schöner Tag.', 'german', 'Title A', userA.id);
    const phraseA = createPhrase(lessonA.id, 0, 1, 'german', userA.id);

    const res = await request(app)
      .delete(`/api/phrases/${phraseA.id}`)
      .set('Cookie', userB.cookie);

    expect([404, 500].includes(res.status)).toBe(true);

    // DB verification: phrase A still exists
    const db = getDatabase();
    const stillExists = db.prepare('SELECT id FROM phrases WHERE id = ?').get(phraseA.id);
    expect(stillExists).toBeDefined();
  });

  // Test 11: User B due flashcards queue excludes User A due cards
  it('11. GET /api/review/:language — Flashcard queue isolation', async () => {
    const app = makeApp();
    updateWordStatus('Hund', 'german', 2, userA.id);
    updateWordStatus('Katze', 'german', 2, userB.id);

    const db = getDatabase();
    db.prepare("UPDATE review_records SET next_review_date = '2000-01-01 00:00:00'").run();

    const res = await request(app)
      .get('/api/review/german')
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(200);
    const words = res.body.map((c: any) => c.word);
    expect(words).toContain('Katze');
    expect(words).not.toContain('Hund');
  });


  // Test 12: User B review result does not affect User A review records
  it('12. POST /api/review/:word/result — Review result isolation', async () => {
    const app = makeApp();
    updateWordStatus('Hund', 'german', 2, userA.id);

    const res = await request(app)
      .post('/api/review/Hund/result')
      .set('Cookie', userB.cookie)
      .send({ language: 'german', result: 'remembered' });

    expect(res.status).toBe(200);

    // Verify User A's review record was not mutated by User B's call
    const db = getDatabase();
    const recA = db
      .prepare('SELECT consecutive_correct FROM review_records WHERE word_text = ? AND user_id = ?')
      .get('Hund', userA.id) as any;
    expect(recA.consecutive_correct).toBe(0);
  });

  // Test 13: Client-supplied user_id in request body is strictly ignored
  it('13. Security: Client-supplied user_id in body is ignored (ownership stays with session user)', async () => {
    const app = makeApp();
    const res = await request(app)
      .post('/api/lessons')
      .set('Cookie', userB.cookie)
      .send({
        format: 'txt',
        language: 'german',
        title: 'Spoofed Lesson',
        text: 'Trauma content',
        user_id: userA.id, // Attempting to spoof user_id
      });

    expect(res.status).toBe(201);
    const db = getDatabase();
    const created = db.prepare('SELECT user_id FROM lessons WHERE id = ?').get(res.body.id) as any;
    // Ownership MUST be userB, NOT userA!
    expect(created.user_id).toBe(userB.id);
    expect(created.user_id).not.toBe(userA.id);
  });

  // Test 14: Settings isolation
  it('14. PUT /api/settings/immersion/:language — Immersion settings isolation', async () => {
    const app = makeApp();
    setImmersionSettings('german', false, 50, userA.id);

    await request(app)
      .put('/api/settings/immersion/german')
      .set('Cookie', userB.cookie)
      .send({ enabled: false, threshold: 80 });

    const getResA = await request(app)
      .get('/api/settings/immersion/german')
      .set('Cookie', userA.cookie);

    expect(getResA.body.threshold).toBe(50);
  });
});
