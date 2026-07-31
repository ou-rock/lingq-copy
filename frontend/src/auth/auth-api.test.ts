import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAuthState } from './auth-api';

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
    expect(fetchMock).toHaveBeenCalledWith('/api/auth/me', {
      credentials: 'same-origin',
    });
  });
});
