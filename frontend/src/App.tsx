import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router-dom';
import { AuthProvider, useAuth } from './auth/AuthContext';
import AppShell from './components/Layout/AppShell';
import LessonListPage from './pages/LessonListPage';
import ReaderPage from './pages/ReaderPage';
import ReviewPage from './pages/ReviewPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import VocabularyPage from './pages/VocabularyPage';
import DiscoveryPage from './pages/DiscoveryPage';
import GuidePage from './pages/GuidePage';
import AuthPage from './pages/AuthPage';
import AccountPage from './pages/AccountPage';
import AdminUsersPage from './pages/AdminUsersPage';
import './pages/mobile-pages.css';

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
              <Route path="/account" element={<AccountPage />} />
              <Route path="/admin/users" element={<AdminUsersPage />} />
            </Route>
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </BrowserRouter>
    </AuthProvider>
  );
}

export default App;
