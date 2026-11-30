import { clientFailed } from '../utils/client-log';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { getLessonPage, deleteLesson, LessonSummary, MATERIAL_LEVELS, getRecentLessons, listFolders, createFolder, assignLessonFolder, RecentLesson, Folder } from '../api/client';
import ImportModal from '../components/ImportModal';
import Button from '../components/ui/Button';
import { useMinimalist } from '../hooks/useMinimalist';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, radius, typography, transitions } from '../styles/tokens';

const LANGUAGES = [
  { value: '', label: '全部', color: colors.textMuted },
  { value: 'cantonese', label: '粤语', color: colors.langCantonese },
  { value: 'japanese', label: '日语', color: colors.langJapanese },
  { value: 'german', label: '德语', color: colors.langGerman },
  { value: 'italian', label: '意大利语', color: colors.langItalian },
  { value: 'korean', label: '韩语', color: colors.langKorean },
];

const MATERIAL_SOURCES = [
  { value: 'manual', label: '手动输入' },
  { value: 'file', label: '文件导入' },
  { value: 'web', label: '网页' },
  { value: 'html', label: 'HTML' },
  { value: 'ai', label: 'AI 生成' },
  { value: 'unknown', label: '来源未记录' },
] as const;

let cardDate: Intl.DateTimeFormat | undefined;

function readerLink(id: string): string {
  return `/lessons/${encodeURIComponent(id)}`;
}

let returnPosition: { key: string; id: string; scroll: number } | undefined;

export default function LessonListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const previousPages: string[] = location.state?.previousPages ?? [];
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const cursor = searchParams.get('cursor') || undefined;
  const minimalist = useMinimalist();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [opening, setOpening] = useState(true);
  const sort = searchParams.get('sort') === 'progress' ? 'progress' : 'date';
  const [showImport, setShowImport] = useState(false);
  const [lastAdded, setLastAdded] = useState<LessonSummary>();
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const languageFilter = LANGUAGES.find(({ value }) => value === searchParams.get('language'))?.value ?? '';
  const sourceFilter = MATERIAL_SOURCES.find(({ value }) => value === searchParams.get('source'))?.value ?? '';
  const levelFilter = MATERIAL_LEVELS.find(level => level === searchParams.get('level')) ?? '';
  const searchText = (searchParams.get('q') ?? '').slice(0, 200);
  const query = searchText.trim();
  const previousQuery = useRef(query);
  const focusAfterPaging = useRef(false);
  const [recent, setRecent] = useState<RecentLesson[]>([]);
  const [folders, setFolders] = useState<Folder[]>([]);
  const folderFilter = searchParams.get('folder') || '';

  useEffect(() => {
    // Give slow/offline requests their usual navigation and import controls.
    const timer = window.setTimeout(() => setOpening(false), 120);
    return () => window.clearTimeout(timer);
  }, []);

  function updateFilter(name: 'language' | 'source' | 'level' | 'q' | 'sort' | 'folder', value: string) {
    setSearchParams(previous => {
      const next = new URLSearchParams(previous);
      next.delete('cursor');
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    }, { replace: true });
  }

  function refreshLessons() {
    if (cursor) {
      const next = new URLSearchParams(searchParams);
      next.delete('cursor');
      setSearchParams(next, { replace: true });
      return;
    }
    setRevision(previous => previous + 1);
  }

  function turnPage(nextCursor: string, previousPages: string[]) {
    const next = new URLSearchParams(searchParams);
    if (nextCursor) next.set('cursor', nextCursor);
    else next.delete('cursor');
    focusAfterPaging.current = true;
    setLoading(true);
    setSearchParams(next, { state: { previousPages } });
  }

  // Issue the request before the browser lays out the authenticated shell.
  // Cold font/layout initialization otherwise delays even sending the GET.
  useLayoutEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    const load = () => getLessonPage(languageFilter || undefined, sort, {
      source: sourceFilter || undefined,
      level: levelFilter || undefined,
      q: query || undefined,
      folderId: folderFilter || undefined,
    }, cursor, controller.signal).then(data => {
      if (!controller.signal.aborted) { setLessons(data.items); setNextCursor(data.nextCursor); }
    }).catch(error => {
      if (controller.signal.aborted) return;
      if (cursor && (error.status === 409 || error.status === 400)) { refreshLessons(); return; }
      setError('加载素材列表失败');
      clientFailed('lesson_list', 'load_lessons', error);
    }).finally(() => {
      if (!controller.signal.aborted) { setOpening(false); setLoading(false); }
    });
    const changedQuery = previousQuery.current !== query;
    previousQuery.current = query;
    const timer = changedQuery ? window.setTimeout(load, 160) : undefined;
    if (!changedQuery) void load();
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [languageFilter, sort, sourceFilter, levelFilter, query, revision, cursor, folderFilter]);

  useEffect(() => {
    if (loading || error) return;
    if (returnPosition?.key === location.key) {
      const saved = returnPosition;
      returnPosition = undefined;
      document.getElementById('lesson-link-' + saved.id)?.focus({ preventScroll: true });
      window.scrollTo(0, saved.scroll);
    } else if (focusAfterPaging.current) {
      focusAfterPaging.current = false;
      document.querySelector<HTMLAnchorElement>('.lesson-card__title')?.focus();
    }
  }, [loading, error, location.key, lessons]);

  useEffect(() => {
    if (searchParams.get('import') !== '1') return;
    setShowImport(true);
    const next = new URLSearchParams(searchParams);
    next.delete('import');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  // Recently-read row + folder list (refetched on revision change).
  useEffect(() => {
    const controller = new AbortController();
    getRecentLessons(8, controller.signal).then(setRecent).catch(() => {});
    listFolders(controller.signal).then(setFolders).catch(() => {});
    return () => controller.abort();
  }, [revision]);

  async function handleAssignFolder(lessonId: string, folderId: string) {
    try {
      await assignLessonFolder(lessonId, folderId || null);
      setRevision(v => v + 1);
      listFolders().then(setFolders).catch(() => {});
    } catch (err) {
      clientFailed('lesson_list', 'assign_folder', err);
    }
  }

  async function handleCreateFolder() {
    const name = window.prompt('新文件夹名称：');
    if (!name || !name.trim()) return;
    try {
      await createFolder(name.trim());
      listFolders().then(setFolders).catch(() => {});
    } catch (err) {
      clientFailed('lesson_list', 'create_folder', err);
    }
  }

  async function handleDelete(e: React.MouseEvent, id: string, title: string) {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`确定要删除课程「${title}」吗？词汇学习记录将保留。`)) return;
    try {
      await deleteLesson(id);
      refreshLessons();
      setLastAdded(previous => previous?.id === id ? undefined : previous);
    } catch (err) {
      clientFailed('lesson_list', 'delete_lesson', err);
    }
  }

  function formatDate(dateStr: string): string {
    const date = new Date(dateStr);
    cardDate ??= new Intl.DateTimeFormat('zh-CN', { month: 'short', day: 'numeric' });
    return Number.isFinite(date.getTime()) ? cardDate.format(date) : dateStr;
  }

  function getLanguageInfo(lang: string) {
    const found = LANGUAGES.find((l) => l.value === lang);
    return found || { label: lang, color: c.textMuted };
  }

  return (
    <div className="mobile-page lesson-list-page" data-material-surface="reader" data-opening={opening && loading || undefined} style={styles.page}>
      {/* Page Header */}
      <div className="mobile-page__header lesson-page-header" style={styles.pageHeader}>
        <div>
          <h1 style={{ ...styles.pageTitle, color: c.textPrimary }}>我的课程</h1>
        </div>
        <div style={styles.pageActions}>
          <Link to="/discovery" style={{ color: c.primary, fontSize: typography.sm }}>发现内容</Link>
          <Button className="lesson-import-button" onClick={handleCreateFolder} size="md">
            + 文件夹
          </Button>
          <Button className="lesson-import-button" onClick={() => setShowImport(true)} size="md">
            + 导入课程
          </Button>
        </div>
      </div>

      {/* Filters Bar */}
      <div className="lesson-filters" style={{ ...styles.filtersBar, borderBottomColor: c.border }}>
        <div className="lesson-language-tabs" style={styles.languageTabs}>
          {LANGUAGES.map((l) => {
            const active = languageFilter === l.value;
            return (
              <button
              key={l.value}
              onClick={() => updateFilter('language', l.value)}
              className="lesson-language-tab"
                style={{
                  ...styles.langTab,
                  color: active ? c.textPrimary : c.textMuted,
                  fontWeight: active ? typography.semibold : typography.medium,
                  ...(active && minimalist ? { backgroundColor: c.bgTertiary } : {}),
                  ...(minimalist ? styles.langTabMinimal : {}),
                  borderBottomColor: active && !minimalist ? l.color : 'transparent',
                }}
                aria-pressed={active}
              >
                {l.value && !minimalist && (
                  <span
                    style={{
                      width: '8px',
                      height: '8px',
                      borderRadius: '50%',
                      backgroundColor: l.color,
                      display: 'inline-block',
                    }}
                  />
                )}
                {l.label}
              </button>
            );
          })}
        </div>
        <select
          className="lesson-sort"
          aria-label="课程排序"
          value={sort}
          onChange={(e) => updateFilter('sort', e.target.value === 'date' ? '' : e.target.value)}
          style={{ ...styles.sortSelect, borderColor: c.border, color: c.textSecondary, backgroundColor: c.bgPrimary }}
        >
          <option value="date">最近导入</option>
          <option value="progress">按进度</option>
        </select>
      </div>

      <div className="lesson-material-filters" style={styles.materialFilters}>
        <label style={styles.searchField}>
          <span style={styles.fieldLabel}>搜索素材</span>
          <input
            type="search"
            value={searchText}
            maxLength={200}
            placeholder="标题或正文"
            onChange={event => updateFilter('q', event.target.value)}
            style={{ ...styles.materialControl, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          />
        </label>
        <label style={styles.materialField}>
          <span style={styles.fieldLabel}>来源</span>
          <select
            value={sourceFilter}
            onChange={event => updateFilter('source', event.target.value)}
            style={{ ...styles.materialControl, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          >
            <option value="">全部来源</option>
            {MATERIAL_SOURCES.map(source => <option key={source.value} value={source.value}>{source.label}</option>)}
          </select>
        </label>
        <label style={styles.materialField}>
          <span style={styles.fieldLabel}>级别</span>
          <select
            value={levelFilter}
            onChange={event => updateFilter('level', event.target.value)}
            style={{ ...styles.materialControl, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          >
            <option value="">全部级别</option>
            {MATERIAL_LEVELS.map(level => <option key={level} value={level}>{level === 'unknown' ? '未分级' : level}</option>)}
          </select>
        </label>
        <label style={styles.materialField}>
          <span style={styles.fieldLabel}>文件夹</span>
          <select
            value={folderFilter}
            onChange={event => updateFilter('folder', event.target.value)}
            style={{ ...styles.materialControl, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          >
            <option value="">全部课程</option>
            <option value="unfiled">未归类</option>
            {folders.map(f => <option key={f.id} value={f.id}>{f.name}（{f.lessonCount}）</option>)}
          </select>
        </label>
      </div>

      {lastAdded && (
        <p role="status" style={{ ...styles.added, color: c.textSecondary }}>
          已添加 <Link to={readerLink(lastAdded.id)}>{lastAdded.title}</Link>
          {(lastAdded.partCount ?? 1) > 1 && `，长文本已拆分为 ${lastAdded.partCount} 篇。`}
        </p>
      )}

      {/* 继续阅读 / 最近 */}
      {recent.length > 0 && (
        <section className="lesson-recent" style={{ marginBottom: spacing.lg }}>
          <h2 style={{ ...styles.fieldLabel, color: c.textSecondary, marginBottom: spacing.sm }}>继续阅读</h2>
          <div style={{ display: 'flex', gap: spacing.sm, overflowX: 'auto', paddingBottom: spacing.sm }}>
            {recent.map(r => (
              <Link key={r.id} to={readerLink(r.id)} style={{
                minWidth: 180, flex: '0 0 auto', padding: spacing.sm, borderRadius: radius.md,
                border: `1px solid ${c.border}`, backgroundColor: c.bgPrimary, textDecoration: 'none',
              }}>
                <div style={{ fontWeight: typography.semibold, color: c.textPrimary, fontSize: typography.sm, marginBottom: 4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.title}</div>
                <div style={{ fontSize: typography.sm, color: c.textMuted }}>{r.progress > 0 ? `${Math.round(r.progress)}% 已掌握` : '未开始'}</div>
              </Link>
            ))}
          </div>
        </section>
      )}

      {/* Content */}
      {loading ? (
        <div style={styles.loadingState}>
          <div style={styles.loadingDots}>
            <span style={{ ...styles.dot, backgroundColor: c.primary }} />
            <span style={{ ...styles.dot, backgroundColor: c.primary, animationDelay: '0.2s' }} />
            <span style={{ ...styles.dot, backgroundColor: c.primary, animationDelay: '0.4s' }} />
          </div>
          <p style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</p>
        </div>
      ) : error ? (
        <div style={styles.emptyState}>
          <p style={{ color: c.danger, fontSize: typography.md }}>{error}</p>
          <Button variant="secondary" onClick={refreshLessons}>重试</Button>
        </div>
      ) : lessons.length === 0 ? (
        <div style={styles.emptyState}>
          <div style={styles.emptyIcon}>📚</div>
          <h3 style={{ ...styles.emptyTitle, color: c.textPrimary }}>暂无课程</h3>
          <p style={{ ...styles.emptyDesc, color: c.textMuted }}>
            {languageFilter || sourceFilter || levelFilter || query ? '没有符合筛选条件的素材。' : '可以添加文本、文件、网页、HTML 或 AI 生成的素材。'}
          </p>
        </div>
      ) : (
        <div className="lesson-grid" style={{
          ...styles.grid, '--card-bg': c.bgPrimary, '--badge-bg': c.bgTertiary, '--card-secondary': c.textSecondary,
          '--card-border': c.border, '--card-hover-border': c.borderHover, '--ring-success': c.success,
        } as React.CSSProperties}>
          {lessons.map((lesson) => {
            const langInfo = getLanguageInfo(lesson.language);
            const materialSource = MATERIAL_SOURCES.find(({ value }) => value === lesson.source);
            const materialLevel = MATERIAL_LEVELS.find(level => level === lesson.level);
            const progress = lesson.progress ?? 0;
            return (
                <div key={lesson.id} className="lesson-card" data-ui-card="">
                  <div className="lesson-card__content">
                    {/* Language colour accent — dropped in 极简模式, where the
                        badge text already names the language. */}
                    {!minimalist && (
                      <div className="lesson-cover" data-language={lesson.language} aria-hidden="true">
                        <span>{Array.from(lesson.title.trim())[0] || langInfo.label[0]}</span>
                      </div>
                    )}
                    {/* Card body */}
                    <div className="lesson-card__body">
                      <div className="lesson-card__metadata">
                        <span className="lesson-card__badge">
                          {!minimalist && <i aria-hidden="true" style={{ backgroundColor: langInfo.color }} />}
                          {langInfo.label}
                        </span>
                        <span className="lesson-card__badge">{materialSource?.label ?? '来源未记录'}</span>
                        <span className="lesson-card__badge">
                          {materialLevel && materialLevel !== 'unknown' ? materialLevel : '未分级'}
                        </span>
                        <time dateTime={lesson.importedAt}>{formatDate(lesson.importedAt)}</time>
                      </div>
                      <h3><Link className="lesson-card__title"
                        id={'lesson-link-' + lesson.id} state={{ fromLessonList: true }}
                        onClick={event => {
                          if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey)
                            returnPosition = { key: location.key, id: lesson.id, scroll: window.scrollY };
                        }}
                        to={readerLink(lesson.id)}>{lesson.title}</Link></h3>
                      <div className="lesson-card__bottom">
                          <span>
                            {progress > 0 ? `${Math.round(progress)}% 已掌握` : '未开始'}
                          </span>
                        <select
                          className="lesson-card__folder"
                          value={lesson.folderId ?? ''}
                          onClick={e => e.stopPropagation()}
                          onChange={e => handleAssignFolder(lesson.id, e.target.value)}
                          aria-label="移动到文件夹"
                          title="移动到文件夹"
                          style={{ fontSize: typography.sm, border: `1px solid ${c.border}`, borderRadius: radius.md, backgroundColor: c.bgPrimary, color: c.textSecondary, padding: '2px 6px', maxWidth: 120 }}
                        >
                          <option value="">未归类</option>
                          {folders.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}
                        </select>
                        <button
                          onClick={(e) => handleDelete(e, lesson.id, lesson.title)}
                          className="lesson-card__menu"
                          title="删除课程"
                          aria-label="删除课程"
                        >
                          <svg className="lesson-card__delete-desktop" aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7" /></svg>
                          <span className="lesson-card__delete-mobile" aria-hidden="true">⋯</span>
                        </button>
                      </div>
                    </div>
                    {/* Progress ring */}
                    <div className="lesson-card__ring" aria-hidden="true" style={{
                      '--progress': `${progress}%`, '--ring-color': minimalist ? 'var(--card-secondary)' : progress >= 80 ? 'var(--ring-success)' : 'var(--lr-accent)',
                    } as React.CSSProperties}><span>{Math.round(progress)}%</span></div>
                  </div>
                </div>
            );
          })}
        </div>
      )}

      {!loading && !error && (cursor || nextCursor) && (
        <nav aria-label="课程分页" style={{ display: 'flex', gap: spacing.md, marginTop: spacing.lg }}>
          {cursor && <Button onClick={() => turnPage(previousPages.at(-1) ?? '', previousPages.slice(0,-1))} variant="secondary">
            {previousPages.length ? '上一页' : '第一页'}
          </Button>}
          {nextCursor && <Button onClick={() => turnPage(nextCursor, [...previousPages, cursor ?? ''])}>下一页</Button>}
        </nav>
      )}

      {/* Import modal */}
      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onSuccess={(created?: LessonSummary) => {
            setShowImport(false);
            setLastAdded(created);
            refreshLessons();
          }}
        />
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: `${spacing['2xl']} ${spacing['3xl']}`,
    maxWidth: '1000px',
  },
  pageHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing['2xl'],
  },
  pageActions: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'flex-end',
    flexWrap: 'wrap',
    gap: spacing.md,
  },
  pageTitle: {
    fontSize: typography.xl,
    fontWeight: typography.bold,
    color: colors.textPrimary,
    margin: 0,
    letterSpacing: '-0.5px',
  },
  pageSubtitle: {
    fontSize: typography.base,
    color: colors.textMuted,
    margin: `${spacing.xs} 0 0`,
  },
  filtersBar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xl,
    borderBottom: `1px solid ${colors.border}`,
    paddingBottom: '0',
  },
  languageTabs: {
    display: 'flex',
    gap: '0',
  },
  langTab: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: spacing.xs,
    padding: `${spacing.md} ${spacing.lg}`,
    border: 'none',
    borderBottom: '2px solid transparent',
    background: 'none',
    color: colors.textMuted,
    fontSize: typography.sm,
    fontWeight: typography.medium,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
    marginBottom: '-1px',
  },
  langTabActive: {
    color: colors.textPrimary,
    fontWeight: typography.semibold,
  },
  // 极简模式 tab: no underline, rounded so the active pill reads cleanly
  langTabMinimal: {
    borderBottomColor: 'transparent',
    borderRadius: radius.md,
    marginBottom: spacing.xs,
  },
  langTabActiveMinimal: {
    backgroundColor: colors.bgTertiary,
  },
  sortSelect: {
    padding: `${spacing.sm} ${spacing.md}`,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    fontSize: typography.sm,
    color: colors.textSecondary,
    backgroundColor: colors.bgPrimary,
    cursor: 'pointer',
    outline: 'none',
    marginBottom: spacing.sm,
  },
  materialFilters: {
    display: 'flex',
    gap: spacing.md,
    flexWrap: 'wrap',
    marginBottom: spacing.xl,
  },
  searchField: {
    display: 'grid',
    gap: spacing.xs,
    flex: '2 1 220px',
  },
  materialField: {
    display: 'grid',
    gap: spacing.xs,
    flex: '1 1 120px',
  },
  fieldLabel: {
    fontSize: typography.sm,
  },
  materialControl: {
    minWidth: 0,
    width: '100%',
    minHeight: '40px',
    padding: `${spacing.sm} ${spacing.md}`,
    border: '1px solid',
    borderRadius: radius.md,
    fontSize: typography.sm,
    boxSizing: 'border-box',
  },
  added: {
    margin: `0 0 ${spacing.lg}`,
    fontSize: typography.sm,
  },
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))',
    gap: spacing.lg,
  },
  // Loading state
  loadingState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing['3xl'],
  },
  loadingDots: {
    display: 'flex',
    gap: spacing.sm,
    marginBottom: spacing.lg,
  },
  dot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    backgroundColor: colors.primary,
    opacity: 0.4,
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: typography.base,
  },
  // Empty state
  emptyState: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: `${spacing['3xl']} 0`,
    textAlign: 'center',
  },
  emptyIcon: {
    fontSize: '48px',
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    fontSize: typography.lg,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.sm}`,
  },
  emptyDesc: {
    fontSize: typography.base,
    color: colors.textMuted,
    margin: `0 0 ${spacing.xl}`,
    maxWidth: '300px',
  },
  emptyActions: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: spacing.md,
  },
  guideLink: {
    color: colors.primary,
    fontSize: typography.sm,
    fontWeight: typography.semibold,
    textDecoration: 'none',
  },
};
