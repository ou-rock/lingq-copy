import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { Server } from 'node:http';
import { createPhoneServer, localScanAddresses } from './local-scan-phone';

const TTL_MS = 2 * 60_000;
const MAX_ATTEMPTS = 8;
const MAX_PER_DEVICE = 2;

export class LocalScanError extends Error {
  readonly statusCode: number;
  constructor(readonly status: number, message: string) {
    super(message);
    this.statusCode = status;
  }
}

interface Attempt {
  deviceHash: string;
  pollHash: Buffer;
  phoneHash: Buffer;
  expiresAt: number;
  state: 'pending' | 'approved' | 'claiming';
  server: Server;
  timer?: NodeJS.Timeout;
}

const attempts = new Map<string, Attempt>();

function hash(token: string): Buffer {
  return createHash('sha256').update(token).digest();
}

function phonePort(): number {
  const configured = process.env.LINGQ_LOCAL_SCAN_PORT?.trim();
  if (!configured) return process.env.NODE_ENV === 'test' ? 0 : 51940;
  const port = Number(configured);
  if (!/^\d+$/.test(configured) || port < 1 || port > 65535) {
    throw new LocalScanError(503, '扫码端口 LINGQ_LOCAL_SCAN_PORT 必须是 1 至 65535 的整数。');
  }
  return port;
}

function forget(id: string): void {
  const attempt = attempts.get(id);
  if (!attempt) return;
  attempts.delete(id);
  clearTimeout(attempt.timer);
  if (attempt.server.listening) attempt.server.close();
}

function findAttempt(deviceHash: string, id: string, pollToken: string): Attempt {
  const attempt = attempts.get(id);
  if (!attempt || attempt.deviceHash !== deviceHash || !timingSafeEqual(hash(pollToken), attempt.pollHash)) {
    throw new LocalScanError(404, '找不到这个扫码请求，请重新获取二维码。');
  }
  if (Date.now() >= attempt.expiresAt) {
    forget(id);
    throw new LocalScanError(410, '二维码已过期，请重新获取。');
  }
  return attempt;
}

export async function startLocalScan(deviceHash: string): Promise<{
  attemptId: string; pollToken: string; scanUrls: { name: string; url: string }[]; expiresAt: string;
}> {
  let deviceAttempts = 0;
  for (const [id, attempt] of attempts) {
    if (Date.now() >= attempt.expiresAt) forget(id);
    else if (attempt.deviceHash === deviceHash) deviceAttempts++;
  }
  if (attempts.size >= MAX_ATTEMPTS || deviceAttempts >= MAX_PER_DEVICE) {
    throw new LocalScanError(429, '正在等待扫码的窗口过多，请关闭已有二维码或稍后再试。');
  }

  const port = phonePort();
  let addresses: Map<string, string>;
  try {
    addresses = localScanAddresses();
  } catch {
    throw new LocalScanError(503, '无法读取电脑的网络地址，请检查网络连接后重试。');
  }
  if (!addresses.size) {
    throw new LocalScanError(503, '未找到可用的局域网 IPv4 地址，请让电脑与手机连接同一 Wi-Fi 后重试。');
  }

  const attemptId = randomBytes(18).toString('base64url');
  const pollToken = randomBytes(32).toString('base64url');
  const phoneToken = randomBytes(32).toString('base64url');
  const server = createPhoneServer(addresses, token => {
    const attempt = attempts.get(attemptId);
    if (!attempt || attempt.state !== 'pending' || Date.now() >= attempt.expiresAt ||
        !timingSafeEqual(hash(token), attempt.phoneHash)) return false;
    attempt.state = 'approved';
    server.close(); // finishes this phone's response, then releases the port
    return true;
  });
  const attempt: Attempt = {
    deviceHash, pollHash: hash(pollToken), phoneHash: hash(phoneToken),
    expiresAt: Date.now() + TTL_MS, state: 'pending', server,
  };
  attempts.set(attemptId, attempt);
  try {
    await new Promise<void>((resolve, reject) => {
      server.on('error', (error: NodeJS.ErrnoException) => {
        forget(attemptId);
        if (port && error.code === 'EADDRINUSE') {
          reject(new LocalScanError(409, `扫码端口 ${port} 已被占用，请关闭已有二维码或稍后重试。`));
        } else {
          reject(new LocalScanError(503, '无法启动局域网扫码服务，请检查本机网络后重试。'));
        }
      });
      server.listen(port, '0.0.0.0', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string' || attempts.get(attemptId) !== attempt) {
      throw new LocalScanError(503, '无法获取扫码端口，请重新获取二维码。');
    }
    server.unref();
    attempt.timer = setTimeout(() => forget(attemptId), Math.max(0, attempt.expiresAt - Date.now()));
    attempt.timer.unref();
    return {
      attemptId, pollToken, expiresAt: new Date(attempt.expiresAt).toISOString(),
      scanUrls: Array.from(addresses, ([ip, name]) => ({ name, url: `http://${ip}:${address.port}/scan#${phoneToken}` })),
    };
  } catch (error) {
    forget(attemptId);
    if (error instanceof LocalScanError) throw error;
    throw new LocalScanError(503, '无法启动局域网扫码服务，请检查本机网络后重试。');
  }
}

export function pollLocalScan<T>(deviceHash: string, attemptId: string, pollToken: string, onApproved: () => T):
  { status: 'pending' } | { status: 'complete'; result: T } {
  const attempt = findAttempt(deviceHash, attemptId, pollToken);
  if (attempt.state !== 'approved') return { status: 'pending' };
  // Claim synchronously so overlapping polls cannot issue two sessions. A
  // failed database transaction can be retried until the original deadline.
  attempt.state = 'claiming';
  try {
    const result = onApproved();
    forget(attemptId);
    return { status: 'complete', result };
  } catch (error) {
    attempt.state = 'approved';
    throw error;
  }
}

export function cancelLocalScan(deviceHash: string, attemptId: string, pollToken: string): void {
  findAttempt(deviceHash, attemptId, pollToken);
  forget(attemptId);
}
