import { useLocation } from 'react-router-dom';
import { useDarkMode } from '../../hooks/useDarkMode';
import { colors, darkColors } from '../../styles/tokens';
import { NAV_ITEMS } from './Sidebar';

export default function MobileTopBar() {
  const location = useLocation();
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
      <span className="mobile-topbar__brand" aria-label="LingQ">
        <span aria-hidden="true">◉</span>
        LingQ
      </span>
      <span className="mobile-topbar__divider" aria-hidden="true" />
      <span className="mobile-topbar__page">{active?.label || '学习'}</span>
      <span className="mobile-topbar__status" aria-label="局域网连接">
        <span aria-hidden="true" />
        LAN
      </span>
    </header>
  );
}
