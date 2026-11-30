import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import reader from '../server';
import { closeDatabase, getDatabase } from '../db/database';
import { createSession, createUser, resetPassword, setUserStatus } from '../services/auth-service';

const app = express();
app.use('/reader', reader);

const prefix = '/reader/api/auth/local-scan';
type Browser = ReturnType<typeof request.agent>;
let dbPath: string;

async function begin(browser: Browser) {
  const response = await browser.post(prefix + '/start').expect(201);
  const deviceCookie = response.headers['set-cookie'][0];
  expect(deviceCookie).toMatch(/langrock_scan_device=[\w-]{43};/);
  expect(deviceCookie).toContain('HttpOnly');
  expect(deviceCookie).toContain('SameSite=Strict');
  expect(deviceCookie).toContain('Path=/reader/api/auth/local-scan');
  expect(response.headers['cache-control']).toBe('no-store');
  const { attemptId, pollToken, scanUrls } = response.body;
  return { proof: { attemptId, pollToken }, url: new URL(scanUrls[0].url), deviceCookie };
}

async function approve(url: URL) {
  // Connect over loopback while addressing the simulated Wi-Fi interface.
  const phone = await request('http://127.0.0.1:' + url.port)
    .post('/confirm').set('Host', url.host).set('Origin', url.origin)
    .set('Authorization', 'Bearer ' + url.hash.slice(1)).expect(200);
  expect(phone.headers['set-cookie']).toBeUndefined();
}

async function signIn(browser: Browser) {
  const attempt = await begin(browser);
  await approve(attempt.url);
  const receipt = await browser.post(prefix + '/poll').send(attempt.proof).expect(200);
  expect(receipt.body).toEqual({ status: 'complete' });
  expect(receipt.headers['set-cookie'][0]).toMatch(/^langrock_session=.*HttpOnly/);
  expect(receipt.headers['set-cookie'][0]).toContain('Path=/;');
  const { body } = await browser.get('/reader/api/auth/me').expect(200);
  return { user: body.user, deviceCookie: attempt.deviceCookie };
}

beforeEach(() => {
  dbPath = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-local-auth-')), 'test.db');
  getDatabase(dbPath);
  vi.spyOn(os, 'networkInterfaces').mockReturnValue({
    WiFi: [{ address: '192.168.7.12', family: 'IPv4', internal: false, netmask: '255.255.255.0',
      cidr: '192.168.7.12/24', mac: '00:00:00:00:00:00' }],
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  closeDatabase();
  fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
});

describe('local scan browser login', () => {
  it('issues a separate platform cookie, accepts a valid old session and revokes both on logout', async () => {
    const member = createUser('original-member', 'password123');
    const legacy = 'lingq_session=' + createSession(member.id);
    const legacyResult = await request(app).get('/reader/api/auth/me').set('Cookie', legacy).expect(200);
    expect(legacyResult.body.user.id).toBe(member.id);
    const browser = request.agent(app);
    const a = await begin(browser);
    await approve(a.url);
    const completion = await browser.post(prefix + '/poll').send(a.proof).expect(200);
    const issued = completion.get('Set-Cookie')!;
    expect(issued).toHaveLength(1);
    expect(issued[0]).toMatch(/^langrock_session=/);
    const platformCookie = issued[0].split(';')[0];
    const both = platformCookie + '; ' + legacy;
    const signedIn = await request(app).get('/reader/api/auth/me').set('Cookie', both).expect(200);
    expect(signedIn.body.user.id).not.toBe(member.id);
    const loggedOut = await request(app).post('/reader/api/auth/logout').set('Cookie', both).expect(200);
    expect(loggedOut.get('Set-Cookie')).toHaveLength(1);
    expect(loggedOut.get('Set-Cookie')![0]).toMatch(/^langrock_session=;/);
    await request(app).get('/reader/api/auth/me').set('Cookie', platformCookie).expect(401);
    await request(app).get('/reader/api/auth/me').set('Cookie', legacy).expect(401);
  });

  it('upgrades an existing installation without taking over its admin, members or lessons', async () => {
    const admin = createUser('original-admin', 'password123', 'admin');
    const member = createUser('original-member', 'password123');
    const db = getDatabase();
    db.prepare("INSERT INTO lessons (id,user_id,title,language,content) VALUES ('owned',?,'Old','german','Alt')")
      .run(member.id);
    // Reopen the exact previous schema, which had no scan credential table.
    db.exec('DROP TABLE local_scan_devices');
    closeDatabase();
    getDatabase(dbPath);
    expect((await request(app).get('/reader/api/auth/setup-status')).body.setupRequired).toBe(false);
    const browser = request.agent(app);
    const { user } = await signIn(browser);
    expect([admin.id, member.id]).not.toContain(user.id);
    await browser.get('/reader/api/lessons/owned').expect(404);
    await browser.get('/reader/api/auth/admin/users').expect(403);
    expect(getDatabase().prepare("SELECT user_id FROM lessons WHERE id = 'owned'").get()).toEqual({ user_id: member.id });
    await request(app).post('/reader/api/auth/login').send({ username: member.username, password: 'password123' }).expect(200);
  });

  it('keeps the same member and lessons after logout and reopening the database, and leaves legacy data for the first admin', async () => {
    const first = request.agent(app);
    const second = request.agent(app);
    getDatabase().prepare("INSERT INTO lessons (id,title,language,content) VALUES ('legacy','Old','german','Alt')").run();
    const { user, deviceCookie } = await signIn(first);
    expect(user).toMatchObject({ role: 'member', status: 'active', authProviders: ['local-scan'] });
    expect((await first.get('/reader/api/auth/me')).body.setupRequired).toBe(true);
    await first.get('/reader/api/auth/admin/users').expect(403);
    await first.get('/reader/api/lessons/legacy').expect(404);
    const device = deviceCookie.split(';')[0].split('=')[1];
    const stored = getDatabase().prepare('SELECT device_hash, user_id FROM local_scan_devices').all();
    expect(stored).toEqual([{ device_hash: createHash('sha256').update(device).digest('hex'), user_id: user.id }]);

    const lesson = await first.post('/reader/api/lessons').send({
      format: 'txt', language: 'german', title: 'Meine Lektion', text: 'Heute lerne ich Deutsch.',
    }).expect(201);
    await first.post('/reader/api/auth/logout').expect(200);
    await first.get('/reader/api/lessons').expect(401);
    closeDatabase();
    getDatabase(dbPath);
    expect((await signIn(first)).user.id).toBe(user.id);
    await first.get('/reader/api/lessons/' + lesson.body.id).expect(200);
    const other = await signIn(second);
    expect(other.user.id).not.toBe(user.id);
    await second.get('/reader/api/lessons/' + lesson.body.id).expect(404);
    await second.post('/reader/api/auth/oauth/google/start').expect(409);

    const admin = request.agent(app);
    const bootstrap = await admin.post('/reader/api/auth/register-first-admin')
      .send({ username: 'first-admin', password: 'password123' }).expect(201);
    expect(bootstrap.body.user.id).not.toBe(user.id);
    expect(bootstrap.body.claimedCounts.lessons).toBe(1);
    await admin.get('/reader/api/lessons/legacy').expect(200);
    await admin.get('/reader/api/lessons/' + lesson.body.id).expect(404);
    expect((await first.get('/reader/api/auth/me')).body.setupRequired).toBe(false);
    expect((await signIn(first)).user.id).toBe(user.id);
  });

  it('requires the original browser for pending, cancellation and one-time completion', async () => {
    const first = request.agent(app);
    const second = request.agent(app);
    const a = await begin(first);
    const b = await begin(second);
    expect((await first.post(prefix + '/poll').send(a.proof).expect(200)).body).toEqual({ status: 'pending' });
    await first.post(prefix + '/cancel').send(b.proof).expect(404);
    await second.post(prefix + '/cancel').send(b.proof).expect(200);
    await second.post(prefix + '/poll').send(b.proof).expect(404);
    await approve(a.url);
    await request(app).post(prefix + '/poll').send(a.proof).expect(404);
    await second.post(prefix + '/poll').send(a.proof).expect(404);
    const normal = createUser('regular-member', 'password123');
    await first.post(prefix + '/poll').send({ ...a.proof, userId: normal.id, role: 'admin' }).expect(200);
    expect((await first.get('/reader/api/auth/me')).body.user.id).not.toBe(normal.id);
    await first.post(prefix + '/poll').send(a.proof).expect(404);
  });

  it.each(['disabled', 'admin', 'password'])('denies further scan login to an account changed to %s', async change => {
    const browser = request.agent(app);
    const { user } = await signIn(browser);
    await browser.post('/reader/api/auth/logout').expect(200);
    if (change === 'disabled') setUserStatus(user.id, 'disabled');
    if (change === 'admin') getDatabase().prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(user.id);
    if (change === 'password') resetPassword(user.id, 'new-password');
    const attempt = await begin(browser);
    await approve(attempt.url);
    const denied = await browser.post(prefix + '/poll').send(attempt.proof).expect(403);
    expect(denied.headers['set-cookie']).toBeUndefined();
    await browser.get('/reader/api/lessons').expect(401);
  });

  it('accepts the loopback Vite proxy and rejects remote peers, origins and forwarded addresses', async () => {
    const browser = request.agent(app);
    const started = await browser.post(prefix + '/start').set('Host', '127.0.0.1:3001')
      .set('Origin', 'http://localhost:5173').set('X-Forwarded-For', '::ffff:127.0.0.1')
      .set('X-Forwarded-Host', 'localhost:5173').expect(201);
    const { attemptId, pollToken } = started.body;
    for (const endpoint of ['/start', '/poll', '/cancel']) {
      for (const [header, value] of [
        ['Host', '192.168.1.10:3001'], ['Origin', 'http://192.168.1.10:3001'],
        ['X-Forwarded-For', '127.0.0.1, 192.168.1.10'], ['X-Forwarded-Host', 'public.example'],
        ['Forwarded', 'for=192.168.1.10'], ['X-Real-IP', '192.168.1.10'], ['Sec-Fetch-Site', 'cross-site'],
      ]) {
        await browser.post(prefix + endpoint).set(header, value).send({ attemptId, pollToken }).expect(403);
      }
    }
    const remote = express();
    remote.use((req, _res, next) => {
      Object.defineProperty(req.socket, 'remoteAddress', { value: '192.168.1.10', configurable: true });
      next();
    });
    remote.use(app);
    await request(remote).post(prefix + '/start').expect(403);
    await browser.post(prefix + '/cancel').send({ attemptId, pollToken }).expect(200);
  });
});
