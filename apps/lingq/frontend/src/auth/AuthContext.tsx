import { createContext, useContext, useLayoutEffect, useMemo, useState } from 'react';
import { resetWritingState } from '../utils/writing-store';
import {
  AuthUser,
  type AuthStateResponse,
  getAuthState,
  login as loginRequest,
  logout as logoutRequest,
  registerFirstAdmin,
} from './auth-api';

export interface AuthContextValue {
  user: AuthUser | null;
  setupRequired: boolean;
  loading: boolean;
  error: string | null;
  login: (username: string, password: string) => Promise<void>;
  setup: (username: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  refresh: (updatedUser?: AuthUser) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export interface AuthBootstrap {
  initialAuth?: AuthStateResponse;
  authRequest?: Promise<AuthStateResponse>;
}

export function AuthProvider({ children, initialAuth, authRequest }: AuthBootstrap & { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(initialAuth?.user ?? null);
  const [setupRequired, setSetupRequired] = useState(initialAuth?.setupRequired ?? false);
  const [loading, setLoading] = useState(!initialAuth);
  const [error, setError] = useState<string | null>(null);

  async function refresh(updatedUser?: AuthUser, request?: Promise<AuthStateResponse>) {
    if (updatedUser) {
      setUser(current => current?.id === updatedUser.id ? updatedUser : current);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const state = await (request ?? getAuthState());
      setUser(state.user);
      setSetupRequired(state.setupRequired);
    } catch (requestError) {
      const message = requestError instanceof Error ? requestError.message : '无法确认登录状态';
      if (message === '请先登录') {
        setUser(null);
        setSetupRequired(false);
      } else {
        setError(message);
        setUser(null);
      }
    } finally {
      setLoading(false);
    }
  }

  useLayoutEffect(() => {
    if (!initialAuth) void refresh(undefined, authRequest);
  }, []);

  async function login(username: string, password: string) {
    const response = await loginRequest(username, password);
    resetWritingState();
    setUser(response.user);
    setError(null);
  }

  async function setup(username: string, password: string) {
    const response = await registerFirstAdmin(username, password);
    resetWritingState();
    setUser(response.user);
    setSetupRequired(false);
    setError(null);
  }

  async function logout() {
    try {
      await logoutRequest();
    } finally {
      resetWritingState();
      setUser(null);
    }
  }

  const value = useMemo<AuthContextValue>(
    () => ({ user, setupRequired, loading, error, login, setup, logout, refresh }),
    [user, setupRequired, loading, error],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const value = useContext(AuthContext);
  if (!value) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return value;
}

export function useOptionalAuth(): AuthContextValue | null {
  return useContext(AuthContext);
}
