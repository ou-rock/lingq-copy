// 第二批出站收敛：oauth-service（Google/微信 token+userinfo）接入 egressFetch 的回归。
// 网络全部 stub；对外文案保持笼统（PROVIDER_* 错误码），真实诊断在 cause/getLastEgress。
// 凭据一律假 fixture；数据库用临时目录，不碰真实数据。
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { EnvHttpProxyAgent } from 'undici';
import { getDatabase, closeDatabase } from '../db/database';
import { createUser } from './auth-service';
import { startOAuthLogin, completeOAuthCallback, pollOAuthLogin } from './oauth-service';
import { getLastEgress } from '../ai/egress';

const ENV_KEYS = [
  'LANGROCK_EGRESS', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
  'GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET', 'GOOGLE_REDIRECT_URI', 'PUBLIC_BASE_URL',
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

function networkFailure(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`simulated ${code}`), { code }),
  });
}

/** 起一次 Google 登录，返回 attemptId/pollToken/state（state 从授权 URL 里取）。 */
function startGoogle() {
  const start = startOAuthLogin('google', 'http://127.0.0.1:4320');
  const state = new URL(start.authorizationUrl).searchParams.get('state')!;
  return { ...start, state };
}

const googleTokenResponse = () => Response.json({ access_token: 'fixture-google-access' });
const googleProfileResponse = () => Response.json({
  sub: 'fixture-google-subject', email: 'learner@example.com', email_verified: true, name: 'Learner',
});

let directory = '';

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-oauth-egress-'));
  getDatabase(path.join(directory, 'test.db'));
  createUser('oauth-egress-owner', 'fixture-password-123', 'admin');
  process.env.GOOGLE_CLIENT_ID = 'fixture-google-client';
  process.env.GOOGLE_CLIENT_SECRET = 'fixture-google-secret';
  process.env.GOOGLE_REDIRECT_URI = 'http://127.0.0.1:4320/api/auth/oauth/google/callback';
});

afterEach(() => {
  vi.unstubAllGlobals();
  closeDatabase();
  fs.rmSync(directory, { recursive: true, force: true });
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

describe('oauth × egress', () => {
  it('默认 direct：token/userinfo 不附加 dispatcher，登录流程契约不变', async () => {
    const fn = vi.fn(async (url: any) =>
      String(url).startsWith('https://oauth2.googleapis.com/token')
        ? googleTokenResponse()
        : googleProfileResponse());
    vi.stubGlobal('fetch', fn);
    const { state, attemptId, pollToken } = startGoogle();
    const result = await completeOAuthCallback('google', state, 'fixture-code');
    expect(result.status).toBe('approved');
    expect(fn).toHaveBeenCalledTimes(2);
    for (const [, init] of fn.mock.calls) expect(init.dispatcher).toBeUndefined();
    expect(pollOAuthLogin('google', attemptId, pollToken).status).toBe('complete');
  });

  it('proxy：token/userinfo 附加 EnvHttpProxyAgent', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    const fn = vi.fn(async (url: any) =>
      String(url).startsWith('https://oauth2.googleapis.com/token')
        ? googleTokenResponse()
        : googleProfileResponse());
    vi.stubGlobal('fetch', fn);
    const { state } = startGoogle();
    const result = await completeOAuthCallback('google', state, 'fixture-code');
    expect(result.status).toBe('approved');
    for (const [, init] of fn.mock.calls) expect(init.dispatcher).toBeInstanceOf(EnvHttpProxyAgent);
    expect(getLastEgress()).toMatchObject({ mode: 'proxy', route: 'proxy', ok: true });
  });

  it('网络层失败：attempt 记 PROVIDER_NETWORK_ERROR，对外文案笼统，cause 链保留错误码', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw networkFailure('ECONNRESET'); }));
    const { state, attemptId, pollToken } = startGoogle();
    const result = await completeOAuthCallback('google', state, 'fixture-code');
    expect(result.status).toBe('failed');
    const row = getDatabase().prepare('SELECT error_code FROM oauth_login_attempts WHERE id = ?')
      .get(attemptId) as { error_code: string };
    expect(row.error_code).toBe('PROVIDER_NETWORK_ERROR');
    // 轮询对外只有笼统文案，不带 ECONNRESET/host 等上游细节。
    const poll = pollOAuthLogin('google', attemptId, pollToken);
    expect(poll).toMatchObject({ status: 'failed', error: '第三方登录未完成，请重新尝试' });
    expect(getLastEgress()).toMatchObject({ host: 'oauth2.googleapis.com', ok: false, causeCode: 'ECONNRESET' });
  });

  it('HTTP 错误仍记 PROVIDER_HTTP_<status>（上游语义错误不是出口问题）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('denied', { status: 400 })));
    const { state, attemptId } = startGoogle();
    const result = await completeOAuthCallback('google', state, 'fixture-code');
    expect(result.status).toBe('failed');
    const row = getDatabase().prepare('SELECT error_code FROM oauth_login_attempts WHERE id = ?')
      .get(attemptId) as { error_code: string };
    expect(row.error_code).toBe('PROVIDER_HTTP_400');
  });
});