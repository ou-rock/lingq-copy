import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { getLessons, deleteLesson, LessonSummary } from '../api/client';
import ImportModal from '../components/ImportModal';
import Button from '../components/ui/Button';
import Card from '../components/ui/Card';
import Badge from '../components/ui/Badge';
import ProgressRing from '../components/ui/ProgressRing';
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

export default function LessonListPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const minimalist = useMinimalist();
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [languageFilter, setLanguageFilter] = useState('');
  const [sort, setSort] = useState('date');
  const [showImport, setShowImport] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    loadLessons();
  }, [languageFilter, sort]);

  useEffect(() => {
    if (searchParams.get('import') !== '1') return;
    setShowImport(true);
    const next = new URLSearchParams(searchParams);
    next.delete('import');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams]);

  async function loadLessons() {
    setLoading(true);
    setError(null);
    try {
      const data = await getLessons(languageFilter || undefined, sort);
      setLessons(data);
    } catch (e) {
      setError('加载课程列表失败');
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  async function handleDelete(e: React.MouseEvent, id: string, title: string) {
    e.preventDefault();
    e.stopPropagation();
    if (!confirm(`确定要删除课程「${title}」吗？词汇学习记录将保留。`)) return;
    try {
      await deleteLesson(id);
      setLessons((prev) => prev.filter((l) => l.id !== id));
    } catch (err) {
      console.error('Delete failed:', err);
    }
  }

  function formatDate(dateStr: string): string {
    try {
      return new Date(dateStr).toLocaleDateString('zh-CN', {
        month: 'short',
        day: 'numeric',
      });
    } catch {
      return dateStr;
    }
  }

  function getLanguageInfo(lang: string) {
    const found = LANGUAGES.find((l) => l.value === lang);
    return found || { label: lang, color: c.textMuted };
  }

  return (
    <div className="mobile-page lesson-list-page" style={styles.page}>
      {/* Page Header */}
      <div className="mobile-page__header lesson-page-header" style={styles.pageHeader}>
        <div>
          <h1 style={{ ...styles.pageTitle, color: c.textPrimary }}>我的课程</h1>
          <p style={{ ...styles.pageSubtitle, color: c.textMuted }}>通过阅读在上下文中习得词汇</p>
        </div>
        <Button className="lesson-import-button" onClick={() => setShowImport(true)} size="md">
          + 导入课程
        </Button>
      </div>

      {/* Filters Bar */}
      <div className="lesson-filters" style={{ ...styles.filtersBar, borderBottomColor: c.border }}>
        <div className="lesson-language-tabs" style={styles.languageTabs}>
          {LANGUAGES.map((l) => {
            const active = languageFilter === l.value;
            return (
              <button
              key={l.value}
              onClick={() => setLanguageFilter(l.value)}
              className="lesson-language-tab"
                style={{
                  ...styles.langTab,
                  color: active ? c.textPrimary : c.textMuted,
                  fontWeight: active ? typography.semibold : typography.medium,
                  ...(active && minimalist ? { backgroundColor: c.bgTertiary } : {}),
                  ...(active && !minimalist ? { borderBottomColor: l.color } : {}),
                  ...(minimalist ? styles.langTabMinimal : {}),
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
          value={sort}
          onChange={(e) => setSort(e.target.value)}
          style={{ ...styles.sortSelect, borderColor: c.border, color: c.textSecondary, backgroundColor: c.bgPrimary }}
        >
          <option value="date">最近导入</option>
          <option value="progress">按进度</option>
        </select>
      </div>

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
          <Button variant="secondary" onClick={loadLessons}>重试</Button>
        </div>
      ) : lessons.length === 0 ? (
        <div style={styles.emptyState}>
          <div style={styles.emptyIcon}>📚</div>
          <h3 style={{ ...styles.emptyTitle, color: c.textPrimary }}>暂无课程</h3>
          <p style={{ ...styles.emptyDesc, color: c.textMuted }}>导入文本、字幕或电子书，开始你的语言学习之旅</p>
          <div style={styles.emptyActions}>
            <Button onClick={() => setShowImport(true)}>导入第一个课程</Button>
            <Link to="/guide" style={{ ...styles.guideLink, color: c.primary }}>先看 10 分钟上手指南 →</Link>
          </div>
        </div>
      ) : (
        <div className="lesson-grid" style={styles.grid}>
          {lessons.map((lesson) => {
            const langInfo = getLanguageInfo(lesson.language);
            const progress = lesson.progress ?? 0;
            return (
              <Link
                key={lesson.id}
                to={`/lessons/${lesson.id}`}
                style={{ textDecoration: 'none' }}
              >
                <Card className="lesson-card" hover padding="md">
                  <div className="lesson-card__content" style={styles.cardContent}>
                    {/* Language colour accent — dropped in 极简模式, where the
                        badge text already names the language. */}
                    {!minimalist && (
                      <div
                        style={{
                          ...styles.cardAccent,
                          backgroundColor: langInfo.color,
                        }}
                      />
                    )}
                    {/* Card body */}
                    <div style={styles.cardBody}>
                      <div style={styles.cardTop}>
                        <Badge
                          variant="default"
                          size="sm"
                          dot={!minimalist}
                          dotColor={langInfo.color}
                        >
                          {langInfo.label}
                        </Badge>
                        <span style={{ ...styles.cardDate, color: c.textMuted }}>{formatDate(lesson.importedAt)}</span>
                      </div>
                      <h3 style={{ ...styles.cardTitle, color: c.textPrimary }}>{lesson.title}</h3>
                      <div style={styles.cardBottom}>
                        <div style={styles.progressInfo}>
                          <span style={{ ...styles.progressLabel, color: c.textMuted }}>
                            {progress > 0 ? `${Math.round(progress)}% 已掌握` : '未开始'}
                          </span>
                        </div>
                        <button
                          onClick={(e) => handleDelete(e, lesson.id, lesson.title)}
                          className="lesson-card__menu"
                          style={styles.deleteBtn}
                          title="删除课程"
                          aria-label="删除课程"
                        >
                          <span className="lesson-card__delete-desktop" aria-hidden="true">🗑️</span>
                          <span className="lesson-card__delete-mobile" aria-hidden="true">⋯</span>
                        </button>
                      </div>
                    </div>
                    {/* Progress ring */}
                    <div style={styles.cardProgress}>
                      <ProgressRing
                        progress={progress}
                        size={44}
                        strokeWidth={4}
                        color={
                          minimalist
                            ? c.textSecondary
                            : progress >= 80
                              ? c.success
                              : c.primary
                        }
                      />
                    </div>
                  </div>
                </Card>
              </Link>
            );
          })}
        </div>
      )}

      {/* Import modal */}
      {showImport && (
        <ImportModal
          onClose={() => setShowImport(false)}
          onSuccess={() => {
            setShowImport(false);
            loadLessons();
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
  grid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(auto-fill, minmax(420px, 1fr))',
    gap: spacing.lg,
  },
  cardContent: {
    display: 'flex',
    alignItems: 'stretch',
    gap: spacing.lg,
    position: 'relative',
  },
  cardAccent: {
    width: '4px',
    borderRadius: '2px',
    flexShrink: 0,
    alignSelf: 'stretch',
  },
  cardBody: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
    minWidth: 0,
  },
  cardTop: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
  },
  cardDate: {
    fontSize: typography.xs,
    color: colors.textMuted,
  },
  cardTitle: {
    margin: 0,
    fontSize: typography.md,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    lineHeight: typography.tight,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  cardBottom: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: 'auto',
  },
  progressInfo: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  progressLabel: {
    fontSize: typography.xs,
    color: colors.textMuted,
  },
  deleteBtn: {
    background: 'none',
    border: 'none',
    fontSize: '14px',
    cursor: 'pointer',
    padding: spacing.xs,
    opacity: 0.4,
    transition: `opacity ${transitions.fast}`,
    borderRadius: radius.sm,
  },
  cardProgress: {
    display: 'flex',
    alignItems: 'center',
    flexShrink: 0,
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
