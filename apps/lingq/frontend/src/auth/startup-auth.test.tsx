// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AuthProvider, useAuth } from './AuthContext';
import type { AuthStateResponse, AuthUser } from './auth-api';

const member: AuthUser = {
  id: 'first', username: 'Alice', role: 'member', status: 'active',
  createdAt: '', updatedAt: '',
};
let host: HTMLElement;
let root: Root;

function SessionControls() {
  const auth = useAuth();
  return <>
    <output>{auth.loading ? 'pending' : auth.user?.username ?? 'signed out'}</output>
    <button onClick={() => void auth.refresh()}>refresh</button>
  </>;
}

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.unstubAllGlobals();
});

it('uses the confirmed startup identity once and fetches the actual session on refresh', async () => {
  const fetchMock = vi.fn(async () => Response.json({ user: { ...member, id: 'second', username: 'Bob' } }));
  vi.stubGlobal('fetch', fetchMock);
  await act(async () => root.render(<AuthProvider initialAuth={{ user: member, setupRequired: false }}>
    <SessionControls />
  </AuthProvider>));
  expect(host.querySelector('output')?.textContent).toBe('Alice');
  expect(fetchMock).not.toHaveBeenCalled();
  await act(async () => host.querySelector('button')!.click());
  expect(fetchMock).toHaveBeenCalledOnce();
  expect(host.querySelector('output')?.textContent).toBe('Bob');
});

it('waits for the existing slow request and keeps a signed-out session outside the Reader', async () => {
  const fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  let resolve!: (state: AuthStateResponse) => void;
  const pending = new Promise<AuthStateResponse>(done => { resolve = done; });
  await act(async () => root.render(<AuthProvider authRequest={pending}><SessionControls /></AuthProvider>));
  expect(host.querySelector('output')?.textContent).toBe('pending');
  await act(async () => resolve({ user: null, setupRequired: false }));
  expect(host.querySelector('output')?.textContent).toBe('signed out');
  expect(fetchMock).not.toHaveBeenCalled();
});
