import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import authRouter from './auth';
import { attachUserContext, requireSameOrigin } from '../middleware/auth';
import { createUser } from '../services/auth-service';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api', requireSameOrigin);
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

  describe('PATCH /api/auth/account/credentials', () => {
    const endpoint = '/api/auth/account/credentials';
    const credentials = { username: 'owner', password: 'current-test-password' };
    const rename = { username: '  Owner  ', currentPassword: credentials.password };

    function setup() {
      const app = makeApp();
      const admin = createUser(credentials.username, credentials.password, 'admin');
      const member = createUser('member', 'member-test-password');
      return { app, admin, member };
    }

    it('renames the original account, rotates its sessions and keeps its lessons and progress', async () => {
      const { app, admin, member } = setup();
      const db = getDatabase();
      db.prepare('INSERT INTO lessons (id, user_id, title, language, content) VALUES (?, ?, ?, ?, ?)')
        .run('owned-lesson', admin.id, 'Private lesson', 'german', 'Inhalt');
      db.prepare('INSERT INTO words (user_id, text, language, level) VALUES (?, ?, ?, ?)')
        .run(admin.id, 'Haus', 'german', 3);
      const first = request.agent(app);
      const second = request.agent(app);
      const other = request.agent(app);
      const login = await first.post('/api/auth/login').send(credentials).expect(200);
      await second.post('/api/auth/login').send(credentials).expect(200);
      await other.post('/api/auth/login').send({ username: member.username, password: 'member-test-password' }).expect(200);

      const updated = await first.patch(endpoint).send(rename).expect(200);
      expect(updated.body).toEqual({ user: {
        ...admin, username: 'Owner', updatedAt: expect.any(String), authProviders: ['password'],
      } });
      expect(updated.headers['set-cookie']).toHaveLength(1);
      expect(updated.headers['set-cookie'][0]).toMatch(/^langrock_session=.*; HttpOnly; SameSite=Lax$/);
      expect((await first.get('/api/auth/me').expect(200)).body.user.id).toBe(admin.id);
      await request(app).get('/api/auth/me').set('Cookie', login.headers['set-cookie'][0]).expect(401);
      await second.get('/api/auth/me').expect(401);
      expect((await other.get('/api/auth/me').expect(200)).body.user.id).toBe(member.id);
      expect(db.prepare('SELECT user_id FROM lessons WHERE id = ?').get('owned-lesson')).toEqual({ user_id: admin.id });
      expect(db.prepare('SELECT user_id, level FROM words WHERE text = ?').get('Haus'))
        .toEqual({ user_id: admin.id, level: 3 });

      await first.post('/api/auth/logout').expect(200);
      await first.get('/api/auth/me').expect(401);
      await first.post('/api/auth/login').send(credentials).expect(401);
      const signedIn = await first.post('/api/auth/login').send({ ...credentials, username: 'Owner' }).expect(200);
      expect(signedIn.body.user.id).toBe(admin.id);
    });

    it('sets a valid new password and uses the same case-sensitive uniqueness as registration', async () => {
      const { app, admin } = setup();
      createUser('Target', 'unrelated-password');
      const browser = request.agent(app);
      await browser.post('/api/auth/login').send(credentials).expect(200);
      await browser.patch(endpoint).send({ ...rename, username: 'target', newPassword: 'changed-password' }).expect(200);
      await browser.post('/api/auth/logout').expect(200);
      await browser.post('/api/auth/login').send({ ...credentials, username: 'target' }).expect(401);
      const login = await browser.post('/api/auth/login')
        .send({ username: 'target', password: 'changed-password' }).expect(200);
      expect(login.body.user.id).toBe(admin.id);
    });

    it('keeps credentials and sessions intact after invalid or unauthorized requests', async () => {
      const { app, admin, member } = setup();
      const browser = request.agent(app);
      await browser.post('/api/auth/login').send(credentials).expect(200);
      await request(app).patch(endpoint).send(rename).expect(401);
      const other = request.agent(app);
      await other.post('/api/auth/login').send({ username: member.username, password: 'member-test-password' }).expect(200);
      await other.patch(endpoint).send({ ...rename, currentPassword: 'member-test-password' }).expect(403);
      await browser.patch(endpoint).set('Origin', 'https://unrelated.example').send(rename).expect(403);
      await browser.patch(endpoint).send({ ...rename, userId: member.id }).expect(400);
      await browser.patch(endpoint).send({ ...rename, currentPassword: 'incorrect' }).expect(400);
      await browser.patch(endpoint).send({ ...rename, username: ' a ' }).expect(400);
      await browser.patch(endpoint).send({ ...rename, newPassword: 'rock' }).expect(400);
      await browser.patch(endpoint).send({ ...rename, newPassword: null }).expect(400);
      await browser.patch(endpoint).send({ ...rename, username: ' member ', newPassword: 'unused-password' }).expect(409);
      expect((await browser.get('/api/auth/me').expect(200)).body.user).toMatchObject(admin);
      expect((await other.get('/api/auth/me').expect(200)).body.user).toMatchObject(member);
      await request(app).post('/api/auth/login').send(credentials).expect(200);

      getDatabase().prepare('UPDATE users SET password_enabled = 0 WHERE id = ?').run(admin.id);
      await browser.patch(endpoint).send(rename).expect(403);
      expect((await browser.get('/api/auth/me').expect(200)).body.user.username).toBe(admin.username);
    });

    it('accepts only one of two updates using the same starting session', async () => {
      const { app } = setup();
      const login = await request(app).post('/api/auth/login').send(credentials).expect(200);
      const responses = await Promise.all(['first', 'second'].map(username => request(app)
        .patch(endpoint).set('Cookie', login.headers['set-cookie'][0]).send({ ...rename, username })));
      expect(responses.map(response => response.status).sort()).toEqual([200, 401]);
      const winner = responses.find(response => response.status === 200)!;
      await request(app).post('/api/auth/login').send({ ...credentials, username: winner.body.user.username }).expect(200);
    });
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
