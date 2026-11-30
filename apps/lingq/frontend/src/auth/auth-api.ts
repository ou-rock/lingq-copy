export type UserRole = 'admin' | 'member';
export type UserStatus = 'active' | 'disabled';

type LoginMethod = 'password' | 'google' | 'wechat' | 'local-scan';

const loginMethodLabels: Record<LoginMethod, string> = {
  password: '密码',
  google: 'Google',
  wechat: '微信',
  'local-scan': '本地扫码体验',
};

export function loginMethodsLabel(methods: LoginMethod[] = ['password']): string {
  return methods.map((method) => loginMethodLabels[method]).join(' · ');
}

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
  authProviders?: LoginMethod[];
}

export interface AuthStateResponse {
  setupRequired: boolean;
  user: AuthUser | null;
}

export interface AuthResponse {
  user: AuthUser;
  claimedCounts?: Record<string, number>;
}

interface ErrorBody {
  error?: string;
  message?: string;
}

export type OAuthProvider = 'google' | 'wechat';

export interface OAuthProviderAvailability {
  enabled: boolean;
  reason?: string;
}

export interface OAuthProvidersResponse {
  providers: Record<OAuthProvider, OAuthProviderAvailability>;
  attemptTtlSeconds: number;
}

export interface OAuthLoginAttempt {
  attemptId: string;
  pollToken: string;
  authorizationUrl: string;
  expiresAt: string;
}

export type OAuthPollResponse =
  | { status: 'pending'; expiresAt: string }
  | { status: 'complete'; user: AuthUser }
  | { status: 'failed' | 'expired'; error: string };

interface LocalScanCredentials {
  attemptId: string;
  pollToken: string;
}

export interface LocalScanAttempt extends LocalScanCredentials {
  scanUrls: Array<{ name: string; url: string }>;
  expiresAt: string;
}

const AUTH_TIMEOUT_MS = 10_000;

// 验权请求偶发悬挂（无响应、无错误、连接保持）会把页面永久卡在「正在验证登录状态…」：
// 10s 拿不到响应就主动中断并报错，让上层能显示重试入口而不是永远转圈。
async function fetchWithTimeout(url: string, init: RequestInit): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), AUTH_TIMEOUT_MS);
  try {
    const signal = init.signal ? AbortSignal.any([init.signal, controller.signal]) : controller.signal;
    return await fetch(url, { ...init, signal });
  } catch (error) {
    if (controller.signal.aborted) {
      throw new Error(`请求超时（${AUTH_TIMEOUT_MS / 1000}s 无响应），请重试`);
    }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

// 超时/网络失败后重试一次（重试会换一条连接，正对应悬挂多发的 keep-alive 重用竞态）。
// 只重试幂等的 GET/HEAD：登录、注册、登出等写请求重试有重复提交风险，一律不重试。
async function fetchWithRetry(url: string, init: RequestInit): Promise<Response> {
  try {
    return await fetchWithTimeout(url, init);
  } catch (error) {
    const method = (init.method ?? 'GET').toUpperCase();
    if (method !== 'GET' && method !== 'HEAD') throw error;
    return fetchWithTimeout(url, init);
  }
}

async function authRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetchWithRetry(`/reader/api/auth${path}`, {
    credentials: 'same-origin',
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    ...options,
  });

  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as ErrorBody;
    throw new Error(body.error || body.message || response.statusText || '请求失败');
  }

  return response.json() as Promise<T>;
}

export async function getAuthState(): Promise<AuthStateResponse> {
  const response = await fetchWithRetry('/reader/api/auth/me', {
    credentials: 'same-origin',
  });
  const body = (await response.json().catch(() => ({}))) as Partial<AuthStateResponse> & ErrorBody;

  // Logged-out is a normal application state, not an error to show on the
  // login form. Resource APIs remain protected with 401 responses.
  if (response.status === 401) {
    return { setupRequired: false, user: null };
  }
  if (!response.ok) {
    throw new Error(body.error || body.message || response.statusText || '请求失败');
  }

  return {
    setupRequired: Boolean(body.setupRequired),
    user: body.user || null,
  };
}

export function getSetupStatus(): Promise<{ setupRequired: boolean }> {
  return authRequest<{ setupRequired: boolean }>('/setup-status');
}

export function registerFirstAdmin(username: string, password: string): Promise<AuthResponse> {
  return authRequest<AuthResponse>('/register-first-admin', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function login(username: string, password: string): Promise<AuthResponse> {
  return authRequest<AuthResponse>('/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function getOAuthProviders(): Promise<OAuthProvidersResponse> {
  return authRequest<OAuthProvidersResponse>('/oauth/providers');
}

export function startOAuthLogin(provider: OAuthProvider): Promise<OAuthLoginAttempt> {
  return authRequest<OAuthLoginAttempt>(`/oauth/${provider}/start`, {
    method: 'POST',
  });
}

export function pollOAuthLogin(
  provider: OAuthProvider,
  attemptId: string,
  pollToken: string,
): Promise<OAuthPollResponse> {
  return authRequest<OAuthPollResponse>(`/oauth/${provider}/poll`, {
    method: 'POST',
    body: JSON.stringify({ attemptId, pollToken }),
  });
}

export function logout(): Promise<{ success: boolean }> {
  return authRequest<{ success: boolean }>('/logout', { method: 'POST' });
}

export function startLocalScan(): Promise<LocalScanAttempt> {
  return authRequest('/local-scan/start', { method: 'POST' });
}

export function pollLocalScan({ attemptId, pollToken }: LocalScanCredentials, signal: AbortSignal) {
  return authRequest<{ status: 'pending' | 'complete' }>('/local-scan/poll', {
    method: 'POST',
    body: JSON.stringify({ attemptId, pollToken }),
    signal,
  });
}

export function cancelLocalScan({ attemptId, pollToken }: LocalScanCredentials) {
  return authRequest<unknown>('/local-scan/cancel', {
    method: 'POST',
    body: JSON.stringify({ attemptId, pollToken }),
    keepalive: true,
  });
}

export function changePassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ success: boolean; message: string }> {
  return authRequest<{ success: boolean; message: string }>('/change-password', {
    method: 'PUT',
    body: JSON.stringify({ oldPassword, newPassword }),
  });
}

export function updateAccountCredentials(username: string, currentPassword: string, newPassword?: string): Promise<AuthResponse> {
  return authRequest<AuthResponse>('/account/credentials', {
    method: 'PATCH',
    body: JSON.stringify({ username, currentPassword, newPassword }),
  });
}

export function listManagedUsers(): Promise<AuthUser[]> {
  return authRequest<AuthUser[]>('/admin/users');
}

export function createManagedUser(
  username: string,
  password: string,
  role: UserRole,
): Promise<AuthUser> {
  return authRequest<AuthUser>('/admin/users', {
    method: 'POST',
    body: JSON.stringify({ username, password, role }),
  });
}

export function updateManagedUserStatus(
  userId: string,
  status: UserStatus,
): Promise<AuthUser> {
  return authRequest<AuthUser>(`/admin/users/${encodeURIComponent(userId)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ status }),
  });
}

export function resetManagedUserPassword(
  userId: string,
  newPassword: string,
): Promise<{ success: boolean; message: string }> {
  return authRequest<{ success: boolean; message: string }>(
    `/admin/users/${encodeURIComponent(userId)}/reset-password`,
    {
      method: 'PUT',
      body: JSON.stringify({ newPassword }),
    },
  );
}
