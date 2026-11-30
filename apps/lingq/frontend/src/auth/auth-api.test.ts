import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAuthState, pollOAuthLogin, startOAuthLogin } from './auth-api';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('authentication state API', () => {
  it('treats a 401 response from /me as a normal logged-out state', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      statusText: 'Unauthorized',
      json: async () => ({ setupRequired: false, user: null }),
    } as Response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(getAuthState()).resolves.toEqual({
      setupRequired: false,
      user: null,
    });
    expect(fetchMock).toHaveBeenCalledWith('/reader/api/auth/me', {
      credentials: 'same-origin',
      signal: expect.any(AbortSignal),
    });
  });

  it('keeps OAuth polling secrets in POST bodies and never expects a raw session token', async () => {
    const attempt = {
      attemptId: 'attempt-1',
      pollToken: 'poll-secret',
      authorizationUrl: 'https://accounts.google.com/o/oauth2/v2/auth?state=opaque',
      expiresAt: '2026-07-31T10:00:00.000Z',
    };
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => attempt,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'complete',
          user: {
            id: 'google-user',
            username: 'google_alice_123',
            role: 'member',
            status: 'active',
            createdAt: '2026-07-31T00:00:00.000Z',
            updatedAt: '2026-07-31T00:00:00.000Z',
            authProviders: ['google'],
          },
        }),
      } as Response);
    vi.stubGlobal('fetch', fetchMock);

    await expect(startOAuthLogin('google')).resolves.toEqual(attempt);
    const complete = await pollOAuthLogin('google', attempt.attemptId, attempt.pollToken);

    expect(complete.status).toBe('complete');
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      '/reader/api/auth/oauth/google/poll',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          attemptId: attempt.attemptId,
          pollToken: attempt.pollToken,
        }),
      }),
    );
    expect(JSON.stringify(complete)).not.toContain('sessionToken');
  });
});
