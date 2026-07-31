export type UserRole = 'admin' | 'member';
export type UserStatus = 'active' | 'disabled';

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  status: UserStatus;
  createdAt: string;
  updatedAt: string;
  authProviders?: Array<'password' | 'google' | 'wechat'>;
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

async function authRequest<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/auth${path}`, {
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
  const response = await fetch('/api/auth/me', {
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

export function changePassword(
  oldPassword: string,
  newPassword: string,
): Promise<{ success: boolean; message: string }> {
  return authRequest<{ success: boolean; message: string }>('/change-password', {
    method: 'PUT',
    body: JSON.stringify({ oldPassword, newPassword }),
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
