import { clientFailed } from '../utils/client-log';

import { useEffect, useState } from 'react';
import {
  addWordDefinition,
  getVocabularyList,
  updateWordStatus,
  VocabularyListItem,
} from '../api/client';
import { Link } from 'react-router-dom';
import './lingq-vocab.css';
import { speak } from '../utils/tts';
import Badge from '../components/ui/Badge';
import Button from '../components/ui/Button';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, radius, typography, transitions } from '../styles/tokens';

const LANGUAGES = [
  { value: 'cantonese', label: '粤语', color: colors.langCantonese },
  { value: 'japanese', label: '日语', color: colors.langJapanese },
  { value: 'german', label: '德语', color: colors.langGerman },
  { value: 'italian', label: '意大利语', color: colors.langItalian },
  { value: 'korean', label: '韩语', color: colors.langKorean },
];

const FILTERS = [
  { value: 'all', label: '全部' },
  { value: 'phrases', label: '短语' },
  { value: 'review', label: '待复习' },
];

const SORTS = [
  { value: 'newest', label: '最近创建' },
  { value: 'stale', label: '滞留最久' },
  { value: 'level', label: '等级升序' },
];

const LEVEL_INFO: Record<number, { color: string; label: string; bg: string }> = {
  1: { color: '#1565c0', label: '新词', bg: '#e3f2fd' },
  2: { color: '#f57f17', label: '学习中', bg: '#fff9c4' },
  3: { color: '#558b2f', label: '接近掌握', bg: '#dcedc8' },
  4: { color: '#2e7d32', label: '已掌握', bg: '#e8f5e9' },
};

function formatDate(dateStr: string): string {
  if (!dateStr) return '—';
  const d = new Date(dateStr.replace(' ', 'T'));
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function getStaleDays(updatedAt: string): number {
  if (!updatedAt) return 0;
  const updated = new Date(updatedAt.replace(' ', 'T')).getTime();
  return Math.floor((Date.now() - updated) / 86400000);
}

export default function VocabularyPage() {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const [language, setLanguage] = useState('german');
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [filter, setFilter] = useState('all');
  const [sort, setSort] = useState('newest');
  const [search, setSearch] = useState('');
  const [searchInput, setSearchInput] = useState('');
  const [words, setWords] = useState<VocabularyListItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(25);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setPage(1);
  }, [language, filter, search, sort]);

  useEffect(() => {
    loadVocabulary();
  }, [language, filter, search, sort, page, perPage]);

  async function loadVocabulary() {
    setLoading(true);
    try {
      const data = await getVocabularyList(language, { page, perPage, filter, search, sort });
      setWords(data.words);
      setTotal(data.total);
    } catch (e) {
      clientFailed('vocabulary', 'load_vocabulary', e);
      setWords([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }

  async function handleLevelChange(word: string, newLevel: number) {
    try {
      await updateWordStatus(word, newLevel, language);
      setWords((prev) =>
        prev.map((w) => (w.text === word ? { ...w, level: newLevel } : w))
      );
    } catch (e) {
      clientFailed('vocabulary', 'update_level', e);
    }
  }

  async function handleAddWord() {
    const word = window.prompt('新词汇：');
    if (!word?.trim()) return;
    const definition = window.prompt(`「${word.trim()}」的释义：`);
    if (!definition?.trim()) return;
    try {
      await addWordDefinition(word.trim(), definition.trim(), language);
      await loadVocabulary();
    } catch (e) {
      clientFailed('vocabulary', 'add_word', e);
    }
  }

  function handleSearchSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSearch(searchInput);
  }

  const totalPages = Math.max(1, Math.ceil(total / perPage));

  return (
    <div className="mobile-page vocabulary-page" style={styles.page}>
      {/* Page Header */}
      <div className="mobile-page__header" style={styles.pageHeader}>
        <div>
          <h1 style={{ ...styles.pageTitle, color: c.textPrimary }}>词汇</h1>
        </div>
        <span style={{ ...styles.totalBadge, backgroundColor: c.bgTertiary, color: c.textMuted }}>{total.toLocaleString('en-US')} 个词语</span>
        <span className="lq-vocab-head-actions">
          <button type="button" className="lq-vocab-head-btn" aria-label="添加词汇" onClick={handleAddWord}>+</button>
          <button type="button" className="lq-vocab-head-btn" aria-label="语言与更多" aria-expanded={langMenuOpen} onClick={() => setLangMenuOpen(v => !v)}>•••</button>
        </span>
      </div>

      {/* Language selector */}
      <div className="mobile-chip-row" data-lq-lang-row="" data-open={langMenuOpen || undefined} style={styles.langSelector}>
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

      {/* Filter tabs + sort + search */}
      <div className="vocabulary-toolbar" style={styles.toolbar}>
        <span className="lq-vocab-count" aria-label={`共 ${total} 个词语`}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h10" /></svg>
          {total.toLocaleString('en-US')} 个词语
        </span>
        <div className="mobile-filter-tabs" style={{ ...styles.filterTabs, borderBottomColor: c.border }}>
          {FILTERS.map((f) => (
            <button
              key={f.value}
              onClick={() => setFilter(f.value)}
              aria-pressed={filter === f.value}
              style={{
                ...styles.filterTab,
                color: filter === f.value ? c.primary : c.textMuted,
                borderBottomColor: filter === f.value ? c.primary : 'transparent',
                fontWeight: filter === f.value ? typography.semibold : typography.medium,
              }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="vocabulary-sort" style={styles.sortWrapper}>
          <span style={{ ...styles.sortLabel, color: c.textMuted }}>排序</span>
          <select
            value={sort}
            onChange={(e) => setSort(e.target.value)}
            style={{ ...styles.sortSelect, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textSecondary }}
          >
            {SORTS.map((s) => (
              <option key={s.value} value={s.value}>{s.label}</option>
            ))}
          </select>
        </div>
        <form className="mobile-search-form" onSubmit={handleSearchSubmit} style={styles.searchForm}>
          <input
            type="text"
            placeholder="搜索词汇"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            className="mobile-search-input"
            style={{ ...styles.searchInput, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textPrimary }}
          />
          <Button className="mobile-search-submit" type="submit" variant="secondary" size="sm">搜索</Button>
        </form>
      </div>

      {/* Word List */}
      {loading ? (
        <div style={styles.loadingState}>
          <p style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</p>
        </div>
      ) : words.length === 0 ? (
        <div style={styles.emptyState}>
          <p style={{ ...styles.emptyText, color: c.textMuted }}>{search || filter !== 'all' ? '没有匹配的词' : '还没有保存的词'}</p>
        </div>
      ) : (
        <div className="vocabulary-list" style={styles.wordList}>
          {words.map((word) => {
            const levelInfo = LEVEL_INFO[word.level] || LEVEL_INFO[1];
            const staleDays = getStaleDays(word.updatedAt || word.createdAt);
            return (
              <div className="vocabulary-card" key={word.text} style={{ ...styles.wordRow, backgroundColor: c.bgPrimary, borderColor: c.border }}>
                {/* Level indicator bar */}
                <div
                  style={{
                    ...styles.levelBar,
                    backgroundColor: levelInfo.bg,
                  }}
                >
                  <span style={{ color: levelInfo.color, fontSize: '10px', fontWeight: '700' }}>
                    {word.level}
                  </span>
                </div>

                {/* Word info */}
                <div className="vocabulary-card__info" style={styles.wordInfo}>
                  <div className="vocabulary-card__title" style={styles.wordMain}>
                    <span style={{ ...styles.wordText, color: c.textPrimary }}>{word.text}</span>
                    <button
                      className="vocab-speak"
                      onClick={() => speak(word.text, language)}
                      style={styles.speakBtn}
                      title="朗读"
                      aria-label={`朗读 ${word.text}`}
                    >🔊</button>
                    {word.reading && (
                      <span style={{ ...styles.wordReading, color: c.textMuted }}>{word.reading}</span>
                    )}
                    {word.partOfSpeech && (
                      <Badge variant="primary" size="sm">{word.partOfSpeech}</Badge>
                    )}
                  </div>
                  <div className="vocabulary-card__definition" style={{ ...styles.wordDef, color: c.textSecondary }}>
                    {word.definitions.length > 0
                      ? word.definitions.join('; ')
                      : <span style={{ color: c.textMuted }}>—</span>}
                  </div>
                  {word.context && (
                    <div className="vocabulary-card__context" style={{ ...styles.wordContext, color: c.textMuted }}>「{word.context}」</div>
                  )}
                  {/* Metadata row: creation date + stale days */}
                  {filter === 'all' && search && word.level === 1 && (
                    <small>曾复习的词。选择 2（学习中）可重新加入复习。</small>
                  )}
                  <div className="vocabulary-card__meta" style={styles.wordMeta}>
                    <span style={{ ...styles.metaDate, color: c.textMuted }}>
                      📅 {formatDate(word.createdAt)}
                    </span>
                    {word.level < 4 && word.updatedAt && (
                      <span style={{
                        ...styles.metaStale,
                        color: staleDays > 14 ? '#d32f2f' : staleDays > 7 ? '#f57c00' : staleDays > 3 ? '#f9a825' : '#388e3c',
                      }}>
                        ⏱️ {staleDays > 3
                          ? `${staleDays}天${staleDays > 14 ? ' ⚠️' : ''}`
                          : '刚更新'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Level controls */}
                <div className="vocabulary-levels" style={styles.levelControls} aria-label={`${word.text} 词汇等级`}>
                  {[1, 2, 3, 4].map((lvl) => (
                    <button
                      key={lvl}
                      onClick={() => handleLevelChange(word.text, lvl)}
                      aria-pressed={word.level === lvl}
                      aria-label={`Level ${lvl} ${LEVEL_INFO[lvl]?.label || ''}`}
                      style={{
                        ...styles.levelBtn,
                        backgroundColor: word.level === lvl ? levelInfo.color : c.bgTertiary,
                        color: word.level === lvl ? '#fff' : c.textMuted,
                        fontWeight: word.level === lvl ? '700' : '400',
                      }}
                      title={LEVEL_INFO[lvl]?.label}
                    >
                      {lvl}
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Pagination */}
      {!loading && total > 0 && (
        <div className="mobile-pagination" style={{ ...styles.pagination, borderTopColor: c.border }}>
          <div className="mobile-pagination__size" style={styles.paginationLeft}>
            <span style={{ ...styles.paginationLabel, color: c.textMuted }}>每页</span>
            <select
              value={perPage}
              onChange={(e) => setPerPage(Number(e.target.value))}
              style={{ ...styles.perPageSelect, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textSecondary }}
            >
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>
          <div className="mobile-pagination__controls" style={styles.paginationCenter}>
            <button
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              disabled={page <= 1}
              aria-label="上一页"
              style={{ ...styles.pageBtn, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textSecondary }}
            >
              ‹
            </button>
            <span style={{ ...styles.pageInfo, color: c.textSecondary }}>{page} / {totalPages}</span>
            <button
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              disabled={page >= totalPages}
              aria-label="下一页"
              style={{ ...styles.pageBtn, borderColor: c.border, backgroundColor: c.bgPrimary, color: c.textSecondary }}
            >
              ›
            </button>
          </div>
          <div className="lq-vocab-actions">
            <Link className="lq-vocab-review" to={`/review/${language}`}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="3.5" width="16" height="17" rx="2.5" /><path d="M8.5 8.5h7M8.5 12h5" /></svg>
              复习
            </Link>
            <button type="button" className="lq-vocab-plus" aria-label="添加词汇" onClick={handleAddWord}>+</button>
          </div>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    padding: `${spacing['2xl']} ${spacing['3xl']}`,
    maxWidth: '960px',
  },
  pageHeader: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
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
  totalBadge: {
    fontSize: typography.sm,
    color: colors.textMuted,
    padding: `${spacing.xs} ${spacing.md}`,
    backgroundColor: colors.bgTertiary,
    borderRadius: radius.md,
  },
  langSelector: {
    display: 'flex',
    gap: spacing.sm,
    marginBottom: spacing.xl,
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
  toolbar: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
    gap: spacing.lg,
  },
  filterTabs: {
    display: 'flex',
    gap: '0',
    borderBottom: `2px solid ${colors.border}`,
  },
  filterTab: {
    padding: `${spacing.sm} ${spacing.lg}`,
    border: 'none',
    borderBottom: '2px solid transparent',
    background: 'none',
    cursor: 'pointer',
    fontSize: typography.sm,
    color: colors.textMuted,
    marginBottom: '-2px',
    fontWeight: typography.medium,
    transition: `all ${transitions.fast}`,
  },
  filterTabActive: {
    borderBottomColor: colors.primary,
    color: colors.primary,
    fontWeight: typography.semibold,
  },
  searchForm: {
    display: 'flex',
    gap: spacing.sm,
  },
  searchInput: {
    padding: `${spacing.sm} ${spacing.md}`,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.md,
    fontSize: typography.sm,
    width: '180px',
    outline: 'none',
    transition: `border-color ${transitions.fast}`,
  },
  // Word list
  wordList: {
    display: 'flex',
    flexDirection: 'column',
    gap: spacing.sm,
  },
  wordRow: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.lg,
    padding: `${spacing.md} ${spacing.lg}`,
    borderRadius: radius.md,
    border: `1px solid ${colors.border}`,
    backgroundColor: colors.bgPrimary,
    transition: `all ${transitions.fast}`,
  },
  levelBar: {
    width: '24px',
    height: '24px',
    borderRadius: radius.sm,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  wordInfo: {
    flex: 1,
    minWidth: 0,
    display: 'flex',
    flexDirection: 'column',
    gap: '2px',
  },
  wordMain: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  wordText: {
    fontWeight: typography.semibold,
    fontSize: typography.md,
    color: colors.textPrimary,
  },
  speakBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontSize: '13px',
    padding: '0',
    lineHeight: 1,
  },
  wordReading: {
    fontSize: typography.xs,
    color: colors.textMuted,
  },
  wordDef: {
    fontSize: typography.sm,
    color: colors.textSecondary,
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  wordContext: {
    fontSize: typography.xs,
    color: colors.textMuted,
    fontStyle: 'italic',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
  },
  levelControls: {
    display: 'flex',
    gap: '4px',
    flexShrink: 0,
  },
  levelBtn: {
    width: '24px',
    height: '24px',
    borderRadius: '50%',
    border: 'none',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontSize: '11px',
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  // Loading / empty
  loadingState: {
    padding: spacing['3xl'],
    textAlign: 'center',
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: typography.base,
  },
  emptyState: {
    padding: spacing['3xl'],
    textAlign: 'center',
  },
  emptyText: {
    color: colors.textMuted,
    fontSize: typography.base,
  },
  // Pagination
  pagination: {
    display: 'flex',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.xl,
    paddingTop: spacing.lg,
    borderTop: `1px solid ${colors.border}`,
  },
  paginationLeft: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.sm,
  },
  paginationLabel: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  perPageSelect: {
    padding: `${spacing.xs} ${spacing.sm}`,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    fontSize: typography.sm,
  },
  paginationCenter: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
  },
  pageBtn: {
    width: '28px',
    height: '28px',
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    background: colors.bgPrimary,
    cursor: 'pointer',
    fontSize: '16px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: colors.textSecondary,
  },
  pageInfo: {
    fontSize: typography.sm,
    color: colors.textSecondary,
  },
  // Sort
  sortWrapper: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.xs,
  },
  sortLabel: {
    fontSize: typography.sm,
    color: colors.textMuted,
  },
  sortSelect: {
    padding: `${spacing.xs} ${spacing.sm}`,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.sm,
    fontSize: typography.sm,
    outline: 'none',
    cursor: 'pointer',
  },
  // Word metadata
  wordMeta: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.md,
    marginTop: '2px',
  },
  metaDate: {
    fontSize: typography.xs,
    color: colors.textMuted,
  },
  metaStale: {
    fontSize: typography.xs,
    fontWeight: typography.semibold,
  },
};
