import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';
import writingRouter from './writing';

vi.mock('../services/exercise-service', async (load) => {
  const actual = await load<typeof import('../services/exercise-service')>();
  return { ...actual, gradeExercise: vi.fn().mockResolvedValue({ record: { id: 'record', feedback: [] } }) };
});

function app() { const instance = express(); instance.use(express.json()); instance.use(attachUserContext); instance.use('/api/writing', writingRouter); return instance; }
describe('writing routes', () => {
  let directory: string; let a: string; let b: string; let aUserId: string;
  beforeEach(() => { directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-writing-route-')); getDatabase(path.join(directory, 'test.db')); const ua = createUser('writer-a', 'password123', 'admin'); aUserId = ua.id; const ub = createUser('writer-b', 'password123'); a = `lingq_session=${createSession(ua.id)}`; b = `lingq_session=${createSession(ub.id)}`; });
  afterEach(() => { closeDatabase(); fs.rmSync(directory, { recursive: true, force: true }); });
  it('denies anonymous access and rejects oversized drafts before an AI call', async () => {
    expect((await request(app()).get('/api/writing/records?language=german')).status).toBe(401);
    const response = await request(app()).post('/api/writing/proposed/submit').set('Cookie', a).send({ language: 'german', draft: 'x'.repeat(1001) });
    expect(response.status).toBe(400); expect(response.body.error).toContain('1000');
  });
  it('only returns records owned by the session user', async () => {
    const db = getDatabase();
    db.prepare("INSERT INTO writing_records (id, user_id, mode, language, draft) VALUES ('private', ?, 'proposed', 'german', 'secret')").run(aUserId);
    expect((await request(app()).get('/api/writing/records/private').set('Cookie', b)).status).toBe(404);
    expect((await request(app()).get('/api/writing/records/private').set('Cookie', a)).status).toBe(200);
  });
});
