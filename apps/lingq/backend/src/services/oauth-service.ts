/**
 * External identity login for Google OAuth and WeChat website QR login.
 *
 * The browser/Electron renderer only receives an opaque attempt id and a
 * one-time polling secret. Provider tokens are exchanged server-side, used
 * once to read the stable provider subject, and are never persisted.
 */

import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import { measureExternal } from '../logging';
// 出站走统一出站层（ai/egress.ts，LANGROCK_EGRESS 决定 direct/proxy/auto）。
// 对外文案保持笼统（第三方登录错误不回显上游细节）；真实网络错误码在
// err.cause / getLastEgress() / 服务端日志，与第一批字幕路由的隐私口径一致。
import { egressFetch } from '../ai/egress';
import {
  isSetupRequired,
  createSession,
  getUserById,
  hashPassword,
  User,
} from './auth-service';

export type OAuthProvider = 'google' | 'wechat';
type AttemptStatus = 'pending' | 'approved' | 'failed' | 'expired' | 'consumed';

const ATTEMPT_TTL_MS = 5 * 60 * 1000;
const FETCH_TIMEOUT_MS = 15_000;
const GOOGLE_AUTHORIZATION_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GOOGLE_USERINFO_URL = 'https://openidconnect.googleapis.com/v1/userinfo';
const WECHAT_AUTHORIZATION_URL = 'https://open.weixin.qq.com/connect/qrconnect';
const WECHAT_TOKEN_URL = 'https://api.weixin.qq.com/sns/oauth2/access_token';
const WECHAT_USERINFO_URL = 'https://api.weixin.qq.com/sns/userinfo';

interface ProviderConfig {
  provider: OAuthProvider;
  clientId: string;
  clientSecret?: string;
  redirectUri: string;
}

interface AttemptRow {
  id: string;
  provider: OAuthProvider;
  poll_token_hash: string;
  state_hash: string;
  pkce_verifier: string | null;
  redirect_uri: string;
  status: AttemptStatus;
  user_id: string | null;
  error_code: string | null;
  created_at: string;
  expires_at: string;
}

interface ExternalProfile {
  provider: OAuthProvider;
  subject: string;
  email?: string;
  displayName?: string;
  avatarUrl?: string;
}

export interface OAuthProviderAvailability {
  enabled: boolean;
  reason?: string;
}

export interface OAuthStartResult {
  attemptId: string;
  pollToken: string;
  authorizationUrl: string;
  expiresAt: string;
}

export type OAuthPollResult =
  | { status: 'pending'; expiresAt: string }
  | { status: 'complete'; user: User; sessionToken: string }
  | { status: 'failed' | 'expired'; error: string };

export class OAuthServiceError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly statusCode: number
  ) {
    super(message);
    this.name = 'OAuthServiceError';
  }
}

function env(name: string): string {
  return process.env[name]?.trim() || '';
}

function sha256(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function randomSecret(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

function normalizeBaseUrl(value: string): string | null {
  if (!value) return null;
  try {
    const parsed = new URL(value);
    const loopback = ['localhost', '127.0.0.1', '::1'].includes(
      parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
    );
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && loopback)) {
      return null;
    }
    parsed.hash = '';
    parsed.search = '';
    parsed.pathname = parsed.pathname.replace(/\/+$/, '');
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

function callbackFromBase(baseUrl: string, provider: OAuthProvider): string {
  return `${baseUrl}/api/auth/oauth/${provider}/callback`;
}

function resolveRedirectUri(provider: OAuthProvider, requestOrigin: string): string | null {
  const explicit = env(provider === 'google' ? 'GOOGLE_REDIRECT_URI' : 'WECHAT_REDIRECT_URI');
  if (explicit) return normalizeBaseUrl(explicit);

  const publicBase = normalizeBaseUrl(env('PUBLIC_BASE_URL'));
  if (publicBase) return callbackFromBase(publicBase, provider);

  // Google desktop clients support loopback redirects with ephemeral ports.
  // WeChat website applications require an approved public callback domain.
  if (provider === 'google') {
    const loopbackOrigin = normalizeBaseUrl(requestOrigin);
    if (loopbackOrigin) {
      const hostname = new URL(loopbackOrigin).hostname.replace(/^\[|\]$/g, '').toLowerCase();
      if (['localhost', '127.0.0.1', '::1'].includes(hostname)) {
        return callbackFromBase(loopbackOrigin, provider);
      }
    }
  }

  return null;
}

function providerConfig(provider: OAuthProvider, requestOrigin: string): ProviderConfig | null {
  const redirectUri = resolveRedirectUri(provider, requestOrigin);
  if (!redirectUri) return null;

  if (provider === 'google') {
    const clientId = env('GOOGLE_CLIENT_ID');
    if (!clientId) return null;
    return {
      provider,
      clientId,
      clientSecret: env('GOOGLE_CLIENT_SECRET') || undefined,
      redirectUri,
    };
  }

  const clientId = env('WECHAT_APP_ID');
  const clientSecret = env('WECHAT_APP_SECRET');
  if (!clientId || !clientSecret) return null;
  return { provider, clientId, clientSecret, redirectUri };
}

export function describeOAuthProviders(
  requestOrigin: string
): Record<OAuthProvider, OAuthProviderAvailability> {
  const google = providerConfig('google', requestOrigin);
  const wechat = providerConfig('wechat', requestOrigin);
  return {
    google: google
      ? { enabled: true }
      : {
          enabled: false,
          reason: env('GOOGLE_CLIENT_ID')
            ? 'Google 回调地址未配置'
            : 'Google 登录尚未配置',
        },
    wechat: wechat
      ? { enabled: true }
      : {
          enabled: false,
          reason:
            env('WECHAT_APP_ID') && env('WECHAT_APP_SECRET')
              ? '微信登录需要已审核的 HTTPS 回调地址'
              : '微信扫码登录尚未配置',
        },
  };
}

function assertProvider(value: string): OAuthProvider {
  if (value === 'google' || value === 'wechat') return value;
  throw new OAuthServiceError('不支持的登录方式', 'UNSUPPORTED_PROVIDER', 404);
}

function cleanupAttempts(): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare(
    `UPDATE oauth_login_attempts
     SET status = 'expired', error_code = 'ATTEMPT_EXPIRED'
     WHERE status = 'pending' AND expires_at <= ?`
  ).run(now);
  const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  db.prepare(
    `DELETE FROM oauth_login_attempts
     WHERE created_at < ? AND status IN ('failed', 'expired', 'consumed')`
  ).run(cutoff);
}

export function startOAuthLogin(
  providerValue: string,
  requestOrigin: string
): OAuthStartResult {
  const provider = assertProvider(providerValue);
  if (isSetupRequired()) {
    throw new OAuthServiceError(
      '请先创建首位管理员，再使用第三方账号登录',
      'SETUP_REQUIRED',
      409
    );
  }

  const config = providerConfig(provider, requestOrigin);
  if (!config) {
    throw new OAuthServiceError(
      provider === 'google' ? 'Google 登录尚未配置' : '微信扫码登录尚未配置',
      'PROVIDER_NOT_CONFIGURED',
      503
    );
  }

  cleanupAttempts();
  const db = getDatabase();
  const pending = db.prepare(
    `SELECT COUNT(*) AS count FROM oauth_login_attempts
     WHERE provider = ? AND status = 'pending' AND expires_at > ?`
  ).get(provider, new Date().toISOString()) as { count: number };
  if (pending.count >= 100) {
    throw new OAuthServiceError('登录请求过多，请稍后再试', 'TOO_MANY_ATTEMPTS', 429);
  }

  const attemptId = uuidv4();
  const pollToken = randomSecret();
  const state = randomSecret(24);
  const pkceVerifier = provider === 'google' ? randomSecret(48) : null;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ATTEMPT_TTL_MS).toISOString();

  db.prepare(
    `INSERT INTO oauth_login_attempts (
       id, provider, poll_token_hash, state_hash, pkce_verifier, redirect_uri,
       status, created_at, expires_at
     ) VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(
    attemptId,
    provider,
    sha256(pollToken),
    sha256(state),
    pkceVerifier,
    config.redirectUri,
    now.toISOString(),
    expiresAt
  );

  const authorizationUrl =
    provider === 'google'
      ? buildGoogleAuthorizationUrl(config, state, pkceVerifier!)
      : buildWechatAuthorizationUrl(config, state);

  return { attemptId, pollToken, authorizationUrl, expiresAt };
}

function buildGoogleAuthorizationUrl(
  config: ProviderConfig,
  state: string,
  pkceVerifier: string
): string {
  const url = new URL(GOOGLE_AUTHORIZATION_URL);
  url.searchParams.set('client_id', config.clientId);
  url.searchParams.set('redirect_uri', config.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set(
    'code_challenge',
    crypto.createHash('sha256').update(pkceVerifier).digest('base64url')
  );
  return url.toString();
}

function buildWechatAuthorizationUrl(config: ProviderConfig, state: string): string {
  const query = new URLSearchParams({
    appid: config.clientId,
    redirect_uri: config.redirectUri,
    response_type: 'code',
    scope: 'snsapi_login',
    state,
  });
  return `${WECHAT_AUTHORIZATION_URL}?${query.toString()}#wechat_redirect`;
}

function readAttemptByState(provider: OAuthProvider, state: string): AttemptRow {
  if (!state || state.length > 256) {
    throw new OAuthServiceError('授权状态无效', 'INVALID_STATE', 400);
  }
  const row = getDatabase().prepare(
    `SELECT id, provider, poll_token_hash, state_hash, pkce_verifier, redirect_uri,
            status, user_id, error_code, created_at, expires_at
     FROM oauth_login_attempts
     WHERE provider = ? AND state_hash = ?`
  ).get(provider, sha256(state)) as AttemptRow | undefined;
  if (!row) {
    throw new OAuthServiceError('授权状态无效或已失效', 'INVALID_STATE', 400);
  }
  return row;
}

function markAttemptFailed(id: string, code: string): void {
  getDatabase().prepare(
    `UPDATE oauth_login_attempts
     SET status = 'failed', error_code = ?, completed_at = ?
     WHERE id = ? AND status = 'pending'`
  ).run(code.slice(0, 80), new Date().toISOString(), id);
}

async function fetchJson(
  provider: OAuthProvider,
  operation: 'oauth-token' | 'oauth-userinfo',
  url: string,
  init?: RequestInit
): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  timer.unref();
  try {
    return await measureExternal(provider, operation, async (noteStatus, noteFailure) => {
      const response = await egressFetch(url, { ...init, signal: controller.signal });
      noteStatus(response.status);
      const body = (await response.json().catch(() => {
        noteFailure();
        return {};
      })) as Record<string, unknown>;
      if (!response.ok) {
        throw new OAuthServiceError(
          '第三方登录服务暂时不可用',
          `PROVIDER_HTTP_${response.status}`,
          502
        );
      }
      if (provider === 'wechat' && typeof body?.errcode === 'number' && body.errcode !== 0) noteFailure();
      return body;
    });
  } catch (error) {
    if (error instanceof OAuthServiceError) throw error;
    // cause 链保留（egress 归一错误带 cause.code），供服务端日志/ getLastEgress 排查；
    // 对外仍只有笼统文案与 PROVIDER_* 错误码，不回显上游细节。
    throw Object.assign(
      new OAuthServiceError(
        '无法连接第三方登录服务',
        error instanceof Error && error.name === 'AbortError'
          ? 'PROVIDER_TIMEOUT'
          : 'PROVIDER_NETWORK_ERROR',
        502
      ),
      { cause: error }
    );
  } finally {
    clearTimeout(timer);
  }
}

async function exchangeGoogle(
  config: ProviderConfig,
  code: string,
  pkceVerifier: string
): Promise<ExternalProfile> {
  const tokenBody = new URLSearchParams({
    client_id: config.clientId,
    code,
    code_verifier: pkceVerifier,
    grant_type: 'authorization_code',
    redirect_uri: config.redirectUri,
  });
  if (config.clientSecret) tokenBody.set('client_secret', config.clientSecret);

  const token = await fetchJson('google', 'oauth-token', GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: tokenBody,
  });
  const accessToken = typeof token.access_token === 'string' ? token.access_token : '';
  if (!accessToken) {
    throw new OAuthServiceError('Google 未返回访问令牌', 'GOOGLE_TOKEN_INVALID', 502);
  }

  const profile = await fetchJson('google', 'oauth-userinfo', GOOGLE_USERINFO_URL, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  const subject = typeof profile.sub === 'string' ? profile.sub : '';
  if (!subject || subject.length > 255) {
    throw new OAuthServiceError('Google 账号标识无效', 'GOOGLE_SUBJECT_INVALID', 502);
  }
  if (profile.email_verified === false) {
    throw new OAuthServiceError('Google 邮箱尚未验证', 'GOOGLE_EMAIL_UNVERIFIED', 403);
  }

  return {
    provider: 'google',
    subject,
    email: typeof profile.email === 'string' ? profile.email : undefined,
    displayName: typeof profile.name === 'string' ? profile.name : undefined,
    avatarUrl: typeof profile.picture === 'string' ? profile.picture : undefined,
  };
}

async function exchangeWechat(
  config: ProviderConfig,
  code: string
): Promise<ExternalProfile> {
  const tokenUrl = new URL(WECHAT_TOKEN_URL);
  tokenUrl.searchParams.set('appid', config.clientId);
  tokenUrl.searchParams.set('secret', config.clientSecret!);
  tokenUrl.searchParams.set('code', code);
  tokenUrl.searchParams.set('grant_type', 'authorization_code');
  const token = await fetchJson('wechat', 'oauth-token', tokenUrl.toString());
  if (typeof token.errcode === 'number' && token.errcode !== 0) {
    throw new OAuthServiceError('微信授权码无效或已过期', 'WECHAT_TOKEN_INVALID', 502);
  }

  const accessToken = typeof token.access_token === 'string' ? token.access_token : '';
  const openid = typeof token.openid === 'string' ? token.openid : '';
  if (!accessToken || !openid) {
    throw new OAuthServiceError('微信未返回账号标识', 'WECHAT_TOKEN_INVALID', 502);
  }

  const profileUrl = new URL(WECHAT_USERINFO_URL);
  profileUrl.searchParams.set('access_token', accessToken);
  profileUrl.searchParams.set('openid', openid);
  profileUrl.searchParams.set('lang', 'zh_CN');
  const profile = await fetchJson('wechat', 'oauth-userinfo', profileUrl.toString());
  if (typeof profile.errcode === 'number' && profile.errcode !== 0) {
    throw new OAuthServiceError('无法读取微信账号资料', 'WECHAT_PROFILE_INVALID', 502);
  }

  const unionid =
    typeof profile.unionid === 'string'
      ? profile.unionid
      : typeof token.unionid === 'string'
        ? token.unionid
        : '';
  const subject = unionid ? `unionid:${unionid}` : `openid:${openid}`;
  return {
    provider: 'wechat',
    subject,
    displayName: typeof profile.nickname === 'string' ? profile.nickname : undefined,
    avatarUrl: typeof profile.headimgurl === 'string' ? profile.headimgurl : undefined,
  };
}

function safeText(value: string | undefined, maxLength: number): string | null {
  if (!value) return null;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, maxLength) : null;
}

function usernameForProfile(profile: ExternalProfile): string {
  const source = profile.email?.split('@')[0] || profile.displayName || 'account';
  const slug = source
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 24) || 'account';
  const suffix = sha256(`${profile.provider}:${profile.subject}`).slice(0, 10);
  return `${profile.provider}_${slug}_${suffix}`;
}

function findOrCreateExternalUser(profile: ExternalProfile): User {
  const db = getDatabase();
  const transaction = db.transaction(() => {
    const existing = db.prepare(
      `SELECT u.id
       FROM external_identities e
       JOIN users u ON u.id = e.user_id
       WHERE e.provider = ? AND e.provider_subject = ?`
    ).get(profile.provider, profile.subject) as { id: string } | undefined;

    const now = new Date().toISOString();
    if (existing) {
      db.prepare(
        `UPDATE external_identities
         SET email = ?, display_name = ?, avatar_url = ?, updated_at = ?
         WHERE provider = ? AND provider_subject = ?`
      ).run(
        safeText(profile.email, 320),
        safeText(profile.displayName, 160),
        safeText(profile.avatarUrl, 2048),
        now,
        profile.provider,
        profile.subject
      );
      return existing.id;
    }

    const userId = uuidv4();
    const identityId = uuidv4();
    const usernameBase = usernameForProfile(profile);
    let username = usernameBase;
    let discriminator = 2;
    while (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) {
      username = `${usernameBase}_${discriminator}`;
      discriminator += 1;
      if (discriminator > 1000) {
        throw new OAuthServiceError('无法分配本地用户名', 'LOCAL_USERNAME_ERROR', 500);
      }
    }
    // Keep the legacy NOT NULL hash invariant while making password login
    // impossible until an administrator explicitly sets a password.
    const unusablePasswordHash = hashPassword(randomSecret(48));
    db.prepare(
      `INSERT INTO users (
         id, username, password_hash, password_enabled, role, status, created_at, updated_at
       ) VALUES (?, ?, ?, 0, 'member', 'active', ?, ?)`
    ).run(userId, username, unusablePasswordHash, now, now);
    db.prepare(
      `INSERT INTO external_identities (
         id, user_id, provider, provider_subject, email, display_name, avatar_url,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      identityId,
      userId,
      profile.provider,
      profile.subject,
      safeText(profile.email, 320),
      safeText(profile.displayName, 160),
      safeText(profile.avatarUrl, 2048),
      now,
      now
    );
    return userId;
  });

  const userId = transaction();
  const user = getUserById(userId);
  if (!user) {
    throw new OAuthServiceError('无法创建本地账号', 'LOCAL_ACCOUNT_ERROR', 500);
  }
  return user;
}

export async function completeOAuthCallback(
  providerValue: string,
  state: string,
  code: string | undefined,
  providerError?: string
): Promise<{ status: 'approved' | 'failed'; provider: OAuthProvider }> {
  const provider = assertProvider(providerValue);
  const attempt = readAttemptByState(provider, state);
  if (attempt.status !== 'pending') {
    return {
      status: attempt.status === 'approved' || attempt.status === 'consumed' ? 'approved' : 'failed',
      provider,
    };
  }
  if (new Date(attempt.expires_at).getTime() <= Date.now()) {
    markAttemptFailed(attempt.id, 'ATTEMPT_EXPIRED');
    return { status: 'failed', provider };
  }
  if (providerError || !code || code.length > 2048) {
    markAttemptFailed(attempt.id, providerError ? 'PROVIDER_DENIED' : 'MISSING_CODE');
    return { status: 'failed', provider };
  }

  let callbackOrigin = attempt.redirect_uri;
  try {
    callbackOrigin = new URL(attempt.redirect_uri).origin;
  } catch {
    // The stored URI was validated when the attempt was created.
  }
  const config = providerConfig(provider, callbackOrigin);
  if (!config) {
    markAttemptFailed(attempt.id, 'PROVIDER_NOT_CONFIGURED');
    return { status: 'failed', provider };
  }
  // The exact redirect used during start is authoritative for the token
  // exchange, even if request host headers differ on the callback.
  config.redirectUri = attempt.redirect_uri;

  try {
    const profile =
      provider === 'google'
        ? await exchangeGoogle(config, code, attempt.pkce_verifier || '')
        : await exchangeWechat(config, code);
    const user = findOrCreateExternalUser(profile);
    getDatabase().prepare(
      `UPDATE oauth_login_attempts
       SET status = 'approved', user_id = ?, completed_at = ?, error_code = NULL
       WHERE id = ? AND status = 'pending'`
    ).run(user.id, new Date().toISOString(), attempt.id);
    return { status: 'approved', provider };
  } catch (error) {
    const codeValue =
      error instanceof OAuthServiceError ? error.code : 'PROVIDER_CALLBACK_FAILED';
    markAttemptFailed(attempt.id, codeValue);
    return { status: 'failed', provider };
  }
}

export function pollOAuthLogin(
  providerValue: string,
  attemptId: string,
  pollToken: string
): OAuthPollResult {
  const provider = assertProvider(providerValue);
  if (!attemptId || !pollToken || attemptId.length > 100 || pollToken.length > 200) {
    throw new OAuthServiceError('登录请求无效', 'INVALID_ATTEMPT', 400);
  }

  cleanupAttempts();
  const db = getDatabase();
  const attempt = db.prepare(
    `SELECT id, provider, poll_token_hash, state_hash, pkce_verifier, redirect_uri,
            status, user_id, error_code, created_at, expires_at
     FROM oauth_login_attempts
     WHERE id = ? AND provider = ? AND poll_token_hash = ?`
  ).get(attemptId, provider, sha256(pollToken)) as AttemptRow | undefined;
  if (!attempt) {
    throw new OAuthServiceError('登录请求不存在或轮询密钥错误', 'ATTEMPT_NOT_FOUND', 404);
  }

  if (attempt.status === 'pending') {
    return { status: 'pending', expiresAt: attempt.expires_at };
  }
  if (attempt.status === 'failed' || attempt.status === 'expired') {
    return {
      status: attempt.status,
      error:
        attempt.error_code === 'PROVIDER_DENIED'
          ? '你已取消第三方授权'
          : '第三方登录未完成，请重新尝试',
    };
  }
  if (attempt.status === 'consumed') {
    throw new OAuthServiceError('该登录请求已经使用', 'ATTEMPT_CONSUMED', 410);
  }

  const user = attempt.user_id ? getUserById(attempt.user_id) : null;
  if (!user || user.status !== 'active') {
    markAttemptFailed(attempt.id, 'ACCOUNT_DISABLED');
    return { status: 'failed', error: '账号不存在或已被停用' };
  }

  const consume = db.transaction(() => {
    const updated = db.prepare(
      `UPDATE oauth_login_attempts
       SET status = 'consumed', consumed_at = ?
       WHERE id = ? AND status = 'approved'`
    ).run(new Date().toISOString(), attempt.id);
    if (updated.changes !== 1) {
      throw new OAuthServiceError('该登录请求已经使用', 'ATTEMPT_CONSUMED', 410);
    }
    return createSession(user.id);
  });

  return { status: 'complete', user, sessionToken: consume() };
}
