import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';
import { importText } from '../services/import-service';
import { updateWordStatus } from '../services/vocabulary-service';
import lessonsRouter from './lessons';
import closureRouter from './closure';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api', closureRouter);
  app.use('/api/lessons', lessonsRouter);
  return app;
}

describe('Progressive Reading & AI Closure HTTP Routes', () => {
  let tmpDir: string;
  let dbPath: string;
  let userA: { id: string; cookie: string };
  let userB: { id: string; cookie: string };

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-closure-route-'));
    dbPath = path.join(tmpDir, 'test.db');
    getDatabase(dbPath);

    const a = createUser('closure_a', 'password123', 'member');
    userA = { id: a.id, cookie: `lingq_session=${createSession(a.id)}` };
    const b = createUser('closure_b', 'password123', 'member');
    userB = { id: b.id, cookie: `lingq_session=${createSession(b.id)}` };
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('completes preview -> commit -> latest -> summary?closureStage flow and enforces multi-user 404 isolation', async () => {
    const app = makeApp();
    const lessonA1 = importText('Das Haus ist groß. Der Garten ist schön.', 'german', 'Haus A', userA.id);
    const lessonA2 = importText('Das Buch ist neu.', 'german', 'Buch A', userA.id);
    const lessonB = importText('Die Katze schläft.', 'german', 'Katze B', userB.id);

    // Focus blockers
    const blockersRes = await request(app)
      .get(`/api/lessons/${lessonA1.id}/focus-blockers`)
      .set('Cookie', userA.cookie);
    expect(blockersRes.status).toBe(200);
    expect(blockersRes.body.lessonId).toBe(lessonA1.id);
    expect(Array.isArray(blockersRes.body.allBlockers)).toBe(true);

    // Isolation: User B cannot access User A's focus blockers or closure
    const bBlockers = await request(app)
      .get(`/api/lessons/${lessonA1.id}/focus-blockers`)
      .set('Cookie', userB.cookie);
    expect(bBlockers.status).toBe(404);

    const bPreview = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/preview`)
      .set('Cookie', userB.cookie)
      .send({ visitedPages: [0] });
    expect(bPreview.status).toBe(404);

    // Preview for User A
    const prevRes = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/preview`)
      .set('Cookie', userA.cookie)
      .send({
        visitedPages: [0],
        dwellMsPerPage: { '0': 5000 },
        lookedUpWords: [{ word: 'Garten', count: 1 }],
        translatedSentences: [],
      });
    expect(prevRes.status).toBe(200);
    expect(prevRes.body.lessonId).toBe(lessonA1.id);
    expect([1, 2, 3]).toContain(prevRes.body.recommendedStage);

    // Validation error on invalid stage
    const badCommit = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/commit`)
      .set('Cookie', userA.cookie)
      .send({ stage: 9, trajectory: { visitedPages: [0] } });
    expect(badCommit.status).toBe(400);

    // Commit Stage 1 closure
    const commitRes = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/commit`)
      .set('Cookie', userA.cookie)
      .send({
        stage: 1,
        selfRating: 'gist',
        trajectory: {
          visitedPages: [0],
          dwellMsPerPage: { '0': 5000 },
          lookedUpWords: [{ word: 'Garten', count: 1 }],
          translatedSentences: [],
        },
        carryOverWords: ['Garten'],
      });
    expect(commitRes.status).toBe(201);
    expect(commitRes.body.closure.stage).toBe(1);
    expect(commitRes.body.seedWords).toEqual(['Garten']);

    // Latest closure endpoint
    const latestRes = await request(app)
      .get(`/api/lessons/${lessonA1.id}/closure/latest`)
      .set('Cookie', userA.cookie);
    expect(latestRes.status).toBe(200);
    expect(latestRes.body.closure.stage).toBe(1);

    // Summary filtering: closed vs unread vs stage1 vs revisit
    const closedSum = await request(app)
      .get('/api/lessons/summary?closureStage=closed')
      .set('Cookie', userA.cookie);
    expect(closedSum.status).toBe(200);
    expect(closedSum.body.items.map((x: any) => x.id)).toEqual([lessonA1.id]);

    const unreadSum = await request(app)
      .get('/api/lessons/summary?closureStage=unread')
      .set('Cookie', userA.cookie);
    expect(unreadSum.status).toBe(200);
    expect(unreadSum.body.items.map((x: any) => x.id)).toEqual([lessonA2.id]);

    // Invalid closureStage query returns 400
    const badFilter = await request(app)
      .get('/api/lessons/summary?closureStage=bogus')
      .set('Cookie', userA.cookie);
    expect(badFilter.status).toBe(400);

    // Master words so lessonA1 becomes revisit-ready
    updateWordStatus('Haus', 'german', 4, userA.id);
    updateWordStatus('groß', 'german', 4, userA.id);
    updateWordStatus('Garten', 'german', 4, userA.id);
    updateWordStatus('schön', 'german', 4, userA.id);

    const revisitSum = await request(app)
      .get('/api/lessons/summary?closureStage=revisit')
      .set('Cookie', userA.cookie);
    expect(revisitSum.status).toBe(200);
    expect(revisitSum.body.items.map((x: any) => x.id)).toEqual([lessonA1.id]);
    expect(revisitSum.body.items[0].closure.revisitReady).toBe(true);

    // User B still sees only lessonB, no leaked closures
    const userBSum = await request(app)
      .get('/api/lessons/summary?closureStage=closed')
      .set('Cookie', userB.cookie);
    expect(userBSum.status).toBe(200);
    expect(userBSum.body.items).toHaveLength(0);
    expect(lessonB.id).toBeTruthy();

    // Micro-activation & gist quiz endpoints
    const microRes = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/micro-activation`)
      .set('Cookie', userA.cookie)
      .send({ seeds: [{ word: 'Garten', gloss: '花园' }] });
    expect(microRes.status).toBe(200);
    expect(microRes.body.cards).toHaveLength(1);

    const quizRes = await request(app)
      .get(`/api/lessons/${lessonA1.id}/closure/gist-quiz`)
      .set('Cookie', userA.cookie);
    expect(quizRes.status).toBe(200);
    expect(quizRes.body.quiz.options).toHaveLength(4);

    const badQuizAns = await request(app)
      .post(`/api/lessons/${lessonA1.id}/closure/gist-quiz/answer`)
      .set('Cookie', userA.cookie)
      .send({ selectedIndex: 7 });
    expect(badQuizAns.status).toBe(400);
  });
});
