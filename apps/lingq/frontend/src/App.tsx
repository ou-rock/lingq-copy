import { lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import AuthPage from './pages/AuthPage';
import './pages/mobile-pages.css';

const AppShell = lazy(() => import('./components/Layout/AppShell'));
const LessonListPage = lazy(() => import('./pages/LessonListPage'));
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

function App() {
  return (
    <AuthProvider>
      <BrowserRouter>
        <Suspense fallback={<RouteLoading />}>
          <Routes>
            <Route path="/login" element={<AuthPage />} />
            <Route element={<RequireAuth />}>
              <Route element={<AppShell />}>
                <Route path="/" element={<Navigate to="/lessons" replace />} />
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
