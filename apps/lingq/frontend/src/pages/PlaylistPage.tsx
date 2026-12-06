import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { getLessonPage, type LessonSummary } from '../api/client';
import ImportModal from '../components/ImportModal';
import './lingq-playlist.css';

/** Deterministic placeholder duration (mm:ss) — langRock lessons carry no
 *  audio length, so this stands in until real media metadata exists. */
function placeholderSeconds(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return 45 + (h % 150);
}
function placeholderSpeed(id: string): string {
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 37 + id.charCodeAt(i)) >>> 0;
  return `${(0.2 + (h % 35) / 10).toFixed(1)}x`;
}
function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}
function fmtTotal(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 3600 % 60;
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function PlaylistPage() {
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [menuId, setMenuId] = useState<string | null>(null);
  const [topMenu, setTopMenu] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    getLessonPage(undefined, 'date', {}, undefined, controller.signal)
      .then(data => setLessons(data.items)).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  const visible = useMemo(() => lessons.filter(l => !hidden.has(l.id)), [lessons, hidden]);
  const totalSeconds = useMemo(() => visible.reduce((sum, l) => sum + placeholderSeconds(l.id), 0), [visible]);

  return (
    <div className="lqplaylist">
      <header className="lqplaylist__head">
        <h1>Active Playlist</h1>
        <div className="lqplaylist__head-actions">
          <Link to="/lessons" className="lqplaylist__head-btn" aria-label="课程列表">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M4 6h13M4 12h13M4 18h9" /><path d="M19 15.5v5l3.5-2.5z" fill="currentColor" stroke="none" /></svg>
          </Link>
          <button type="button" className="lqplaylist__head-btn" aria-label="更多操作" aria-expanded={topMenu} onClick={() => setTopMenu(v => !v)}>•••</button>
          {topMenu && (
            <div className="lqplaylist__menu lqplaylist__menu--top" role="menu">
              <Link to="/lessons" role="menuitem">管理全部课程</Link>
              <Link to="/stats" role="menuitem">学习统计</Link>
            </div>
          )}
        </div>
      </header>

      <div className="lqplaylist__meta">
        <span className="lqplaylist__meta-left">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          {visible.length} 小课
        </span>
        <span className="lqplaylist__meta-right">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 14v-2a8 8 0 0 1 16 0v2" /><rect x="3" y="13" width="4" height="7" rx="1.6" /><rect x="17" y="13" width="4" height="7" rx="1.6" /></svg>
          {fmtTotal(totalSeconds)}
        </span>
      </div>

      <div className="lqplaylist__list-wrap">
        <ul className="lqplaylist__list">
          {visible.length === 0 && <li className="lqplaylist__empty">播放列表为空，点击右下角 + 导入课程。</li>}
          {visible.map(lesson => (
            <li key={lesson.id} className="lqplaylist__row">
              <Link to={`/lessons/${encodeURIComponent(lesson.id)}`} className="lqplaylist__row-main">
                <span className="lqplaylist__row-title">{lesson.title}</span>
                <span className="lqplaylist__row-sub">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="6" width="13" height="12" rx="2.5" /><path d="m16 10.5 5-3v9l-5-3" /></svg>
                  {fmt(placeholderSeconds(lesson.id))}
                  <span className="lqplaylist__speed">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 5v6h6" /><path d="M4.5 11a8 8 0 1 1-.6 4" /></svg>
                    {placeholderSpeed(lesson.id)}
                  </span>
                </span>
              </Link>
              <button
                type="button" className="lqplaylist__row-menu-btn" aria-label={`${lesson.title} 更多操作`}
                aria-expanded={menuId === lesson.id}
                onClick={() => setMenuId(v => (v === lesson.id ? null : lesson.id))}
              >⋮</button>
              {menuId === lesson.id && (
                <div className="lqplaylist__menu" role="menu">
                  <Link to={`/lessons/${encodeURIComponent(lesson.id)}`} role="menuitem">打开课程</Link>
                  <button type="button" role="menuitem" onClick={() => { setHidden(prev => new Set(prev).add(lesson.id)); setMenuId(null); }}>从播放列表移除</button>
                </div>
              )}
            </li>
          ))}
        </ul>
        <button type="button" className="lqplaylist__plus" aria-label="导入课程" onClick={() => setShowImport(true)}>+</button>
      </div>

      {showImport && (
        <ImportModal onClose={() => setShowImport(false)} onSuccess={() => { setShowImport(false); setRevision(v => v + 1); }} />
      )}
    </div>
  );
}
