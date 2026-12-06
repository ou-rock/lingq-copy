import { Outlet, useLocation } from 'react-router-dom';
import Sidebar from './Sidebar';
import { layout } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';
import { darkColors, colors } from '../../styles/tokens';
import MobileTopBar from './MobileTopBar';
import MobileBottomNav from './MobileBottomNav';
import LingqSidebar from './LingqSidebar';
import './mobile-shell.css';

export default function AppShell() {
  const location = useLocation();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;

  // Reader page uses full-screen immersive layout (no sidebar)
  const isReaderPage = /^\/lessons\/[^/]+$/.test(location.pathname);
  const isReviewPage = location.pathname.startsWith('/review');

  if (isReaderPage || isReviewPage) {
    return <div className="app-focus-route"><Outlet /></div>;
  }

  // LingQ iPad recreation surfaces share their own rail + white canvas.
  const isLingqChrome = location.pathname === '/'
    || location.pathname === '/discovery'
    || location.pathname === '/playlist'
    || location.pathname === '/vocabulary';
  if (isLingqChrome) {
    return (
      <div className="app-shell lq-shell" style={styles.shell}>
        <LingqSidebar />
        <main className="app-main lq-main">
          <Outlet />
        </main>
      </div>
    );
  }

  return (
    <div className="app-shell" style={styles.shell}>
      <Sidebar />
      <MobileTopBar />
      <main className="app-main" style={{ ...styles.main, backgroundColor: c.bgSecondary }}>
        <Outlet />
      </main>
      <MobileBottomNav />
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  shell: {
    display: 'flex',
    minHeight: '100vh',
  },
  main: {
    flex: 1,
    marginLeft: layout.sidebarWidth,
    minHeight: '100vh',
    transition: 'background-color 0.2s ease',
  },
};
