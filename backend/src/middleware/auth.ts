/**
 * Express Authentication & Authorization Middleware (v3.0 Multi-user)
 *
 * Implements:
 * - Session token extraction from HttpOnly cookie `lingq_session` or `Authorization: Bearer`
 * - Request user context attachment (`req.user`)
 * - Login attempt rate limiting
 * - Admin authorization checks
 */

import { Request, Response, NextFunction } from 'express';
import { getSession, User, Session, countUsers } from '../services/auth-service';

// Extend Express Request interface to carry user & session context
declare global {
  namespace Express {
    interface Request {
      user?: User;
      sessionContext?: Session;
    }
  }
}

export const SESSION_COOKIE_NAME = 'lingq_session';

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
  if (cookies[SESSION_COOKIE_NAME]) {
    return cookies[SESSION_COOKIE_NAME];
  }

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
  next();
}

/** Middleware: require logged in user when system has users */
export function requireAuth(req: Request, res: Response, next: NextFunction): void {
  // CSRF protection: reject untrusted cross-origin state-changing requests
  if (['POST', 'PUT', 'DELETE', 'PATCH'].includes(req.method)) {
    const origin = req.headers.origin;
    if (origin && !origin.includes('127.0.0.1') && !origin.includes('localhost')) {
      res.status(403).json({ error: '禁止跨域请求' });
      return;
    }
  }

  const totalUsers = countUsers();
  // If system has no users yet (legacy single-user startup before first admin setup), bypass auth
  if (totalUsers === 0) {
    return next();
  }

  if (!req.user) {
    res.status(401).json({ error: '请先登录' });
    return;
  }

  next();
}


/** Middleware: require admin role */
export function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const totalUsers = countUsers();
  if (totalUsers === 0) {
    return next();
  }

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
