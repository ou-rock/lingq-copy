/**
 * End-to-end check of POST /api/lessons/:id/simplify through the real router.
 * The DeepSeek call is stubbed, so this uses no API quota.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import { importText } from '../services/import-service';
import { TITLE_SUFFIX } from '../services/rewrite-service';
import lessonsRouter from './lessons';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/lessons', lessonsRouter);
  return app;
}

describe('POST /api/lessons/:id/simplify', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-simplify-route-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    vi.unstubAllGlobals();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  it('returns 201 with the newly created lesson', async () => {
    const original = importText('Ein langer komplizierter Satz.', 'german', 'Titel');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'Ein kurzer Satz.' } }] }),
      })
    );

    const res = await request(makeApp()).post(`/api/lessons/${original.id}/simplify`);

    expect(res.status).toBe(201);
    expect(res.body.id).toBeTruthy();
    expect(res.body.id).not.toBe(original.id);
    expect(res.body.title).toBe(`Titel${TITLE_SUFFIX}`);
    expect(res.body.language).toBe('german');
    expect(res.body).toHaveProperty('knownWordCount');
    expect(res.body).toHaveProperty('truncated');
  });

  it('returns 200 and reuses the existing version on a repeat call', async () => {
    const original = importText('Ein langer komplizierter Satz.', 'german', 'Titel');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ choices: [{ message: { content: 'Ein kurzer Satz.' } }] }),
      })
    );
    const app = makeApp();

    const first = await request(app).post(`/api/lessons/${original.id}/simplify`);
    expect(first.status).toBe(201);
    expect(first.body.reused).toBe(false);

    const second = await request(app).post(`/api/lessons/${original.id}/simplify`);
    expect(second.status).toBe(200);
    expect(second.body.reused).toBe(true);
    expect(second.body.id).toBe(first.body.id);
  });

  it('returns 404 for an unknown lesson', async () => {
    const res = await request(makeApp()).post('/api/lessons/nope/simplify');
    expect(res.status).toBe(404);
    // Both keys are sent so the frontend client can read either
    expect(res.body.error).toBeTruthy();
    expect(res.body.message).toBeTruthy();
  });

  it('returns 400 when the lesson is already a simplified version', async () => {
    const lesson = importText('Text.', 'german', `Titel${TITLE_SUFFIX}`);
    const res = await request(makeApp()).post(`/api/lessons/${lesson.id}/simplify`);
    expect(res.status).toBe(400);
    expect(res.body.message).toContain('认知极简版');
  });

  it('propagates an upstream failure with a readable message', async () => {
    const lesson = importText('Text.', 'german', 'Titel');
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'boom' })
    );

    const res = await request(makeApp()).post(`/api/lessons/${lesson.id}/simplify`);
    // 502: the shared LLM client exhausted every configured provider.
    expect(res.status).toBe(502);
    expect(res.body.message).toMatch(/失败/);
  });

  it('does not shadow the existing DELETE and GET routes', async () => {
    const lesson = importText('Text.', 'german', 'Titel');
    const app = makeApp();

    const get = await request(app).get(`/api/lessons/${lesson.id}`);
    expect(get.status).toBe(200);

    const del = await request(app).delete(`/api/lessons/${lesson.id}`);
    expect(del.status).toBe(200);
  });
});
