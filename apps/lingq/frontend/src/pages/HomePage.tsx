import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  getLessonPage, getRecentLessons, listFolders,
  type Folder, type LessonSummary, type RecentLesson,
} from '../api/client';
import { useOptionalAuth } from '../auth/AuthContext';
import ImportModal from '../components/ImportModal';
import { coverHue } from '../components/Layout/LingqSidebar';
import './lingq-home.css';

const LANG_LABELS: Record<string, string> = {
  german: '德语', japanese: '日语', cantonese: '粤语', italian: '意大利语', korean: '韩语',
};

type TabKey = 'lessons' | 'courses' | 'imported';

interface CardItem {
  id: string;
  title: string;
  to: string;
  blue: number;
  green: number;
  grey: number;
  language: string;
}

const WEEKDAYS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

function todayLabel(): string {
  const d = new Date();
  return `${d.getMonth() + 1}月${d.getDate()}日 ${WEEKDAYS[d.getDay()]}`;
}

export default function HomePage() {
  const user = useOptionalAuth()?.user ?? null;
  const [recent, setRecent] = useState<RecentLesson[]>([]);
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const [tab, setTab] = useState<TabKey>('lessons');
  const [saleOpen, setSaleOpen] = useState(true);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [revision, setRevision] = useState(0);
  const [reviewTotal, setReviewTotal] = useState<number | null>(null);
  const [reviewParts, setReviewParts] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    getRecentLessons(12, controller.signal).then(setRecent).catch(() => {});
    getLessonPage(undefined, 'date', {}, undefined, controller.signal)
      .then(data => setLessons(data.items)).catch(() => {});
    listFolders(controller.signal).then(setFolders).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  // Unified today review (reader SRS + course Leitner, incl. course-video)
  // via the shell contract endpoint; failures degrade to no badge.
  useEffect(() => {
    const courseId = { german: 'de', japanese: 'ja', cantonese: 'zh' }[currentLanguageKey()] || null;
    if (!courseId) return;
    let cancelled = false;
    fetch(`/api/v1/review/today?courseId=${courseId}`)
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (cancelled || !data) return;
        setReviewTotal(typeof data.total === 'number' ? data.total : null);
        const by = data.bySource || {};
        const parts = [
          by.reader ? `阅读 ${by.reader}` : '',
          by.course ? `课程 ${by.course}` : '',
          by['course-video'] ? `视频 ${by['course-video']}` : '',
        ].filter(Boolean).join(' · ');
        setReviewParts(parts);
      })
      .catch(() => {});
    return () => { cancelled = true; };
    function currentLanguageKey() {
      const first = recent[0]?.language || lessons[0]?.language || 'german';
      return first;
    }
  }, [recent, lessons]);

  const currentLanguage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of [...recent, ...lessons]) counts.set(item.language, (counts.get(item.language) ?? 0) + 1);
    let best = 'german'; let bestCount = -1;
    for (const [lang, n] of counts) if (n > bestCount) { best = lang; bestCount = n; }
    return best;
  }, [recent, lessons]);

  const cards: CardItem[] = useMemo(() => {
    if (tab === 'courses') {
      return folders.map(f => ({
        id: f.id, title: f.name, to: `/lessons?folder=${encodeURIComponent(f.id)}`,
        blue: f.lessonCount, green: 0, grey: 0, language: currentLanguage,
      }));
    }
    const source = tab === 'lessons' && recent.length > 0 ? recent : lessons;
    return source.map(item => {
      const progress = Math.round(item.progress ?? 0);
      const summary = item as LessonSummary;
      return {
        id: item.id, title: item.title, to: `/lessons/${encodeURIComponent(item.id)}`,
        blue: summary.new_word_count ?? 0, green: progress, grey: Math.max(0, 100 - progress),
        language: item.language,
      };
    });
  }, [tab, folders, recent, lessons, currentLanguage]);

  const username = user?.username || '学习者';
  const initial = Array.from(username)[0]?.toUpperCase() || 'L';

  return (
    <div className="lqhome">
      <header className="lqhome__topbar">
        <Link to="/account" className="lqhome__user" aria-label={`账号：${username}`}>
          <span className="lqhome__avatar" aria-hidden="true">{initial}</span>
          <span className="lqhome__user-copy">
            <strong>{username}</strong>
            <span className="lqhome__lang">
              {currentLanguage === 'german'
                ? <span className="lqhome__flag lqhome__flag--de" aria-hidden="true"><i /><i /><i /></span>
                : <span className="lqhome__flag-dot" style={{ background: `hsl(${coverHue(currentLanguage)} 55% 55%)` }} aria-hidden="true" />}
              {LANG_LABELS[currentLanguage] || currentLanguage}
            </span>
          </span>
        </Link>
        <div className="lqhome__top-actions">
          <Link to="/settings" className="lqhome__icon-btn" aria-label="设置">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><circle cx="12" cy="12" r="3.2" /><path d="M19 12a7 7 0 0 0-.14-1.4l2.1-1.63-2-3.46-2.49 1a7 7 0 0 0-2.42-1.4L13.66 2.6h-3.32l-.39 2.51a7 7 0 0 0-2.42 1.4l-2.49-1-2 3.46 2.1 1.63a7 7 0 0 0 0 2.8l-2.1 1.63 2 3.46 2.49-1a7 7 0 0 0 2.42 1.4l.39 2.51h3.32l.39-2.51a7 7 0 0 0 2.42-1.4l2.49 1 2-3.46-2.1-1.63c.1-.45.14-.92.14-1.4Z" /></svg>
          </Link>
          <span className="lqhome__top-divider" aria-hidden="true" />
          <button type="button" className="lqhome__icon-btn" aria-label="通知" aria-expanded={noticeOpen} onClick={() => setNoticeOpen(v => !v)}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M18 9a6 6 0 1 0-12 0c0 6-2.5 7-2.5 7h17S18 15 18 9Z" /><path d="M10 20a2.2 2.2 0 0 0 4 0" /></svg>
          </button>
          {noticeOpen && <span className="lqhome__notice" role="status">暂无新通知</span>}
        </div>
      </header>

      {saleOpen && (
        <section className="lqhome__sale" aria-label="CYBER WEEK SALE">
          <button type="button" className="lqhome__sale-close" aria-label="关闭横幅" onClick={() => setSaleOpen(false)}>×</button>
          <div className="lqhome__sale-copy">
            <div className="lqhome__sale-kicker">CYBER WEEK</div>
            <div className="lqhome__sale-big">SALE</div>
          </div>
          <div className="lqhome__sale-bubbles" aria-hidden="true">
            <span className="lqhome__bubble lqhome__bubble--a">A</span>
            <span className="lqhome__bubble lqhome__bubble--ja">あ</span>
            <span className="lqhome__bubble lqhome__bubble--s">2</span>
          </div>
          <div className="lqhome__sale-off" aria-hidden="true">
            <span>SAVE UP TO</span>
            <strong>50<em>%</em></strong>
          </div>
        </section>
      )}

      <section className="lqhome__today" aria-label="今日活动">
        <div className="lqhome__today-head">
          <div>
            <h2>今日活动</h2>
            <p>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="3" y="5" width="18" height="16" rx="3" /><path d="M3 10h18M8 3v4M16 3v4" /></svg>
              {todayLabel()}
            </p>
          </div>
          <Link to="/stats" className="lqhome__all-stats">全部统计 ›</Link>
        </div>
        <div className="lqhome__coin-card">
          <span className="lqhome__coin" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="12" r="9" opacity=".28" /><path d="M12 5.5 14 10l4.5.5-3.3 3 .9 4.5L12 15.8 7.9 18l.9-4.5-3.3-3L10 10z" /></svg>
          </span>
          <span className="lqhome__coin-copy">
            <span>已赚取金币</span>
            <strong>0/50</strong>
          </span>
          <span className="lqhome__streak" aria-label="连续学习 0 天">
            0
            <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 2.5s1 3.2-1.2 5.4C8.9 9.8 7.5 11.3 7.5 14a4.5 4.5 0 0 0 9 0c0-1.2-.5-2.2-1.1-3.2-.5 1-1.2 1.6-2 2 .3-3-.4-6.6-1.4-8.3Z" /></svg>
          </span>
          <span className="lqhome__coin-track" aria-hidden="true"><i style={{ width: '0%' }} /></span>
        </div>
        <div className="lqhome__review-row">
          <span className="lqhome__review-copy">
            <strong>今日复习</strong>
            <span>{reviewTotal === null ? '查看待复习内容' : reviewTotal > 0 ? `${reviewTotal} 项待复习${reviewParts ? `（${reviewParts}）` : ''}` : '今日已全部复习完'}</span>
          </span>
          <Link to={`/review/${currentLanguage}`} className="lqhome__review-btn">开始复习</Link>
        </div>
      </section>

      <div className="lqhome__dots" aria-hidden="true"><i className="is-on" /><i /></div>

      <section className="lqhome__continue" aria-label="继续学习">
        <h2 className="lqhome__continue-title">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3.5h13V21l-6.5-4L6 21z" /></svg>
          继续学习
        </h2>
        <div className="lqhome__tabs-row">
          <div className="lqhome__tabs" role="tablist" aria-label="继续学习分类">
            {([
              { key: 'lessons', label: '课' },
              { key: 'courses', label: '课程' },
              { key: 'imported', label: '已导入的课程' },
            ] as { key: TabKey; label: string }[]).map(t => (
              <button
                key={t.key} type="button" role="tab" aria-selected={tab === t.key}
                className={`lqhome__tab${tab === t.key ? ' is-active' : ''}`}
                onClick={() => setTab(t.key)}
              >{t.label}</button>
            ))}
          </div>
          <Link to="/lessons" className="lqhome__all">全部</Link>
        </div>

        <div className="lqhome__cards-wrap">
          <div className="lqhome__cards">
            {cards.length === 0 && (
              <button type="button" className="lqhome__card lqhome__card--empty" onClick={() => setShowImport(true)}>
                <strong>暂无课程</strong><span>点击导入第一课</span>
              </button>
            )}
            {cards.slice(0, 9).map((card, index) => (
              <Link key={card.id} to={card.to} className="lqhome__card" aria-label={card.title}>
                <span className={`lqhome__cover lqhome__cover--v${index % 3}`} style={{ background: `linear-gradient(140deg, hsl(${coverHue(card.id)} 42% 76%), hsl(${coverHue(card.id) + 36} 46% 48%))` }} aria-hidden="true">
                  {index % 3 === 0 && <span className="lqhome__cover-title">{card.title}</span>}
                  {index % 3 === 1 && <span className="lqhome__cover-num">{index + 1}</span>}
                  {index % 3 === 2 && <><span className="lqhome__cover-disc" /><span className="lqhome__cover-title lqhome__cover-title--side">{card.title}</span></>}
                </span>
                <span className="lqhome__counts" aria-hidden="true">
                  <span><i className="dot dot--blue" />{card.blue}</span>
                  <span><i className="dot dot--green" />{card.green}</span>
                  <span><i className="dot dot--grey" />{card.grey}</span>
                </span>
                <span className="lqhome__card-title">{card.title}</span>
              </Link>
            ))}
          </div>
          <button type="button" className="lqhome__plus" aria-label="导入课程" onClick={() => setShowImport(true)}>+</button>
        </div>
      </section>

      <a href="/course" className="lqhome__course-entry">
        <span className="lqhome__course-copy">
          <strong>互动课程</strong>
          <span>图片音频、听写、填空、角色扮演与视频复习</span>
        </span>
        <span className="lqhome__course-arrow" aria-hidden="true">›</span>
      </a>

      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onSuccess={() => { setShowImport(false); setRevision(v => v + 1); }}
        />
      )}
    </div>
  );
}
