import { useMemo, useState } from 'react';
import { colors, darkColors, spacing, radius, fontSizes, fontWeights, transitions } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';

export type WordListTab = 'saved' | 'new' | 'all';

export interface WordListEntry {
  text: string;
  level: number;
  definitions: string[];
}

interface WordListPanelProps {
  entries: WordListEntry[];
  selectedWord: string | null;
  onSelectWord: (word: string) => void;
  onClose?: () => void;
}

const TABS: { key: WordListTab; label: string }[] = [
  { key: 'saved', label: 'LingQs' },
  { key: 'new', label: '新词' },
  { key: 'all', label: '全部单词' },
];

export default function WordListPanel({ entries, selectedWord, onSelectWord, onClose }: WordListPanelProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const LEVEL_DOT: Record<number, string> = {
    1: c.levelNew,
    2: '#EBC300',
    3: '#7FD07F',
    4: c.success,
    5: c.textMuted,
  };
  const [tab, setTab] = useState<WordListTab>('saved');
  const [query, setQuery] = useState('');

  const counts = useMemo(() => ({
    saved: entries.filter((e) => e.level >= 2 && e.level <= 3).length,
    new: entries.filter((e) => e.level === 1).length,
    all: entries.length,
  }), [entries]);

  const visible = useMemo(() => {
    let list = entries;
    if (tab === 'saved') list = list.filter((e) => e.level >= 2 && e.level <= 3);
    else if (tab === 'new') list = list.filter((e) => e.level === 1);

    const q = query.trim().toLowerCase();
    if (q) list = list.filter((e) => e.text.toLowerCase().includes(q));

    return list;
  }, [entries, tab, query]);

  return (
    <>
      <button
        type="button"
        className="reader-word-list-backdrop"
        onClick={onClose}
        aria-label="关闭本课词汇"
      />
      <aside
        className="reader-word-list"
        style={{ ...styles.panel, backgroundColor: c.bgSecondary, borderLeftColor: c.border }}
        role="dialog"
        aria-label="本课词汇"
      >
      <div className="reader-word-list-mobile-head">
        <span className="reader-sheet-handle" aria-hidden="true" />
        <strong>本课词汇</strong>
        {onClose && (
          <button type="button" onClick={onClose} aria-label="关闭本课词汇">×</button>
        )}
      </div>
      {/* Search */}
      <div style={styles.searchWrap}>
        <span style={styles.searchIcon} aria-hidden="true">🔍</span>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索本课单词..."
          style={{ ...styles.searchInput, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          aria-label="搜索本课单词"
        />
      </div>

      {/* Word list */}
      <div className="reader-word-list-scroll" style={styles.list}>
        {visible.length === 0 ? (
          <div style={styles.empty}>
            <span style={styles.emptyIcon} aria-hidden="true">📖</span>
            <p style={{ ...styles.emptyText, color: c.textMuted }}>
              {query.trim() ? '没有匹配的单词' : tab === 'saved' ? '还没有保存的单词' : '暂无单词'}
            </p>
            {!query.trim() && tab === 'saved' && (
              <p style={{ ...styles.emptyHint, color: c.textMuted }}>点击文中单词并添加释义即可保存</p>
            )}
          </div>
        ) : (
          visible.map((entry) => {
            const isActive = entry.text === selectedWord;
            return (
              <button
                key={entry.text}
                className="reader-word-list-row"
                onClick={() => onSelectWord(entry.text)}
                style={{
                  ...styles.row,
                  backgroundColor: isActive ? c.primaryLight : c.bgPrimary,
                  borderColor: isActive ? c.primary : 'transparent',
                }}
                aria-current={isActive ? 'true' : undefined}
              >
                <span
                  style={{ ...styles.dot, backgroundColor: LEVEL_DOT[entry.level] || c.textMuted }}
                  aria-hidden="true"
                />
                <span style={styles.rowBody}>
                  <span style={{ ...styles.rowWord, color: c.textPrimary }}>{entry.text}</span>
                  {entry.definitions.length > 0 && (
                    <span style={{ ...styles.rowDef, color: c.textMuted }}>{entry.definitions[0]}</span>
                  )}
                </span>
                <span style={{ ...styles.rowLevel, color: c.textMuted }}>{entry.level}</span>
              </button>
            );
          })
        )}
      </div>

      {/* Tabs pinned to bottom, matching the reference layout */}
      <div style={{ ...styles.tabs, borderTopColor: c.border, backgroundColor: c.bgPrimary }} role="tablist">
        {TABS.map((t) => {
          const isActive = tab === t.key;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={isActive}
              onClick={() => setTab(t.key)}
              style={{
                ...styles.tab,
                backgroundColor: isActive ? c.primary : c.bgPrimary,
                borderColor: isActive ? c.primary : c.border,
                color: isActive ? c.textInverse : c.textSecondary,
                fontWeight: isActive ? fontWeights.semibold : fontWeights.medium,
              }}
            >
              {t.label}
              <span style={styles.tabCount}>{counts[t.key]}</span>
            </button>
          );
        })}
      </div>
      </aside>
    </>
  );
}

const styles: Record<string, React.CSSProperties> = {
  panel: {
    width: '300px',
    flexShrink: 0,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: colors.bgSecondary,
    borderLeft: `1px solid ${colors.border}`,
    overflow: 'hidden',
  },
  searchWrap: {
    position: 'relative',
    padding: spacing.md,
    flexShrink: 0,
  },
  searchIcon: {
    position: 'absolute',
    left: '22px',
    top: '50%',
    transform: 'translateY(-50%)',
    fontSize: fontSizes.xs,
    opacity: 0.5,
    pointerEvents: 'none',
  },
  searchInput: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '7px 10px 7px 28px',
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    fontSize: fontSizes.sm,
    color: colors.textPrimary,
    outline: 'none',
  },
  list: {
    flex: 1,
    overflowY: 'auto',
    padding: `0 ${spacing.sm} ${spacing.sm}`,
    display: 'flex',
    flexDirection: 'column',
    gap: '3px',
  },
  row: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
    width: '100%',
    textAlign: 'left',
    padding: '8px 10px',
    borderRadius: radius.md,
    border: '1px solid transparent',
    backgroundColor: colors.bgPrimary,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  rowActive: {
    borderColor: colors.primary,
    backgroundColor: colors.primaryLight,
  },
  dot: {
    width: '8px',
    height: '8px',
    borderRadius: '50%',
    flexShrink: 0,
  },
  rowBody: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  rowWord: {
    fontSize: fontSizes.sm,
    fontWeight: fontWeights.medium,
    color: colors.textPrimary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  rowDef: {
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  rowLevel: {
    fontSize: '10px',
    fontWeight: fontWeights.bold,
    color: colors.textMuted,
    flexShrink: 0,
  },
  empty: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    padding: `${spacing['2xl']} ${spacing.lg}`,
    textAlign: 'center',
  },
  emptyIcon: {
    fontSize: '24px',
    opacity: 0.4,
  },
  emptyText: {
    margin: 0,
    fontSize: fontSizes.sm,
    color: colors.textMuted,
  },
  emptyHint: {
    margin: 0,
    fontSize: fontSizes.xs,
    color: colors.textMuted,
    opacity: 0.75,
    lineHeight: 1.5,
  },
  tabs: {
    display: 'flex',
    gap: spacing.xs,
    padding: spacing.sm,
    flexShrink: 0,
    borderTop: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
  },
  tab: {
    flex: 1,
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    gap: '5px',
    padding: '7px 4px',
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    color: colors.textSecondary,
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
    transition: `all ${transitions.fast}`,
  },
  tabActive: {
    backgroundColor: colors.primary,
    borderColor: colors.primary,
    color: colors.textInverse,
    fontWeight: fontWeights.semibold,
  },
  tabCount: {
    fontSize: '10px',
    opacity: 0.85,
    fontWeight: fontWeights.bold,
  },
};
