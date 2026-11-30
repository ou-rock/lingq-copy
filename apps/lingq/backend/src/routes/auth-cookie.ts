import { Response } from 'express';
import { SESSION_COOKIE_NAME } from '../middleware/auth';

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

export function secureCookie(): boolean {
  return process.env.SESSION_COOKIE_SECURE?.trim().toLowerCase() === 'true';
}

export function setSessionCookie(res: Response, token: string): void {
  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookie(),
    maxAge: MAX_AGE_MS,
    path: '/',
  });
}

export function clearSessionCookie(res: Response): void {
  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    sameSite: 'lax',
    secure: secureCookie(),
    path: '/',
  });
}
