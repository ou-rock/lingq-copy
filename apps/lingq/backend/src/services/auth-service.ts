/**
 * Authentication & User Management Service (v3.0 Multi-user)
 *
 * Implements:
 * 1. Slow salted password hashing using Node crypto scrypt
 * 2. User CRUD (create initial admin, admin add/disable/reset members)
 * 3. Session lifecycle (HttpOnly session token with SHA256 stored in SQLite)
 */

import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';

export interface User {
  id: string;
  username: string;
  role: 'admin' | 'member';
  status: 'active' | 'disabled';
  createdAt: string;
  updatedAt: string;
  authProviders?: Array<'password' | 'google' | 'wechat'>;
}

export interface Session {
  id: string;
  userId: string;
  createdAt: string;
  expiresAt: string;
  revokedAt: string | null;
  user: User;
}

// 7 days session lifetime
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Hash password with a random 16-byte salt using scrypt.
 * Output format: <salt_hex>:<hash_hex>
 */
export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derivedKey = crypto.scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return `${salt}:${derivedKey.toString('hex')}`;
}

/**
 * Verify plaintext password against stored salt:hash string using constant-time comparison.
 */
export function verifyPassword(password: string, combinedHash: string): boolean {
  const parts = combinedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, key] = parts;
  if (!/^[a-f0-9]{32}$/i.test(salt) || !/^[a-f0-9]{128}$/i.test(key)) return false;
  const keyBuffer = Buffer.from(key, 'hex');
  const derivedKey = crypto.scryptSync(password, salt, 64, {
    N: 16384,
    r: 8,
    p: 1,
  });
  return crypto.timingSafeEqual(keyBuffer, derivedKey);
}

/** Hash session token before DB lookup/storage */
function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/** Check total number of users in system */
export function countUsers(): number {
  const db = getDatabase();
  const row = db.prepare('SELECT COUNT(*) AS count FROM users').get() as { count: number };
  return row.count;
}

/** Check if initial setup (first admin creation) is needed */
export function isSetupRequired(): boolean {
  return countUsers() === 0;
}

/** Create a new user. Throws error if username exists. */
export function createUser(
  username: string,
  passwordRaw: string,
  role: 'admin' | 'member' = 'member'
): User {
  const trimmedUser = username.trim();
  if (!trimmedUser || trimmedUser.length < 2) {
    throw new Error('用户名至少需要 2 个字符');
  }
  if (!passwordRaw || passwordRaw.length < 6) {
    throw new Error('密码至少需要 6 个字符');
  }

  const db = getDatabase();
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(trimmedUser);
  if (existing) {
    throw new Error('用户名已存在');
  }

  const id = uuidv4();
  const passwordHash = hashPassword(passwordRaw);
  const now = new Date().toISOString();

  db.prepare(
    `INSERT INTO users (id, username, password_hash, role, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'active', ?, ?)`
  ).run(id, trimmedUser, passwordHash, role, now, now);

  return {
    id,
    username: trimmedUser,
    role,
    status: 'active',
    createdAt: now,
    updatedAt: now,
  };
}

/** Authenticate user with username and password. Returns User or null. */
export function authenticateUser(username: string, passwordRaw: string): User | null {
  const db = getDatabase();
  const row = db.prepare(
    `SELECT id, username, password_hash, password_enabled, role, status, created_at, updated_at
     FROM users WHERE username = ?`
  ).get(username.trim()) as {
    id: string;
    username: string;
    password_hash: string;
    password_enabled: number;
    role: 'admin' | 'member';
    status: 'active' | 'disabled';
    created_at: string;
    updated_at: string;
  } | undefined;

  if (!row) return null;
  if (row.status === 'disabled') return null;
  if (row.password_enabled !== 1) return null;

  if (!verifyPassword(passwordRaw, row.password_hash)) {
    return null;
  }

  return {
    id: row.id,
    username: row.username,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    authProviders: ['password'],
  };
}

/** Create a new session for a user. Returns raw token to send to client. */
export function createSession(userId: string, ttlMs: number = DEFAULT_SESSION_TTL_MS): string {
  const db = getDatabase();
  const rawToken = uuidv4() + '-' + crypto.randomBytes(16).toString('hex');
  const tokenId = hashToken(rawToken);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

  db.prepare(
    `INSERT INTO sessions (id, user_id, created_at, expires_at)
     VALUES (?, ?, ?, ?)`
  ).run(tokenId, userId, now.toISOString(), expiresAt);

  return rawToken;
}

/** Validate token and return session + user details. Returns null if invalid/expired. */
export function getSession(rawToken: string): Session | null {
  if (!rawToken) return null;
  const db = getDatabase();
  const tokenId = hashToken(rawToken);

  const row = db.prepare(`
    SELECT s.id, s.user_id, s.created_at, s.expires_at, s.revoked_at,
           u.username, u.role, u.status, u.created_at AS u_created_at, u.updated_at AS u_updated_at
    FROM sessions s
    JOIN users u ON s.user_id = u.id
    WHERE s.id = ?
  `).get(tokenId) as {
    id: string;
    user_id: string;
    created_at: string;
    expires_at: string;
    revoked_at: string | null;
    username: string;
    role: 'admin' | 'member';
    status: 'active' | 'disabled';
    u_created_at: string;
    u_updated_at: string;
  } | undefined;

  if (!row) return null;
  if (row.revoked_at) return null;
  if (new Date(row.expires_at).getTime() < Date.now()) return null;
  if (row.status === 'disabled') return null;

  return {
    id: row.id,
    userId: row.user_id,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    revokedAt: row.revoked_at,
    user: {
      id: row.user_id,
      username: row.username,
      role: row.role,
      status: row.status,
      createdAt: row.u_created_at,
      updatedAt: row.u_updated_at,
    },
  };
}

/** Revoke a single session token */
export function revokeSession(rawToken: string): void {
  if (!rawToken) return;
  const db = getDatabase();
  const tokenId = hashToken(rawToken);
  const now = new Date().toISOString();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE id = ?').run(now, tokenId);
}

/** Revoke all active sessions for a user */
export function revokeAllUserSessions(userId: string): void {
  const db = getDatabase();
  const now = new Date().toISOString();
  db.prepare('UPDATE sessions SET revoked_at = ? WHERE user_id = ? AND revoked_at IS NULL').run(
    now,
    userId
  );
}

/** List all users (admin only) */
export function listUsers(): User[] {
  const db = getDatabase();
  const rows = db.prepare(
    `SELECT id, username, password_enabled, role, status, created_at, updated_at
     FROM users ORDER BY created_at ASC`
  ).all() as {
    id: string;
    username: string;
    password_enabled: number;
    role: 'admin' | 'member';
    status: 'active' | 'disabled';
    created_at: string;
    updated_at: string;
  }[];

  const identities = db.prepare(
    'SELECT user_id, provider FROM external_identities ORDER BY created_at ASC'
  ).all() as Array<{ user_id: string; provider: 'google' | 'wechat' }>;
  const providerMap = new Map<string, Array<'password' | 'google' | 'wechat'>>();
  for (const identity of identities) {
    const providers = providerMap.get(identity.user_id) || [];
    if (!providers.includes(identity.provider)) providers.push(identity.provider);
    providerMap.set(identity.user_id, providers);
  }

  return rows.map((r) => ({
    id: r.id,
    username: r.username,
    role: r.role,
    status: r.status,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    authProviders: [
      ...(r.password_enabled === 1 ? (['password'] as const) : []),
      ...(providerMap.get(r.id) || []),
    ],
  }));
}

/** Update user status (active vs disabled) */
export function setUserStatus(userId: string, status: 'active' | 'disabled'): User {
  const db = getDatabase();
  const user = db.prepare('SELECT role FROM users WHERE id = ?').get(userId) as
    | { role: string }
    | undefined;

  if (!user) {
    throw new Error('用户不存在');
  }

  const now = new Date().toISOString();
  db.prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?').run(status, now, userId);

  if (status === 'disabled') {
    revokeAllUserSessions(userId);
  }

  const updated = db.prepare(
    'SELECT id, username, role, status, created_at, updated_at FROM users WHERE id = ?'
  ).get(userId) as any;

  return {
    id: updated.id,
    username: updated.username,
    role: updated.role,
    status: updated.status,
    createdAt: updated.created_at,
    updatedAt: updated.updated_at,
  };
}

/** Reset user password */
export function resetPassword(userId: string, newPasswordRaw: string): void {
  if (!newPasswordRaw || newPasswordRaw.length < 6) {
    throw new Error('新密码至少需要 6 个字符');
  }
  const db = getDatabase();
  const hash = hashPassword(newPasswordRaw);
  const now = new Date().toISOString();

  const res = db
    .prepare('UPDATE users SET password_hash = ?, password_enabled = 1, updated_at = ? WHERE id = ?')
    .run(hash, now, userId);

  if (res.changes === 0) {
    throw new Error('用户不存在');
  }

  revokeAllUserSessions(userId);
}

/** Get User by ID */
export function getUserById(userId: string): User | null {
  const db = getDatabase();
  const row = db.prepare(
    `SELECT id, username, password_enabled, role, status, created_at, updated_at
     FROM users WHERE id = ?`
  ).get(userId) as any;

  if (!row) return null;
  const providers = db.prepare(
    'SELECT provider FROM external_identities WHERE user_id = ? ORDER BY created_at ASC'
  ).all(userId) as Array<{ provider: 'google' | 'wechat' }>;
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    authProviders: [
      ...(row.password_enabled === 1 ? (['password'] as const) : []),
      ...providers.map((identity) => identity.provider),
    ],
  };
}
