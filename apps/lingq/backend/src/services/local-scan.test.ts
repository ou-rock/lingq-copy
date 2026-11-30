import http from 'node:http';
import os from 'node:os';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cancelLocalScan, pollLocalScan, startLocalScan } from './local-scan';

const device = 'desktop-a';
type Started = Awaited<ReturnType<typeof startLocalScan>>;
const cleanup: { device: string; ticket: Started }[] = [];

function network(address: string): os.NetworkInterfaceInfo {
  return { address, family: 'IPv4', internal: false, netmask: '255.255.255.0',
    cidr: `${address}/24`, mac: '00:00:00:00:00:00' };
}

beforeEach(() => {
  vi.stubEnv('LINGQ_LOCAL_SCAN_PORT', '');
  vi.spyOn(os, 'networkInterfaces').mockReturnValue({
    vEthernet: [network('172.20.0.1')], 'Wi-Fi': [network('192.168.0.20')],
    Ethernet: [network('10.1.0.8')], public: [network('203.0.113.9')],
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  for (const item of cleanup.splice(0)) {
    try { cancelLocalScan(item.device, item.ticket.attemptId, item.ticket.pollToken); }
    catch { /* The test may have consumed, expired or cancelled this ticket. */ }
  }
});

async function start(owner = device): Promise<Started> {
  const ticket = await startLocalScan(owner);
  cleanup.push({ device: owner, ticket });
  return ticket;
}

function phone(url: URL, path: string, method = 'GET', headers: Record<string, string> = {}) {
  return new Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const request = http.request({
      hostname: '127.0.0.1', port: url.port, path, method,
      headers: { Host: url.host, ...headers }, agent: false,
    }, response => {
      let body = '';
      response.setEncoding('utf8');
      response.on('data', chunk => { body += chunk; });
      response.on('end', () => resolve({ status: response.statusCode!, body, headers: response.headers }));
    });
    request.on('error', reject);
    request.end();
  });
}

const proof = (url: URL) => ({ Origin: url.origin, Authorization: `Bearer ${url.hash.slice(1)}` });

describe('local QR login', () => {
  it('only the phone confirmation plus the original desktop proof completes the ticket once', async () => {
    const ticket = await start();
    const { attemptId, pollToken } = ticket;
    expect(ticket.scanUrls.map(choice => choice.name)).toEqual(['Wi-Fi', 'Ethernet', 'vEthernet']);
    const url = new URL(ticket.scanUrls[0].url);
    expect(url.hash).toMatch(/^#[\w-]{43}$/);
    expect(url.href).not.toContain(pollToken);
    expect(url.href).not.toContain(attemptId);
    const claim = vi.fn(() => 'local-member');
    const page = await phone(url, url.pathname);
    expect(page.status).toBe(200);
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.body).toContain("request.open('POST', '/confirm')");
    expect(page.body).not.toContain(url.hash.slice(1));
    expect(page.body).not.toContain(pollToken);
    expect(pollLocalScan(device, attemptId, pollToken, claim)).toEqual({ status: 'pending' });
    expect(claim).not.toHaveBeenCalled();
    expect((await phone(url, '/confirm', 'POST', proof(url))).status).toBe(200);
    expect(() => pollLocalScan('another-desktop', attemptId, pollToken, claim)).toThrow();
    expect(() => pollLocalScan(device, attemptId, url.hash.slice(1), claim)).toThrow();
    expect(pollLocalScan(device, attemptId, pollToken, claim)).toEqual({ status: 'complete', result: 'local-member' });
    expect(() => pollLocalScan(device, attemptId, pollToken, claim)).toThrow();
    expect(claim).toHaveBeenCalledTimes(1);
    await expect(phone(url, '/confirm', 'POST', proof(url))).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('serves only the two mobile endpoints and requires exact origin, host and phone credential', async () => {
    const ticket = await start();
    const url = new URL(ticket.scanUrls[0].url);
    expect((await phone(url, '/api/auth/me')).status).toBe(404);
    expect((await phone(url, '/api/auth/local-scan/poll', 'POST')).status).toBe(404);
    expect((await phone(url, '/confirm')).status).toBe(404);
    expect((await phone(url, '/confirm', 'OPTIONS')).status).toBe(404);
    expect((await phone(url, '/scan', 'GET', { Host: 'outside.example' })).status).toBe(403);
    for (const headers of [
      { Authorization: proof(url).Authorization },
      { ...proof(url), Origin: 'http://outside.example' },
      { ...proof(url), 'Sec-Fetch-Site': 'cross-site' },
      { ...proof(url), Authorization: 'Bearer ' + ticket.pollToken },
    ]) {
      expect((await phone(url, '/confirm', 'POST', headers)).status).toBe(403);
    }
    expect(pollLocalScan(device, ticket.attemptId, ticket.pollToken, vi.fn())).toEqual({ status: 'pending' });
  });

  it('rejects cross-ticket credentials and cancellation releases the listener', async () => {
    const a = await start();
    const b = await start('desktop-b');
    const first = new URL(a.scanUrls[0].url);
    const second = new URL(b.scanUrls[0].url);
    expect((await phone(second, '/confirm', 'POST',
      { Origin: second.origin, Authorization: proof(first).Authorization })).status).toBe(403);
    expect(() => cancelLocalScan('desktop-b', a.attemptId, a.pollToken)).toThrow();
    expect(() => cancelLocalScan(device, a.attemptId, b.pollToken)).toThrow();
    cancelLocalScan(device, a.attemptId, a.pollToken);
    expect(() => pollLocalScan(device, a.attemptId, a.pollToken, vi.fn())).toThrow();
    await expect(phone(first, first.pathname)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('refuses expired confirmations and approvals, and a database error can be retried', async () => {
    const a = await start();
    const b = await start();
    const first = new URL(a.scanUrls[0].url);
    const second = new URL(b.scanUrls[0].url);
    expect((await phone(first, '/confirm', 'POST', proof(first))).status).toBe(200);
    const fail = () => { throw new Error('temporary database error'); };
    expect(() => pollLocalScan(device, a.attemptId, a.pollToken, fail)).toThrow('temporary database error');
    expect(pollLocalScan(device, a.attemptId, a.pollToken, () => 7)).toEqual({ status: 'complete', result: 7 });
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(b.expiresAt));
    expect((await phone(second, '/confirm', 'POST', proof(second))).status).toBe(403);
    expect(() => pollLocalScan(device, b.attemptId, b.pollToken, vi.fn())).toThrow('过期');
    await expect(phone(second, second.pathname)).rejects.toMatchObject({ code: 'ECONNREFUSED' });
  });

  it('expires abandoned tickets and caps concurrent listeners', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const a = await start();
      await start();
      await expect(start()).rejects.toMatchObject({ status: 429 });
      for (let i = 0; i < 6; i++) await start('device-' + i);
      await expect(start('one-too-many')).rejects.toMatchObject({ status: 429 });
      vi.advanceTimersByTime(120_001);
      const url = new URL(a.scanUrls[0].url);
      await expect(phone(url, '/scan')).rejects.toMatchObject({ code: 'ECONNREFUSED' });
      await expect(start()).resolves.toHaveProperty('attemptId');
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports a usable error when no private network is available', async () => {
    vi.mocked(os.networkInterfaces).mockReturnValue({ external: [network('203.0.113.9')] });
    await expect(start()).rejects.toMatchObject({ status: 503, message: expect.stringContaining('Wi-Fi') });
  });

  it('uses the configured port, reports conflicts and releases it for the next code', async () => {
    const previous = await start();
    const port = new URL(previous.scanUrls[0].url).port;
    vi.stubEnv('LINGQ_LOCAL_SCAN_PORT', port);
    await expect(start('second-device')).rejects.toMatchObject({ status: 409, message: expect.stringContaining(port) });
    cancelLocalScan(device, previous.attemptId, previous.pollToken);
    const next = await start('second-device');
    expect(next.scanUrls.every(choice => new URL(choice.url).port === port)).toBe(true);
    cancelLocalScan('second-device', next.attemptId, next.pollToken);
    const last = await start();
    expect(new URL(last.scanUrls[0].url).port).toBe(port);
  });

  it('rejects an invalid fixed port instead of falling back to another port', async () => {
    for (const value of ['0', '65536', '123abc', '3.5']) {
      vi.stubEnv('LINGQ_LOCAL_SCAN_PORT', value);
      await expect(start()).rejects.toMatchObject({ status: 503, message: expect.stringContaining('端口') });
    }
  });
});
