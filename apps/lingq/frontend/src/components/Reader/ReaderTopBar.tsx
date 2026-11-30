import { Link, useLocation, useNavigate } from 'react-router-dom';
import { useMinimalist } from '../../hooks/useMinimalist';
import { useDarkMode } from '../../hooks/useDarkMode';
import { useBackendHealth } from '../../hooks/useBackendHealth';
import { toggleMinimalist } from '../../utils/minimalist-mode';
import { colors, darkColors, spacing, radius, fontSizes, fontWeights, transitions } from '../../styles/tokens';

const LANGUAGE_META: Record<string, { short: string; label: string; color: string }> = {
  cantonese: { short: '粤', label: '粤语', color: colors.langCantonese },
  japanese: { short: '日', label: '日语', color: colors.langJapanese },
  german: { short: '德', label: '德语', color: colors.langGerman },
  italian: { short: '意', label: '意大利语', color: colors.langItalian },
  korean: { short: '韩', label: '韩语', color: colors.langKorean },
};

interface ReaderTopBarProps {
  title: string;
  language: string;
  lessonId: string;
  progress: number;
  stats: { newWords: number; learning: number; known: number };
  reviewCount: number;
  panelOpen: boolean;
  onTogglePanel: () => void;
  /** 认知极简: trigger an AI rewrite of this lesson. */
  onSimplify?: () => void;
  simplifying?: boolean;
}

export default function ReaderTopBar({
  title,
  language,
  lessonId,
  progress,
  stats,
  reviewCount,
  panelOpen,
  onTogglePanel,
  onSimplify,
  simplifying = false,
}: ReaderTopBarProps) {
  const minimalist = useMinimalist();
  const location = useLocation();
  const navigate = useNavigate();
  const dark = useDarkMode();
  const conn = useBackendHealth();
  const c = dark ? darkColors : colors;
  const meta = LANGUAGE_META[language] || { short: '?', label: language, color: c.textMuted };
  // 极简模式: one neutral chip instead of five competing language hues.
  const lang = minimalist ? { ...meta, color: c.bgTertiary } : meta;

  return (
    <header className="reader-topbar" style={{ ...styles.bar, backgroundColor: c.bgPrimary, borderBottomColor: c.border }}>
      {/* Left: back + brand + title */}
      <div className="reader-topbar-left" style={styles.left}>
        <Link className="reader-topbar-back" to="/lessons" onClick={event => {
          if (location.state?.fromLessonList && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
            event.preventDefault();
            navigate(-1);
          }
        }} style={{ ...styles.backBtn, borderColor: c.border, color: c.textSecondary }} title="返回课程列表" aria-label="返回课程列表">
          ←
        </Link>
        <div className="reader-topbar-brand" style={styles.brand}>
          <span className="reader-wordmark">langRock<span>.</span></span>
          <span
            role="status"
            aria-live="polite"
            data-testid="backend-status-light"
            data-status={conn}
            title={
              conn === 'offline'
                ? '后端服务已断开（可能正在重启），正在自动重连…'
                : conn === 'reconnected'
                  ? '后端服务已恢复连接'
                  : '后端服务连接正常'
            }
            style={{
              ...styles.statusBadge,
              ...(conn === 'offline'
                ? {
                    backgroundColor: dark ? 'rgba(239,68,68,0.22)' : '#fee2e2',
                    borderColor: dark ? 'rgba(248,113,113,0.5)' : '#fca5a5',
                    color: dark ? '#fca5a5' : '#b91c1c',
                    padding: '2px 7px',
                  }
                : conn === 'reconnected'
                  ? {
                      backgroundColor: dark ? 'rgba(34,197,94,0.2)' : '#dcfce7',
                      borderColor: dark ? 'rgba(74,222,128,0.45)' : '#86efac',
                      color: dark ? '#86efac' : '#15803d',
                      padding: '2px 7px',
                    }
                  : {
                      backgroundColor: 'transparent',
                      borderColor: 'transparent',
                      padding: '2px',
                    }),
            }}
          >
            <span
              style={{
                ...styles.statusDot,
                backgroundColor: conn === 'offline' ? '#ef4444' : '#22c55e',
                boxShadow: conn === 'offline'
                  ? '0 0 0 3px rgba(239, 68, 68, 0.25)'
                  : '0 0 0 2px rgba(34, 197, 94, 0.2)',
              }}
              aria-hidden="true"
            />
            {conn === 'offline' && <span>服务断开 · 重连中</span>}
            {conn === 'reconnected' && <span>已恢复</span>}
          </span>
        </div>
        <span className="reader-topbar-divider" style={{ ...styles.divider, backgroundColor: c.border }} />
        <span className="reader-topbar-title" style={{ ...styles.title, color: c.textPrimary }} title={title}>{title}</span>
      </div>

      {/* Center: reading progress */}
      <div className="reader-topbar-progress" style={styles.center}>
        <div style={{ ...styles.progressTrack, backgroundColor: c.bgTertiary }}>
          <div style={{ ...styles.progressFill, width: `${progress}%` }} />
        </div>
        <span style={{ ...styles.progressLabel, color: c.textMuted }}>{progress}%</span>
      </div>

      {/* Right: stats, language, review, panel toggle */}
      <div className="reader-topbar-actions" style={styles.right}>
        {minimalist ? (
          <div className="reader-topbar-stats" style={styles.pills}>
            <Pill count={stats.newWords} label="新词" bg={c.bgTertiary} fg={c.textSecondary} />
          </div>
        ) : (
          <div className="reader-topbar-stats" style={styles.pills}>
            <Pill count={stats.newWords} label="新词" bg={dark ? 'rgba(96,165,250,0.15)' : '#E8F2FF'} fg={dark ? '#93C5FD' : '#1565C0'} />
            <Pill count={stats.learning} label="学习中" bg={dark ? 'rgba(250,204,21,0.15)' : '#FFF7D6'} fg={dark ? '#FDE68A' : '#9A6B00'} />
            <Pill count={stats.known} label="已知" bg={c.successLight} fg={dark ? '#6EE7A0' : '#1B7F4D'} />
          </div>
        )}

        <span
          className="reader-topbar-language"
          style={{
            ...styles.langBadge,
            backgroundColor: lang.color,
            ...(minimalist ? { color: c.textSecondary } : {}),
          }}
          title={lang.label}
        >
          {lang.short}
        </span>

        <Link className="reader-topbar-writing" to={`/writing?lessonId=${encodeURIComponent(lessonId)}&language=${encodeURIComponent(language)}`} style={{ ...styles.magicBtn, backgroundColor: c.successLight, color: dark ? '#6EE7A0' : '#1B7F4D', borderColor: c.border }} title="基于本课开始写作练习">
          本课写作
        </Link>

        {onSimplify && (
          <button
            className="reader-topbar-simplify"
            onClick={onSimplify}
            disabled={simplifying}
            style={{ ...styles.magicBtn, backgroundColor: c.primaryLight, color: c.primary, borderColor: dark ? c.border : '#D8D8F0', ...(simplifying ? styles.magicBtnBusy : {}) }}
            title="用你已掌握的词汇改写这篇文章，生成一门新课程"
          >
            <span style={styles.magicSparkle}>{simplifying ? '⏳' : '✨'}</span>
            {simplifying ? '正在简化…' : '认知极简'}
          </button>
        )}

        <button
          className="reader-topbar-minimal"
          onClick={toggleMinimalist}
          style={{
            ...styles.panelBtn,
            backgroundColor: minimalist ? c.primaryLight : c.bgPrimary,
            borderColor: minimalist ? c.primary : c.border,
            color: minimalist ? c.primary : c.textSecondary,
          }}
          title={minimalist ? '退出极简模式' : '进入极简模式'}
          aria-label={minimalist ? '退出极简模式' : '进入极简模式'}
          aria-pressed={minimalist}
        >
          ◐
        </button>

        <Link className="reader-topbar-review" to={`/review/${language}`} style={{ ...styles.reviewBtn, borderColor: c.border, color: c.textPrimary }} title="进入复习">
          <span>复习</span>
          {reviewCount > 0 && (
            <span
              style={{
                ...styles.reviewCount,
                ...(minimalist ? { backgroundColor: c.textMuted } : {}),
              }}
            >
              {reviewCount}
            </span>
          )}
        </Link>

        {!minimalist && (
          <button
            className="reader-topbar-words"
            onClick={onTogglePanel}
            style={{
              ...styles.panelBtn,
              backgroundColor: panelOpen ? c.primaryLight : c.bgPrimary,
              borderColor: panelOpen ? c.primary : c.border,
              color: panelOpen ? c.primary : c.textSecondary,
            }}
            title={panelOpen ? '收起词汇面板' : '展开词汇面板'}
            aria-label={panelOpen ? '收起词汇面板' : '展开词汇面板'}
            aria-pressed={panelOpen}
          >
            {panelOpen ? '⇥' : '⇤'}
          </button>
        )}
      </div>
    </header>
  );
}

function Pill({ count, label, bg, fg }: { count: number; label: string; bg: string; fg: string }) {
  return (
    <span style={{ ...styles.pill, backgroundColor: bg, color: fg }}>
      <strong style={styles.pillCount}>{count}</strong>
      {label}
    </span>
  );
}

const styles: Record<string, React.CSSProperties> = {
  bar: {
    height: '52px',
    flexShrink: 0,
    display: 'flex',
    alignItems: 'center',
    gap: spacing.lg,
    padding: `0 ${spacing.lg}`,
    backgroundColor: colors.bgPrimary,
    borderBottom: `1px solid ${colors.border}`,
  },
  left: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    minWidth: 0,
    flex: '1 1 auto',
  },
  backBtn: {
    width: '30px',
    height: '30px',
    flexShrink: 0,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    textDecoration: 'none',
    color: colors.textSecondary,
    fontSize: fontSizes.base,
    transition: `all ${transitions.fast}`,
  },
  brand: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    flexShrink: 0,
  },
  statusBadge: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    borderRadius: '999px',
    border: '1px solid transparent',
    fontSize: '11px',
    fontWeight: fontWeights.semibold,
    whiteSpace: 'nowrap',
    lineHeight: 1.2,
    transition: `all ${transitions.fast}`,
  },
  statusDot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    flexShrink: 0,
  },
  brandMark: {
    fontSize: '16px',
  },
  brandText: {
    fontSize: fontSizes.md,
    fontWeight: fontWeights.bold,
    color: colors.textPrimary,
    letterSpacing: '-0.3px',
  },
  divider: {
    width: '1px',
    height: '18px',
    backgroundColor: colors.border,
    flexShrink: 0,
  },
  title: {
    fontSize: fontSizes.base,
    fontWeight: fontWeights.medium,
    color: colors.textPrimary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    minWidth: 0,
  },
  center: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    flex: '0 1 220px',
  },
  progressTrack: {
    flex: 1,
    height: '5px',
    borderRadius: '3px',
    backgroundColor: colors.bgTertiary,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: '3px',
    backgroundColor: colors.success,
    transition: `width ${transitions.slow}`,
  },
  progressLabel: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    fontWeight: fontWeights.semibold,
    minWidth: '30px',
    textAlign: 'right',
  },
  right: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    flexShrink: 0,
  },
  pills: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
  },
  pill: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '4px',
    padding: '3px 9px',
    borderRadius: '999px',
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    whiteSpace: 'nowrap',
  },
  pillCount: {
    fontWeight: fontWeights.bold,
  },
  langBadge: {
    width: '26px',
    height: '26px',
    borderRadius: '50%',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: colors.textInverse,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.bold,
    flexShrink: 0,
  },
  reviewBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '5px 12px',
    borderRadius: '999px',
    border: `1px solid ${colors.border}`,
    textDecoration: 'none',
    color: colors.textPrimary,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    whiteSpace: 'nowrap',
    transition: `all ${transitions.fast}`,
  },
  reviewCount: {
    minWidth: '16px',
    height: '16px',
    padding: '0 4px',
    borderRadius: '999px',
    backgroundColor: colors.warning,
    color: colors.textInverse,
    fontSize: '10px',
    fontWeight: fontWeights.bold,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  panelBtn: {
    width: '30px',
    height: '30px',
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    color: colors.textSecondary,
    fontSize: fontSizes.base,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: `all ${transitions.fast}`,
  },
  panelBtnActive: {
    backgroundColor: colors.primaryLight,
    borderColor: colors.primary,
    color: colors.primary,
  },
  magicBtn: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    padding: '5px 12px',
    borderRadius: '999px',
    border: `1px solid #D8D8F0`,
    backgroundColor: colors.primaryLight,
    color: colors.primary,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.semibold,
    whiteSpace: 'nowrap',
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  magicBtnBusy: {
    cursor: 'progress',
    opacity: 0.75,
  },
  magicSparkle: {
    display: 'inline-block',
  },
};
