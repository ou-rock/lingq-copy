import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth, type AuthBootstrap } from './auth/AuthContext';
import AppShell from './components/Layout/AppShell';
import HomePage from './pages/HomePage';
import LessonListPage from './pages/LessonListPage';
import './pages/mobile-pages.css';

const AuthPage = lazy(() => import('./pages/AuthPage'));
const ReaderPage = lazy(() => import('./pages/ReaderPage'));
const ReviewPage = lazy(() => import('./pages/ReviewPage'));
const StatsPage = lazy(() => import('./pages/StatsPage'));
const SettingsPage = lazy(() => import('./pages/SettingsPage'));
const VocabularyPage = lazy(() => import('./pages/VocabularyPage'));
const DiscoveryPage = lazy(() => import('./pages/DiscoveryPage'));
const GuidePage = lazy(() => import('./pages/GuidePage'));
const AccountPage = lazy(() => import('./pages/AccountPage'));
const AdminUsersPage = lazy(() => import('./pages/AdminUsersPage'));
const WritingPage = lazy(() => import('./pages/WritingPage'));
const PlaylistPage = lazy(() => import('./pages/PlaylistPage'));

// langRock 统一挂载：reader 模块在网关下位于 /reader（Web）；
// Electron 桌面模式下前端伺服在根路径。按当前 location 动态解析 basename，
// 同一份构建产物两种部署方式都成立。
function readerBasename(): string {
  if (typeof window === 'undefined') return '/';
  return window.location.pathname.startsWith('/reader') ? '/reader' : '/';
}

function RouteLoading() {
  return (
    <main className="auth-page" role="status" aria-live="polite">
      <div className="auth-loading">正在加载页面…</div>
    </main>
  );
}

function RequireAuth() {
  const { user, loading } = useAuth();
  const location = useLocation();

  if (loading) {
    return (
      <main className="auth-page" aria-live="polite">
        <div className="auth-loading" role="status">正在验证登录状态…</div>
      </main>
    );
  }

  if (!user) {
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  }

  return <Outlet />;
}

function App(bootstrap: AuthBootstrap) {
  return (
    <AuthProvider {...bootstrap}>
      <BrowserRouter basename={readerBasename()}>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/login" element={<AuthPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<AppShell />}>
                <Route path="/" element={<HomePage />} />
                <Route path="/playlist" element={<PlaylistPage />} />
                <Route path="/lessons" element={<LessonListPage />} />
                <Route path="/discovery" element={<DiscoveryPage />} />
                <Route path="/lessons/:id" element={<ReaderPage />} />
                <Route path="/review/:language" element={<ReviewPage />} />
                <Route path="/stats" element={<StatsPage />} />
                <Route path="/guide" element={<GuidePage />} />
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/vocabulary" element={<VocabularyPage />} />
                <Route path="/writing" element={<WritingPage />} />
                <Route path="/account" element={<AccountPage />} />
                <Route path="/admin/users" element={<AdminUsersPage />} />
              </Route>
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
