import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { resetWritingState } from '../utils/writing-store';
import {
  AuthUser,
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
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [setupRequired, setSetupRequired] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  async function refresh() {
    setLoading(true);
    setError(null);
    try {
      const state = await getAuthState();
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

  useEffect(() => {
    refresh();
  }, []);

  async function login(username: string, password: string) {
    const response = await loginRequest(username, password);
    resetWritingState();
    setUser(response.user);
    setSetupRequired(false);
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
      setSetupRequired(false);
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
