// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from '../App';
import LocalScanLoginPanel, { isLocalScanHost } from './LocalScanLoginPanel';

const { encode } = vi.hoisted(() => ({ encode: vi.fn() }));
vi.mock('qrcode', () => ({ default: { toDataURL: encode } }));
vi.mock('../hooks/useDarkMode', () => ({ useDarkMode: () => false }));
vi.mock('../components/Layout/AppShell', async () => ({
  default: (await import('react-router-dom')).Outlet,
}));

const urls = [
  { name: 'Wi-Fi', url: 'http://192.168.1.2:4000/scan#phone-token' },
  { name: '以太网', url: 'http://10.0.0.2:4000/scan#phone-token' },
];
const credentials = { attemptId: 'attempt', pollToken: 'computer-token' };
function attempt(ttl = 120_000) {
  return { ...credentials, scanUrls: urls, expiresAt: new Date(Date.now() + ttl).toISOString() };
}
function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

let container: HTMLElement;
let root: Root;
const fetchMock = vi.fn<typeof fetch>();
const onComplete = vi.fn(async () => {});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock.mockReset());
  onComplete.mockClear();
  encode.mockReset().mockResolvedValue('data:image/png;base64,cXI=');
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

async function click(label: string) {
  const button = Array.from(container.querySelectorAll('button')).find((item) => item.textContent === label);
  expect(button, label).toBeDefined();
  await act(async () => { button!.click(); });
  await act(async () => { await vi.dynamicImportSettled(); });
}
async function tick(ms: number) {
  await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  await act(async () => { await vi.dynamicImportSettled(); });
}

describe('local QR login', () => {
  it('offers scan controls only on loopback hosts', () => {
    expect(['localhost', '127.0.0.1', '127.1.2.3', '[::1]'].every(isLocalScanHost)).toBe(true);
    expect(['192.168.0.2', 'localhost.example', 'example.org'].some(isLocalScanHost)).toBe(false);
  });

  it('encodes the selected phone URL, refreshes the real session, and preserves first-admin setup after logout', async () => {
    let signedIn = false;
    const member = { id: 'demo-member', username: '本地体验成员', role: 'member', authProviders: ['local-scan'] };
    fetchMock.mockImplementation(async (path) => {
      switch (path) {
        case '/reader/api/auth/me': return json({ user: signedIn ? member : null, setupRequired: true });
        case '/reader/api/auth/local-scan/start': return json(attempt(), 201);
        case '/reader/api/auth/local-scan/poll':
          signedIn = true;
          return json({ status: 'complete' });
        case '/reader/api/auth/logout':
          signedIn = false;
          return json({ success: true });
        default: throw new Error('Unexpected request: ' + path);
      }
    });
    window.history.replaceState(null, '', '/reader/account');
    await act(async () => { root.render(<App />); });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(container.textContent).toContain('创建首位管理员');
    await click('微信扫一扫 · 本地账号');
    expect(encode).toHaveBeenCalledWith(urls[0].url, expect.any(Object));
    const select = container.querySelector('select')!;
    await act(async () => {
      select.value = '1';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(encode).toHaveBeenLastCalledWith(urls[1].url, expect.any(Object));
    expect(container.querySelector('img')?.alt).toBe('本地扫码体验二维码');
    await tick(900);
    expect(fetchMock).toHaveBeenCalledWith('/reader/api/auth/local-scan/poll', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify(credentials),
    }));
    expect(window.location.pathname).toBe('/reader/account');
    expect(container.textContent).toContain(member.username);
    expect(container.textContent).toContain('登录方式：本地扫码体验');
    await click('退出登录');
    expect(container.textContent).toContain('创建首位管理员');
    expect(container.textContent).toContain('创建账号');
  });

  it('allows retry after failure and expiry and cancels an active attempt on unmount', async () => {
    let starts = 0;
    fetchMock.mockImplementation(async (path) => {
      if (path === '/reader/api/auth/local-scan/start') {
        if (++starts === 1) return json({ error: '无法连接局域网' }, 503);
        return json(attempt(2000));
      }
      return json({ status: 'pending' });
    });
    await act(async () => { root.render(<LocalScanLoginPanel onComplete={onComplete} />); });
    await click('微信扫一扫 · 本地账号');
    expect(container.textContent).toContain('无法连接局域网');
    await click('重新生成本地体验码');
    await tick(2000);
    expect(container.textContent).toContain('已过期');
    expect(container.querySelector('img')).toBeNull();
    await click('重新生成本地体验码');
    await act(async () => { root.render(null); });
    expect(fetchMock).toHaveBeenLastCalledWith('/reader/api/auth/local-scan/cancel', expect.objectContaining({
      method: 'POST', credentials: 'same-origin', body: JSON.stringify(credentials),
    }));
    await tick(3000);
    expect(onComplete).not.toHaveBeenCalled();
  });

  it('lets a member with a password sign in while the first-admin slot is still open', async () => {
    const member = { id: 'member', username: 'returning', role: 'member', authProviders: ['password'] };
    fetchMock.mockImplementation(async (path) => {
      if (path === '/reader/api/auth/me') return json({ user: null, setupRequired: true });
      if (path === '/reader/api/auth/login') return json({ user: member });
      if (path === '/reader/api/auth/logout') return json({ success: true });
      throw new Error('Unexpected request: ' + path);
    });
    window.history.replaceState(null, '', '/reader/account');
    await act(async () => { root.render(<App />); });
    await click('已有账号，使用密码登录');
    expect(container.querySelector('[name="confirmPassword"]')).toBeNull();
    expect(container.querySelector('[autocomplete="current-password"]')).not.toBeNull();
    const changeValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      for (const [name, value] of Object.entries({ username: 'returning', password: 'member-pass' })) {
        const input = container.querySelector<HTMLInputElement>(`[name="${name}"]`)!;
        changeValue.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    await act(async () => {
      container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    });
    await act(async () => { await vi.dynamicImportSettled(); });
    expect(fetchMock).toHaveBeenCalledWith('/reader/api/auth/login', expect.objectContaining({
      body: JSON.stringify({ username: 'returning', password: 'member-pass' }),
    }));
    expect(container.textContent).toContain('登录方式：密码');
    await click('退出登录');
    expect(container.textContent).toContain('创建账号');
  });

  it('keeps only one poll in flight and ignores a late completion after cancellation', async () => {
    let finishPoll!: (response: Response) => void;
    fetchMock.mockImplementation(async (path) => {
      if (path === '/reader/api/auth/local-scan/start') return json(attempt());
      if (path === '/reader/api/auth/local-scan/poll') return new Promise((resolve) => { finishPoll = resolve; });
      return json({ success: true });
    });
    await act(async () => { root.render(<LocalScanLoginPanel onComplete={onComplete} />); });
    await click('微信扫一扫 · 本地账号');
    await tick(9000);
    expect(fetchMock.mock.calls.filter(([path]) => path === '/reader/api/auth/local-scan/poll')).toHaveLength(1);
    await click('取消扫码');
    await act(async () => { finishPoll(json({ status: 'complete' })); });
    expect(onComplete).not.toHaveBeenCalled();
    expect(container.textContent).toContain('微信扫一扫 · 本地账号');
    expect(container.querySelector('img')).toBeNull();
  });
});
