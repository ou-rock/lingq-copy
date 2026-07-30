import { NavLink, useLocation } from 'react-router-dom';
import { colors, darkColors, spacing, radius, typography, transitions, layout } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

export const NAV_ITEMS = [
  { path: '/lessons', label: '课程', icon: '📚' },
  { path: '/discovery', label: '发现', icon: '🔍' },
  { path: '/vocabulary', label: '词汇', icon: '📝' },
  { path: '/stats', label: '统计', icon: '📊' },
  { path: '/guide', label: '使用指南', icon: '🧭' },
  { path: '/settings', label: '设置', icon: '⚙️' },
];

export default function Sidebar() {
  const location = useLocation();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;

  return (

    <aside className="app-sidebar" style={{ ...baseStyles.sidebar, backgroundColor: c.bgSidebar, borderRightColor: c.border }}>
      {/* Brand */}
      <div className="app-sidebar__brand" style={{ ...baseStyles.brand, borderBottomColor: c.border }}>
        <span className="app-sidebar__brand-icon" style={baseStyles.brandIcon}>🌐</span>
        <span className="app-sidebar__brand-text" style={{ ...baseStyles.brandText, color: c.textPrimary }}>LingQ</span>
      </div>

      {/* Navigation */}
      <nav className="app-sidebar__nav" style={baseStyles.nav} aria-label="主导航">
        {NAV_ITEMS.map((item) => {
          const isActive = location.pathname.startsWith(item.path);
          return (
            <NavLink
              key={item.path}
              to={item.path}
              className="app-sidebar__link"
              style={{
                ...baseStyles.navItem,
                color: isActive ? c.primary : c.textSecondary,
                backgroundColor: isActive ? c.primaryLight : 'transparent',
                fontWeight: isActive ? typography.semibold : typography.medium,
              }}
            >
              <span className="app-sidebar__icon" style={baseStyles.navIcon} aria-hidden="true">{item.icon}</span>
              <span className="app-sidebar__label">{item.label}</span>
            </NavLink>
          );
        })}
      </nav>

      {/* Footer */}
      <div className="app-sidebar__footer" style={{ ...baseStyles.footer, borderTopColor: c.border }}>
        <div style={{ ...baseStyles.footerText, color: c.textMuted }}>个人语言学习</div>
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
