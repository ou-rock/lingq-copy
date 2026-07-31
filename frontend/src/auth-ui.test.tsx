import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import AuthPage from './pages/AuthPage';
import AccountPage from './pages/AccountPage';
import AdminUsersPage from './pages/AdminUsersPage';
import type { AuthContextValue } from './auth/AuthContext';

vi.mock('./auth/AuthContext', async () => {
  const actual = await vi.importActual<typeof import('./auth/AuthContext')>('./auth/AuthContext');
  let current: AuthContextValue | null = null;
  return {
    ...actual,
    AuthProvider: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    useAuth: () => {
      if (!current) throw new Error('missing test auth value');
      return current;
    },
    __setAuthValue: (value: AuthContextValue) => {
      current = value;
    },
  };
});

type AuthMockModule = typeof import('./auth/AuthContext') & {
  __setAuthValue: (value: AuthContextValue) => void;
};

async function setAuthValue(value: AuthContextValue) {
  const module = await import('./auth/AuthContext') as AuthMockModule;
  module.__setAuthValue(value);
}

const noop = async () => {};

describe('browser-visible authentication and user management UI', () => {
  it('renders first-admin setup instead of the learning shell for a fresh system', async () => {
    await setAuthValue({
      user: null,
      setupRequired: true,
      loading: false,
      error: null,
      login: noop,
      setup: noop,
      logout: noop,
      refresh: noop,
    });

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/login']}>
        <AuthPage />
      </MemoryRouter>,
    );

    expect(html).toContain('创建首位管理员');
    expect(html).toContain('确认密码');
    expect(html).toContain('创建管理员并进入');
  });

  it('renders a login form when setup has already completed', async () => {
    await setAuthValue({
      user: null,
      setupRequired: false,
      loading: false,
      error: null,
      login: noop,
      setup: noop,
      logout: noop,
      refresh: noop,
    });

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/login']}>
        <AuthPage />
      </MemoryRouter>,
    );

    expect(html).toContain('登录 LingQ');
    expect(html).toContain('current-password');
    expect(html).toContain('微信扫码登录');
    expect(html).toContain('使用 Google 登录');
    expect(html).not.toContain('确认密码');
  });

  it('gives administrators visible account and user-management controls', async () => {
    const admin = {
      id: 'admin-id',
      username: 'admin',
      role: 'admin' as const,
      status: 'active' as const,
      createdAt: '2026-07-30T00:00:00.000Z',
      updatedAt: '2026-07-30T00:00:00.000Z',
    };
    await setAuthValue({
      user: admin,
      setupRequired: false,
      loading: false,
      error: null,
      login: noop,
      setup: noop,
      logout: noop,
      refresh: noop,
    });

    const accountHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/account']}>
        <AccountPage />
      </MemoryRouter>,
    );
    const adminHtml = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/admin/users']}>
        <AdminUsersPage />
      </MemoryRouter>,
    );

    expect(accountHtml).toContain('管理用户');
    expect(accountHtml).toContain('退出登录');
    expect(accountHtml).toContain('修改密码');
    expect(adminHtml).toContain('添加用户');
    expect(adminHtml).toContain('现有用户');
  });

  it('lets an OAuth-only member set a password without asking for an old one', async () => {
    await setAuthValue({
      user: {
        id: 'google-member',
        username: 'google_alice_123',
        role: 'member',
        status: 'active',
        createdAt: '2026-07-31T00:00:00.000Z',
        updatedAt: '2026-07-31T00:00:00.000Z',
        authProviders: ['google'],
      },
      setupRequired: false,
      loading: false,
      error: null,
      login: noop,
      setup: noop,
      logout: noop,
      refresh: noop,
    });

    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/account']}>
        <AccountPage />
      </MemoryRouter>,
    );

    expect(html).toContain('登录方式：Google');
    expect(html).toContain('设置登录密码');
    expect(html).not.toContain('当前密码');
  });

  it('adapts authentication and user-management forms for phone screens', () => {
    const cssPath = fileURLToPath(new URL('./pages/auth-pages.css', import.meta.url));
    const css = readFileSync(cssPath, 'utf8');

    expect(css).toContain('min-height: 100dvh');
    expect(css).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toMatch(/\.admin-create-form\s*\{\s*grid-template-columns:\s*1fr/);
    expect(css).toMatch(/\.oauth-actions\s*\{\s*grid-template-columns:\s*1fr/);
  });
});
