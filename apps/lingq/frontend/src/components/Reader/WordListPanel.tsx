import { useMemo, useState } from 'react';
import { colors, darkColors, spacing, radius, fontSizes, fontWeights, transitions } from '../../styles/tokens';
import { useDarkMode } from '../../hooks/useDarkMode';
import { wordKey } from '../../utils/word-key';

export type WordListTab = 'saved' | 'new' | 'all' | 'blockers';

export interface WordListEntry {
  text: string;
  level: number;
  definitions: string[];
  baseForm?: string;
  partOfSpeech?: string;
  count?: number;
}

export interface KeyBlockerInfo {
  understands: number;
  impact: number;
  seriesCount?: number;
  partsAppeared?: number;
}

export interface BlockerSnapshotMeta {
  status: 'ready' | 'heuristic_fallback';
  source: string;
  recomputing: boolean;
  computedAt: string | null;
  seriesTotalParts: number;
}

interface WordListPanelProps {
  entries: WordListEntry[];
  selectedWord: string | null;
  onSelectWord: (word: string) => void;
  keyBlockerWords?: Map<string, KeyBlockerInfo>;
  blockerMeta?: BlockerSnapshotMeta | null;
  onRefreshBlockers?: () => void;
  onClose?: () => void;
}

const TABS: { key: WordListTab; label: string }[] = [
  { key: 'blockers', label: '🎯 卡点' },
  { key: 'saved', label: 'LingQs' },
  { key: 'new', label: '新词' },
  { key: 'all', label: '全部' },
];

function getProbBadgeStyle(pct: number, dark: boolean): React.CSSProperties {
  if (pct >= 75) {
    return {
      backgroundColor: dark ? 'rgba(76, 175, 80, 0.22)' : '#e8f5e9',
      color: dark ? '#81c784' : '#2e7d32',
    };
  }
  if (pct >= 45) {
    return {
      backgroundColor: dark ? 'rgba(245, 158, 11, 0.22)' : '#fff8e1',
      color: dark ? '#fbbf24' : '#b45309',
    };
  }
  return {
    backgroundColor: dark ? 'rgba(108, 176, 255, 0.2)' : '#e8f4fd',
    color: dark ? '#8fc0ff' : '#1976d2',
  };
}

export default function WordListPanel({
  entries,
  selectedWord,
  onSelectWord,
  keyBlockerWords,
  blockerMeta,
  onRefreshBlockers,
  onClose,
}: WordListPanelProps) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const LEVEL_DOT: Record<number, string> = {
    1: c.levelNew,
    2: '#EBC300',
    3: '#7FD07F',
    4: c.success,
    5: c.textMuted,
  };
  const [tab, setTab] = useState<WordListTab>('blockers');
  const [query, setQuery] = useState('');

  const newEntries = useMemo(() => entries.filter((e) => e.level === 1), [entries]);

  const blockerEntries = useMemo(() => {
    if (!keyBlockerWords || keyBlockerWords.size === 0) return [];
    return entries
      .filter((e) => e.level < 4 && keyBlockerWords.has(wordKey(e.text)))
      .sort((a, b) => {
        const ba = keyBlockerWords.get(wordKey(a.text))!;
        const bb = keyBlockerWords.get(wordKey(b.text))!;
        const scoreA = (1 - ba.understands) * ba.impact;
        const scoreB = (1 - bb.understands) * bb.impact;
        return scoreB - scoreA;
      });
  }, [entries, keyBlockerWords]);

  const counts = useMemo(() => ({
    blockers: blockerEntries.length,
    saved: entries.filter((e) => e.level >= 2 && e.level <= 3).length,
    new: newEntries.length,
    all: entries.length,
  }), [entries, newEntries.length, blockerEntries.length]);

  const visible = useMemo(() => {
    let list = entries;
    if (tab === 'blockers') list = blockerEntries;
    else if (tab === 'saved') list = list.filter((e) => e.level >= 2 && e.level <= 3);
    else if (tab === 'new') list = newEntries;

    const q = query.trim().toLowerCase();
    if (q) list = list.filter((e) => e.text.toLowerCase().includes(q));
    return list;
  }, [entries, blockerEntries, newEntries, tab, query]);

  const seriesTotalParts = blockerMeta?.seriesTotalParts ?? 1;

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

      {/* Snapshot status + quiet manual refresh */}
      {onRefreshBlockers && (
        <div style={{ ...styles.snapshotBar, borderBottomColor: c.border }}>
          <span style={{ ...styles.snapshotMeta, color: c.textMuted }}>
            {blockerMeta?.recomputing
              ? '正在后台更新卡点…'
              : blockerMeta?.status === 'ready'
                ? `🎯 重点卡点 ${blockerEntries.length} 词`
                : `🎯 重点卡点 ${blockerEntries.length} 词（本地估算）`}
          </span>
          <button
            type="button"
            onClick={onRefreshBlockers}
            disabled={Boolean(blockerMeta?.recomputing)}
            style={{
              ...styles.refreshBtn,
              borderColor: c.border,
              color: blockerMeta?.recomputing ? c.textMuted : c.textSecondary,
              backgroundColor: c.bgPrimary,
              opacity: blockerMeta?.recomputing ? 0.6 : 1,
            }}
          >
            {blockerMeta?.recomputing ? '更新中…' : '刷新卡点'}
          </button>
        </div>
      )}

      {/* Word list */}
      <div className="reader-word-list-scroll" style={styles.list}>
        {visible.length === 0 ? (
          <div style={styles.empty}>
            <span style={styles.emptyIcon} aria-hidden="true">📖</span>
            <p style={{ ...styles.emptyText, color: c.textMuted }}>
              {query.trim()
                ? '没有匹配的单词'
                : tab === 'blockers'
                  ? blockerMeta?.recomputing
                    ? '正在评估本课卡点词…'
                    : '本课暂无阻塞全文理解的重点卡点'
                  : tab === 'saved'
                    ? '还没有保存的单词'
                    : '暂无单词'}
            </p>
            {!query.trim() && tab === 'saved' && (
              <p style={{ ...styles.emptyHint, color: c.textMuted }}>点击文中单词并添加释义即可保存</p>
            )}
          </div>
        ) : (
          visible.map((entry) => {
            const isActive = entry.text === selectedWord;
            const blocker = entry.level < 4 ? keyBlockerWords?.get(wordKey(entry.text)) : undefined;

            if (tab === 'blockers' && blocker) {
              const pct = Math.round(Math.min(1, Math.max(0, blocker.understands)) * 100);
              const impactPct = Math.round(Math.min(1, Math.max(0, blocker.impact)) * 100);
              return (
                <button
                  key={entry.text}
                  className="reader-word-list-row"
                  onClick={() => onSelectWord(entry.text)}
                  style={{
                    ...styles.row,
                    backgroundColor: isActive ? c.primaryLight : c.bgPrimary,
                    borderColor: isActive ? '#f97316' : 'transparent',
                    borderLeft: '3px solid #f97316',
                  }}
                  aria-current={isActive ? 'true' : undefined}
                >
                  <span style={styles.rowBody}>
                    <span style={{ ...styles.rowWord, color: c.textPrimary }}>
                      {entry.text}
                      {entry.partOfSpeech && (
                        <span style={{ ...styles.rowPos, color: c.textMuted, marginLeft: '6px' }}>{entry.partOfSpeech}</span>
                      )}
                    </span>
                    <span style={{ ...styles.rowDef, color: dark ? '#fdba74' : '#c2410c' }}>
                      {seriesTotalParts > 1 && blocker.seriesCount !== undefined
                        ? `影响全系列 ${impactPct}% · 共 ${blocker.seriesCount} 次 (${blocker.partsAppeared ?? 1}/${seriesTotalParts} 课)`
                        : `影响全文 ${impactPct}% · 出现 ${entry.count ?? 1} 次`}
                    </span>
                  </span>
                  <span
                    style={{
                      ...styles.probPill,
                      ...getProbBadgeStyle(pct, dark),
                    }}
                  >
                    {pct}%
                  </span>
                </button>
              );
            }

            return (
              <button
                key={entry.text}
                className="reader-word-list-row"
                onClick={() => onSelectWord(entry.text)}
                style={{
                  ...styles.row,
                  backgroundColor: isActive ? c.primaryLight : c.bgPrimary,
                  borderColor: isActive ? c.primary : 'transparent',
                  ...(blocker ? { borderLeft: '3px solid #f97316' } : {}),
                }}
                aria-current={isActive ? 'true' : undefined}
              >
                <span
                  style={{ ...styles.dot, backgroundColor: blocker ? '#f97316' : (LEVEL_DOT[entry.level] || c.textMuted) }}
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

      {/* Tabs pinned to bottom */}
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
  snapshotBar: {
    padding: `0 ${spacing.md} ${spacing.sm}`,
    marginBottom: spacing.xs,
    borderBottom: `1px solid ${colors.border}`,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    flexShrink: 0,
  },
  snapshotMeta: {
    fontSize: fontSizes.xs,
    fontWeight: fontWeights.medium,
  },
  refreshBtn: {
    padding: '3px 8px',
    borderRadius: radius.sm,
    border: `1px solid ${colors.border}`,
    fontSize: '11px',
    fontWeight: fontWeights.medium,
    cursor: 'pointer',
    whiteSpace: 'nowrap',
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
    boxSizing: 'border-box',
  },
  rowPos: {
    fontSize: '11px',
    whiteSpace: 'nowrap',
    flexShrink: 0,
  },
  probPill: {
    fontSize: '11px',
    fontWeight: fontWeights.bold,
    padding: '1px 6px',
    borderRadius: '999px',
    fontVariantNumeric: 'tabular-nums',
    flexShrink: 0,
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
  tabCount: {
    fontSize: '10px',
    opacity: 0.85,
    fontWeight: fontWeights.bold,
  },
};
