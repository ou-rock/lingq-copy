import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import express from 'express';
import fs from 'fs';
import os from 'os';
import path from 'path';
import request from 'supertest';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext } from '../middleware/auth';
import { createUser } from '../services/auth-service';
import authRouter from './auth';

const OAUTH_ENV_KEYS = [
  'GOOGLE_CLIENT_ID',
  'GOOGLE_CLIENT_SECRET',
  'GOOGLE_REDIRECT_URI',
  'WECHAT_APP_ID',
  'WECHAT_APP_SECRET',
  'WECHAT_REDIRECT_URI',
  'PUBLIC_BASE_URL',
] as const;

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/auth', authRouter);
  return app;
}

function jsonResponse(value: Record<string, unknown>): Response {
  return {
    ok: true,
    status: 200,
    json: async () => value,
  } as Response;
}

describe('Google and WeChat external account login', () => {
  let directory = '';

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-oauth-test-'));
    getDatabase(path.join(directory, 'test.db'));
    for (const key of OAUTH_ENV_KEYS) delete process.env[key];
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    for (const key of OAUTH_ENV_KEYS) delete process.env[key];
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('reports provider readiness without exposing credentials', async () => {
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    const response = await request(makeApp()).get('/api/auth/oauth/providers');

    expect(response.status).toBe(200);
    expect(response.body.providers.google.enabled).toBe(true);
    expect(response.body.providers.wechat.enabled).toBe(false);
    expect(JSON.stringify(response.body)).not.toContain('google-client-id');
  });

  it('requires first-admin setup before external accounts can be created', async () => {
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    const response = await request(makeApp()).post('/api/auth/oauth/google/start');

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('SETUP_REQUIRED');
  });

  it('uses PKCE, creates distinct provider accounts, and reuses a stable identity', async () => {
    createUser('owner', 'password123', 'admin');
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    process.env.GOOGLE_CLIENT_SECRET = 'google-secret';
    process.env.GOOGLE_REDIRECT_URI =
      'http://127.0.0.1/api/auth/oauth/google/callback';
    process.env.WECHAT_APP_ID = 'wechat-app-id';
    process.env.WECHAT_APP_SECRET = 'wechat-secret';
    process.env.WECHAT_REDIRECT_URI =
      'https://lingq.example/api/auth/oauth/wechat/callback';

    let googleSubject = 'google-subject-a';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL) => {
        const url = String(input);
        if (url.startsWith('https://oauth2.googleapis.com/token')) {
          return jsonResponse({ access_token: 'google-access-token' });
        }
        if (url.startsWith('https://openidconnect.googleapis.com/v1/userinfo')) {
          return jsonResponse({
            sub: googleSubject,
            email: 'same-address@example.com',
            email_verified: true,
            name: 'Same Person',
          });
        }
        if (url.startsWith('https://api.weixin.qq.com/sns/oauth2/access_token')) {
          return jsonResponse({
            access_token: 'wechat-access-token',
            openid: 'wechat-open-id',
            unionid: 'wechat-union-id',
          });
        }
        if (url.startsWith('https://api.weixin.qq.com/sns/userinfo')) {
          return jsonResponse({
            openid: 'wechat-open-id',
            unionid: 'wechat-union-id',
            nickname: 'Same Person',
          });
        }
        throw new Error(`unexpected provider URL: ${url}`);
      })
    );

    const app = makeApp();
    const firstGoogle = await request(app).post('/api/auth/oauth/google/start');
    expect(firstGoogle.status).toBe(201);
    const googleAuthUrl = new URL(firstGoogle.body.authorizationUrl);
    expect(googleAuthUrl.hostname).toBe('accounts.google.com');
    expect(googleAuthUrl.searchParams.get('code_challenge_method')).toBe('S256');
    expect(googleAuthUrl.searchParams.get('code_challenge')).toBeTruthy();
    expect(firstGoogle.body).toHaveProperty('pollToken');

    const firstGoogleCallback = await request(app).get(
      `/api/auth/oauth/google/callback?state=${encodeURIComponent(
        googleAuthUrl.searchParams.get('state')!
      )}&code=google-code-a`
    );
    expect(firstGoogleCallback.status).toBe(303);
    expect(firstGoogleCallback.headers.location).not.toContain('google-code-a');

    const firstGooglePoll = await request(app)
      .post('/api/auth/oauth/google/poll')
      .send({
        attemptId: firstGoogle.body.attemptId,
        pollToken: firstGoogle.body.pollToken,
      });
    expect(firstGooglePoll.status).toBe(200);
    expect(firstGooglePoll.body.status).toBe('complete');
    expect(firstGooglePoll.body.user.authProviders).toEqual(['google']);
    expect(firstGooglePoll.headers['set-cookie'][0]).toContain('HttpOnly');
    const firstGoogleUserId = firstGooglePoll.body.user.id;

    // An OAuth-only account may opt into password login from its authenticated
    // account page without inventing an "old password".
    const setPassword = await request(app)
      .put('/api/auth/change-password')
      .set('Cookie', firstGooglePoll.headers['set-cookie'][0])
      .send({ oldPassword: '', newPassword: 'oauth-password-123' });
    expect(setPassword.status).toBe(200);
    expect(setPassword.body.message).toContain('设置');
    const passwordLogin = await request(app)
      .post('/api/auth/login')
      .send({
        username: firstGooglePoll.body.user.username,
        password: 'oauth-password-123',
      });
    expect(passwordLogin.status).toBe(200);

    const replay = await request(app)
      .post('/api/auth/oauth/google/poll')
      .send({
        attemptId: firstGoogle.body.attemptId,
        pollToken: firstGoogle.body.pollToken,
      });
    expect(replay.status).toBe(410);
    expect(replay.body).not.toHaveProperty('sessionToken');

    // The same stable Google subject returns to the same local account.
    const repeatedGoogle = await request(app).post('/api/auth/oauth/google/start');
    const repeatedUrl = new URL(repeatedGoogle.body.authorizationUrl);
    await request(app).get(
      `/api/auth/oauth/google/callback?state=${encodeURIComponent(
        repeatedUrl.searchParams.get('state')!
      )}&code=google-code-repeat`
    );
    const repeatedPoll = await request(app)
      .post('/api/auth/oauth/google/poll')
      .send({
        attemptId: repeatedGoogle.body.attemptId,
        pollToken: repeatedGoogle.body.pollToken,
      });
    expect(repeatedPoll.body.user.id).toBe(firstGoogleUserId);

    // A different Google subject creates a different local account, even when
    // the provider reports the same email address.
    googleSubject = 'google-subject-b';
    const secondGoogle = await request(app).post('/api/auth/oauth/google/start');
    const secondUrl = new URL(secondGoogle.body.authorizationUrl);
    await request(app).get(
      `/api/auth/oauth/google/callback?state=${encodeURIComponent(
        secondUrl.searchParams.get('state')!
      )}&code=google-code-b`
    );
    const secondPoll = await request(app)
      .post('/api/auth/oauth/google/poll')
      .send({
        attemptId: secondGoogle.body.attemptId,
        pollToken: secondGoogle.body.pollToken,
      });
    expect(secondPoll.body.user.id).not.toBe(firstGoogleUserId);

    // A WeChat identity is also kept separate; no cross-provider email/name
    // based account merge is attempted.
    const wechat = await request(app).post('/api/auth/oauth/wechat/start');
    const wechatAuthUrl = new URL(wechat.body.authorizationUrl);
    expect(wechatAuthUrl.hostname).toBe('open.weixin.qq.com');
    expect(wechatAuthUrl.searchParams.get('scope')).toBe('snsapi_login');
    await request(app).get(
      `/api/auth/oauth/wechat/callback?state=${encodeURIComponent(
        wechatAuthUrl.searchParams.get('state')!
      )}&code=wechat-code`
    );
    const wechatPoll = await request(app)
      .post('/api/auth/oauth/wechat/poll')
      .send({ attemptId: wechat.body.attemptId, pollToken: wechat.body.pollToken });
    expect(wechatPoll.body.status).toBe('complete');
    expect(wechatPoll.body.user.id).not.toBe(firstGoogleUserId);
    expect(wechatPoll.body.user.id).not.toBe(secondPoll.body.user.id);
    expect(wechatPoll.body.user.authProviders).toEqual(['wechat']);

    const db = getDatabase();
    const users = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
    const identities = db
      .prepare('SELECT COUNT(*) AS count FROM external_identities')
      .get() as { count: number };
    expect(users.count).toBe(4); // initial admin + two Google + one WeChat
    expect(identities.count).toBe(3);
    expect(
      db.prepare("SELECT COUNT(*) AS count FROM users WHERE password_enabled = 0").get()
    ).toEqual({ count: 2 });
  });

  it('does not reveal whether an attempt exists without its polling secret', async () => {
    createUser('owner', 'password123', 'admin');
    process.env.GOOGLE_CLIENT_ID = 'google-client-id';
    const started = await request(makeApp()).post('/api/auth/oauth/google/start');

    const response = await request(makeApp())
      .post('/api/auth/oauth/google/poll')
      .send({ attemptId: started.body.attemptId, pollToken: 'wrong-secret' });
    expect(response.status).toBe(404);
    expect(response.body).not.toHaveProperty('user');
  });
});
