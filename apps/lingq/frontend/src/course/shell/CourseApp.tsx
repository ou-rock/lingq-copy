// course 外壳：从旧 index.html 的静态骨架 + public/js/app.js 的 boot/route 移植。
//
// 与旧 SPA 的行为对应关系：
//   boot()            → useEffect：fetchCourses → initState → refreshDueCount
//   hashchange/route()→ hashchange 监听：stopSpeaking + scrollTo(0,0) + 重匹配路由
//   markNav()         → navKeyOf(path) 驱动 .active 高亮
//   refreshDueCount() → 路由变化后重拉到期数（pill 与连续天数保持最新）
//   renderError()     → ErrorPage（404 与异常共用）
//   setupOfflineNotice→ OfflineNotice
//   #app / #toast-host→ main#app + ToastHost（React 渲染）
import { useEffect, useRef, useState } from 'react';
import { fetchCourses, legacyCourses } from '../api/api';
import { fetchDueItems } from '../api/api';
import { initState, setDueCount } from '../store/store';
import { useDueCount, useProgress } from '../store/hooks';
import { currentPath, matchRoute, navKeyOf } from '../routes';
import { mapVisitForNavigation, type MapVisit } from '../map-visit';
import { LoadingBox } from '../components/LoadingBox';
import { ToastHost, toast } from '../components/ToastHost';
import { OfflineNotice } from './OfflineNotice';
import { ErrorPage } from './ErrorPage';
import { stopSpeaking } from '../speech/speech';

const NAV_ITEMS = [
  { key: 'home', href: '#/', icon: '⌂', label: '首页' },
  { key: 'review', href: '#/review', icon: '◷', label: '复习' },
  { key: 'phrasebook', href: '#/phrasebook', icon: '❐', label: '生词簿' },
  { key: 'library', href: '#/library', icon: '▶', label: '语料' },
  { key: 'stories', href: '#/stories', icon: '☰', label: '故事' },
  { key: 'roleplay', href: '#/roleplay', icon: '💬', label: '对话' },
  { key: 'vocab', href: '#/vocab', icon: '🗂', label: '词汇' },
  { key: 'settings', href: '#/settings', icon: '⚙', label: '设置' },
];

const TAB_ITEMS = NAV_ITEMS.slice(0, 4);
const MORE_ITEMS = NAV_ITEMS.slice(4);

export function CourseApp() {
  const [path, setPath] = useState(currentPath);
  const [mapVisit, setMapVisit] = useState<MapVisit>();
  const [booted, setBooted] = useState(false);
  const [bootError, setBootError] = useState<unknown>(null);
  const moreMenu = useRef<HTMLDetailsElement>(null);
  const due = useDueCount();
  const streak = useProgress()?.stats?.streak;

  // boot：拉课程 → 初始化 store（失败如实提示，不静默白屏）
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const courses = await fetchCourses();
        await initState(courses);
        if (!alive) return;
        setBooted(true);
      } catch (err) {
        console.error(err);
        toast('初始化失败，请检查服务器', 'warn');
        if (alive) setBootError(err);
      }
    })();
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (!booted || legacyCourses() || !navigator.serviceWorker) return;
    let alive = true;
    let frame = 0;
    const sync = () => {
      navigator.serviceWorker.ready.then(reg => {
        if (!alive) return;
        let keepCaches = false;
        try { keepCaches = localStorage.getItem('langrock.course.keepCaches') === '1'; } catch {}
        (navigator.serviceWorker.controller ?? reg.active)?.postMessage({ type: 'sync-catalog', keepCaches });
      }).catch(() => {});
    };
    frame = requestAnimationFrame(() => { frame = requestAnimationFrame(sync); });
    window.addEventListener('online', sync);
    navigator.serviceWorker.addEventListener('controllerchange', sync);
    return () => {
      alive = false;
      cancelAnimationFrame(frame);
      window.removeEventListener('online', sync);
      navigator.serviceWorker.removeEventListener('controllerchange', sync);
    };
  }, [booted]);

  // hashchange：停发音 + 回顶 + 重匹配（复刻 app.js route() 的首尾两步）
  useEffect(() => {
    const onHash = (event: HashChangeEvent) => {
      if (moreMenu.current) moreMenu.current.open = false;
      stopSpeaking(); // 离开上一页时停止发音，避免声音跟随到新页面
      const previous = event.oldURL ? new URL(event.oldURL).hash : '';
      const next = currentPath();
      setMapVisit(mapVisitForNavigation(previous,next));
      setPath(next);
      window.scrollTo?.(0, 0);
    };
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // 路由变化后刷新到期复习数与统计（pill / 连续天数保持最新）
  useEffect(() => {
    let alive = true;
    (async () => {
      const items = await fetchDueItems();
      if (alive) setDueCount(items?.length ?? null);
    })();
    return () => { alive = false; };
  }, [path]);

  const navKey = navKeyOf(path);
  const matched = matchRoute(path);
  const View = matched?.route.component;

  const renderMain = () => {
    if (!booted) {
      return bootError
        ? <ErrorPage error={bootError} />
        : <LoadingBox text="正在加载课程…" />;
    }
    if (View) return <View key={path} {...matched!.params} mapVisit={mapVisit} />;
    return <ErrorPage error={new Error('页面不存在')} />;
  };

  return (
    <>
      <aside className="rail">
        <a className="brand" href={location.pathname.startsWith('/course') ? '/' : '#/'} aria-label="langRock 学习首页">
          <span className="course-wordmark">langRock<span>.</span></span>
        </a>
        <nav className="rail-nav" aria-label="课程导航">
          {NAV_ITEMS.map((item) => (
            <a href={item.href} aria-current={navKey === item.key ? 'page' : undefined} data-route={item.key} className={navKey === item.key ? 'active' : ''} key={item.key}>
              <span className="ico" aria-hidden="true">{item.icon}</span>
              {item.label}
              {item.key === 'review' && (
                <span className="pill" hidden={!due}>{due ? String(due) : ''}</span>
              )}
            </a>
          ))}
        </nav>
        <div className="rail-foot">
          <div className="streak-chip" title="连续学习天数">
            <span>连续学习</span><b>{streak ?? '—'} 天</b>
          </div>
        </div>
      </aside>

      <nav className="tabbar" aria-label="课程导航">
        {TAB_ITEMS.map((item) => (
          <a href={item.href} aria-current={navKey === item.key ? 'page' : undefined} data-route={item.key} className={navKey === item.key ? 'active' : ''} key={item.key}>
            <span className="ico" aria-hidden="true">{item.icon}</span>
            {item.label}
          </a>
        ))}
        <details className="course-more" ref={moreMenu}
          onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false; }}
          onKeyDown={e => { if (e.key === 'Escape') { e.currentTarget.open = false; e.currentTarget.querySelector('summary')?.focus(); } }}>
          <summary className={MORE_ITEMS.some(item => item.key === navKey) ? 'active' : ''}><span aria-hidden="true">···</span>更多</summary>
          <div className="course-more-links">
            {MORE_ITEMS.map(item => <a href={item.href} key={item.key} aria-current={navKey === item.key ? 'page' : undefined}
              onClick={() => { if (moreMenu.current) moreMenu.current.open = false; }}>{item.label}</a>)}
            {location.pathname.startsWith('/course') && <a href="/">返回学习门户</a>}
          </div>
        </details>
      </nav>

      <main id="app" className="app" aria-live="polite">
        {renderMain()}
      </main>

      <ToastHost />
      <OfflineNotice />
    </>
  );
}

export default CourseApp;
