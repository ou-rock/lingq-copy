import { Link, useLocation } from 'react-router-dom';
import { useDarkMode } from '../../hooks/useDarkMode';
import { colors, darkColors } from '../../styles/tokens';
import { NAV_ITEMS } from './Sidebar';
import { useOptionalAuth } from '../../auth/AuthContext';

export default function MobileTopBar() {
  const location = useLocation();
  const user = useOptionalAuth()?.user ?? null;
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const active = NAV_ITEMS.find((item) => location.pathname.startsWith(item.path));

  return (
    <header
      className="mobile-topbar"
      style={{
        backgroundColor: c.bgPrimary,
        borderBottomColor: c.border,
        color: c.textPrimary,
      }}
    >
      <Link className="mobile-topbar__brand" to="/lessons" aria-label="langRock 阅读沉浸">langRock<span aria-hidden="true">.</span></Link>
      <span className="mobile-topbar__divider" aria-hidden="true" />
      <span className="mobile-topbar__page">{active?.label || '学习'}</span>
      <Link className="mobile-topbar__account" to="/account" aria-label={`账号：${user?.username || ''}`}>
        <span aria-hidden="true">{user?.username.slice(0, 1).toUpperCase()}</span>
        <span>{user?.username}</span>
      </Link>
    </header>
  );
}
