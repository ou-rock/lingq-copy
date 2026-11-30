import { useCallback, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors } from '../styles/tokens';
import OAuthLoginPanel from '../auth/OAuthLoginPanel';
import LocalScanLoginPanel, { isLocalScanHost } from '../auth/LocalScanLoginPanel';
import { getAuthState } from '../auth/auth-api';
import './auth-pages.css';

interface RouteState {
  from?: string;
}

export default function AuthPage() {
  const { user, setupRequired, loading, error: authError, login, setup, refresh } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [passwordSignIn, setPasswordSignIn] = useState(false);
  const creatingAdmin = setupRequired && !passwordSignIn;
  const from = (location.state as RouteState | null)?.from;
  const showLocalScan = typeof window !== 'undefined' && isLocalScanHost(window.location.hostname);
  const autoScan = new URLSearchParams(location.search).get('scan') === 'local';
  const handleLocalScanComplete = useCallback(async () => {
    if (!from && window.location.pathname.startsWith('/reader/')) {
      if (!(await getAuthState()).user) throw new Error('未能确认登录状态，请重新扫码。');
      window.location.replace('/course/');
      return;
    }
    await refresh();
    navigate(from || '/lessons', { replace: true });
  }, [from, navigate, refresh]);

  if (!loading && user) {
    return <Navigate to={from || '/lessons'} replace />;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (creatingAdmin && password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      if (creatingAdmin) {
        await setup(username, password);
      } else {
        await login(username, password);
      }
      const state = location.state as RouteState | null;
      navigate(state?.from || '/lessons', { replace: true });
    } catch (requestError) {
      clientFailed('auth', creatingAdmin ? 'setup_admin' : 'sign_in', requestError);
      setError(requestError instanceof Error ? requestError.message : '操作失败，请重试');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleOAuthComplete() {
    await refresh();
    const state = location.state as RouteState | null;
    navigate(state?.from || '/lessons', { replace: true });
  }

  return (
    <main
      className="auth-page"
      style={{
        backgroundColor: c.bgSecondary,
        color: c.textPrimary,
      }}
    >
      <section
        className="auth-card"
        style={{
          backgroundColor: c.bgPrimary,
          borderColor: c.border,
        }}
        aria-labelledby="auth-title"
      >
        <div className="auth-brand">
          <span className="reader-wordmark">langRock<span>.</span></span>
        </div>

        {loading ? (
          <div className="auth-loading" role="status">
            <span className="auth-spinner" aria-hidden="true" />
            正在检查系统状态…
          </div>
        ) : (
          <>
            <div className="auth-heading">
              <h1 id="auth-title">{creatingAdmin ? '创建首位管理员' : '登录阅读沉浸'}</h1>
              {creatingAdmin && <p style={{ color: c.textSecondary }}>现有课程和学习记录将归入此账号。</p>}
            </div>

            <form className="auth-form" onSubmit={handleSubmit}>
              <label>
                <span>用户名</span>
                <input
                  name="username"
                  value={username}
                  onChange={(event) => setUsername(event.target.value)}
                  autoComplete="username"
                  minLength={2}
                  required
                  autoFocus
                />
              </label>
              <label>
                <span>密码</span>
                <input
                  name="password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete={creatingAdmin ? 'new-password' : 'current-password'}
                  minLength={6}
                  required
                />
              </label>
              {creatingAdmin && (
                <label>
                  <span>确认密码</span>
                  <input
                    name="confirmPassword"
                    type="password"
                    value={confirmPassword}
                    onChange={(event) => setConfirmPassword(event.target.value)}
                    autoComplete="new-password"
                    minLength={6}
                    required
                  />
                </label>
              )}

              {(error || authError) && (
                <div className="auth-alert" role="alert">
                  {error || authError}
                </div>
              )}

              <button className="auth-submit" type="submit" disabled={submitting}>
                {submitting
                  ? '正在处理…'
                  : creatingAdmin
                    ? '创建账号'
                    : '登录'}
              </button>
            </form>

            {setupRequired && (
              <button type="button" className="auth-mode-toggle" disabled={submitting} onClick={() => {
                setPasswordSignIn(!passwordSignIn);
                setPassword('');
                setConfirmPassword('');
                setError(null);
              }}>
                {creatingAdmin ? '已有账号，使用密码登录' : '返回创建首位管理员'}
              </button>
            )}
            {showLocalScan && <LocalScanLoginPanel onComplete={handleLocalScanComplete} autoStart={autoScan} />}
            {!setupRequired && <OAuthLoginPanel onComplete={handleOAuthComplete} />}

          </>
        )}
      </section>
    </main>
  );
}
import { clientFailed } from '../utils/client-log';
