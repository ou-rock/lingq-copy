import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import AppShell from './components/Layout/AppShell';
import LessonListPage from './pages/LessonListPage';
import ReaderPage from './pages/ReaderPage';
import ReviewPage from './pages/ReviewPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import VocabularyPage from './pages/VocabularyPage';
import DiscoveryPage from './pages/DiscoveryPage';
import GuidePage from './pages/GuidePage';
import './pages/mobile-pages.css';

function App() {
  return (
    <BrowserRouter>
      <Routes>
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
        </Route>
      </Routes>
    </BrowserRouter>
  );
}

export default App;
