import { useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { getLessonPage, getRecentLessons, type LessonSummary, type RecentLesson } from '../../api/client';
import './lingq-shell.css';

export type LingqNavKey = 'home' | 'search' | 'vocabulary' | 'playlist';

const NAV: { key: LingqNavKey; to: string; label: string; icon: React.ReactNode }[] = [
  {
    key: 'home', to: '/', label: '主页',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 11.5 12 4l9 7.5" /><path d="M5.5 10.5V20h13v-9.5" /></svg>,
  },
  {
    key: 'search', to: '/discovery', label: '探索',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.8-3.8" /></svg>,
  },
  {
    key: 'vocabulary', to: '/vocabulary', label: '词汇',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M5 4.5A1.5 1.5 0 0 1 6.5 3H19v15H6.5A1.5 1.5 0 0 0 5 19.5z" /><path d="M5 19.5A1.5 1.5 0 0 1 6.5 18H19v3H6.5A1.5 1.5 0 0 1 5 19.5z" /><path d="M9 7h6" /></svg>,
  },
  {
    key: 'playlist', to: '/playlist', label: '播放列表',
    icon: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6h11M4 10h11M4 14h7" /><path d="M17 13v8l5-4z" /></svg>,
  },
];

const MONTHS = ['一月', '二月', '三月', '四月', '五月', '六月', '七月', '八月', '九月', '十月', '十一月', '十二月'];

interface ActivityItem { id: string; title: string; date: string; language: string; }

function groupLabel(iso: string): string {
  const d = new Date(iso);
  if (!Number.isFinite(d.getTime())) return '更早';
  const now = new Date();
  if (d.toDateString() === now.toDateString()) return '今天';
  if (d.getFullYear() === now.getFullYear()) return MONTHS[d.getMonth()];
  return String(d.getFullYear());
}

const COVER_HUES = [168, 210, 262, 18, 96, 330, 42, 190];

export function coverHue(seed: string): number {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return COVER_HUES[h % COVER_HUES.length];
}

export default function LingqSidebar() {
  const location = useLocation();
  const [activityOpen, setActivityOpen] = useState(true);
  const [items, setItems] = useState<ActivityItem[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    Promise.allSettled([
      getRecentLessons(8, controller.signal),
      getLessonPage(undefined, 'date', {}, undefined, controller.signal),
    ]).then(([recentRes, pageRes]) => {
      if (controller.signal.aborted) return;
      const byId = new Map<string, ActivityItem>();
      if (recentRes.status === 'fulfilled') {
        for (const r of recentRes.value as RecentLesson[]) {
          byId.set(r.id, { id: r.id, title: r.title, date: r.lastReadAt, language: r.language });
        }
      }
      if (pageRes.status === 'fulfilled') {
        for (const l of pageRes.value.items as LessonSummary[]) {
          if (!byId.has(l.id)) byId.set(l.id, { id: l.id, title: l.title, date: l.lastReadAt || l.importedAt, language: l.language });
        }
      }
      const sorted = [...byId.values()].sort((a, b) => String(b.date).localeCompare(String(a.date))).slice(0, 14);
      setItems(sorted);
    });
    return () => controller.abort();
  }, []);

  const groups = useMemo(() => {
    const out: { label: string; rows: ActivityItem[] }[] = [];
    for (const item of items) {
      const label = groupLabel(item.date);
      const last = out[out.length - 1];
      if (last && last.label === label) last.rows.push(item);
      else out.push({ label, rows: [item] });
    }
    return out;
  }, [items]);

  const activeKey: LingqNavKey = location.pathname === '/discovery' ? 'search'
    : location.pathname === '/vocabulary' ? 'vocabulary'
    : location.pathname === '/playlist' ? 'playlist' : 'home';

  return (
    <aside className="lq-sidebar" aria-label="LingQ 导航">
      <div className="lq-sidebar__brand-row">
        <Link to="/" className="lq-sidebar__brand" aria-label="langRock 主页">langRock<span aria-hidden="true">.</span></Link>
        <button
          type="button"
          className="lq-sidebar__layout-btn"
          aria-label={activityOpen ? '收起活动列表' : '展开活动列表'}
          aria-expanded={activityOpen}
          onClick={() => setActivityOpen(v => !v)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round"><rect x="3" y="4" width="18" height="16" rx="3" /><path d="M9.5 4v16" /></svg>
        </button>
      </div>

      <nav className="lq-sidebar__nav" aria-label="主导航">
        {NAV.map(item => (
          <NavLink
            key={item.key}
            to={item.to}
            className={`lq-sidebar__link${activeKey === item.key ? ' is-active' : ''}`}
            aria-current={activeKey === item.key ? 'page' : undefined}
          >
            <span className="lq-sidebar__icon" aria-hidden="true">{item.icon}</span>
            <span>{item.label}</span>
          </NavLink>
        ))}
      </nav>

      <div className="lq-sidebar__activity-head">
        <span>活动</span>
        <button
          type="button"
          className="lq-sidebar__chevron"
          aria-label={activityOpen ? '收起活动' : '展开活动'}
          aria-expanded={activityOpen}
          onClick={() => setActivityOpen(v => !v)}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" className={activityOpen ? 'is-open' : ''}><path d="m6 9 6 6 6-6" /></svg>
        </button>
      </div>

      {activityOpen && (
        <div className="lq-sidebar__activity">
          {groups.length === 0 && <p className="lq-sidebar__empty">暂无学习活动</p>}
          {groups.map(group => (
            <div key={group.label} className="lq-sidebar__group">
              <div className="lq-sidebar__month">{group.label}</div>
              {group.rows.map(row => (
                <Link key={row.id} to={`/lessons/${encodeURIComponent(row.id)}`} className="lq-sidebar__lesson" title={row.title}>
                  <span
                    className="lq-sidebar__thumb"
                    style={{ background: `linear-gradient(135deg, hsl(${coverHue(row.id)} 45% 72%), hsl(${coverHue(row.id) + 30} 48% 46%))` }}
                    aria-hidden="true"
                  >{Array.from(row.title.trim())[0] || '课'}</span>
                  <span className="lq-sidebar__lesson-title">{row.title}</span>
                </Link>
              ))}
            </div>
          ))}
        </div>
      )}

      <div className="lq-sidebar__more" aria-label="langRock 功能">
        <span className="lq-sidebar__more-title">langRock</span>
        <a href="/course" className="lq-sidebar__more-link">互动课程</a>
        <NavLink to="/writing" className="lq-sidebar__more-link">AI 写作</NavLink>
        <NavLink to="/guide" className="lq-sidebar__more-link">使用指南</NavLink>
        <NavLink to="/account" className="lq-sidebar__more-link">账号</NavLink>
      </div>
    </aside>
  );
}
