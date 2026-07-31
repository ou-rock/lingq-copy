import { useEffect, useState } from 'react';
import { Navigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import {
  AuthUser,
  UserRole,
  createManagedUser,
  listManagedUsers,
  resetManagedUserPassword,
  updateManagedUserStatus,
} from '../auth/auth-api';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, typography } from '../styles/tokens';

export default function AdminUsersPage() {
  const { user } = useAuth();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [users, setUsers] = useState<AuthUser[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<UserRole>('member');
  const [resetValues, setResetValues] = useState<Record<string, string>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function loadUsers() {
    setLoading(true);
    setError(null);
    try {
      setUsers(await listManagedUsers());
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '获取用户失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (user?.role === 'admin') loadUsers();
  }, [user?.role]);

  if (user?.role !== 'admin') {
    return <Navigate to="/account" replace />;
  }

  async function handleCreate(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    setMessage(null);
    setBusyId('create');
    try {
      await createManagedUser(username, password, role);
      setUsername('');
      setPassword('');
      setRole('member');
      setMessage('用户创建成功');
      await loadUsers();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '创建用户失败');
    } finally {
      setBusyId(null);
    }
  }

  async function handleStatus(target: AuthUser) {
    setError(null);
    setMessage(null);
    setBusyId(target.id);
    try {
      await updateManagedUserStatus(
        target.id,
        target.status === 'active' ? 'disabled' : 'active',
      );
      setMessage(`${target.username} 的状态已更新`);
      await loadUsers();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '更新状态失败');
    } finally {
      setBusyId(null);
    }
  }

  async function handleReset(target: AuthUser) {
    const nextPassword = resetValues[target.id] || '';
    setError(null);
    setMessage(null);
    setBusyId(target.id);
    try {
      await resetManagedUserPassword(target.id, nextPassword);
      setResetValues((current) => ({ ...current, [target.id]: '' }));
      setMessage(`${target.username} 的密码已重置，旧会话已撤销`);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : '重置密码失败');
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mobile-page admin-users-page" style={styles.page}>
      <header className="mobile-page__header" style={styles.header}>
        <h1 style={{ ...styles.title, color: c.textPrimary }}>用户管理</h1>
        <p style={{ ...styles.subtitle, color: c.textMuted }}>添加家庭或团队成员，并管理账号状态</p>
      </header>

      <Card className="admin-create-card" padding="md" style={{ marginBottom: spacing.xl }}>
        <h2 style={{ ...styles.sectionTitle, color: c.textPrimary }}>添加用户</h2>
        <form className="admin-create-form" onSubmit={handleCreate}>
          <label>
            <span>用户名</span>
            <input
              value={username}
              onChange={(event) => setUsername(event.target.value)}
              autoComplete="off"
              minLength={2}
              required
            />
          </label>
          <label>
            <span>初始密码</span>
            <input
              type="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              autoComplete="new-password"
              minLength={6}
              required
            />
          </label>
          <label>
            <span>角色</span>
            <select value={role} onChange={(event) => setRole(event.target.value as UserRole)}>
              <option value="member">成员</option>
              <option value="admin">管理员</option>
            </select>
          </label>
          <Button type="submit" disabled={busyId === 'create'}>
            {busyId === 'create' ? '创建中…' : '添加用户'}
          </Button>
        </form>
      </Card>

      {(error || message) && (
        <div className={`admin-feedback${error ? ' is-error' : ' is-success'}`} role={error ? 'alert' : 'status'}>
          {error || message}
        </div>
      )}

      <section aria-labelledby="managed-users-title">
        <h2 id="managed-users-title" style={{ ...styles.sectionTitle, color: c.textPrimary }}>现有用户</h2>
        {loading ? (
          <p className="admin-empty" style={{ color: c.textMuted }}>正在加载用户…</p>
        ) : (
          <div className="admin-user-list">
            {users.map((managedUser) => (
              <Card className="admin-user-card" key={managedUser.id} padding="md">
                <div className="admin-user-card__summary">
                  <div>
                    <strong style={{ color: c.textPrimary }}>{managedUser.username}</strong>
                    <span style={{ color: c.textMuted }}>
                      {managedUser.role === 'admin' ? '管理员' : '成员'} · {managedUser.status === 'active' ? '正常' : '已停用'}
                    </span>
                    <span className="admin-auth-providers" style={{ color: c.textMuted }}>
                      登录方式：{(managedUser.authProviders || ['password'])
                        .map((provider) => (
                          provider === 'google' ? 'Google' : provider === 'wechat' ? '微信' : '密码'
                        ))
                        .join(' · ')}
                    </span>
                  </div>
                  <span className={`admin-status is-${managedUser.status}`}>
                    {managedUser.status === 'active' ? '正常' : '已停用'}
                  </span>
                </div>

                <div className="admin-user-card__actions">
                  <Button
                    variant={managedUser.status === 'active' ? 'danger' : 'secondary'}
                    onClick={() => handleStatus(managedUser)}
                    disabled={busyId === managedUser.id || managedUser.id === user.id}
                  >
                    {managedUser.status === 'active' ? '停用账号' : '重新启用'}
                  </Button>
                  <div className="admin-reset">
                    <input
                      type="password"
                      aria-label={`为 ${managedUser.username} 设置新密码`}
                      placeholder="输入新密码"
                      value={resetValues[managedUser.id] || ''}
                      onChange={(event) =>
                        setResetValues((current) => ({
                          ...current,
                          [managedUser.id]: event.target.value,
                        }))
                      }
                      minLength={6}
                    />
                    <Button
                      variant="secondary"
                      onClick={() => handleReset(managedUser)}
                      disabled={
                        busyId === managedUser.id
                        || managedUser.id === user.id
                        || (resetValues[managedUser.id] || '').length < 6
                      }
                    >
                      重置密码
                    </Button>
                  </div>
                </div>
              </Card>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: { maxWidth: '900px', padding: `${spacing['2xl']} ${spacing['3xl']}` },
  header: { marginBottom: spacing['2xl'] },
  title: { margin: 0, fontSize: typography.xl, fontWeight: typography.bold },
  subtitle: { margin: `${spacing.xs} 0 0`, fontSize: typography.base },
  sectionTitle: { margin: `0 0 ${spacing.lg}`, fontSize: typography.lg },
};
