// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from '../auth/AuthContext';
import type { AuthUser } from '../auth/auth-api';
import AccountPage from './AccountPage';

vi.mock('../hooks/useDarkMode', () => ({ useDarkMode: () => false }));

const admin: AuthUser = {
  id: 'account-test-id', username: 'admin-test', role: 'admin', status: 'active',
  createdAt: '', updatedAt: '', authProviders: ['password'],
};
const endpoint = '/reader/api/auth/account/credentials';
const fetchMock = vi.fn<typeof fetch>();
let root: Root;
let container: HTMLDivElement;

function AccountView() {
  const { user } = useAuth();
  return user && <><output data-user-id={user.id}>{user.username}</output><AccountPage /></>;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status });
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', fetchMock.mockReset());
  container = document.createElement('div');
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});

async function openAccount(user: AuthUser = admin) {
  fetchMock.mockResolvedValueOnce(json({ user, setupRequired: false }));
  await act(async () => {
    root.render(<MemoryRouter><AuthProvider><AccountView /></AuthProvider></MemoryRouter>);
  });
  expect(fetchMock.mock.calls[0][0]).toBe('/reader/api/auth/me');
  fetchMock.mockClear();
}

function fill(selector: string, value: string) {
  const input = container.querySelector<HTMLInputElement>(selector)!;
  act(() => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

async function submit() {
  await act(async () => {
    container.querySelector('form')!.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
  });
}

const username = 'input[autocomplete="username"]';
const current = 'input[autocomplete="current-password"]';
const replacement = 'input[autocomplete="new-password"]';
const confirmation = 'label:last-of-type input';

it.each<AuthUser>([
  { ...admin, role: 'member' },
  { ...admin, authProviders: ['google'] },
  { ...admin, role: 'member', authProviders: ['local-scan'] },
])('hides renaming from a $role account using $authProviders', async (user) => {
  await openAccount(user);
  expect(container.querySelector(username)).toBeNull();
  expect(container.querySelector(replacement)?.hasAttribute('required')).toBe(true);
});

it.each(['', 'replacement-test'])('updates the same account and clears password fields after a rename, new password %s', async (newPassword) => {
  await openAccount();
  expect(container.querySelector<HTMLInputElement>(username)?.value).toBe(admin.username);
  fill(username, ' renamed-test ');
  fill(current, 'current-test');
  fill(replacement, newPassword);
  fill(confirmation, newPassword);
  fetchMock.mockResolvedValueOnce(json({ user: { ...admin, username: 'renamed-test' } }));
  await submit();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [path, options] = fetchMock.mock.calls[0];
  expect(path).toBe(endpoint);
  expect(options).toMatchObject({ method: 'PATCH', credentials: 'same-origin' });
  expect(JSON.parse(String(options?.body))).toEqual({
    username: 'renamed-test', currentPassword: 'current-test', ...(newPassword ? { newPassword } : {}),
  });
  expect(container.querySelector('[data-user-id]')?.getAttribute('data-user-id')).toBe(admin.id);
  expect(container.querySelector('[data-user-id]')?.textContent).toBe('renamed-test');
  expect(container.querySelector('[role="status"].account-message')?.textContent).toBe('账号已更新');
  expect(Array.from(container.querySelectorAll<HTMLInputElement>('input[type="password"]'), input => input.value)).toEqual(['', '', '']);
});

it.each([
  ['', '', '', '请输入当前密码'],
  ['current-test', 'short', 'short', '新密码至少需要 6 个字符'],
  ['current-test', 'replacement-test', 'different-test', '两次输入的新密码不一致'],
])('blocks invalid input before a request (%s, %s, %s)', async (currentPassword, newPassword, confirmationText, error) => {
  await openAccount();
  fill(username, 'renamed-test');
  fill(current, currentPassword);
  fill(replacement, newPassword);
  fill(confirmation, confirmationText);
  await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(error);
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each([[409, '用户名已存在'], [400, '当前密码错误']] as const)('keeps the signed-in identity and displays a %i error', async (status, message) => {
  await openAccount();
  fill(username, 'renamed-test');
  fill(current, 'current-test');
  fetchMock.mockResolvedValueOnce(json({ error: message }, status));
  await submit();
  expect(container.querySelector('[role="alert"]')?.textContent).toBe(message);
  expect(container.querySelector('.is-success')).toBeNull();
  expect(container.querySelector('[data-user-id]')?.textContent).toBe(admin.username);
});
