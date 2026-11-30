import { NavLink } from 'react-router-dom';
import { useDarkMode } from '../../hooks/useDarkMode';
import { colors, darkColors } from '../../styles/tokens';
import { NAV_ITEMS, NavIcon } from './Sidebar';

export default function MobileBottomNav() {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const mobileItems = NAV_ITEMS.filter(
    (item) => item.path !== '/discovery' && item.path !== '/account' && item.path !== '/guide',
  );

  return (
    <nav
      className="mobile-bottom-nav"
      aria-label="手机主导航"
      style={{
        backgroundColor: c.bgPrimary,
        borderTopColor: c.border,
      }}
    >
      {mobileItems.map((item) => (

        <NavLink
          key={item.path}
          to={item.path}
          className={({ isActive }) => `mobile-bottom-nav__item${isActive ? ' is-active' : ''}`}
          style={({ isActive }) => ({
            color: isActive ? 'var(--lr-inverse)' : c.textMuted,
          })}
        >
          <span className="mobile-bottom-nav__icon" aria-hidden="true"><NavIcon path={item.icon} /></span>
          <span>{item.label === '使用指南' ? '指南' : item.label}</span>
        </NavLink>
      ))}
    </nav>
  );
}
