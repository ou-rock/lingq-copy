import { clientFailed } from '../utils/client-log';

import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { getLanguageStats, getLessonCounts, getLessonPage, LanguageStats, LessonSummary } from '../api/client';
import Card from '../components/ui/Card';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, typography, transitions } from '../styles/tokens';
import { formatListeningDuration } from '../utils/listening-time';

const LANGUAGES = [
  { value: 'cantonese', label: '粤语', color: colors.langCantonese },
  { value: 'japanese', label: '日语', color: colors.langJapanese },
  { value: 'german', label: '德语', color: colors.langGerman },
  { value: 'italian', label: '意大利语', color: colors.langItalian },
  { value: 'korean', label: '韩语', color: colors.langKorean },
];

/** 所有语种都没有数据时回退到的语种（历史默认值）。 */
const DEFAULT_LANGUAGE = LANGUAGES[0].value;

function hasStatsData(stats: LanguageStats | null): boolean {
  if (!stats) return false;
  return stats.knownWordsCount > 0
    || (stats.distribution?.total ?? 0) > 0
    || stats.listenSeconds > 0;
}

export default function StatsPage() {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  // null = 首屏还没决定默认语种，等按用户实际数据挑出第一个有数据的语种，
  // 避免默认停在一个空数据的语种上（看起来像统计功能失效）。
  const [language, setLanguage] = useState<string | null>(null);
  const [stats, setStats] = useState<LanguageStats | null>(null);
  const [lessons, setLessons] = useState<LessonSummary[]>([]);
  const [lessonCount, setLessonCount] = useState(0);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    const load = language === null
      ? resolveDefaultLanguage().then(value => { if (active) setLanguage(value); })
      : Promise.all([getLanguageStats(language), getLessonCounts(), getLessonPage(language)]).then(([data, counts, page]) => {
          if (active) {
            setStats(data); setLessonCount(counts[language] ?? 0); setLessons(page.items);
            setNextCursor(page.nextCursor); setLoading(false);
          }
        });
    load.catch(error => {
      if (!active) return;
      clientFailed('stats', 'load_stats', error);
      setFailed(true);
      setLoading(false);
    });
    return () => { active = false; };
  }, [language, attempt]);

  // 默认语种跟着用户数据走：并行请求各语种统计，选第一个有词汇数据的语种；
  // 全部为空时再看课程列表（课程里可能只有标点、没有词汇记录），
  // 仍然没有数据才回退到 DEFAULT_LANGUAGE。
  async function resolveDefaultLanguage() {
    const allStats = await Promise.all(
      LANGUAGES.map((l) => getLanguageStats(l.value).catch(() => null))
    );
    const statsIndex = allStats.findIndex(hasStatsData);
    if (statsIndex >= 0) {
      return LANGUAGES[statsIndex].value;
    }
    const counts = await getLessonCounts();
    const withLessons = LANGUAGES.find((l) => counts[l.value] > 0);
    return withLessons ? withLessons.value : DEFAULT_LANGUAGE;
  }

  const distribution = stats?.distribution;
  const total = distribution?.total || 1;

  return (
    <div className="mobile-page stats-page" style={styles.page}>
      {/* Page Header */}
      <div className="mobile-page__header" style={styles.pageHeader}>
        <div>
          <h1 style={{ ...styles.pageTitle, color: c.textPrimary }}>学习统计</h1>
        </div>
      </div>

      {/* Language selector */}
      <div className="mobile-chip-row" style={styles.langSelector}>
        {LANGUAGES.map((l) => (
          <button
            key={l.value}
            onClick={() => setLanguage(l.value)}
            className="mobile-chip"
            aria-pressed={language === l.value}
            style={{
              ...styles.langBtn,
              backgroundColor: language === l.value ? l.color : c.bgPrimary,
              color: language === l.value ? c.primaryText : c.textSecondary,
              borderColor: language === l.value ? l.color : c.border,
            }}
          >
            {l.label}
          </button>
        ))}
      </div>

      {loading ? (
        <div style={styles.loadingState}>
          <p style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</p>
        </div>
      ) : failed ? (
        <div role="alert">
          <p>无法加载学习统计。</p>
          <button type="button" onClick={() => setAttempt(value => value + 1)}>重试</button>
        </div>
      ) : (
        <>
          {/* Dashboard Cards */}
          <div className="stats-dashboard" style={styles.dashboardGrid}>
            <Card className="stats-card" padding="lg">
              <div style={styles.statCard}>
                <div style={{ ...styles.statNumber, color: c.success }}>{stats?.knownWordsCount ?? 0}</div>
                <div style={{ ...styles.statLabel, color: c.textMuted }}>已掌握词汇</div>
              </div>
            </Card>
            <Card className="stats-card" padding="lg">
              <div style={styles.statCard}>
                <div style={{ ...styles.statNumber, color: c.warning }}>
                  {distribution ? distribution.level2 + distribution.level3 : 0}
                </div>
                <div style={{ ...styles.statLabel, color: c.textMuted }}>学习中</div>
              </div>
            </Card>
            <Card className="stats-card" padding="lg">
              <div style={styles.statCard}>
                <div style={{ ...styles.statNumber, color: c.primary }}>
                  {distribution?.level1 ?? 0}
                </div>
                <div style={{ ...styles.statLabel, color: c.textMuted }}>新词</div>
              </div>
            </Card>
            <Card className="stats-card" padding="lg">
              <div style={styles.statCard}>
                <div style={{ ...styles.statNumber, color: c.textSecondary }}>
                  {lessonCount}
                </div>
                <div style={{ ...styles.statLabel, color: c.textMuted }}>课程数</div>
              </div>
            </Card>
            <Card className="stats-card" padding="lg">
              <div style={styles.statCard}>
                <div style={{ ...styles.statNumber, color: c.primary, fontSize: typography.xl }}>
                  {formatListeningDuration(stats?.listenSeconds ?? 0)}
                </div>
                <div style={{ ...styles.statLabel, color: c.textMuted }}>累计收听</div>
              </div>
            </Card>
          </div>

          {/* Distribution */}
          {distribution && (
            <Card className="stats-distribution-card" padding="lg" style={{ marginBottom: spacing.xl }}>
              <h3 style={{ ...styles.sectionTitle, color: c.textPrimary }}>词汇分布</h3>
              <div className="stats-bars" style={styles.distributionBars}>
                {[
                  { level: 1, count: distribution.level1, color: '#6cb0ff', label: '新词' },
                  { level: 2, count: distribution.level2, color: '#ffe100', label: '学习中' },
                  { level: 3, count: distribution.level3, color: '#a5d6a7', label: '接近掌握' },
                  { level: 4, count: distribution.level4, color: '#4caf50', label: '已掌握' },
                ].map((item) => (
                  <div className="stats-bar-row" key={item.level} style={styles.barRow}>
                    <span style={{ ...styles.barLabel, color: c.textSecondary }}>{item.label}</span>
                    <div style={{ ...styles.barTrack, backgroundColor: c.bgTertiary }}>
                      <div
                        style={{
                          height: '100%',
                          width: `${Math.max((item.count / total) * 100, 2)}%`,
                          backgroundColor: item.color,
                          borderRadius: '4px',
                          transition: `width ${transitions.slow}`,
                        }}
                      />
                    </div>
                    <span style={{ ...styles.barCount, color: c.textSecondary }}>{item.count}</span>
                  </div>
                ))}
              </div>
            </Card>
          )}

          {/* Per-lesson progress */}
          <Card className="stats-lessons-card" padding="lg">
            <h3 style={{ ...styles.sectionTitle, color: c.textPrimary }}>课程进度</h3>
            {lessons.length === 0 ? (
              <p style={{ ...styles.emptyText, color: c.textMuted }}>暂无课程</p>
            ) : (
              <div className="stats-lesson-list" style={styles.lessonList}>
                {lessons.map((lesson) => {
                  const progress = lesson.progress ?? 0;
                  return (
                    <div className="stats-lesson-row" key={lesson.id} style={{ ...styles.lessonRow, borderBottomColor: c.bgTertiary }}>
                      <Link to={`/lessons/${lesson.id}`} style={{ ...styles.lessonTitle, color: c.textPrimary }}>
                        {lesson.title}
                      </Link>
                      <div className="stats-lesson-progress" style={styles.lessonProgress}>
                        <div style={{ ...styles.miniBar, backgroundColor: c.bgTertiary }}>
                          <div
                            style={{
                              height: '100%',
                              width: `${progress}%`,
                              backgroundColor: progress >= 80 ? c.success : c.primary,
                              borderRadius: '3px',
                              transition: `width ${transitions.slow}`,
                            }}
                          />
                        </div>
                        <span style={{ ...styles.progressText, color: c.textMuted }}>{Math.round(progress)}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {nextCursor && <Link to={'/lessons?' + new URLSearchParams({ language: language!, cursor: nextCursor })}>查看更多课程进度</Link>}
          </Card>
        </>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: `${spacing['2xl']} ${spacing['3xl']}`,
    maxWidth: '860px',
  },
  pageHeader: {
    marginBottom: spacing.xl,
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
  langSelector: {
    display: 'flex',
    gap: spacing.sm,
    marginBottom: spacing['2xl'],
  },
  langBtn: {
    padding: `${spacing.sm} ${spacing.lg}`,
    border: `1px solid ${colors.border}`,
    borderRadius: '20px',
    background: colors.bgPrimary,
    cursor: 'pointer',
    fontSize: typography.sm,
    fontWeight: typography.medium,
    color: colors.textSecondary,
    transition: `all ${transitions.fast}`,
  },
  loadingState: {
    padding: spacing['3xl'],
    textAlign: 'center',
  },
  loadingText: {
    color: colors.textMuted,
  },
  // Dashboard
  dashboardGrid: {
    display: 'grid',
    gridTemplateColumns: 'repeat(5, 1fr)',
    gap: spacing.lg,
    marginBottom: spacing.xl,
  },
  statCard: {
    textAlign: 'center',
  },
  statNumber: {
    fontSize: typography['2xl'],
    fontWeight: typography.bold,
    color: colors.success,
    lineHeight: '1',
    marginBottom: spacing.sm,
  },
  statLabel: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  // Distribution
  sectionTitle: {
    fontSize: typography.md,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.lg}`,
  },
  distributionBars: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.md,
  },
  barRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
  },
  barLabel: {
    width: '72px',
    fontSize: typography.sm,
    color: colors.textSecondary,
    flexShrink: 0,
  },
  barTrack: {
    flex: 1,
    height: '20px',
    backgroundColor: colors.bgTertiary,
    borderRadius: '4px',
    overflow: 'hidden',
  },
  barCount: {
    width: '44px',
    textAlign: 'right',
    fontSize: typography.sm,
    color: colors.textSecondary,
    fontWeight: typography.medium,
  },
  // Lessons
  lessonList: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
  },
  lessonRow: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: `${spacing.sm} 0`,
    borderBottom: `1px solid ${colors.bgTertiary}`,
  },
  lessonTitle: {
    flex: 1,
    fontSize: typography.base,
    color: colors.textPrimary,
    textDecoration: 'none',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    marginRight: spacing.lg,
  },
  lessonProgress: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  miniBar: {
    width: '80px',
    height: '6px',
    backgroundColor: colors.bgTertiary,
    borderRadius: '3px',
    overflow: 'hidden',
  },
  progressText: {
    fontSize: typography.xs,
    color: colors.textMuted,
    width: '36px',
    textAlign: 'right',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: typography.base,
    margin: 0,
  },
};
