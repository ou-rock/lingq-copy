import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors } from '../styles/tokens';
import OAuthLoginPanel from '../auth/OAuthLoginPanel';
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

  if (!loading && user) {
    return <Navigate to="/lessons" replace />;
  }

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);

    if (setupRequired && password !== confirmPassword) {
      setError('两次输入的密码不一致');
      return;
    }

    setSubmitting(true);
    try {
      if (setupRequired) {
        await setup(username, password);
      } else {
        await login(username, password);
      }
      const state = location.state as RouteState | null;
      navigate(state?.from || '/lessons', { replace: true });
    } catch (requestError) {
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
          <span className="auth-brand__mark" aria-hidden="true">◉</span>
          <span>LingQ</span>
        </div>

        {loading ? (
          <div className="auth-loading" role="status">
            <span className="auth-spinner" aria-hidden="true" />
            正在检查系统状态…
          </div>
        ) : (
          <>
            <div className="auth-heading">
              <span className="auth-kicker">{setupRequired ? '首次使用' : '欢迎回来'}</span>
              <h1 id="auth-title">{setupRequired ? '创建首位管理员' : '登录 LingQ'}</h1>
              <p style={{ color: c.textSecondary }}>
                {setupRequired
                  ? '管理员创建成功后，现有课程和学习记录会安全归入该账号。'
                  : '登录后继续你的课程、词汇和复习进度。'}
              </p>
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
                  autoComplete={setupRequired ? 'new-password' : 'current-password'}
                  minLength={6}
                  required
                />
              </label>
              {setupRequired && (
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
                  : setupRequired
                    ? '创建管理员并进入'
                    : '登录'}
              </button>
            </form>

            {!setupRequired && <OAuthLoginPanel onComplete={handleOAuthComplete} />}

            {setupRequired && (
              <p className="auth-note" style={{ color: c.textMuted }}>
                创建前系统会保留数据库备份；密码只保存为带盐慢哈希。
              </p>
            )}
          </>
        )}
      </section>
    </main>
  );
}
