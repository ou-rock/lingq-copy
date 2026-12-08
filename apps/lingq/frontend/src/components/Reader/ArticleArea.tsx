import { useState, useEffect, useMemo, useRef, Fragment } from 'react';
import { speak, speakReadAlong } from '../../utils/tts';
import { isNonWordToken } from '../../utils/token-classify';
import { translateSentence } from '../../api/client';
import {
  TypographySettings,
  loadTypography,
  saveTypography,
  resolveFontStack,
} from './TypographyPanel';
import AppearancePanel from './AppearancePanel';
import {
  ReaderAppearance,
  loadAppearance,
  saveAppearance,
  activeHighlightStyle,
  THEME_PAPERS,
  getPalette,
} from '../../styles/reader-theme';
import type { ReadingAidMetadata } from '../../api/client';
import TokenWithAids from './TokenWithAids';
import { consolidatingBadgeText, reunionBadgeText, shouldMarkSeed, type LessonSeedItem } from './SeedCompanions';
import { useMinimalist } from '../../hooks/useMinimalist';
import { useDarkMode } from '../../hooks/useDarkMode';
import { StudyMetaClock } from '../shared/StudyMetaBar';

export interface TokenData {
  text: string;
  position: number;
  sentenceIndex: number;
  reading?: string;
  partOfSpeech?: string;
  baseForm?: string;
}

/** Lesson reading forms. `zen` remains the existing immersive view. */
export type ReadingForm = 'page' | 'sentence' | 'split' | 'listen' | 'zen';

/** Desktop opens on 精读分栏; narrower windows and tests without matchMedia stay on 通栏. */
export function defaultReadingForm(): ReadingForm {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    try {
      if (window.matchMedia('(min-width: 768px)').matches) return 'split';
    } catch {
      /* matchMedia can throw in locked-down embeds */
    }
  }
  return 'page';
}

export function readingFormClass(form: ReadingForm): string {
  if (form === 'page') return 'is-reading-prose';
  if (form === 'sentence') return 'is-reading-focus';
  if (form === 'split') return 'is-reading-split';
  if (form === 'listen') return 'is-reading-listen';
  return 'is-reading-zen';
}

interface ArticleAreaProps {
  title?: string;
  tokens: TokenData[];
  wordLevels: Map<string, number>;
  onWordClick: (word: string, token: TokenData) => void;
  selectedPosition?: number;
  selectedWord: string | null;
  onMarkPageKnown?: (words: string[]) => Promise<number>;
  onPhraseSelect?: (tokens: TokenData[]) => void;
  phrasePositions?: Map<number, string>; // position → phrase text
  language?: string;
  onZenModeChange?: (isZen: boolean) => void;
  onDeselect?: () => void;
  readingAidsMeta?: ReadingAidMetadata[];
  // AI phrase scanning
  onScanPhrases?: () => void;
  scanning?: boolean;
  suggestedPhrases?: { text: string; meaning: string; startToken: number; endToken: number }[];
  onAcceptSuggestion?: (suggestion: { text: string; meaning: string; startToken: number; endToken: number }) => void;
  onDismissSuggestion?: (text: string) => void;
  suggestedNouns?: { text: string; type: string; tokenIndex: number }[];
  onIgnoreAllNouns?: () => void;
  onIgnoreNoun?: (text: string) => void;
  /** Words whose low understanding significantly impairs whole-article comprehension. */
  keyBlockerWords?: Map<string, { understands: number; impact: number }>;
  /** 本篇 ripe 词友（SEED-REQ-16）：驱动「老熟人」纸面标记与悬停 tooltip。 */
  seedCompanions?: Map<string, LessonSeedItem>;
  /** 已在本会话收服的词友（每词一生一次）。 */
  capturedSeeds?: Set<string>;
  /** 悬停 ripe 词友时进入 600ms 静默确认（啊哈即时判定）。 */
  onSeedHoverStart?: (key: string) => void;
  onSeedHoverEnd?: (key: string) => void;
  /** 灰度开关：关闭时不渲染种子标记、不触发秒懂。 */
  ahaEnabled?: boolean;
  /** Controlled reading form. Omit to keep the choice inside ArticleArea. */
  readingForm?: ReadingForm;
  onReadingFormChange?: (form: ReadingForm) => void;
}

// Height of a highlight swatch in "block" style, as a multiple of the font size.
// Deliberately independent of the reader's 行距 setting: line spacing controls the
// gap between lines, while the swatch keeps one comfortable, stable height.
const HIGHLIGHT_BLOCK_LINE_HEIGHT = 1.5;

// Prose forms (通栏 / 分栏 / 听读, and 极简) flow sentences into paragraphs.
// A page holds a reading's worth of text instead of one sentence per row.
const SENTENCES_PER_PAGE_PROSE = 24;
/** Sentences grouped into one paragraph block in 极简模式. */
const SENTENCES_PER_PARAGRAPH = 4;
/** Reading canvas: ~34em is the classic comfortable measure for prose. */
const MINIMAL_MEASURE = '34em';
/** Type scale bump so the text carries the page. */
const MINIMAL_FONT_SCALE = 1.28;
const MINIMAL_LINE_HEIGHT = 2.05;

function MarkPageWordsButton({ words, onMark }: {
  words: string[];
  onMark?: (words: string[]) => Promise<number>;
}) {
  const inFlight = useRef(false);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState(0);
  const [saved, setSaved] = useState(false);

  async function markWords() {
    if (!onMark || inFlight.current || !words.length) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(0);
    try {
      const remaining = await onMark(words);
      setFailed(remaining);
      setSaved(remaining === 0);
    } catch {
      setFailed(words.length);
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  }

  if (!onMark) return null;
  return (
    <span className="reader-mark-words">
      {words.length > 0 && <button type="button" onClick={markWords} disabled={saving}>
        {saving ? '正在保存…' : `将本页 ${words.length} 个新词标为已知`}
      </button>}
      {failed > 0 && <span role="alert">{failed} 个词未获确认，请重试。</span>}
      {saved && words.length === 0 && <span role="status">本页新词已标为已知</span>}
    </span>
  );
}

function SentenceActions({ language, text, requests, onSpeak, chrome }: {
  language?: string;
  text: string;
  requests: Map<string, Promise<{ translation: string }>>;
  onSpeak: () => void;
  chrome: { border: string; btnBg: string; text: string; textMuted: string };
}) {
  const [translation, setTranslation] = useState('');
  const [loading, setLoading] = useState(false);
  const buttonStyle = { ...styles.sentenceSpeakBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text };

  async function translate() {
    if (!language || !text.trim()) return;
    const key = JSON.stringify([language, text]);
    let request = requests.get(key);
    if (!request) {
      request = translateSentence(text, language).catch(error => {
        requests.delete(key);
        throw error;
      });
      requests.set(key, request);
    }
    setLoading(true);
    try {
      setTranslation((await request).translation);
    } catch {
      setTranslation('(翻译失败)');
    } finally {
      setLoading(false);
    }
  }

  return <>
    <div className="reader-sentence-actions reader-focus-fold" style={styles.sentenceActions}>
      <button type="button" onClick={onSpeak} style={buttonStyle}>🔊 朗读</button>
      <button type="button" onClick={translate} disabled={loading} aria-expanded={Boolean(translation)} style={buttonStyle}>{loading ? '翻译中...' : '翻译'}</button>
    </div>
    {translation && <div className="reader-focus-translation" style={{ ...styles.sentenceTranslation, color: chrome.textMuted }}>{translation}</div>}
  </>;
}

export default function ArticleArea({
  title,
  tokens,
  wordLevels,
  onWordClick,
  selectedWord,
  selectedPosition,
  onMarkPageKnown,
  onPhraseSelect,
  phrasePositions,
  language,
  onZenModeChange,
  onDeselect,
  readingAidsMeta,
  onScanPhrases,
  scanning,
  suggestedPhrases,
  onAcceptSuggestion,
  onDismissSuggestion,
  suggestedNouns,
  onIgnoreAllNouns,
  onIgnoreNoun,
  keyBlockerWords,
  seedCompanions,
  capturedSeeds,
  onSeedHoverStart,
  onSeedHoverEnd,
  ahaEnabled = true,
  readingForm,
  onReadingFormChange,
}: ArticleAreaProps) {
  const [currentPage, setCurrentPage] = useState(0);
  const [fadeClass, setFadeClass] = useState<'in' | 'out' | ''>('in');
  const turnTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const minimalist = useMinimalist();
  const dark = useDarkMode();
  // Toolbar/chrome surface colors — independent of the reader paper theme,
  // since the toolbar sits outside the paper area and should match the app shell.
  const chrome = dark
    ? { bg: '#2a2232', border: '#5d4e61', text: '#fff2e9', textMuted: '#bcabbd', btnBg: '#393040' }
    : { bg: '#fffaf4', border: '#cbbdb5', text: '#281c33', textMuted: '#685c6d', btnBg: '#fff' };

  // 通栏 / 一句焦点 / 精读分栏 / 听读条, plus 沉浸.
  // 极简模式 keeps only 通栏 and 沉浸 — see the effect below.
  const [uncontrolledForm, setUncontrolledForm] = useState<ReadingForm>(defaultReadingForm);
  const viewMode = readingForm ?? uncontrolledForm;
  const setViewMode = (next: ReadingForm) => {
    setUncontrolledForm(next);
    onReadingFormChange?.(next);
  };
  const [currentSentence, setCurrentSentence] = useState(0);
  // While the learner picks a sentence, lesson-audio time no longer moves the strip.
  const listenLockRef = useRef(false);
  const [lessonAudioPlaying, setLessonAudioPlaying] = useState(false);
  const proseMode = viewMode === 'page' || viewMode === 'split' || viewMode === 'listen';
  const highlightSentence = viewMode === 'split' || viewMode === 'listen';

  // Extra forms would strand a 极简 reader on a control the toolbar no longer shows.
  useEffect(() => {
    if (minimalist && viewMode !== 'page' && viewMode !== 'zen') setViewMode('page');
  }, [minimalist, viewMode]);

  // Notify parent of zen mode changes
  useEffect(() => {
    onZenModeChange?.(viewMode === 'zen');
  }, [viewMode]);

  // Zen mode settings
  const [zenFontSize, setZenFontSize] = useState(20);
  const [zenFontFamily, setZenFontFamily] = useState('serif');

  // Appearance: paper theme + per-family highlight style (persisted)
  const [appearance, setAppearance] = useState<ReaderAppearance>(loadAppearance);
  const [typography, setTypography] = useState<TypographySettings>(loadTypography);
  const [showAppearance, setShowAppearance] = useState(false);

  useEffect(() => { saveAppearance(appearance); }, [appearance]);
  useEffect(() => { saveTypography(typography); }, [typography]);

  const paper = THEME_PAPERS[appearance.theme];
  const palette = getPalette(appearance.theme, minimalist);
  const highlightStyle = activeHighlightStyle(appearance, minimalist);
  const fontStack = resolveFontStack(typography.fontFamily);

  // Multi-select state
  const [selectionStart, setSelectionStart] = useState<number | null>(null);
  const [selectionEnd, setSelectionEnd] = useState<number | null>(null);
  // Touch devices cannot rely on Shift or precise drag gestures. Mobile exposes
  // an explicit two-tap phrase mode: choose the first word, then the last word.
  const [mobilePhraseMode, setMobilePhraseMode] = useState(false);

  // Drag-to-select state. `dragAnchor` is the token where the drag began;
  // `isDragging` only becomes true once the pointer actually moves onto another
  // token, so a plain click still behaves as a single-word selection.
  const dragAnchorRef = useRef<number | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  // When a drag covers a whole sentence we offer to open sentence mode
  const [sentencePrompt, setSentencePrompt] = useState<{ sentenceIndex: number } | null>(null);

  // Read-along state
  const [readAlongIndex, setReadAlongIndex] = useState<number | null>(null);
  const [isReadingAlong, setIsReadingAlong] = useState(false);
  const [stopReadAlong, setStopReadAlong] = useState<(() => void) | null>(null);

  // The active lesson owns the requests; an individual sentence owns its displayed result.
  const translations = useRef(new Map<string, Promise<{ translation: string }>>());

  // Group tokens by sentence
  const sentenceGroups = useMemo(() => {
    const groups = new Map<number, TokenData[]>();
    for (const t of tokens) {
      const arr = groups.get(t.sentenceIndex) || [];
      arr.push(t);
      groups.set(t.sentenceIndex, arr);
    }
    return Array.from(groups.entries())
      .sort((a, b) => a[0] - b[0])
      .map(([, arr]) => arr);
  }, [tokens]);
  const totalSentences = sentenceGroups.length;

  const sentencesPerPage = SENTENCES_PER_PAGE_PROSE;

  // Sentence-based pagination (no mid-sentence breaks)
  const pages = useMemo(() => {
    const result: TokenData[][] = [];
    for (let i = 0; i < sentenceGroups.length; i += sentencesPerPage) {
      const pageSentences = sentenceGroups.slice(i, i + sentencesPerPage);
      result.push(pageSentences.flat());
    }
    return result.length > 0 ? result : [[]];
  }, [sentenceGroups, sentencesPerPage]);

  const totalPages = pages.length;
  const visibleTokens = pages[currentPage] || [];
  const tokenIndexByPosition = useMemo(() => {
    const map = new Map<number, number>();
    tokens.forEach((token, index) => map.set(token.position, index));
    return map;
  }, [tokens]);
  const visibleIndexByPosition = useMemo(() => {
    const map = new Map<number, number>();
    visibleTokens.forEach((token, index) => map.set(token.position, index));
    return map;
  }, [visibleTokens]);

  // Toggling the mode changes how many sentences fit, so the current page index
  // can fall outside the new range. Clamp it instead of rendering a blank page.
  useEffect(() => {
    setCurrentPage(page => Math.max(0, Math.min(page, totalPages - 1)));
    setFadeClass('in');
    return () => {
      if (turnTimer.current !== null) clearTimeout(turnTimer.current);
      turnTimer.current = null;
    };
  }, [totalPages, viewMode]);

  // Sentences on the current page. They render inside paragraphs, not as rows.
  const visiblePageSentences = useMemo(() => {
    const start = currentPage * sentencesPerPage;
    return sentenceGroups
      .slice(start, start + sentencesPerPage)
      .map((sentTokens, i) => ({
        groupIndex: start + i,
        sentenceIndex: sentTokens[0]?.sentenceIndex ?? start + i,
        tokens: sentTokens,
      }));
  }, [sentenceGroups, currentPage, sentencesPerPage]);

  const joinSep = ['german', 'italian', 'korean'].includes(language || '') ? ' ' : '';

  /**
   * Group the page's sentences into paragraphs.
   *
   * One sentence per row reads like a subtitle list — especially for SRT
   * imports, where every line is a caption. Sentences run together into
   * flowing paragraphs instead.
   *
   * Tokens only carry `sentenceIndex`; the original blank-line structure isn't
   * preserved through tokenization, so real paragraph boundaries can't be
   * recovered from them. Sentences are therefore chunked at a fixed count,
   * which yields even, readable blocks without pretending to know the author's
   * paragraphing.
   */
  const visibleParagraphs = useMemo(() => {
    const paras: { key: number; sentences: { groupIndex: number; sentenceIndex: number; tokens: TokenData[] }[] }[] = [];
    for (let i = 0; i < visiblePageSentences.length; i += SENTENCES_PER_PARAGRAPH) {
      paras.push({
        key: i,
        sentences: visiblePageSentences.slice(i, i + SENTENCES_PER_PARAGRAPH),
      });
    }
    return paras;
  }, [visiblePageSentences]);

  // True when any active aid draws an annotation above/below the text, which
  // requires extra line-height on the containing block.
  const hasAnnotationAid = useMemo(() => {
    if (!readingAidsMeta) return false;
    return readingAidsMeta.some((m) => {
      const aids = m.aids ?? {};
      return !!(aids.furigana || aids.jyutping || aids.romanization);
    });
  }, [readingAidsMeta]);

  // Build a position-to-aidMeta lookup map for zen mode (task 6.4)
  const aidMetaMap = useMemo(() => {
    const map = new Map<number, ReadingAidMetadata>();
    if (readingAidsMeta && readingAidsMeta.length > 0) {
      for (const meta of readingAidsMeta) {
        // A slim API response omits `aids` entirely; normalize so consumers can
        // always read it safely.
        map.set(meta.position, meta.aids ? meta : { ...meta, aids: {} });
      }
    }
    return map;
  }, [readingAidsMeta]);

  // Keyboard navigation
  useEffect(() => {
    function handleKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (viewMode === 'page' || viewMode === 'zen') {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          handleNextPage();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          handlePrevPage();
        }
      } else if (viewMode === 'sentence' || viewMode === 'split' || viewMode === 'listen') {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
          e.preventDefault();
          handleNextSentence();
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
          e.preventDefault();
          handlePrevSentence();
        }
      }
    }
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [viewMode, currentPage, totalPages, currentSentence, totalSentences]);

  // 听读条 follows the lesson <audio> when the learner has not pinned a sentence.
  // Without cue data, progress is mapped across the sentence list. Seeking or
  // pressing play releases a manual pin.
  useEffect(() => {
    if (viewMode !== 'listen') {
      setLessonAudioPlaying(false);
      return;
    }
    const audio = document.querySelector<HTMLAudioElement>('.reader-page audio');
    if (!audio || totalSentences <= 0) return;
    const apply = () => {
      setLessonAudioPlaying(!audio.paused);
      if (listenLockRef.current) return;
      const duration = audio.duration;
      if (!duration || !Number.isFinite(duration)) return;
      const ratio = Math.min(1, Math.max(0, audio.currentTime / duration));
      const index = Math.min(totalSentences - 1, Math.floor(ratio * totalSentences));
      setCurrentSentence(index);
      setCurrentPage(Math.floor(index / sentencesPerPage));
    };
    const unlock = () => {
      listenLockRef.current = false;
      apply();
    };
    audio.addEventListener('play', unlock);
    audio.addEventListener('pause', apply);
    audio.addEventListener('ended', apply);
    audio.addEventListener('seeked', unlock);
    audio.addEventListener('timeupdate', apply);
    apply();
    return () => {
      audio.removeEventListener('play', unlock);
      audio.removeEventListener('pause', apply);
      audio.removeEventListener('ended', apply);
      audio.removeEventListener('seeked', unlock);
      audio.removeEventListener('timeupdate', apply);
    };
  }, [viewMode, totalSentences, sentencesPerPage]);

  // Page progress
  const pageBlueWords = [...new Set(visibleTokens
    .filter(token => !isNonWordToken(token.text) && getWordLevel(token.text) === 1)
    .map(token => token.text.trim()))];

  function getWordLevel(word: string): number {
    return wordLevels.get(word.trim()) ?? 1;
  }

  function animatePageTurn(callback: () => void) {
    if (turnTimer.current !== null) clearTimeout(turnTimer.current);
    setFadeClass('out');
    turnTimer.current = setTimeout(() => {
      turnTimer.current = null;
      callback();
      setFadeClass('in');
    }, 150);
  }

  function turnToPage(index: number) {
    const destination = Math.max(0, Math.min(index, totalPages - 1));
    if (destination === currentPage && turnTimer.current === null) return;
    clearSelection();
    animatePageTurn(() => {
      setCurrentPage(destination);
      if (viewMode === 'split' || viewMode === 'listen') {
        const first = destination * sentencesPerPage;
        if (totalSentences > 0) setCurrentSentence(Math.min(first, totalSentences - 1));
      }
    });
  }

  function handleNextPage() {
    turnToPage(currentPage + 1);
  }

  function handlePrevPage() {
    turnToPage(currentPage - 1);
  }

  function handleSliderChange(e: React.ChangeEvent<HTMLInputElement>) {
    turnToPage(Number(e.target.value) - 1);
  }

  function clearSelection() {
    setSelectionStart(null);
    setSelectionEnd(null);
    setSentencePrompt(null);
    setMobilePhraseMode(false);
  }

  function toggleMobilePhraseMode() {
    if (mobilePhraseMode) {
      clearSelection();
      return;
    }
    clearSelection();
    setMobilePhraseMode(true);
  }

  // Escape dismisses the sentence prompt
  useEffect(() => {
    if (!sentencePrompt) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') clearSelection();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [sentencePrompt]);

  function isTokenInSelection(globalIndex: number): boolean {
    if (selectionStart === null) return false;
    if (selectionEnd === null) return mobilePhraseMode && globalIndex === selectionStart;
    const start = Math.min(selectionStart, selectionEnd);
    const end = Math.max(selectionStart, selectionEnd);
    return globalIndex >= start && globalIndex <= end;
  }

  function handleCreatePhrase() {
    if (selectionStart === null || selectionEnd === null) return;
    const start = Math.min(selectionStart, selectionEnd);
    const end = Math.max(selectionStart, selectionEnd);
    const selectedTokens = tokens.slice(start, end + 1);
    if (onPhraseSelect) onPhraseSelect(selectedTokens);
  }

  const hasMultiSelect = selectionStart !== null && selectionEnd !== null && selectionStart !== selectionEnd;

  // ─── Drag-to-select ───
  // Selecting by dragging across tokens. A press that never moves onto another
  // token falls through to the normal click handler (single word selection).
  function handleTokenMouseDown(globalIndex: number, e: React.MouseEvent) {
    if (viewMode === 'zen' || e.button !== 0) return;
    dragAnchorRef.current = globalIndex;
    setIsDragging(false);
  }

  function handleTokenMouseEnter(globalIndex: number) {
    const anchor = dragAnchorRef.current;
    if (anchor === null || globalIndex === anchor) return;
    setIsDragging(true);
    setSelectionStart(Math.min(anchor, globalIndex));
    setSelectionEnd(Math.max(anchor, globalIndex));
  }

  // Finish the drag anywhere on the page, so releasing outside a token still ends it
  useEffect(() => {
    function handleMouseUp() {
      const wasDragging = isDragging;
      dragAnchorRef.current = null;
      if (!wasDragging) return;
      setIsDragging(false);

      if (selectionStart === null || selectionEnd === null) return;
      const picked = tokens.slice(selectionStart, selectionEnd + 1);
      const learnable = picked.filter((t) => !isNonWordToken(t.text));
      if (learnable.length < 2) return;

      // If the drag covered one or more complete sentences, the user most likely
      // wants to work with the sentence rather than create a phrase.
      const fullSentence = findFullySelectedSentence(selectionStart, selectionEnd);
      if (fullSentence !== null) {
        setSentencePrompt({ sentenceIndex: fullSentence });
        return;
      }

      onPhraseSelect?.(picked);
    }

    window.addEventListener('mouseup', handleMouseUp);
    return () => window.removeEventListener('mouseup', handleMouseUp);
  }, [isDragging, selectionStart, selectionEnd, tokens, onPhraseSelect]);

  /**
   * Returns the sentence index if the selected range covers every learnable
   * token of exactly one sentence; otherwise null.
   */
  function findFullySelectedSentence(start: number, end: number): number | null {
    const covered = new Set<number>();
    for (let i = start; i <= end; i++) {
      const t = tokens[i];
      if (t && !isNonWordToken(t.text)) covered.add(t.sentenceIndex);
    }
    if (covered.size !== 1) return null;

    const sentenceIndex = [...covered][0];
    const sentenceTokens = sentenceGroups.find(
      (g) => g[0]?.sentenceIndex === sentenceIndex
    );
    if (!sentenceTokens) return null;

    const words = sentenceTokens.filter((t) => !isNonWordToken(t.text));
    if (words.length < 2) return null;

    // Every learnable token of the sentence must fall inside the selection
    const allInside = words.every((t) => {
      const idx = tokenIndexByPosition.get(t.position) ?? -1;
      return idx >= start && idx <= end;
    });
    return allInside ? sentenceIndex : null;
  }

  function enterSentenceMode(sentenceIndex: number) {
    const groupIndex = sentenceGroups.findIndex(g => g[0]?.sentenceIndex === sentenceIndex);
    setCurrentSentence(groupIndex >= 0 ? groupIndex : 0);
    setViewMode('sentence');
    setSentencePrompt(null);
    clearSelection();
  }

  function focusSentenceOf(token: TokenData) {
    const groupIndex = sentenceGroups.findIndex(g => g[0]?.sentenceIndex === token.sentenceIndex);
    if (groupIndex < 0) return;
    if (viewMode === 'listen') listenLockRef.current = true;
    setCurrentSentence(groupIndex);
  }

  function handleSpeakPage() {
    const text = visibleTokens.map(t => t.text).join(joinSep);
    speak(text, language || 'japanese', 0.85);
  }

  function handleSpeakSentence() {
    const sentence = sentenceGroups[currentSentence] || [];
    const text = sentence.map(t => t.text).join(joinSep);
    speak(text, language || 'japanese', 0.85);
  }

  function handleReadAlong() {
    if (isReadingAlong) {
      if (stopReadAlong) stopReadAlong();
      setIsReadingAlong(false);
      setReadAlongIndex(null);
      return;
    }
    const tokensToRead = viewMode === 'sentence' || viewMode === 'listen' ? currentSentenceTokens : visibleTokens;
    const tokenTexts = tokensToRead.map(t => t.text);
    setIsReadingAlong(true);
    const cancel = speakReadAlong(
      tokenTexts, language || 'japanese',
      (index) => {
        setReadAlongIndex(index);
        const token = tokensToRead[index];
        if (token && (viewMode === 'listen' || viewMode === 'split')) focusSentenceOf(token);
      },
      () => { setIsReadingAlong(false); setReadAlongIndex(null); },
      0.75
    );
    setStopReadAlong(() => cancel);
  }

  function goToSentence(index: number) {
    if (index < 0 || index > totalSentences - 1 || index === currentSentence) return;
    listenLockRef.current = true;
    clearSelection();
    const page = Math.floor(index / sentencesPerPage);
    animatePageTurn(() => {
      setCurrentSentence(index);
      if (viewMode !== 'sentence') setCurrentPage(page);
    });
  }

  function handlePrevSentence() {
    goToSentence(currentSentence - 1);
  }

  function handleNextSentence() {
    goToSentence(currentSentence + 1);
  }

  function activateToken(token: TokenData, globalIndex: number, shiftKey = false) {
    if (!token.text.trim()) return;

    if (mobilePhraseMode) {
      if (selectionStart === null) {
        setSelectionStart(globalIndex);
        setSelectionEnd(null);
        return;
      }

      const start = Math.min(selectionStart, globalIndex);
      const end = Math.max(selectionStart, globalIndex);
      if (start === end) return;
      setSelectionStart(start);
      setSelectionEnd(end);
      setMobilePhraseMode(false);
      onPhraseSelect?.(tokens.slice(start, end + 1));
      return;
    }

    if (shiftKey && selectionStart !== null) {
      const start = Math.min(selectionStart, globalIndex);
      const end = Math.max(selectionStart, globalIndex);
      setSelectionEnd(end);
      setSelectionStart(start);
      if (onPhraseSelect) onPhraseSelect(tokens.slice(start, end + 1));
    } else {
      setSelectionStart(globalIndex);
      setSelectionEnd(null);
      // Always select the individual word — even if it's part of a phrase.
      // This ensures keyboard shortcuts (1/2/3/4/-) always modify THIS word's
      // own level entry, not the phrase's. To edit the phrase itself, use the
      // "编辑词组" hint shown in CardArea when a phrase-member word is selected.
      onWordClick(token.text, token);
      focusSentenceOf(token);
    }
  }

  // Token click handler. Desktop keeps Shift + click and drag selection; touch
  // devices use the explicit two-tap mode above.
  function handleTokenClickByGlobal(token: TokenData, globalIndex: number, e: React.MouseEvent) {
    e.stopPropagation(); // prevent click from bubbling to article container (would trigger deselect)
    activateToken(token, globalIndex, e.shiftKey);
  }

  // Check if a token is non-learnable (punctuation, symbols, or pure numbers).
  // These render as plain text: no highlight, no level tracking, not clickable as vocabulary.
  function isPunctuationToken(text: string): boolean {
    if (!text || text.trim().length === 0) return true;
    return isNonWordToken(text);
  }

  // Get the preceding non-punctuation token for a given index
  function getPrecedingWordToken(globalIndex: number): TokenData | null {
    for (let i = globalIndex - 1; i >= 0; i--) {
      if (!isPunctuationToken(tokens[i]?.text)) return tokens[i];
    }
    return null;
  }

  // Render a single token
  /**
   * @param leadingSpace Render a real space before this token. Needed for
   *   space-separated languages (German/Italian/Korean): token margins used to
   *   fake the gap, but now that unhighlighted tokens carry no margin the space
   *   has to be actual text — otherwise the words run together.
   */
  function renderToken(
    token: TokenData,
    globalIndex: number,
    key: string,
    localIndex?: number,
    leadingSpace = false
  ) {
    // Zen mode: plain text, no highlight
    if (viewMode === 'zen') {
      return <span key={key} style={styles.zenToken}>{token.text}</span>;
    }

    const isPunct = isPunctuationToken(token.text);
    // A space belongs before a word, never before punctuation ("word ," is wrong).
    const spacer = leadingSpace && !isPunct ? ' ' : '';

    // For punctuation tokens: transparent background, no highlight, but click triggers preceding word
    if (isPunct) {
      const precedingWord = getPrecedingWordToken(globalIndex);
      return (
        <span
          key={key}
          onClick={(e) => { e.stopPropagation(); if (precedingWord) onWordClick(precedingWord.text, precedingWord); }}
          style={{
            display: 'inline',
            padding: 0,
            margin: 0,
            verticalAlign: 'baseline',
            cursor: precedingWord ? 'pointer' : 'default',
            backgroundColor: 'transparent',
          }}
        >
          {token.text}
        </span>
      );
    }

    // For word tokens: normal highlight logic
    const isSelected = (selectedPosition !== undefined ? selectedPosition === token.position : selectedWord === token.text);
    const isInSelection = isTokenInSelection(globalIndex);
    const level = getWordLevel(token.text);
    const isKnown = level === 4; // fully known — no visual trace
    const isIgnored = level === 5; // ignored — faint gray marker, distinguishable from known
    const trimmedToken = token.text.trim();
    const keyBlocker = !isKnown && !isIgnored
      ? keyBlockerWords?.get(trimmedToken)
      : undefined;
    const isPartOfPhrase = phrasePositions?.has(token.position) ?? false;
    const phraseText = phrasePositions?.get(token.position) || '';
    const isReadAlongTarget = isReadingAlong && readAlongIndex !== null && localIndex !== undefined && localIndex === readAlongIndex;
    // 「老熟人」纸面标记（PRD §5.4 / SEED-REQ-16）：仅 ripe 词友，且未收服/未流畅
    const seed = ahaEnabled && !capturedSeeds?.has(trimmedToken)
      ? seedCompanions?.get(trimmedToken)
      : undefined;
    const isSeed = shouldMarkSeed(seed, { fluency: level === 4 ? 'active' : level === 3 ? 'fluent' : level === 2 ? 'recognizable' : 'blind', level });

    // Resolve the level visual from the palette that matches the current paper.
    // Light papers get pastel fills + dark text; dark papers get translucent
    // fills + bright text, so contrast holds either way.
    const levelVisual = (level === 1 || level === 2 || level === 3)
      ? palette.levels[level]
      : null;

    let bg = 'transparent';
    let fg: string | undefined;
    let underline = '';

    if (isReadAlongTarget) {
      bg = palette.readAlong.bg;
      fg = palette.readAlong.text;
    } else if (isSeed) {
      // 种子词保留纸面淡底 + 虚线，但绝不被 level 色盖掉（重逢要能被看见）
      bg = paper.isDark ? 'rgba(232,179,60,0.14)' : 'rgba(232,179,60,0.12)';
      fg = paper.isDark ? '#f5d98a' : '#7a5a12';
      underline = '1.5px dashed #d9a83c';
    } else if (isIgnored) {
      bg = palette.ignored.bg;
      fg = palette.ignored.text;
    } else if (isKnown || !levelVisual || highlightStyle === 'off') {
      // Known words and "highlight off" render as plain paper text
      bg = 'transparent';
    } else if (keyBlocker) {
      if (highlightStyle === 'underline') {
        underline = '2.5px solid #f97316';
      } else if (paper.isDark) {
        bg = 'rgba(249, 115, 22, 0.32)';
        fg = '#ffedd5';
        underline = '2px solid #fb923c';
      } else {
        bg = '#ffedd5';
        fg = '#9a3412';
        underline = '2px solid #ea580c';
      }
    } else if (highlightStyle === 'underline') {
      underline = `2px solid ${levelVisual.line}`;
    } else {
      bg = levelVisual.bg;
      fg = levelVisual.text;
    }

    // Spacing is only paid for by tokens that actually show a highlight.
    //
    // Previously every token got inline-block + padding + margin, so a fully
    // known word still pushed its neighbours apart. In Japanese and Chinese —
    // which have no spaces to begin with — that turned prose into a word list
    // (今日 風見 さん ち で …). Untouched text now renders as continuous text,
    // and only a highlighted token gets the padding its swatch needs.
    // Ignored words (level 5) carry only a faint neutral trace. They're
    // deliberately excluded here: they're usually names and particles that
    // appear constantly, so giving them a box would reintroduce the very gaps
    // this change removes.
    const hasVisibleFill = bg !== 'transparent' && !isIgnored;
    const isBlockStyle = highlightStyle === 'block' && hasVisibleFill;

    let tokenStyle: React.CSSProperties;
    if (isBlockStyle) {
      tokenStyle = {
        display: 'inline-block',
        padding: '0 1px',
        borderRadius: '3px',
        // Kept tight so boxed tokens sit as close together as plain text —
        // any extra margin reads as an odd gap in CJK, which has no spaces
        // between words to begin with.
        margin: 0,
        verticalAlign: 'baseline',
        // Fixed, font-size-relative box height so the swatch stays a
        // comfortable size no matter how the reader adjusts 行距.
        lineHeight: HIGHLIGHT_BLOCK_LINE_HEIGHT,
      };
    } else if (underline || isPartOfPhrase || isInSelection) {
      // Marked but unfilled: stays inline so the line reads continuously.
      tokenStyle = {
        display: 'inline',
        padding: '0 1px',
        borderRadius: '2px',
        verticalAlign: 'baseline',
      };
    } else {
      // Known / ignored / highlight-off — no box, no gap, just text.
      tokenStyle = {
        display: 'inline',
        padding: 0,
        margin: 0,
        verticalAlign: 'baseline',
      };
    }

    // Border resolution — phrase marker and range selection take precedence
    //
    // The phrase/POS marker is drawn with `text-decoration` rather than
    // `border-bottom`. A border-bottom sits at the edge of the element's
    // border box, which shifts depending on the token's own box model
    // (inline-block swatch tokens vs plain inline text have different
    // box heights). That produced a visible step in the dashed line where
    // a highlighted word met an unhighlighted one. Text-decoration is
    // positioned from font metrics instead, so it lines up continuously
    // across neighbouring tokens regardless of their display type.
    let borderStyle: React.CSSProperties;
    if (isInSelection) {
      borderStyle = { border: `1px dashed ${palette.rangeBorder}` };
    } else if (isPartOfPhrase) {
      borderStyle = {
        border: 'none',
        textDecorationLine: 'underline',
        textDecorationStyle: 'dashed',
        textDecorationColor: palette.phrase,
        textDecorationThickness: '2px',
        textUnderlineOffset: '3px',
      };
    } else if (underline) {
      borderStyle = { border: 'none', borderBottom: underline };
    } else {
      borderStyle = { border: 'none' };
    }

    // The space sits OUTSIDE the highlighted span so it never gets painted as
    // part of the swatch — a trailing coloured space reads as a rendering bug.
    return (
      <Fragment key={key}>
      {spacer}
      <span
        className={`reader-token${mobilePhraseMode ? ' is-phrase-picking' : ''}${keyBlocker ? ' is-key-blocker' : ''}${isSeed ? ' is-seed-companion' : ''}`}
        data-key-blocker={keyBlocker ? 'true' : undefined}
        data-seed={isSeed ? '1' : undefined}
        role="button"
        tabIndex={0}
        aria-pressed={isSelected}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ' ') && !e.nativeEvent.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey) {
            e.preventDefault();
            e.stopPropagation();
            if (!e.repeat) activateToken(token, globalIndex, e.shiftKey);
          }
        }}
        onClick={(e) => handleTokenClickByGlobal(token, globalIndex, e)}
        onMouseDown={(e) => handleTokenMouseDown(globalIndex, e)}
        title={
          isSeed && seed
            ? seed.seedState === 'consolidating'
              ? `🌱 ${consolidatingBadgeText(seed)}`
              : `🌱 ${reunionBadgeText(seed)}`
            : keyBlocker
              ? `重点学习：不理解可能影响全文理解（理解概率 ${Math.round(keyBlocker.understands * 100)}% · 全文影响 ${Math.round(keyBlocker.impact * 100)}%）`
              : isPartOfPhrase
                ? `词组: ${phraseText}`
                : undefined
        }
        style={{
          ...tokenStyle,
          backgroundColor: bg,
          ...(fg ? { color: fg } : {}),
          ...borderStyle,
          outline: isSelected ? `2px solid ${palette.selectionOutline}` : 'none',
          cursor: 'pointer',
          transition: 'background-color 0.15s ease, color 0.15s ease',
          ...(isReadAlongTarget ? { boxShadow: `0 2px 8px ${palette.readAlong.glow}`, transform: 'scale(1.05)' } : {}),
        }}
        onMouseEnter={(e) => {
          handleTokenMouseEnter(globalIndex);
          if (isSeed && seed) {
            // 视线掠过：进入 600ms 静默确认窗口（驻留计时由上层负责）
            onSeedHoverStart?.(trimmedToken);
          }
          if (isPartOfPhrase) {
            e.currentTarget.style.transform = 'scale(1.08)';
            e.currentTarget.style.boxShadow = `0 2px 8px ${palette.phrase}55`;
          }
        }}
        onMouseLeave={(e) => {
          if (isSeed) onSeedHoverEnd?.(trimmedToken);
          if (isPartOfPhrase) {
            e.currentTarget.style.transform = '';
            e.currentTarget.style.boxShadow = '';
          }
        }}
      >
        {token.text}
      </span>
      </Fragment>
    );
  }

  const currentSentenceTokens = sentenceGroups[currentSentence] || [];
  const currentSentenceText = currentSentenceTokens.map(token => token.text).join(joinSep);
  const activeSentenceIndex = currentSentenceTokens[0]?.sentenceIndex;

  function readingFormButtons(variant: 'bar' | 'toolbar') {
    const items: { id: ReadingForm; label: string; name: string }[] = [
      { id: 'page', label: '通栏', name: '散文通栏' },
      { id: 'sentence', label: '句子', name: '一句焦点' },
      { id: 'split', label: '分栏', name: '精读分栏' },
      { id: 'listen', label: '听读', name: '听读条' },
      { id: 'zen', label: '沉浸', name: '沉浸' },
    ];
    const shown = minimalist ? items.filter(item => item.id === 'page' || item.id === 'zen') : items;
    return shown.map(item => {
      const pressed = viewMode === item.id;
      return (
        <button
          key={`${variant}-${item.id}`}
          type="button"
          role="tab"
          aria-label={item.name}
          aria-selected={pressed}
          aria-pressed={pressed}
          onClick={() => setViewMode(item.id)}
          style={variant === 'toolbar' ? {
            ...styles.viewToggleBtn,
            backgroundColor: pressed ? 'var(--lr-ink)' : chrome.btnBg,
            color: pressed ? 'var(--lr-inverse)' : chrome.text,
          } : undefined}
        >
          {item.label}
        </button>
      );
    });
  }

  function renderSentenceTokens(sentTokens: TokenData[], keyPrefix: string) {
    return sentTokens.map((token, i) => {
      const globalIndex = tokenIndexByPosition.get(token.position) ?? -1;
      const localIndex = viewMode === 'split'
        ? (visibleIndexByPosition.get(token.position) ?? i)
        : i;
      const leadingSpace = joinSep === ' ' && i > 0;
      return renderToken(token, globalIndex, `${keyPrefix}-${token.position}`, localIndex, leadingSpace);
    });
  }

  // ─── Zen Mode Render ───
  if (viewMode === 'zen') {
    return (
      <div className="reader-article reader-zen" style={styles.zenContainer}>
        {/* Zen toolbar - minimal, Readify-style */}
        <div className="reader-zen-toolbar" style={styles.zenToolbar}>
          <div className="reader-zen-toolbar-start" style={styles.zenToolbarStart}>
            <button className="reader-zen-back" onClick={() => setViewMode('page')} style={styles.zenBackBtn}>
              ← 退出沉浸
            </button>
            <StudyMetaClock className="study-meta-zen-clock" testId="study-meta-zen-clock" />
          </div>
          <div className="reader-zen-type-controls" style={styles.zenControls}>
            <select
              value={zenFontFamily}
              onChange={(e) => setZenFontFamily(e.target.value)}
              style={styles.zenSelect}
            >
              <option value="serif">宋体/衬线</option>
              <option value="sans-serif">黑体/无衬线</option>
              <option value="monospace">等宽</option>
            </select>
            <button onClick={() => setZenFontSize(s => Math.max(14, s - 2))} style={styles.zenFontBtn}>A-</button>
            <span style={styles.zenFontLabel}>{zenFontSize}px</span>
            <button onClick={() => setZenFontSize(s => Math.min(36, s + 2))} style={styles.zenFontBtn}>A+</button>
          </div>
          <button
            type="button"
            className={`reader-mobile-phrase-toggle${mobilePhraseMode ? ' is-active' : ''}`}
            onClick={toggleMobilePhraseMode}
            aria-pressed={mobilePhraseMode}
          >
            {mobilePhraseMode ? '取消选词' : '选择词组'}
          </button>
          <div className="reader-zen-page-nav" style={styles.zenPageNav}>
            <button className="reader-desktop-page-nav" onClick={handlePrevPage} disabled={currentPage <= 0} style={styles.zenNavBtn}>‹</button>
            <span style={styles.zenPageInfo}>{currentPage + 1}/{totalPages}</span>
            <button className="reader-desktop-page-nav" onClick={handleNextPage} disabled={currentPage >= totalPages - 1} style={styles.zenNavBtn}>›</button>
          </div>
        </div>
        {mobilePhraseMode && (
          <div className="reader-mobile-selection-hint" role="status">
            {selectionStart === null ? '先点词组的第一个词' : '再点最后一个词'}
          </div>
        )}
        {/* Zen content - full screen, centered, no distractions */}
        <div
          className="reader-zen-content"
          style={{
            ...styles.zenContent,
            fontSize: `${zenFontSize}px`,
            fontFamily: zenFontFamily,
            // Ruby/romanization annotations sit above or below the text, so the
            // block needs extra leading to keep them from clipping into
            // neighbouring lines.
            lineHeight: hasAnnotationAid ? 3.2 : 2.6,
            opacity: fadeClass === 'out' ? 0 : 1,
            transition: 'opacity 0.15s ease',
          }}
        >
          {/*
            Sentences used to run into one unbroken stream — every token on the
            page concatenated with no paragraph or sentence breaks. For dialogue-
            heavy sources (subtitles especially) that reads as a solid wall of
            text. Grouping into the same paragraph chunks the non-zen 极简模式
            view uses gives the eye periodic rest stops, and a visible gap
            between sentences keeps CJK text (which has no spaces) from looking
            like one run-on clause.
          */}
          {visibleParagraphs.map((para) => (
            <p key={`zen-para-${para.key}`} style={styles.zenParagraph}>
              {para.sentences.map(({ sentenceIndex, tokens: sentTokens }) => (
                <Fragment key={`zen-sent-${sentenceIndex}`}>
                  {sentTokens.map((token, i) => {
                    // For space-separated languages, add a space before non-punctuation
                    // tokens (except the first token of the sentence) so words aren't
                    // crammed together
                    const needsSpace = joinSep === ' ' && i > 0 && token.text.trim() !== '' && !/^[\p{P}]+$/u.test(token.text);
                    const spacer = needsSpace ? ' ' : '';
                    const globalIndex = tokenIndexByPosition.get(token.position) ?? -1;

                    // Punctuation and numbers are never learnable — render them plainly so
                    // they don't pick up a level colour (levelColor applies to every token
                    // server-side) and stay non-interactive.
                    if (isNonWordToken(token.text)) {
                      return (
                        <span key={`zen-${token.position}-${i}`} style={styles.zenToken}>
                          {spacer}{token.text}
                        </span>
                      );
                    }

                    const meta = aidMetaMap.get(token.position) ?? null;
                    return (
                      <span key={`zen-${token.position}-${i}`} style={styles.zenToken}>
                        {spacer}
                        <TokenWithAids
                          text={token.text}
                          aidMeta={meta}
                          selected={(selectedPosition !== undefined ? selectedPosition === token.position : selectedWord === token.text) || isTokenInSelection(globalIndex)}
                          onClick={() => {
                            // Immersive reading stays interactive: the mobile word
                            // sheet and two-tap phrase selection work here as well.
                            activateToken(token, globalIndex);
                          }}
                        />
                      </span>
                    );
                  })}
                  {/* Visible gap between sentences within a paragraph — CJK has
                      no spaces, so without this the sentences visually fuse. */}
                  {' '}
                </Fragment>
              ))}
            </p>
          ))}
        </div>
        {/* Zen bottom nav */}
        <div className="reader-bottom-nav reader-zen-bottom-nav" style={styles.zenBottomNav}>
          <button onClick={handlePrevPage} disabled={currentPage <= 0} style={styles.zenBottomBtn}>← 上一页</button>
          <span style={styles.zenBottomInfo}>{currentPage + 1} / {totalPages}
            <MarkPageWordsButton key={currentPage} words={pageBlueWords} onMark={onMarkPageKnown} />
          </span>
          <button className="reader-desktop-next" onClick={handleNextPage} disabled={currentPage >= totalPages - 1} style={styles.zenBottomBtn}>下一页 →</button>
          <button
            className="reader-mobile-next"
            onClick={handleNextPage}
            disabled={currentPage >= totalPages - 1}
            style={styles.zenBottomBtn}
          >
            下一页 →
          </button>
        </div>
      </div>
    );
  }

  // ─── Normal Render ───
  return (
    <div
      className={`reader-article${viewMode === 'split' ? ' is-split-article' : ''}${viewMode === 'listen' ? ' is-listen-article' : ''}`}
      data-reading-form={viewMode}
      style={viewMode === 'split' ? styles.splitArticle : styles.container}
    >
    <div className="reader-article-main" style={styles.articleMain}>
      <div className="reader-reading-forms-bar">
        <div className="reader-reading-forms" role="tablist" aria-label="阅读版式">
          {readingFormButtons('bar')}
        </div>
      </div>
      {/* Toolbar — reduced to the essentials in 极简模式.
          Desktop hides this rail (iPad chrome) and uses the forms bar above. */}
      <div className="reader-toolbar" style={{ ...styles.toolbar, ...(minimalist ? styles.toolbarMinimal : {}), backgroundColor: chrome.bg, borderBottomColor: chrome.border }}>
        {proseMode ? (
          <div className="reader-page-controls" style={styles.pageControls}>
            <button className="reader-desktop-page-nav" onClick={handlePrevPage} disabled={currentPage <= 0} style={{ ...styles.pageNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }}>‹</button>
            <span style={{ ...styles.pageIndicator, color: chrome.textMuted }}>{currentPage + 1} / {totalPages}</span>
            <button className="reader-desktop-page-nav" onClick={handleNextPage} disabled={currentPage >= totalPages - 1} style={{ ...styles.pageNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }}>›</button>
            {/* The slider duplicates the arrows and the bottom nav; page count
                is already shown twice. Dropped here. */}
            {!minimalist && (
              <input
                type="range"
                min={1}
                max={totalPages}
                value={currentPage + 1}
                onChange={handleSliderChange}
                style={styles.pageSlider}
                aria-label="页面滑块"
              />
            )}
          </div>
        ) : (
          <div className="reader-page-controls" style={styles.pageControls}>
            <span style={{ ...styles.pageIndicator, color: chrome.textMuted }}>第 {currentSentence + 1} / {totalSentences} 句</span>
          </div>
        )}
        <div className="reader-toolbar-right" style={styles.toolbarRight}>
          <div className="reader-view-toggle" role="tablist" aria-label="阅读版式" style={{ ...styles.viewToggle, borderColor: chrome.border }}>
            {readingFormButtons('toolbar')}
          </div>
          {hasMultiSelect && (
            <button onClick={handleCreatePhrase} style={styles.phraseBtn}>创建词组</button>
          )}
          <button
            type="button"
            className={`reader-mobile-phrase-toggle${mobilePhraseMode ? ' is-active' : ''}`}
            onClick={toggleMobilePhraseMode}
            aria-pressed={mobilePhraseMode}
          >
            {mobilePhraseMode ? '取消选词' : '选择词组'}
          </button>
          {/* AI phrase scan is a study tool, not a reading one — it also injects
              a suggestions panel above the text. Out of the way in 极简模式. */}
          {!minimalist && (
            <button
              onClick={() => onScanPhrases?.()}
              disabled={scanning}
              style={{ ...styles.toolBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text, ...(scanning ? { opacity: 0.5 } : {}) }}
              title="AI 扫描整篇文章词组"
            >
              {scanning ? '⏳' : '🔍'}
            </button>
          )}
          <button onClick={viewMode === 'page' ? handleSpeakPage : handleSpeakSentence} style={{ ...styles.toolBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }} title="朗读">🔊</button>
          <div style={{ position: 'relative' }}>
            <button
              onClick={() => setShowAppearance((v) => !v)}
              style={{
                ...styles.toolBtn,
                borderColor: chrome.border,
                backgroundColor: chrome.btnBg,
                color: chrome.text,
                ...(showAppearance ? { background: dark ? 'rgba(91,91,214,0.2)' : '#EDEDFC', borderColor: '#5B5BD6', color: dark ? '#9090F0' : '#5B5BD6' } : {}),
              }}
              title="外观设置（主题 / 字体 / 高亮）"
              aria-expanded={showAppearance}
            >
              Aa
            </button>
            {showAppearance && (
              <AppearancePanel
                appearance={appearance}
                onAppearanceChange={setAppearance}
                typography={typography}
                onTypographyChange={setTypography}
                onClose={() => setShowAppearance(false)}
              />
            )}
          </div>
          <button
            onClick={handleReadAlong}
            style={{ ...styles.toolBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text, ...(isReadingAlong ? { background: '#4a9eff', color: '#fff', borderColor: '#4a9eff' } : {}) }}
            title="跟读"
          >
            {isReadingAlong ? '⏹' : '▶'}
          </button>
        </div>
      </div>
      {mobilePhraseMode && (
        <div className="reader-mobile-selection-hint" role="status">
          {selectionStart === null ? '先点词组的第一个词' : '再点最后一个词'}
        </div>
      )}

      {/* Progress bar (page view). The top bar already shows overall progress
          and the new-word count, so this band is redundant in 极简模式. */}
      {viewMode === 'page' && !minimalist && (
        <div style={{ ...styles.pageProgressContainer, backgroundColor: chrome.bg, borderBottomColor: chrome.border }}>
          <div style={{ ...styles.pageProgressBar, backgroundColor: dark ? '#35353A' : '#eee' }}>
            <div style={{ ...styles.pageProgressFill, width: `${pageBlueWords.length === 0 ? 100 : 0}%` }} />
          </div>
          <span style={{ ...styles.pageProgressText, color: chrome.textMuted }}>
            {pageBlueWords.length > 0 ? `${pageBlueWords.length} 个新词` : '本页已完成'}
          </span>
        </div>
      )}

      {/* AI Suggested Phrases Panel */}
      {((suggestedPhrases && suggestedPhrases.length > 0) || (suggestedNouns && suggestedNouns.length > 0)) && viewMode === 'page' && !minimalist && (
        <div style={{ ...styles.suggestionsPanel, backgroundColor: dark ? '#2A2820' : '#fffef5', borderBottomColor: dark ? '#3A3628' : '#eee' }}>
          {/* Proper nouns */}
          {suggestedNouns && suggestedNouns.length > 0 && (
            <>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '8px' }}>
                <span style={styles.suggestionsTitle}>👤 专有名词（人名/地名）</span>
                <button onClick={onIgnoreAllNouns} style={{ padding: '4px 10px', fontSize: '12px', border: '1px solid #e57373', borderRadius: '4px', background: chrome.btnBg, color: '#e57373', cursor: 'pointer', fontWeight: '600', whiteSpace: 'nowrap' }} title="全部标记为忽略">全部忽略</button>
              </div>
              <div style={{ ...styles.suggestionsList, marginBottom: '10px' }}>
                {suggestedNouns.map((n) => (
                  <div key={n.text} style={styles.suggestionItem}>
                    <span style={styles.suggestionText}>
                      <strong>{n.text}</strong>
                      <span style={styles.suggestionMeaning}>{n.type === 'person' ? '人名' : n.type === 'place' ? '地名' : '专有'}</span>
                    </span>
                    <button onClick={() => onIgnoreNoun?.(n.text)} style={styles.suggestionDismissBtn} title="忽略">-</button>
                  </div>
                ))}
              </div>
            </>
          )}
          {/* Phrases */}
          {suggestedPhrases && suggestedPhrases.length > 0 && (
            <>
              <span style={styles.suggestionsTitle}>🔍 AI 推荐词组</span>
              <div style={styles.suggestionsList}>
                {suggestedPhrases.map((s) => (
                  <div key={s.text} style={styles.suggestionItem}>
                    <div style={styles.suggestionText}>
                      <strong>{s.text}</strong>
                      <span style={styles.suggestionMeaning}>{s.meaning}</span>
                    </div>
                    <div style={styles.suggestionActions}>
                      <button onClick={() => onAcceptSuggestion?.(s)} style={styles.suggestionAcceptBtn} title="添加为词组">✓</button>
                      <button onClick={() => onDismissSuggestion?.(s.text)} style={styles.suggestionDismissBtn} title="忽略">✕</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {/* Content area. 通栏 / 分栏 / 听读 share one prose measure. */}
      {proseMode ? (
        <div
          className="reader-text-area"
          onClick={() => onDeselect?.()}
          style={{
            ...styles.textArea,
            ...(minimalist ? styles.textAreaMinimal : {}),
            opacity: fadeClass === 'out' ? 0 : 1,
            transition: 'opacity 0.15s ease, background-color 0.2s ease',
            backgroundColor: paper.bg,
            color: paper.text,
            // 极简模式 scales the type up so the text, not the chrome, carries
            // the page. The reader's own font-size choice is still respected.
            fontSize: minimalist
              ? `${Math.round(typography.fontSize * MINIMAL_FONT_SCALE)}px`
              : `${typography.fontSize}px`,
            fontFamily: fontStack,
            // Suppress the browser's own text selection so it doesn't compete
            // with our token-level selection highlight while dragging
            userSelect: isDragging ? 'none' : undefined,
          }}
        >
          <div className="reader-prose" style={styles.textColumnMinimal}>
            {title && !minimalist && currentPage === 0 && <h1 className="reader-lesson-heading">{title}</h1>}
            {visibleParagraphs.map((para) => (
              <p
                key={`para-${para.key}`}
                style={{
                  ...styles.paragraph,
                  lineHeight: minimalist ? MINIMAL_LINE_HEIGHT : Math.max(typography.lineHeight, 1.85),
                }}
              >
                {para.sentences.map(({ sentenceIndex, groupIndex, tokens: sentTokens }, sentenceOffset) => (
                  <span
                    key={`sent-${sentenceIndex}`}
                    className={`reader-sentence${highlightSentence && sentenceIndex === activeSentenceIndex ? ' is-current' : ''}`}
                    data-sentence-index={sentenceIndex}
                    style={{ display: 'inline', position: 'relative' }}
                    onClick={(event) => {
                      if (!highlightSentence) return;
                      event.stopPropagation();
                      listenLockRef.current = viewMode === 'listen';
                      setCurrentSentence(groupIndex);
                    }}
                  >
                    {sentenceOffset > 0 ? ' ' : null}
                    {sentencePrompt?.sentenceIndex === sentenceIndex && (
                      <SentencePrompt
                        onEnter={() => enterSentenceMode(sentenceIndex)}
                        onCreatePhrase={() => {
                          setSentencePrompt(null);
                          handleCreatePhrase();
                        }}
                        onDismiss={() => {
                          setSentencePrompt(null);
                          clearSelection();
                        }}
                      />
                    )}
                    {sentTokens.map((token, i) => {
                      const globalIndex = tokenIndexByPosition.get(token.position) ?? -1;
                      // 听读跟读只高亮当前句里的第 i 个词，避免别的句子用同样的下标被点亮。
                      const localIndex = viewMode === 'listen'
                        ? (token.sentenceIndex === activeSentenceIndex ? i : -1)
                        : (visibleIndexByPosition.get(token.position) ?? -1);
                      const leadingSpace = joinSep === ' ' && i > 0;
                      return renderToken(token, globalIndex, `${token.position}-${i}`, localIndex, leadingSpace);
                    })}
                  </span>
                ))}
              </p>
            ))}
          </div>
        </div>
      ) : (
        /* 一句焦点: one sentence, large type, translation folded until requested. */
        <div className="reader-sentence-view reader-focus" style={{ ...styles.sentenceViewContainer, backgroundColor: paper.bg, color: paper.text }}>
          <div className="reader-focus-stage" style={{ opacity: fadeClass === 'out' ? 0 : 1, transition: 'opacity 0.15s ease' }}>
            <p className="reader-focus-kicker">一句焦点</p>
            <div className="reader-focus-text" style={styles.sentenceText}>
              {renderSentenceTokens(currentSentenceTokens, 'sent')}
            </div>
            <div className="reader-focus-nav">
              <button type="button" onClick={handlePrevSentence} disabled={currentSentence === 0} style={{ ...styles.sentenceNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text, opacity: currentSentence === 0 ? 0.3 : 1 }} aria-label="上一句">上一句</button>
              <span style={{ ...styles.pageIndicator, color: paper.textMuted }}>第 {currentSentence + 1} / {totalSentences} 句</span>
              <button type="button" onClick={handleNextSentence} disabled={currentSentence >= totalSentences - 1} style={{ ...styles.sentenceNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text, opacity: currentSentence >= totalSentences - 1 ? 0.3 : 1 }} aria-label="下一句">下一句</button>
            </div>
            <SentenceActions
              key={JSON.stringify([language, currentSentence, currentSentenceText])}
              language={language} text={currentSentenceText} requests={translations.current}
              onSpeak={handleSpeakSentence} chrome={chrome}
            />
          </div>
        </div>
      )}

      {viewMode === 'listen' && (
        <div className="reader-listen-strip" role="region" aria-label="当前听读句">
          <button type="button" onClick={handlePrevSentence} disabled={currentSentence === 0} aria-label="听读上一句">‹</button>
          <div className="reader-listen-strip-text">
            {lessonAudioPlaying && <span className="reader-listen-live">正在播放</span>}
            {renderSentenceTokens(currentSentenceTokens, 'listen')}
          </div>
          <button type="button" onClick={handleSpeakSentence} aria-label="朗读本句">▶</button>
          <button type="button" onClick={handleNextSentence} disabled={currentSentence >= totalSentences - 1} aria-label="听读下一句">›</button>
        </div>
      )}

      {/* Bottom page nav (prose views) */}
      {proseMode && (
        <div className="reader-bottom-nav" style={{ ...styles.bottomNav, ...(minimalist ? styles.bottomNavMinimal : {}), backgroundColor: chrome.bg, borderTopColor: chrome.border }}>
          <button onClick={handlePrevPage} disabled={currentPage <= 0} style={{ ...styles.bottomNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }}>← 上一页</button>
          <span style={{ ...styles.bottomPageInfo, color: chrome.textMuted }}>第 {currentPage + 1} 页 / 共 {totalPages} 页
            <MarkPageWordsButton key={currentPage} words={pageBlueWords} onMark={onMarkPageKnown} />
          </span>
          <button className="reader-desktop-next" onClick={handleNextPage} disabled={currentPage >= totalPages - 1} style={{ ...styles.bottomNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }}>下一页 →</button>
          <button
            className="reader-mobile-next"
            onClick={handleNextPage}
            disabled={currentPage >= totalPages - 1}
            style={{ ...styles.bottomNavBtn, borderColor: chrome.border, backgroundColor: chrome.btnBg, color: chrome.text }}
          >
            下一页 →
          </button>
        </div>
      )}
    </div>
    {viewMode === 'split' && (
      <aside className="reader-study-pane" aria-label="当前句">
        <p className="reader-study-kicker">当前句</p>
        <div className="reader-study-sentence">
          {renderSentenceTokens(currentSentenceTokens, 'study')}
        </div>
        <SentenceActions
          key={JSON.stringify(['study', language, currentSentence, currentSentenceText])}
          language={language}
          text={currentSentenceText}
          requests={translations.current}
          onSpeak={handleSpeakSentence}
          chrome={chrome}
        />
        <p className="reader-study-note">点词打开词卡</p>
      </aside>
    )}
    </div>
  );
}

/**
 * Floating prompt shown when a drag selection covers a whole sentence.
 * Offers sentence mode as the primary action, with phrase creation as a fallback
 * in case the user really did mean to save the sentence as a phrase.
 */
function SentencePrompt({
  onEnter,
  onCreatePhrase,
  onDismiss,
}: {
  onEnter: () => void;
  onCreatePhrase: () => void;
  onDismiss: () => void;
}) {
  return (
    <span
      style={promptStyles.wrap}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
      role="dialog"
      aria-label="已选中整句"
    >
      <span style={promptStyles.label}>已选中整句</span>
      <button onClick={onEnter} style={promptStyles.primaryBtn}>进入句子模式</button>
      <button onClick={onCreatePhrase} style={promptStyles.secondaryBtn}>创建词组</button>
      <button onClick={onDismiss} style={promptStyles.closeBtn} aria-label="取消">×</button>
    </span>
  );
}

const promptStyles: Record<string, React.CSSProperties> = {
  wrap: {
    position: 'absolute',
    zIndex: 60,
    transform: 'translateY(-100%)',
    marginTop: '-6px',
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '6px 8px',
    borderRadius: '10px',
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
    boxShadow: '0 4px 16px rgba(0,0,0,0.12)',
    fontSize: '12px',
    lineHeight: 1.4,
    whiteSpace: 'nowrap',
    userSelect: 'none',
  },
  label: {
    color: '#8B8D98',
    fontSize: '11px',
    paddingLeft: '2px',
  },
  primaryBtn: {
    padding: '4px 10px',
    borderRadius: '6px',
    border: 'none',
    backgroundColor: '#5B5BD6',
    color: '#FFFFFF',
    fontSize: '12px',
    fontWeight: 600,
    cursor: 'pointer',
  },
  secondaryBtn: {
    padding: '4px 10px',
    borderRadius: '6px',
    border: '1px solid #E4E4E7',
    backgroundColor: '#FFFFFF',
    color: '#1C2024',
    fontSize: '12px',
    cursor: 'pointer',
  },
  closeBtn: {
    width: '20px',
    height: '20px',
    borderRadius: '50%',
    border: 'none',
    backgroundColor: 'transparent',
    color: '#8B8D98',
    fontSize: '14px',
    cursor: 'pointer',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
};

const styles: Record<string, React.CSSProperties> = {
  container: {
    flex: 7,
    display: 'flex',
    flexDirection: 'column',
    borderRight: '1px solid #e0e0e0',
    overflow: 'hidden',
  },
  splitArticle: {
    flex: 7,
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    minHeight: 0,
    overflow: 'hidden',
  },
  articleMain: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
  },
  toolbar: {
    padding: '8px 16px',
    borderBottom: '1px solid #eee',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    fontSize: '14px',
    backgroundColor: '#fafafa',
    flexShrink: 0,
  },
  pageControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    flex: 1,
  },
  pageNavBtn: {
    width: '28px',
    height: '28px',
    border: '1px solid #ddd',
    borderRadius: '6px',
    background: '#fff',
    fontSize: '16px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#555',
  },
  pageIndicator: {
    fontSize: '13px',
    color: '#666',
    minWidth: '60px',
    textAlign: 'center',
    whiteSpace: 'nowrap',
  },
  pageSlider: {
    flex: 1,
    maxWidth: '160px',
    height: '4px',
    cursor: 'pointer',
    accentColor: '#5B5BD6',
  },
  toolbarRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  viewToggle: {
    display: 'flex',
    border: '1px solid #ddd',
    borderRadius: '6px',
    overflow: 'hidden',
  },
  viewToggleBtn: {
    padding: '5px 10px',
    fontSize: '12px',
    border: 'none',
    background: '#fff',
    color: '#666',
    cursor: 'pointer',
    borderRight: '1px solid #eee',
  },
  viewToggleBtnActive: {
    background: '#5B5BD6',
    color: '#fff',
    fontWeight: 'bold',
  },

  phraseBtn: {
    padding: '5px 12px',
    fontSize: '12px',
    border: 'none',
    borderRadius: '4px',
    background: '#ff9800',
    color: '#fff',
    cursor: 'pointer',
    fontWeight: 'bold',
  },
  toolBtn: {
    width: '30px',
    height: '30px',
    border: '1px solid #ddd',
    borderRadius: '6px',
    background: '#fff',
    fontSize: '14px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  // 极简模式: the toolbar recedes — no fill, no hard rule under it.
  toolbarMinimal: {
    background: 'transparent',
    borderBottom: 'none',
  },
  pageProgressContainer: {
    padding: '6px 16px',
    display: 'flex',
    alignItems: 'center',
    gap: '10px',
    borderBottom: '1px solid #eee',
    flexShrink: 0,
  },
  pageProgressBar: {
    flex: 1,
    height: '4px',
    backgroundColor: '#e0e0e0',
    borderRadius: '2px',
    overflow: 'hidden',
  },
  pageProgressFill: {
    height: '100%',
    backgroundColor: '#4caf50',
    borderRadius: '2px',
    transition: 'width 0.4s ease',
  },
  pageProgressText: {
    fontSize: '12px',
    color: '#888',
    whiteSpace: 'nowrap',
  },
  textArea: {
    flex: 1,
    padding: '16px 24px 28px',
    overflowY: 'auto',
    fontSize: '18px',
  },
  // 极简模式: generous breathing room around a centred reading canvas.
  textAreaMinimal: {
    padding: '64px 32px 88px',
  },
  textColumnMinimal: {
    maxWidth: MINIMAL_MEASURE,
    margin: '0 auto',
    // Prose flow — no flex column, no per-sentence rows.
    display: 'block',
  },
  paragraph: {
    margin: '0 0 1.5em',
    // Hanging punctuation and justified text both hurt CJK readability here,
    // so keep it ragged-right.
    textAlign: 'left',
  },
  textColumn: {
    maxWidth: '680px',
    margin: '0 auto',
    display: 'flex',
    flexDirection: 'column',
    gap: '1px',
  },
  sentenceRow: {
    display: 'flex',
    alignItems: 'flex-start',
    gap: '10px',
    position: 'relative',
  },
  sentenceMarker: {
    flexShrink: 0,
    color: '#C8CAD0',
    userSelect: 'none',
    fontSize: '16px',
  },
  sentenceBody: {
    flex: 1,
    minWidth: 0,
  },
  word: {
    display: 'inline',
    padding: '1px 1px',
    borderRadius: '2px',
    transition: 'background-color 0.15s ease',
    margin: '0px',
    verticalAlign: 'baseline',
  },
  knownWord: {
    display: 'inline',
    padding: '1px 1px',
    borderRadius: '0',
    margin: '0px',
    verticalAlign: 'baseline',
  },

  // Suggestions panel
  suggestionsPanel: {
    padding: '10px 16px',
    borderBottom: '1px solid #eee',
    backgroundColor: '#fffef5',
    flexShrink: 0,
    maxHeight: '220px',
    overflowY: 'auto',
  },
  suggestionsTitle: {
    fontSize: '12px',
    color: '#8B7E6A',
    fontWeight: '600',
    marginBottom: '6px',
    display: 'block',
  },
  suggestionsList: {
    display: 'flex',
    flexDirection: 'column',
    gap: '4px',
  },
  suggestionItem: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '4px 8px',
    borderRadius: '6px',
    border: '1px dashed #e0dcd4',
    backgroundColor: '#fff',
  },
  suggestionText: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    fontSize: '13px',
    color: '#333',
  },
  suggestionMeaning: {
    fontSize: '12px',
    color: '#888',
  },
  suggestionActions: {
    display: 'flex',
    gap: '4px',
  },
  suggestionAcceptBtn: {
    width: '24px',
    height: '24px',
    border: '1px solid #4caf50',
    borderRadius: '4px',
    background: '#e8f5e9',
    color: '#2e7d32',
    fontSize: '13px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  suggestionDismissBtn: {
    width: '24px',
    height: '24px',
    border: '1px solid #ddd',
    borderRadius: '4px',
    background: '#fafafa',
    color: '#999',
    fontSize: '13px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },

  // 极简模式: page nav floats on the paper instead of sitting in a grey bar.
  bottomNavMinimal: {
    background: 'transparent',
    borderTop: 'none',
  },
  // Bottom nav
  bottomNav: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 20px',
    borderTop: '1px solid #eee',
    backgroundColor: '#fafafa',
    flexShrink: 0,
  },
  bottomNavBtn: {
    padding: '8px 16px',
    border: '1px solid #ddd',
    borderRadius: '8px',
    background: '#fff',
    fontSize: '13px',
    cursor: 'pointer',
    color: '#555',
    fontWeight: '500',
    transition: 'all 0.12s ease',
  },
  bottomPageInfo: {
    fontSize: '13px',
    color: '#888',
  },
  // Sentence view
  sentenceViewContainer: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '48px 28px 72px',
  },
  sentenceNavBtn: {
    width: '44px',
    height: '44px',
    borderRadius: '50%',
    border: '1px solid #ddd',
    background: '#fff',
    fontSize: '24px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#666',
    flexShrink: 0,
  },
  sentenceContent: {
    flex: 1,
    maxWidth: '700px',
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    gap: '24px',
  },
  sentenceText: {
    fontSize: '40px',
    lineHeight: 1.65,
    textAlign: 'center',
    // Inline flow (not flex): flex items don't share a common baseline, which
    // made highlighted tokens (inline-block with padding) sit at a different
    // height than plain ones like numbers. Normal inline layout honours
    // verticalAlign: baseline so every token lines up.
    display: 'block',
    // Parent is a centering flex column, so stretch to full width and let
    // textAlign do the horizontal centering instead
    alignSelf: 'stretch',
  },
  sentenceActions: {
    display: 'flex',
    gap: '12px',
  },
  sentenceSpeakBtn: {
    padding: '8px 20px',
    fontSize: '14px',
    border: '1px solid #5B5BD6',
    borderRadius: '20px',
    background: '#fff',
    color: '#5B5BD6',
    cursor: 'pointer',
  },
  sentenceTranslation: {
    fontSize: '16px',
    color: '#666',
    fontStyle: 'italic',
    padding: '12px 20px',
    backgroundColor: '#f5f5f5',
    borderRadius: '8px',
    maxWidth: '600px',
    textAlign: 'center',
    lineHeight: '1.6',
  },

  // Zen (immersive) mode
  zenContainer: {
    flex: 1,
    display: 'flex',
    flexDirection: 'column',
    backgroundColor: '#FFFDF7',
    overflow: 'hidden',
  },
  zenToolbar: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '10px 20px',
    borderBottom: '1px solid #f0ece4',
    backgroundColor: '#FFFDF7',
    flexShrink: 0,
  },
  zenToolbarStart: {
    display: 'flex',
    alignItems: 'center',
    gap: '12px',
    minWidth: 0,
  },
  zenBackBtn: {
    padding: '6px 14px',
    border: '1px solid #e0dcd4',
    borderRadius: '6px',
    background: 'transparent',
    fontSize: '13px',
    cursor: 'pointer',
    color: '#8B7E6A',
  },
  zenControls: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  zenSelect: {
    padding: '4px 10px',
    border: '1px solid #e0dcd4',
    borderRadius: '6px',
    fontSize: '12px',
    backgroundColor: '#FFFDF7',
    color: '#5A5040',
    cursor: 'pointer',
  },
  zenFontBtn: {
    width: '28px',
    height: '28px',
    border: '1px solid #e0dcd4',
    borderRadius: '6px',
    background: '#FFFDF7',
    fontSize: '12px',
    cursor: 'pointer',
    color: '#5A5040',
    fontWeight: '600',
  },
  zenFontLabel: {
    fontSize: '12px',
    color: '#8B7E6A',
    minWidth: '36px',
    textAlign: 'center',
  },
  zenPageNav: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  zenNavBtn: {
    width: '28px',
    height: '28px',
    border: '1px solid #e0dcd4',
    borderRadius: '6px',
    background: '#FFFDF7',
    fontSize: '16px',
    cursor: 'pointer',
    color: '#5A5040',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
  },
  zenPageInfo: {
    fontSize: '12px',
    color: '#8B7E6A',
  },
  zenContent: {
    flex: 1,
    padding: '48px 60px',
    overflowY: 'auto',
    lineHeight: '2.6',
    color: '#2C2416',
    maxWidth: '760px',
    margin: '0 auto',
    width: '100%',
    wordSpacing: '0.05em',
  },
  zenToken: {
    display: 'inline',
  },
  zenParagraph: {
    margin: '0 0 1.4em',
    textAlign: 'left',
  },
  zenBottomNav: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '12px 40px',
    borderTop: '1px solid #f0ece4',
    backgroundColor: '#FFFDF7',
    flexShrink: 0,
  },
  zenBottomBtn: {
    padding: '8px 20px',
    border: '1px solid #e0dcd4',
    borderRadius: '8px',
    background: 'transparent',
    fontSize: '13px',
    cursor: 'pointer',
    color: '#5A5040',
    fontWeight: '500',
  },
  zenBottomInfo: {
    fontSize: '13px',
    color: '#8B7E6A',
  },
};
