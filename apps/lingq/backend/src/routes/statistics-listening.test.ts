import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';
import statisticsRouter from './statistics';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/stats', statisticsRouter);
  return app;
}

let dir: string;
let dbPath: string;
let userA: { id: string; cookie: string };
let userB: { id: string; cookie: string };

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-listening-route-'));
  dbPath = path.join(dir, 'test.db');
  getDatabase(dbPath);
  const a = createUser('listener_a', 'password123', 'member');
  const b = createUser('listener_b', 'password123', 'member');
  userA = { id: a.id, cookie: `langrock_session=${createSession(a.id)}` };
  userB = { id: b.id, cookie: `langrock_session=${createSession(b.id)}` };
});

afterEach(() => {
  closeDatabase();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('listening time statistics routes', () => {
  it('requires authentication', async () => {
    const res = await request(makeApp()).post('/api/stats/listening').send({
      eventId: 'event-1', language: 'japanese', deltaSec: 15,
    });
    expect(res.status).toBe(401);
  });

  it.each([
    { language: 'japanese', deltaSec: 15 },
    { eventId: 'event-1', language: 'klingon', deltaSec: 15 },
    { eventId: 'event-1', language: 'japanese', deltaSec: 0 },
    { eventId: 'event-1', language: 'japanese', deltaSec: 301 },
    { eventId: 'event-1', language: 'japanese', deltaSec: 1.5 },
  ])('rejects invalid payload %#', async body => {
    const res = await request(makeApp())
      .post('/api/stats/listening')
      .set('Cookie', userA.cookie)
      .send(body);
    expect(res.status).toBe(400);
  });

  it('records idempotently and returns the cumulative total', async () => {
    const app = makeApp();
    const first = await request(app)
      .post('/api/stats/listening')
      .set('Cookie', userA.cookie)
      .send({ eventId: 'event-1', language: 'japanese', deltaSec: 15 });
    expect(first.status).toBe(200);
    expect(first.body.listenSeconds).toBe(15);

    const retry = await request(app)
      .post('/api/stats/listening')
      .set('Cookie', userA.cookie)
      .send({ eventId: 'event-1', language: 'japanese', deltaSec: 15 });
    expect(retry.body.listenSeconds).toBe(15);

    const second = await request(app)
      .post('/api/stats/listening')
      .set('Cookie', userA.cookie)
      .send({ eventId: 'event-2', language: 'japanese', deltaSec: 30 });
    expect(second.body.listenSeconds).toBe(45);
  });

  it('includes listenSeconds in language stats and isolates users', async () => {
    const app = makeApp();
    await request(app)
      .post('/api/stats/listening')
      .set('Cookie', userA.cookie)
      .send({ eventId: 'event-1', language: 'japanese', deltaSec: 15 });

    const statsA = await request(app).get('/api/stats/japanese').set('Cookie', userA.cookie);
    expect(statsA.status).toBe(200);
    expect(statsA.body.listenSeconds).toBe(15);

    const statsB = await request(app).get('/api/stats/japanese').set('Cookie', userB.cookie);
    expect(statsB.body.listenSeconds).toBe(0);
  });
});
