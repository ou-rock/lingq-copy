import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import authRouter from './auth';
import { attachUserContext } from '../middleware/auth';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/auth', authRouter);
  return app;
}

describe('Auth API & First Admin Setup', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-auth-test-'));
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

  it('reports setupRequired = true on fresh database', async () => {
    const res = await request(makeApp()).get('/api/auth/setup-status');
    expect(res.status).toBe(200);
    expect(res.body.setupRequired).toBe(true);
  });

  it('does not expose administrator actions before first-admin setup', async () => {
    const res = await request(makeApp())
      .post('/api/auth/admin/users')
      .send({ username: 'intruder', password: 'password123', role: 'admin' });

    expect(res.status).toBe(401);
    expect(res.body.error).toContain('登录');
  });

  it('registers first admin and claims legacy data', async () => {
    const app = makeApp();
    const db = getDatabase();

    // Insert legacy row with user_id = NULL
    db.prepare("INSERT INTO lessons (id, title, language, content) VALUES ('l1', 'Legacy Title', 'german', 'Inhalt')").run();

    const res = await request(app)
      .post('/api/auth/register-first-admin')
      .send({ username: 'admin1', password: 'password123' });

    expect(res.status).toBe(201);
    expect(res.body.user.username).toBe('admin1');
    expect(res.body.user.role).toBe('admin');
    expect(res.body.token).toBeUndefined();
    expect(res.headers['set-cookie']).toBeDefined();

    // Verify setupRequired is now false
    const statusRes = await request(app).get('/api/auth/setup-status');
    expect(statusRes.body.setupRequired).toBe(false);

    // Verify legacy data was claimed by admin1
    const claimedLesson = db.prepare('SELECT user_id FROM lessons WHERE id = ?').get('l1') as any;
    expect(claimedLesson.user_id).toBe(res.body.user.id);
  });

  it('prevents second registration of first admin', async () => {
    const app = makeApp();
    await request(app)
      .post('/api/auth/register-first-admin')
      .send({ username: 'admin1', password: 'password123' });

    const second = await request(app)
      .post('/api/auth/register-first-admin')
      .send({ username: 'admin2', password: 'password123' });

    expect(second.status).toBe(400);
    expect(second.body.error).toContain('已完成初始化');
  });

  it('handles login, session cookie, and logout', async () => {
    const app = makeApp();
    await request(app)
      .post('/api/auth/register-first-admin')
      .send({ username: 'admin1', password: 'password123' });

    const loginRes = await request(app)
      .post('/api/auth/login')
      .send({ username: 'admin1', password: 'password123' });

    expect(loginRes.status).toBe(200);
    expect(loginRes.body.user.username).toBe('admin1');
    expect(loginRes.body.token).toBeUndefined();
    const cookie = loginRes.headers['set-cookie'][0];

    const meRes = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user.username).toBe('admin1');

    const logoutRes = await request(app).post('/api/auth/logout').set('Cookie', cookie);
    expect(logoutRes.status).toBe(200);

    const meResAfter = await request(app).get('/api/auth/me').set('Cookie', cookie);
    expect(meResAfter.status).toBe(401);
  });

  it('admin can create member user, toggle status, and reset password', async () => {
    const app = makeApp();
    const adminReg = await request(app)
      .post('/api/auth/register-first-admin')
      .send({ username: 'admin1', password: 'password123' });

    const cookie = adminReg.headers['set-cookie'][0];

    // Create member user
    const createRes = await request(app)
      .post('/api/auth/admin/users')
      .set('Cookie', cookie)
      .send({ username: 'member1', password: 'memberpass123', role: 'member' });

    expect(createRes.status).toBe(201);
    expect(createRes.body.username).toBe('member1');
    const memberId = createRes.body.id;

    // List users
    const listRes = await request(app).get('/api/auth/admin/users').set('Cookie', cookie);
    expect(listRes.body.length).toBe(2);

    // Disable member user
    const disableRes = await request(app)
      .put(`/api/auth/admin/users/${memberId}/status`)
      .set('Cookie', cookie)
      .send({ status: 'disabled' });
    expect(disableRes.body.status).toBe('disabled');

    // Attempt login as disabled member fails
    const disabledLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'member1', password: 'memberpass123' });
    expect(disabledLogin.status).toBe(401);

    // Enable member back and reset password
    await request(app)
      .put(`/api/auth/admin/users/${memberId}/status`)
      .set('Cookie', cookie)
      .send({ status: 'active' });

    await request(app)
      .put(`/api/auth/admin/users/${memberId}/reset-password`)
      .set('Cookie', cookie)
      .send({ newPassword: 'newpassword456' });

    const newLogin = await request(app)
      .post('/api/auth/login')
      .send({ username: 'member1', password: 'newpassword456' });
    expect(newLogin.status).toBe(200);
  });
});
