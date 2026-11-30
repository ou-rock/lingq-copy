import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { changePassword, loginMethodsLabel, updateAccountCredentials } from '../auth/auth-api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, typography } from '../styles/tokens';

export default function AccountPage() {
  const { user, logout, refresh } = useAuth();
  const navigate = useNavigate();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [usernameDraft, setUsernameDraft] = useState<string | null>(null);
  const [oldPassword, setOldPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const hasPassword = !user?.authProviders || user.authProviders.includes('password');
  const canRename = user?.role === 'admin' && hasPassword;
  const username = usernameDraft ?? user?.username ?? '';

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setMessage(null);
    setError(null);
    if (canRename && username.trim().length < 2) {
      setError('用户名至少需要 2 个字符');
      return;
    }
    if (hasPassword && !oldPassword) {
      setError('请输入当前密码');
      return;
    }
    if ((!canRename || newPassword) && newPassword.length < 6) {
      setError('新密码至少需要 6 个字符');
      return;
    }
    if (newPassword !== confirmPassword) {
      setError('两次输入的新密码不一致');
      return;
    }
    if (canRename && username.trim() === user.username && !newPassword) {
      setError('请修改用户名或输入新密码');
      return;
    }

    setSaving(true);
    try {
      if (canRename) {
        const result = await updateAccountCredentials(username.trim(), oldPassword, newPassword || undefined);
        await refresh(result.user);
        setUsernameDraft(null);
        setMessage('账号已更新');
      } else {
        const result = await changePassword(oldPassword, newPassword);
        await refresh();
        setMessage(result.message || '密码修改成功');
      }
      setOldPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '保存失败');
    } finally {
      setSaving(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate('/login', { replace: true });
  }

  return (
    <div className="mobile-page account-page" style={styles.page}>
      <header className="mobile-page__header" style={styles.header}>
        <h1 style={{ ...styles.title, color: c.textPrimary }}>账号</h1>
        <p style={{ ...styles.subtitle, color: c.textMuted }}>管理登录状态和密码</p>
      </header>

      <Card className="account-summary" padding="md" style={{ marginBottom: spacing.xl }}>
        <div style={styles.summary}>
          <div>
            <span style={{ ...styles.label, color: c.textMuted }}>当前用户</span>
            <strong style={{ ...styles.username, color: c.textPrimary }}>{user?.username}</strong>
            <span className="account-providers" style={{ color: c.textMuted }}>
              登录方式：{loginMethodsLabel(user?.authProviders)}
            </span>
          </div>
          <span
            style={{
              ...styles.role,
              backgroundColor: c.primaryLight,
              color: c.primary,
            }}
          >
            {user?.role === 'admin' ? '管理员' : '成员'}
          </span>
        </div>

        <div style={styles.actions}>
          {user?.role === 'admin' && (
            <Link className="account-admin-link" to="/admin/users" style={{ color: c.primary }}>
              管理用户
            </Link>
          )}
          <Button variant="secondary" onClick={handleLogout}>退出登录</Button>
        </div>
      </Card>

      <Card className="account-password-card" padding="md">
        <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>
          {canRename ? '修改密码或用户名' : hasPassword ? '修改密码' : '设置登录密码'}
        </h2>
        {user?.authProviders?.includes('local-scan') && (
          <p className="auth-note">设置密码后，请使用上方用户名和新密码登录此账号。本地体验扫码将无法再进入此账号。</p>
        )}
        <form className="account-password-form" onSubmit={handleSubmit} noValidate>
          {canRename && (
            <label>
              <span>用户名</span>
              <input
                type="text"
                value={username}
                onChange={(event) => setUsernameDraft(event.target.value)}
                autoComplete="username"
                required
                minLength={2}
              />
            </label>
          )}
          {hasPassword && (
            <label>
              <span>当前密码</span>
              <input
                type="password"
                value={oldPassword}
                onChange={(event) => setOldPassword(event.target.value)}
                autoComplete="current-password"
                required
              />
            </label>
          )}
          <label>
            <span>{canRename ? '新密码（选填，至少 6 个字符）' : '新密码'}</span>
            <input
              type="password"
              value={newPassword}
              onChange={(event) => setNewPassword(event.target.value)}
              autoComplete="new-password"
              minLength={6}
              required={!canRename}
            />
          </label>
          <label>
            <span>确认新密码</span>
            <input
              type="password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
              autoComplete="new-password"
              minLength={6}
              required={!canRename || Boolean(newPassword)}
            />
          </label>
          {error && <p className="account-message is-error" role="alert">{error}</p>}
          {message && <p className="account-message is-success" role="status">{message}</p>}
          <Button type="submit" disabled={saving}>
            {saving ? '保存中…' : canRename ? '保存更改' : hasPassword ? '更新密码' : '设置密码'}
          </Button>
        </form>
      </Card>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: '760px',
    padding: `${spacing['2xl']} ${spacing['3xl']}`,
  },
  header: { marginBottom: spacing['2xl'] },
  title: { margin: 0, fontSize: typography.xl, fontWeight: typography.bold },
  subtitle: { margin: `${spacing.xs} 0 0`, fontSize: typography.base },
  summary: { display: 'flex', justifyContent: 'space-between', gap: spacing.lg },
  label: { display: 'block', marginBottom: spacing.xs, fontSize: typography.xs },
  username: { display: 'block', fontSize: typography.lg },
  role: { alignSelf: 'flex-start', borderRadius: '999px', padding: '4px 10px', fontSize: typography.xs },
  actions: { display: 'flex', alignItems: 'center', gap: spacing.md, marginTop: spacing.xl },
  sectionTitle: { margin: `0 0 ${spacing.lg}`, fontSize: typography.lg },
};
