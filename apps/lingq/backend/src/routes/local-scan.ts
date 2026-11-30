import crypto from 'crypto';
import { isIP } from 'net';
import { Request, Response, Router } from 'express';
import { parseCookies } from '../middleware/auth';
import { createLocalScanSession } from '../services/auth-service';
import { cancelLocalScan, LocalScanError, pollLocalScan, startLocalScan } from '../services/local-scan';
import { secureCookie, setSessionCookie } from './auth-cookie';

const router = Router();
const deviceCookie = 'langrock_scan_device';
const deviceCookiePath = '/reader/api/auth/local-scan';
const deviceLifetimeMs = 365 * 24 * 60 * 60 * 1000;

function isLoopbackAddress(value: string): boolean {
  const ip = value.toLowerCase().replace(/^::ffff:/, '');
  return ip === '::1' || (isIP(ip) === 4 && ip.startsWith('127.'));
}

function isLoopbackHost(host: string): boolean {
  // Accept only a plain authority, including bracketed IPv6 with an optional port.
  if (!/^(?:localhost|\d+\.\d+\.\d+\.\d+|\[::1\])(?::\d{1,5})?$/i.test(host)) return false;
  const hostname = host.startsWith('[') ? '::1' : host.split(':')[0].toLowerCase();
  return hostname === 'localhost' || isLoopbackAddress(hostname);
}

function isLocalOrigin(origin: string | undefined): boolean {
  if (origin === undefined) return true;
  try {
    const url = new URL(origin);
    return ['http:', 'https:'].includes(url.protocol) && url.origin === origin && isLoopbackHost(url.host);
  } catch {
    return false;
  }
}

function localRequest(req: Request): boolean {
  if (!isLoopbackAddress(req.socket.remoteAddress || '') || !isLoopbackHost(req.get('host') || '')) return false;
  if (!isLocalOrigin(req.get('origin')) || req.get('sec-fetch-site') === 'cross-site') return false;
  // The local Vite proxy appends the socket peer to X-Forwarded-For. Check the
  // entire chain as well as the host before Vite rewrote it. Other tunnels
  // using RFC 7239 cannot establish that the browser is on the same machine.
  if (req.get('forwarded') !== undefined) return false;
  for (const header of ['x-forwarded-for', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip', 'x-client-ip']) {
    const forwarded = req.get(header);
    if (forwarded !== undefined && !forwarded.split(',').every(ip => isLoopbackAddress(ip.trim()))) return false;
  }
  const hosts = req.get('x-forwarded-host');
  return hosts === undefined || hosts.split(',').every(host => isLoopbackHost(host.trim()));
}

router.use((req, res, next) => {
  res.set('Cache-Control', 'no-store');
  if (!localRequest(req)) {
    return res.status(403).json({ error: '请在这台电脑上的 langRock 窗口发起扫码。' });
  }
  next();
});

function readDevice(req: Request): string | undefined {
  const value = parseCookies(req.headers.cookie)[deviceCookie];
  return value && /^[A-Za-z0-9_-]{43}$/.test(value) ? value : undefined;
}

function hashDevice(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function sendError(res: Response, error: unknown): Response {
  if (error instanceof LocalScanError) {
    return res.status(error.statusCode).json({ error: error.message });
  }
  return res.status(500).json({ error: '本地扫码服务异常。' });
}

router.post('/start', async (req, res) => {
  try {
    const device = readDevice(req) || crypto.randomBytes(32).toString('base64url');
    const attempt = await startLocalScan(hashDevice(device));
    res.cookie(deviceCookie, device, {
      httpOnly: true,
      sameSite: 'strict',
      secure: req.secure || secureCookie(),
      path: deviceCookiePath,
      maxAge: deviceLifetimeMs,
    });
    return res.status(201).json(attempt);
  } catch (error) {
    return sendError(res, error);
  }
});

function readAttempt(req: Request) {
  const device = readDevice(req);
  const { attemptId, pollToken } = req.body || {};
  if (!device || typeof attemptId !== 'string' || typeof pollToken !== 'string') return null;
  return { deviceHash: hashDevice(device), attemptId, pollToken };
}

router.post('/poll', (req, res) => {
  const attempt = readAttempt(req);
  if (!attempt) return res.status(404).json({ error: '扫码请求不存在或已失效。' });
  try {
    const { deviceHash, attemptId, pollToken } = attempt;
    const result = pollLocalScan(deviceHash, attemptId, pollToken, () => createLocalScanSession(deviceHash));
    if (result.status === 'complete') {
      if (!result.result) return res.status(403).json({ error: '这个体验账号已无法扫码登录。' });
      setSessionCookie(res, result.result);
    }
    return res.json({ status: result.status });
  } catch (error) {
    return sendError(res, error);
  }
});

router.post('/cancel', (req, res) => {
  const attempt = readAttempt(req);
  if (!attempt) return res.status(404).json({ error: '扫码请求不存在或已失效。' });
  try {
    cancelLocalScan(attempt.deviceHash, attempt.attemptId, attempt.pollToken);
    return res.json({ success: true });
  } catch (error) {
    return sendError(res, error);
  }
});

export default router;
