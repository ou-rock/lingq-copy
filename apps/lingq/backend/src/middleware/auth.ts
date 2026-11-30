/**
 * Express Authentication & Authorization Middleware (v3.0 Multi-user)
 *
 * Implements:
 * - Session token extraction from HttpOnly cookie `langrock_session` (legacy: `lingq_session`) or `Authorization: Bearer`
 * - Request user context attachment (`req.user`)
 * - Login attempt rate limiting
 * - Admin authorization checks
 */

import { Request, Response, NextFunction } from 'express';
import { getSession, User, Session, countUsers } from '../services/auth-service';
import { withCourseOwner } from '../course/lib/account-context';

// Extend Express Request interface to carry user & session context
declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionContext?: Session;
    }
  }
}

export const SESSION_COOKIE_NAME = 'langrock_session';
const LEGACY_SESSION_COOKIE_NAME = 'lingq_session';

export function legacySessionToken(req: Request): string | null {
  return parseCookies(req.headers.cookie)[LEGACY_SESSION_COOKIE_NAME] || null;
}

/** Parse raw Cookie header string into key-value map */
export function parseCookies(cookieHeader: string | undefined): Record<string, string> {
  const list: Record<string, string> = {};
  if (!cookieHeader) return list;

  cookieHeader.split(';').forEach((cookie) => {
    const parts = cookie.split('=');
    if (parts.length >= 2) {
      const name = parts[0].trim();
      const val = parts.slice(1).join('=').trim();
      list[name] = decodeURIComponent(val);
    }
  });

  return list;
}

/** Extract session token from HttpOnly cookie or Authorization header */
export function extractToken(req: Request): string | null {
  const cookies = parseCookies(req.headers.cookie);
  const token = cookies[SESSION_COOKIE_NAME] || cookies[LEGACY_SESSION_COOKIE_NAME];
  if (token) return token;

  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }

  return null;
}

/** Attach user & session context to req if valid token present */
export function attachUserContext(req: Request, _res: Response, next: NextFunction): void {
  const token = extractToken(req);
  if (token) {
    const session = getSession(token);
    if (session) {
      req.user = session.user;
      req.sessionContext = session;
    }
  }
  withCourseOwner(req.user?.id ?? null, next);
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

function isLoopbackHost(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase();
  return normalized === 'localhost' || normalized === '127.0.0.1' || normalized === '::1';
}

function isLoopbackSocket(address: string | undefined): boolean {
  if (!address) return false;
  const normalized = address.toLowerCase().replace(/^::ffff:/, '');
  return normalized === '127.0.0.1' || normalized === '::1';
}

function parseHostAuthority(authority: string): URL | null {
  const trimmed = authority.trim();
  if (!trimmed || /[/?#@\\\s]/.test(trimmed)) return null;
  try {
    return new URL(`http://${trimmed}`);
  } catch {
    return null;
  }
}

/**
 * Reject browser requests that do not originate from this local application.
 *
 * Vite's development proxy changes the request Host to 127.0.0.1:3001 while
 * retaining a localhost:5173 Origin, so two loopback hosts are accepted as one
 * trusted local proxy boundary. Likewise, when the local langRock gateway or
 * Tailscale Serve forwards over a loopback socket and records the client-facing
 * Host in X-Forwarded-Host, matching that forwarded authority keeps LAN/Tailnet
 * devices working without opening cross-origin browser requests.
 */
export function requireSameOrigin(req: Request, res: Response, next: NextFunction): void {
  if (!STATE_CHANGING_METHODS.has(req.method)) {
    next();
    return;
  }

  if (req.headers['sec-fetch-site'] === 'cross-site') {
    res.status(403).json({ error: '禁止跨站状态修改请求' });
    return;
  }

  const origin = req.headers.origin;
  if (!origin) {
    // Non-browser clients (backup tooling and existing local integrations) do
    // not send Origin. Browser session cookies are SameSite=Lax, and browsers
    // send an Origin header for cross-origin state-changing requests.
    next();
    return;
  }

  try {
    const originUrl = new URL(origin);
    const requestUrl = parseHostAuthority(req.get('host') || '');
    if (requestUrl) {
      const exactMatch = originUrl.host.toLowerCase() === requestUrl.host.toLowerCase();
      const localProxyMatch =
        isLoopbackHost(originUrl.hostname) && isLoopbackHost(requestUrl.hostname);

      if (exactMatch || localProxyMatch) {
        next();
        return;
      }

      if (isLoopbackSocket(req.socket?.remoteAddress) && isLoopbackHost(requestUrl.hostname)) {
        const forwardedHeader = req.get('x-forwarded-host');
        if (forwardedHeader) {
          const forwardedHosts = forwardedHeader
            .split(',')
            .map((entry) => parseHostAuthority(entry))
            .filter((url): url is URL => url !== null);
          if (forwardedHosts.some((fw) => fw.host.toLowerCase() === originUrl.host.toLowerCase())) {
            next();
            return;
          }
        }
      }
    }
  } catch {
    // Fall through to the shared rejection below.
  }

  res.status(403).json({ error: '禁止跨域请求' });
}

/**
 * Strict authentication boundary used by the real application server.
 *
 * First-admin setup is intentionally public through `/api/auth`, but no
 * course, vocabulary, review or discovery endpoint may be used before that
 * administrator exists. Keeping this separate from the router compatibility
 * middleware below also lets older router-level unit tests exercise their
 * handlers without weakening the production server boundary.
 */
export function requireSession(req: Request, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: '请先登录' });
    return;
  }

  next();
}

/** Middleware: require a logged in user for any user-scoped resource. */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  requireSameOrigin(req, res, () => {
    const totalUsers = countUsers();

    // Before first-admin setup the legacy-compatible onboarding flow has no
    // session to attach yet. Once an account exists, every data route below is
    // strictly session-bound.
    if (totalUsers === 0) {
      next();
      return;
    }

    if (!req.user) {
      res.status(401).json({ error: '请先登录' });
      return;
    }

    next();
  });
}


/** Middleware: require admin role */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: '权限不足，需要管理员权限' });
    return;
  }

  next();
}

// In-memory login attempt rate limiter (5 failed attempts per 5 minutes per IP)
const loginAttempts = new Map<string, { count: number; resetAt: number }>();
const MAX_FAILED_ATTEMPTS = 5;
const WINDOW_MS = 5 * 60 * 1000;

export function checkLoginRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry) return true;

  if (now > entry.resetAt) {
    loginAttempts.delete(ip);
    return true;
  }

  return entry.count < MAX_FAILED_ATTEMPTS;
}

export function recordFailedLogin(ip: string): void {
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (!entry || now > entry.resetAt) {
    loginAttempts.set(ip, { count: 1, resetAt: now + WINDOW_MS });
  } else {
    entry.count += 1;
  }
}

export function resetLoginAttempts(ip: string): void {
  loginAttempts.delete(ip);
}
