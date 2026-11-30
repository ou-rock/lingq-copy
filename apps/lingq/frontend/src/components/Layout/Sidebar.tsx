import { NavLink, useLocation } from 'react-router-dom';
import { colors, darkColors, spacing, radius, typography, transitions, layout } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';
import { useOptionalAuth } from '../../auth/AuthContext';

export const NAV_ITEMS = [
  { path: '/lessons', label: '课程', icon: 'M3 4q5-2 9 1q4-3 9-1v14q-5-2-9 1q-4-3-9-1z M12 5v14' },
  { path: '/discovery', label: '发现', icon: 'M10 3a7 7 0 1 0 0 14a7 7 0 0 0 0-14 M15 15l6 6' },
  { path: '/vocabulary', label: '词汇', icon: 'M5 3h15v18H5z M8 3v18 M11 8h6m-6 4h5' },
  { path: '/writing', label: '写作', icon: 'M3 21l5-1L21 7l-4-4L4 16z M14 6l4 4' },
  { path: '/stats', label: '统计', icon: 'M3 3v18h18 M7 16v-5m5 5V6m5 10V9' },
  { path: '/guide', label: '使用指南', icon: 'M12 2a10 10 0 1 0 0 20a10 10 0 0 0 0-20 M16 8l-3 5-5 3 3-5z' },
  { path: '/settings', label: '设置', icon: 'M3 6h8m4 0h6M3 12h2m4 0h12M3 18h10m4 0h4 M11 3v6M7 9v6m8 0v6' },
  { path: '/account', label: '账号', icon: 'M12 3a4 4 0 1 0 0 8a4 4 0 0 0 0-8 M3 21a9 8 0 0 1 18 0' },
];

export function NavIcon({ path }: { path: string }) {
  return <svg aria-hidden="true" focusable="false" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>;
}

export default function Sidebar() {
  const location = useLocation();
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;

  return (

    <aside className="app-sidebar" style={{ ...baseStyles.sidebar, backgroundColor: c.bgSidebar, borderRightColor: c.border }}>
      {/* Brand */}
      <NavLink to="/lessons" className="app-sidebar__brand" aria-label="langRock 阅读沉浸" style={{ ...baseStyles.brand, borderBottomColor: c.border }}>
        <span className="app-sidebar__brand-icon" aria-hidden="true">R<span>.</span></span>
        <span className="app-sidebar__brand-text">langRock<span>.</span></span>
      </NavLink>

      {/* Navigation */}
      <nav className="app-sidebar__nav" style={baseStyles.nav} aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const isActive = location.pathname.startsWith(item.path);
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className="app-sidebar__link"
              aria-label={item.label}
              title={item.label}
              style={{
                ...baseStyles.navItem,
                color: isActive ? 'var(--lr-inverse)' : c.textSecondary,
                backgroundColor: isActive ? 'var(--lr-ink)' : undefined,
                fontWeight: isActive ? typography.semibold : typography.medium,
              }}
            >
              <span className="app-sidebar__icon" style={baseStyles.navIcon} aria-hidden="true"><NavIcon path={item.icon} /></span>
              <span className="app-sidebar__label">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="app-sidebar__footer" style={{ ...baseStyles.footer, borderTopColor: c.border }}>
        <NavLink
          to="/account"
          className="app-sidebar__account"
          style={{ color: c.textPrimary }}
        >
          <span className="app-sidebar__avatar" style={{ backgroundColor: c.primaryLight, color: c.primary }}>
            {user?.username.slice(0, 1).toUpperCase()}
          </span>
          <span className="app-sidebar__account-copy">
            <strong>{user?.username}</strong>
            <small style={{ color: c.textMuted }}>{user?.role === 'admin' ? '管理员' : '成员'}</small>
          </span>
        </NavLink>
        <button
          type="button"
          className="app-sidebar__logout"
          onClick={() => void auth?.logout()}
          style={{ color: c.textMuted }}
        >
          退出登录
        </button>
      </div>
    </aside>
  );
}

const baseStyles: Record<string, React.CSSProperties> = {
  sidebar: {
    width: layout.sidebarWidth,
    height: '100vh',
    borderRight: '1px solid',
    display: 'flex',
    flexDirection: 'column',
    position: 'fixed',
    left: 0,
    top: 0,
    zIndex: 100,
    transition: 'background-color 0.2s ease',
  },
  brand: {
    padding: `${spacing.xl} ${spacing.lg}`,
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    borderBottom: '1px solid',
  },
  brandIcon: {
    fontSize: '22px',
  },
  brandText: {
    fontSize: typography.lg,
    fontWeight: typography.bold,
    letterSpacing: '-0.5px',
  },
  nav: {
    flex: 1,
    padding: `${spacing.lg} ${spacing.sm}`,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.xs,
  },
  navItem: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    padding: `${spacing.md} ${spacing.lg}`,
    borderRadius: radius.md,
    textDecoration: 'none',
    fontSize: typography.base,
    transition: `all ${transitions.fast}`,
    cursor: 'pointer',
  },
  navIcon: {
    fontSize: '16px',
    width: '20px',
    textAlign: 'center',
  },
  footer: {
    padding: `${spacing.lg}`,
    borderTop: '1px solid',
  },
  footerText: {
    fontSize: typography.xs,
    textAlign: 'center',
  },
};
