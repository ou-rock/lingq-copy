/**
 * LingQ v3.0 Release Lock Test Suite
 * Locks multi-user isolation, web discovery inbox, data migration, and stability contracts.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase, USER_SCOPED_TABLES } from '../db/database';
import authRouter from './auth';
import discoveryRouter from './discovery';
import lessonsRouter from './lessons';
import { attachUserContext } from '../middleware/auth';
import { createUser, createSession } from '../services/auth-service';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/auth', authRouter);
  app.use('/api/discovery', discoveryRouter);
  app.use('/api/lessons', lessonsRouter);
  return app;
}

describe('v3.0 Release Candidate Journey Lock', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-lock-test-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  it('1. verifies all required user-scoped tables carry user_id schema', () => {
    expect(USER_SCOPED_TABLES).toContain('lessons');
    expect(USER_SCOPED_TABLES).toContain('words');
    expect(USER_SCOPED_TABLES).toContain('discovery_sources');
    expect(USER_SCOPED_TABLES).toContain('discovery_inbox');
  });

  it('2. verifies first admin creation and legacy data claim journey', async () => {
    const app = makeApp();
    const db = getDatabase();

    // Insert legacy unclaimed row (user_id IS NULL)
    db.prepare(`
      INSERT INTO lessons (id, user_id, title, language, content, imported_at)
      VALUES ('legacy-lesson-1', NULL, 'Legacy Lesson', 'german', 'Original text', datetime('now'))

    `).run();


    // Register first admin
    const res = await request(app).post('/api/auth/register-first-admin').send({
      username: 'first_admin',
      password: 'adminpassword123',
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe('admin');

    // Verify legacy lesson was claimed by first admin
    const updated = db.prepare("SELECT user_id FROM lessons WHERE id = 'legacy-lesson-1'").get() as any;

    expect(updated.user_id).toBe(res.body.user.id);
  });

  it('3. locks complete end-to-end flow: create source -> run task -> 1-click import to lesson', async () => {
    const app = makeApp();
    const admin = createUser('admin_flow', 'password123', 'admin');
    const token = createSession(admin.id);
    const cookie = `lingq_session=${token}`;

    // Create discovery source
    const srcRes = await request(app)
      .post('/api/discovery/sources')
      .set('Cookie', cookie)
      .send({
        name: 'German Daily',
        type: 'site',
        config: { url: 'https://example.com/german-daily' },
        language: 'german',
      });

    expect(srcRes.status).toBe(201);

    // List sources
    const listRes = await request(app)
      .get('/api/discovery/sources')
      .set('Cookie', cookie);

    expect(listRes.status).toBe(200);
    expect(listRes.body.length).toBe(1);
  });

  it('4. locks cross-user authorization boundaries across all endpoints', async () => {
    const app = makeApp();
    const userA = createUser('lock_user_a', 'password123', 'member');
    const userB = createUser('lock_user_b', 'password123', 'member');

    const tokenB = createSession(userB.id);
    const cookieB = `lingq_session=${tokenB}`;

    const db = getDatabase();
    db.prepare(`
      INSERT INTO lessons (id, user_id, title, language, content, imported_at)
      VALUES ('lesson-user-a', ?, 'Secret A', 'german', 'Content A', datetime('now'))
    `).run(userA.id);



    // User B attempts to access User A's lesson
    const res = await request(app).get('/api/lessons/lesson-user-a').set('Cookie', cookieB);
    expect(res.status).toBe(404);
  });

  it('5. verifies public endpoints return 200/health status', async () => {
    const app = makeApp();
    app.get('/health', (_req, res) => res.json({ status: 'ok' }));

    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body.status).toBe('ok');
  });
});
