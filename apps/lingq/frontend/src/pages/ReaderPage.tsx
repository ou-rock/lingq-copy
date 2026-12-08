import { clientDegraded, clientFailed } from '../utils/client-log';

import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import ArticleArea, { TokenData, defaultReadingForm, readingFormClass, type ReadingForm } from '../components/Reader/ArticleArea';
import CardArea from '../components/Reader/CardArea';
import ReadingAidPanel from '../components/Reader/ReadingAidPanel';
import ReaderTopBar from '../components/Reader/ReaderTopBar';
import StudyMetaBar from '../components/shared/StudyMetaBar';
import TrackedAudio from '../components/Reader/TrackedAudio';
import WordListPanel, { WordListEntry, type KeyBlockerInfo, type BlockerSnapshotMeta } from '../components/Reader/WordListPanel';
import { isNonWordToken, joinExampleSentence } from '../utils/token-classify';
import { wordKey } from '../utils/word-key';
import { getLesson, getReaderWords, getReviewCount, createPhrase, markWordKnown, updateWordStatus, WordInfo, getReadingAids, ReadingAidMetadata, getPhrasesForLesson, deletePhraseById, scanArticlePhrases, ScannedPhrase, ScannedProperNoun, simplifyLesson, getLessonBlockers, recomputeLessonBlockers, type LessonBlockersResponse, type WordComprehension, getLessonSeeds, captureSeed, getSeedCompanions, type LessonSeedItem, type CompanionItem } from '../api/client';
import { useMinimalist } from '../hooks/useMinimalist';
import { useAutoSpeak } from '../hooks/useAutoSpeak';
import { speak } from '../utils/tts';
import { getImmersionSettings } from '../api/client';
import {
  ahaToastText,
  decideAhaChannel,
  evaluateAha,
  shouldMarkSeed,
  trackSeedEvent,
  AHA_CONFIRM_DELAY_MS,
} from '../components/Reader/SeedCompanions';
import type { ReadingAidType } from '../utils/reading-aids-storage';
import '../components/Reader/reader-mobile.css';
import '../components/Reader/lingq-reader.css';
import '../components/Reader/reading-forms.css';
import { translateSentence } from '../api/client';

interface LessonData {
  id: string;
  title: string;
  language: string;
  content?: string;
  tokens: TokenData[];
  sourceUrl?: string;
  audioUrl?: string;
}



export default function ReaderPage() {
  const { id } = useParams<{ id: string }>();
  return id ? <LessonReader key={id} id={id} /> : null;
}

function LessonReader({ id }: { id: string }) {
  const navigate = useNavigate();
  const minimalist = useMinimalist();
  const autoSpeak = useAutoSpeak();
  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [wordLevels, setWordLevels] = useState<Map<string, number>>(new Map());
  const [wordDefs, setWordDefs] = useState<Map<string, string[]>>(new Map());
  const [selection, setSelection] = useState<{ word: string; token?: TokenData } | null>(null);
  const selectedWord = selection?.word ?? null;
  const selectedTokenData = selection?.token;
  const [selectedPhrase, setSelectedPhrase] = useState<TokenData[] | null>(null);
  // Saved phrase texts for this lesson. Positions are derived, not stored, so the
  // same phrase gets marked at every occurrence in the article.
  const [phraseTexts, setPhraseTexts] = useState<string[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zenMode, setZenMode] = useState(false);
  const [readingForm, setReadingForm] = useState<ReadingForm>(defaultReadingForm);
  const [mobileLayout, setMobileLayout] = useState(
    () => typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches
  );
  // The word list is a study surface. Keep it collapsed so the reading canvas
  // gets the width; learners open it from the top bar when they want it.
  const [wordPanelOpen, setWordPanelOpen] = useState(false);
  const [topPillOpen, setTopPillOpen] = useState(true);
  const [chipPos, setChipPos] = useState<{ left: number; top: number } | null>(null);
  const [chipDismissed, setChipDismissed] = useState('');
  const [contextTranslation, setContextTranslation] = useState('');
  const [keyBlockerWords, setKeyBlockerWords] = useState<Map<string, KeyBlockerInfo>>(() => new Map());
  const [blockerMeta, setBlockerMeta] = useState<BlockerSnapshotMeta | null>(null);
  const [blockerNotice, setBlockerNotice] = useState<string | null>(null);
  const blockerNoticeTimerRef = useRef<number | null>(null);
  const [simplifying, setSimplifying] = useState(false);
  // Immersion mode is configured per language in Settings.
  const [immersionOn, setImmersionOn] = useState<boolean | null>(null);
  // 词友陪伴与啊哈时刻（SEED-REQ-16）：本篇 ripe 词友 + 已收服词友记
  // 灰度开关：VITE_SEED_AHA_ENABLED='0' 可整端关掉（与服务端 SEED_AHA_ENABLED 同名不同源）
  const ahaEnabled = import.meta.env.VITE_SEED_AHA_ENABLED !== '0';
  const [lessonSeeds, setLessonSeeds] = useState<Map<string, LessonSeedItem>>(() => new Map());
  const [companions, setCompanions] = useState<Map<string, CompanionItem>>(() => new Map());
  const [capturedSeeds, setCapturedSeeds] = useState<Set<string>>(() => new Set());
  const ahaTimers = useRef<Map<string, number>>(new Map());
  const ahaToastsOnPage = useRef(0);
  const ahaLastAt = useRef(0);
  const ahaDwellStartedAt = useRef<Map<string, number>>(new Map());

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(max-width: 767px)');
    const sync = () => setMobileLayout(query.matches);
    sync();
    query.addEventListener('change', sync);
    return () => query.removeEventListener('change', sync);
  }, []);

  // A desktop side panel should not arrive on mobile as a full-height modal.
  // Learners open the vocabulary sheet explicitly from the compact top bar.
  useEffect(() => {
    if (mobileLayout) setWordPanelOpen(false);
  }, [mobileLayout]);

  // AI Phrase scanning state
  const [suggestedPhrases, setSuggestedPhrases] = useState<ScannedPhrase[]>([]);
  const [suggestedNouns, setSuggestedNouns] = useState<ScannedProperNoun[]>([]);
  const [scanning, setScanning] = useState(false);

  // Reading aids state
  const [readingAidsMeta, setReadingAidsMeta] = useState<ReadingAidMetadata[]>([]);
  const [enabledAids, setEnabledAids] = useState<ReadingAidType[]>([]);
  const enabledAidsRef = useRef<ReadingAidType[]>([]);

  // Keep ref in sync for use in callbacks
  useEffect(() => {
    enabledAidsRef.current = enabledAids;
  }, [enabledAids]);

  // Fetch reading aids when enabledAids changes (task 6.3, 6.5)
  useEffect(() => {
    if (!zenMode || !lesson || enabledAids.length === 0) {
      setReadingAidsMeta([]);
      return;
    }
    let cancelled = false;
    getReadingAids(lesson.id, enabledAids).then((meta) => {
      if (!cancelled) setReadingAidsMeta(meta);
    }).catch((e) => {
      clientDegraded('reader', 'load_reading_aids', 'aids_unavailable', e);
      if (!cancelled) setReadingAidsMeta([]);
    });
    return () => { cancelled = true; };
  }, [zenMode, lesson?.id, enabledAids]);

  // Callback for ReadingAidPanel toggle changes (task 6.5 - <100ms local state update).
  // The panel reports its enabled aids from more than one effect, so keep the
  // previous array when the contents are unchanged — otherwise a new array
  // identity would retrigger the fetch effect for identical data.
  const handleAidsChange = useCallback((aids: ReadingAidType[]) => {
    setEnabledAids((prev) => {
      if (prev.length === aids.length && prev.every((a, i) => a === aids[i])) {
        return prev;
      }
      return aids;
    });
  }, []);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    void loadData(id, controller.signal);
    return () => controller.abort();
  }, [id]);

  // Immersion is a per-language setting, so it can only be resolved once the
  // lesson's language is known.
  useEffect(() => {
    if (!lesson?.language) return;
    let cancelled = false;
    getImmersionSettings(lesson.language)
      .then((s) => { if (!cancelled) setImmersionOn(!!s.enabled); })
      .catch(() => { if (!cancelled) setImmersionOn(false); });
    return () => { cancelled = true; };
  }, [lesson?.language]);

  async function loadData(lessonId: string, signal: AbortSignal) {
    setLoading(true);
    setError(null);
    try {
      const lessonData = await getLesson(lessonId, signal);

      const words = await getReaderWords(lessonData.language, lessonId, signal);
      if (signal.aborted) return;
      const levels = new Map<string, number>();
      const defs = new Map<string, string[]>();
      // Preserve exact spelling and case, including distinct vocabulary entries.
      words.forEach((w: WordInfo) => {
        levels.set(wordKey(w.text), w.level);
        if (w.definitions && w.definitions.length > 0) {
          defs.set(wordKey(w.text), w.definitions);
        }
      });
      setWordLevels(levels);
      setWordDefs(defs);
      setLesson(lessonData);
      setLoading(false);
      void getReviewCount(lessonData.language, signal).then(rc => setReviewCount(rc.count))
        .catch(e => { if (!signal.aborted) clientDegraded('reader', 'load_review_count', 'count_unavailable', e); });
      void getPhrasesForLesson(lessonId, signal).then(phrases => {
        setPhraseTexts(current => [...new Set([...current, ...phrases.map(p => p.text)])]);
      }).catch(e => { if (!signal.aborted) clientDegraded('reader', 'load_phrases', 'phrases_unavailable', e); });
      // 卡点词快照（统一走后端快照缓存，冷启动/过期时后台静默重算）
      void getLessonBlockers(lessonId, { signal }).then(res => {
        if (!signal.aborted && res) applyBlockerSnapshot(res, false);
      }).catch(() => {});
      // 词友下发失败时静默为空：老熟人 tooltip 与「它的轨迹」降级不显示
      void getLessonSeeds(lessonId, signal).then(res => {
        const next = new Map<string, LessonSeedItem>();
        for (const seed of res?.seeds || []) next.set(wordKey(seed.word), seed);
        setLessonSeeds(next);
      }).catch(() => { if (!signal.aborted) setLessonSeeds(new Map()); });
      void getSeedCompanions({ state: 'captured' }, signal).then(res => {
        const next = new Map<string, CompanionItem>();
        for (const item of res?.items || []) next.set(wordKey(item.word), item);
        setCompanions(next);
      }).catch(() => { if (!signal.aborted) setCompanions(new Map()); });
    } catch (e) {
      if (signal.aborted) return;
      setError('加载课程失败');
      clientFailed('reader', 'load_lesson', e);
      setLoading(false);
    }
  }

  function handleWordClick(word: string, token?: TokenData) {
    setSelection({ word, token });
    setSelectedPhrase(null);
    // Auto-speak: pronounce the word immediately so the learner hears it
    // without hunting for the speaker icon. Controlled by a global toggle.
    if (autoSpeak && lesson) {
      speak(lesson.language === 'japanese' && token?.reading ? token.reading : word, lesson.language);
    }
    // 点词即反向操作：取消该词待确认的啊哈（600ms 静默确认窗口）
    cancelAhaConfirm(wordKey(word));
  }

  // ─── 啊哈时刻：视线掠过 + 600ms 静默确认（PRD §3.3 / SEED-REQ-16） ────────

  const seedFluencyFor = useCallback((key: string) => {
    const level = wordLevels.get(key) ?? 1;
    const fluency = level === 4 ? 'active' : level === 3 ? 'fluent' : level === 2 ? 'recognizable' : 'blind';
    return { level, fluency };
  }, [wordLevels]);

  function cancelAhaConfirm(key: string) {
    const timer = ahaTimers.current.get(key);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      ahaTimers.current.delete(key);
    }
  }

  function handleSeedHoverEnd(key: string) {
    cancelAhaConfirmWithDwell(key);
  }

  /**
   * 视线掠过 ripe 词友：鼠标悬停/停留即进入 600ms 静默确认窗口，
   * 期间点词/查词/译句等反向操作取消（由调用方负责 cancel）。
   */
  function scheduleAhaConfirm(key: string) {
    if (!lesson || !ahaEnabled) return;
    if (capturedSeeds.has(key) || ahaTimers.current.has(key)) return;
    const seed = lessonSeeds.get(key);
    if (!seed || seed.seedState === 'consolidating') return;
    if (!shouldMarkSeed(seed, seedFluencyFor(key))) return;
    if (!ahaDwellStartedAt.current.has(key)) ahaDwellStartedAt.current.set(key, Date.now());
    const timer = window.setTimeout(() => {
      ahaTimers.current.delete(key);
      void fireAha(key, seed);
    }, AHA_CONFIRM_DELAY_MS);
    ahaTimers.current.set(key, timer);
  }

  function cancelAhaConfirmWithDwell(key: string) {
    cancelAhaConfirm(key);
    ahaDwellStartedAt.current.delete(key);
  }

  async function fireAha(key: string, seed: LessonSeedItem) {
    if (!lesson || capturedSeeds.has(key)) return;
    const verdict = evaluateAha({
      seedState: seed.seedState,
      ripe: true, // 只有服务端判定 ripe 的词才会进入 lessonSeeds
      sentenceTranslated: false,
      preloadedTranslation: false,
      lookedUp: false,
      cardExpanded: false,
      pageDwellMs: ahaDwellStartedAt.current.get(key) ? Date.now() - ahaDwellStartedAt.current.get(key)! : 0,
      pageHadInteraction: true, // Web 端悬停本身就是真实交互（防翻页机由 600ms + 服务端 ripe 双重把关）
      alreadyCaptured: capturedSeeds.has(key),
    });
    if (!verdict.ok) return;

    const now = Date.now();
    const channel = decideAhaChannel({
      toastsOnPage: ahaToastsOnPage.current,
      lastAhaAt: ahaLastAt.current,
      now,
    });
    if (channel === 'toast') ahaToastsOnPage.current += 1;
    ahaLastAt.current = now;

    const metCount = Number(seed.seedMetCount || 0);
    try {
      const res = await captureSeed({
        word: seed.word,
        lessonId: lesson.id,
        pageIndex: 0,
        metCount,
        channel,
      });
      if (res?.captured) {
        setCapturedSeeds(prev => new Set(prev).add(key));
        setLessonSeeds(prev => {
          const next = new Map(prev);
          next.delete(key);
          return next;
        });
        if (channel === 'toast') window.alert(ahaToastText(seed.word, metCount));
        trackSeedEvent({ name: 'seed.aha_fired', word: seed.word, lessonId: lesson.id, channel, reunionCount: metCount, timestamp: now });
      }
    } catch {
      // Web v1.0 无离线队列（避免与 iPad 双端竞争）；失败静默，不影响阅读
      trackSeedEvent({ name: 'seed.aha_fired', word: seed.word, lessonId: lesson.id, channel, reunionCount: metCount, timestamp: now, captured: false });
    }
  }

  function handleWordListSelect(word: string) {
    handleWordClick(word, lesson?.tokens.find(token => token.text === word));
    if (mobileLayout) setWordPanelOpen(false);
  }

  function handleStatusChange(word: string, newLevel: number, newDefinition?: string) {
    const key = wordKey(word);
    setWordLevels((prev) => {
      const next = new Map(prev);
      next.set(key, newLevel);
      return next;
    });
    if (newDefinition) {
      setWordDefs((prev) => {
        const next = new Map(prev);
        const existing = next.get(key) || [];
        if (!existing.includes(newDefinition)) {
          next.set(key, [...existing, newDefinition]);
        }
        return next;
      });
    }
    // Task 6.6: Re-fetch reading aids when word level changes
    if (zenMode && lesson && enabledAidsRef.current.length > 0) {
      getReadingAids(lesson.id, enabledAidsRef.current).then((meta) => {
        setReadingAidsMeta(meta);
      }).catch((e) => {
        clientDegraded('reader', 'refresh_reading_aids', 'aids_unavailable', e);
      });
    }
  }

  // 键盘跳转：滚动到本页下一个/上一个聚焦词（key-blocker）并选中
  const jumpToFocusWord = (dir: number) => {
    const tokens = Array.from(document.querySelectorAll<HTMLElement>('.reader-token[data-key-blocker="true"]'));
    if (!tokens.length) return;
    const selected = document.querySelector('.reader-token[aria-pressed="true"]');
    let idx: number;
    if (selected) { const i = tokens.indexOf(selected as HTMLElement); idx = (i + dir + tokens.length) % tokens.length; }
    else idx = dir > 0 ? 0 : tokens.length - 1;
    const el = tokens[idx];
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    setTimeout(() => el.click(), 250);
  };

  // Keyboard shortcuts: 1/2/3/4 level, 5/- ignore, K 秒懂, N/Shift+N jump focus word
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.altKey || e.metaKey) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const key = e.key;
      if (key === 'n' || key === 'N') {
        if (!lesson) return;
        e.preventDefault();
        jumpToFocusWord(key === 'n' ? 1 : -1);
        return;
      }
      if (!selectedWord || !lesson) return;
      if (key === '1' || key === '2' || key === '3' || key === '4') {
        const newLevel = parseInt(key, 10);
        const currentLevel = wordLevels.get(wordKey(selectedWord)) ?? 1;
        if (newLevel === currentLevel) return;
        // Update locally
        handleStatusChange(selectedWord, newLevel);
        // Update on backend
        updateWordStatus(selectedWord, newLevel, lesson.language,
          selectedTokenData ? { lessonId: lesson.id, position: selectedTokenData.position } : undefined).catch((err) =>
          clientFailed('reader', 'keyboard_update_level', err)
        );
      } else if (key === 'k' || key === 'K') {
        // 秒懂（= 等级4 / markWordKnown）；乐观更新，避免连按 N 时命中尚未收服的旧状态
        e.preventDefault();
        const w = wordKey(selectedWord);
        const prevLevel = wordLevels.get(w) ?? 1;
        if (prevLevel >= 4) return;
        setWordLevels(prev => new Map(prev).set(w, 4));
        markWordKnown(selectedWord, lesson.language, lesson.id).catch((err) => {
          setWordLevels(prev => new Map(prev).set(w, prevLevel));
          clientFailed('reader', 'keyboard_mark_known', err);
        });
      } else if (key === '-' || key === '5') {
        // Ignore: mark as permanently ignored (level 5) — never shows highlight, never reviewed
        e.preventDefault();
        const currentLevel = wordLevels.get(wordKey(selectedWord)) ?? 1;
        if (currentLevel === 5) return;
        handleStatusChange(selectedWord, 5);
        updateWordStatus(selectedWord, 5, lesson.language).catch((err) =>
          clientFailed('reader', 'keyboard_ignore_word', err)
        );
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedWord, selectedTokenData, lesson, wordLevels, zenMode]);

  async function markPageWordsKnown(words: string[]): Promise<number> {
    if (!lesson) return words.length;
    const results = await Promise.allSettled(words.map(word => markWordKnown(word, lesson.language, lesson.id)));
    const saved = words.filter((_, index) => {
      const result = results[index];
      if (result.status === 'fulfilled') return true;
      clientFailed('reader', 'mark_page_word_known', result.reason);
      return false;
    });
    setWordLevels((prev) => {
      const next = new Map(prev);
      for (const word of saved) {
        next.set(wordKey(word), 4);
      }
      return next;
    });

    return words.length - saved.length;
  }

  // Handle multi-select phrase
  function handlePhraseSelect(tokens: TokenData[]) {
    setSelectedPhrase(tokens);
    setSelection(null);
  }

  async function registerSavedPhrase(text: string) {
    if (!lesson) return;
    const key = wordKey(text);
    // A newly saved span can already have a vocabulary entry from another lesson.
    // Its stored definitions and level become visible when this span enters the scope.
    if (!wordLevels.has(key)) {
      try {
        const matches = (await getReaderWords(lesson.language, lesson.id)).filter(w => wordKey(w.text) === key);
        const latest = matches[matches.length - 1];
        if (latest) {
          setWordLevels(previous => previous.has(key) ? previous : new Map(previous).set(key, latest.level));
          const definitions = matches.filter(w => w.definitions.length).pop()?.definitions;
          if (definitions) setWordDefs(previous => previous.has(key) ? previous : new Map(previous).set(key, definitions));
        }
      } catch (e) { clientDegraded('reader', 'load_phrase_word', 'definitions_unavailable', e); }
    }
    setPhraseTexts(prev => (prev.includes(text) ? prev : [...prev, text]));
  }

  async function handleCreatePhrase() {
    if (!selectedPhrase || !lesson || selectedPhrase.length < 2) return;
    const text = joinTokenTexts(selectedPhrase);
    const startPosition = selectedPhrase[0].position;
    const endPosition = selectedPhrase[selectedPhrase.length - 1].position;

    try {
      const saved = await createPhrase({
        lessonId: lesson.id,
        text,
        language: lesson.language,
        startPosition,
        endPosition,
      });

      await registerSavedPhrase(saved.text);
      setSelection({ word: saved.text });
      setSelectedPhrase(null);
    } catch (e) {
      clientFailed('reader', 'create_phrase', e);
    }
  }

  function handleCloseCard() {
    setSelection(null);
    setSelectedPhrase(null);
  }

  // AI phrase scan for the full article
  async function handleScanPhrases() {
    if (!lesson || scanning) return;
    setScanning(true);
    setSuggestedPhrases([]);
    setSuggestedNouns([]);
    try {
      const results = await scanArticlePhrases(
        lesson.tokens.map(token => token.text),
        lesson.language
      );
      setSuggestedPhrases(results.phrases || []);
      setSuggestedNouns(results.properNouns || []);
      if ((results.phrases?.length ?? 0) === 0 && (results.properNouns?.length ?? 0) === 0) {
        alert('未检测到值得学习的词组或专有名词。');
      }
    } catch (e: any) {
      clientFailed('reader', 'scan_phrases', e);
      alert('词组扫描失败：' + (e?.message || '请检查网络或稍后重试'));
    } finally {
      setScanning(false);
    }
  }

  // Accept a suggested phrase → create it in backend
  async function handleAcceptSuggestion(suggestion: ScannedPhrase) {
    if (!lesson) return;
    const startPos = lesson.tokens[suggestion.startToken]?.position;
    const endPos = lesson.tokens[suggestion.endToken]?.position;
    if (startPos === undefined || endPos === undefined) {
      clientFailed('reader', 'map_suggestion_tokens');
      return;
    }
    try {
      const saved = await createPhrase({
        lessonId: lesson.id,
        text: suggestion.text,
        language: lesson.language,
        startPosition: startPos,
        endPosition: endPos,
      });
      await registerSavedPhrase(saved.text);
      // Remove from suggestions
      setSuggestedPhrases(prev => prev.filter(s => s.text !== suggestion.text));
    } catch (e) {
      clientFailed('reader', 'accept_phrase', e);
    }
  }

  // Dismiss a suggestion
  function handleDismissSuggestion(text: string) {
    setSuggestedPhrases(prev => prev.filter(s => s.text !== text));
  }

  // Ignore all detected proper nouns (mark as level 5)
  async function handleIgnoreAllNouns() {
    if (!lesson) return;
    for (const noun of suggestedNouns) {
      // handleStatusChange normalizes the local map key; the backend keeps the
      // original casing so we don't create a duplicate word row.
      handleStatusChange(noun.text, 5);
      updateWordStatus(noun.text, 5, lesson.language).catch(e =>
        clientFailed('reader', 'ignore_noun', e)
      );
    }
    setSuggestedNouns([]);
  }

  // Ignore a single proper noun
  async function handleIgnoreNoun(text: string) {
    if (!lesson) return;
    handleStatusChange(text, 5);
    updateWordStatus(text, 5, lesson.language).catch(e =>
      clientFailed('reader', 'ignore_noun', e)
    );
    setSuggestedNouns(prev => prev.filter(n => n.text !== text));
  }

  // 认知极简: rewrite this lesson with the learner's known vocabulary.
  // The backend creates a NEW lesson, so we navigate to it and leave the
  // original in place for comparison.
  async function handleSimplify() {
    if (!lesson || simplifying) return;
    setSimplifying(true);
    try {
      const created = await simplifyLesson(lesson.id);
      if (created.truncated) {
        alert('文章较长，仅改写了前面部分。');
      } else if (created.outputRatio !== undefined && created.outputRatio < 0.4 && !created.reused) {
        // The model summarized instead of rewriting — say so rather than
        // handing over a lesson that's quietly missing most of its content.
        alert(
          `改写后的内容明显短于原文（约 ${Math.round(created.outputRatio * 100)}%），` +
          '可能不完整。已生成，请自行确认。'
        );
      }
      navigate(`/lessons/${created.id}`);
    } catch (e: any) {
      clientFailed('reader', 'simplify_lesson', e);
      alert('认知极简失败：' + (e?.message || '请稍后重试'));
    } finally {
      setSimplifying(false);
    }
  }

  // Course-level statistics (real-time)
  const stats = useMemo(() => {
    if (!lesson) return { newWords: 0, learning: 0, known: 0 };
    const uniqueWords = new Set(
      lesson.tokens
        .map((t) => t.text.trim())
        .filter((t) => t && !isNonWordToken(t))
        .map(wordKey)
    );
    let newWords = 0;
    let learning = 0;
    let known = 0;
    uniqueWords.forEach((w) => {
      const level = wordLevels.get(w) ?? 1;
      if (level === 1) newWords++;
      else if (level === 2 || level === 3) learning++;
      else if (level >= 4) known++;
    });
    return { newWords, learning, known };
  }, [lesson, wordLevels]);

  // Derive position → phrase text for EVERY occurrence of each saved phrase.
  // Whitespace is ignored so the same matcher works for space-separated languages
  // (Italian/German/Korean) and CJK alike. Case is significant, matching how
  // individual words are tracked.
  const phrasePositions = useMemo(() => {
    const map = new Map<number, string>();
    if (!lesson || phraseTexts.length === 0) return map;

    const tokens = lesson.tokens;
    const normalize = (s: string) => s.replace(/\s+/g, '');

    // Longer phrases first, so a longer phrase wins over a shorter overlapping one
    const sorted = [...phraseTexts].sort((a, b) => normalize(b).length - normalize(a).length);

    for (const phrase of sorted) {
      const target = normalize(phrase);
      if (!target) continue;

      for (let i = 0; i < tokens.length; i++) {
        let combined = '';
        for (let j = i; j < Math.min(i + 12, tokens.length); j++) {
          combined += normalize(tokens[j].text);
          if (combined === target) {
            for (let k = i; k <= j; k++) {
              // Don't let a shorter phrase overwrite an already-marked position
              if (!map.has(tokens[k].position)) map.set(tokens[k].position, phrase);
            }
            i = j; // continue scanning after this match
            break;
          }
          if (combined.length >= target.length) break;
        }
      }
    }
    return map;
  }, [lesson, phraseTexts]);

  // Unique words of this lesson, for the right-hand word list panel
  const wordListEntries = useMemo<WordListEntry[]>(() => {
    if (!lesson) return [];
    const byKey = new Map<string, WordListEntry>();
    const entries: WordListEntry[] = [];
    for (const token of lesson.tokens) {
      const text = token.text.trim();
      // Skip punctuation, symbols and pure numbers — they aren't learnable words
      if (isNonWordToken(text)) continue;
      const key = wordKey(text);
      const existing = byKey.get(key);
      if (existing) {
        existing.count = (existing.count ?? 1) + 1;
        continue;
      }
      const entry: WordListEntry = {
        text,
        level: wordLevels.get(key) ?? 1,
        definitions: wordDefs.get(key) ?? [],
        baseForm: token.baseForm,
        partOfSpeech: token.partOfSpeech,
        count: 1,
      };
      byKey.set(key, entry);
      entries.push(entry);
    }
    return entries;
  }, [lesson, wordLevels, wordDefs]);

  const showBlockerUpdatedNotice = useCallback(() => {
    setBlockerNotice('卡点已按当前词库更新');
    if (blockerNoticeTimerRef.current !== null) {
      window.clearTimeout(blockerNoticeTimerRef.current);
    }
    blockerNoticeTimerRef.current = window.setTimeout(() => {
      blockerNoticeTimerRef.current = null;
      setBlockerNotice(null);
    }, 3000);
  }, []);

  const applyBlockerSnapshot = useCallback((res: LessonBlockersResponse, notifyOnSwap: boolean) => {
    const nextBlockers = new Map<string, KeyBlockerInfo>();
    for (const item of res.blockers || []) {
      const k = wordKey(item.word);
      nextBlockers.set(k, {
        understands: item.calibratedUnderstands ?? item.understands,
        impact: item.impact,
        ...(typeof item.seriesCount === 'number' ? { seriesCount: item.seriesCount } : {}),
        ...(typeof item.partsAppeared === 'number' ? { partsAppeared: item.partsAppeared } : {}),
      });
    }
    setKeyBlockerWords(nextBlockers);
    setBlockerMeta({
      status: res.status,
      source: res.source,
      recomputing: Boolean(res.recomputing),
      computedAt: res.computedAt ?? null,
      seriesTotalParts: res.seriesInfo?.totalParts ?? 1,
    });
    if (notifyOnSwap) {
      showBlockerUpdatedNotice();
    }
  }, [showBlockerUpdatedNotice]);

  // 后台重算进行中时静默轮询，算好后立刻静默替换并弹出弱提示
  useEffect(() => {
    if (!lesson?.id || !blockerMeta?.recomputing) return;
    let cancelled = false;
    let attempts = 0;
    const prevComputedAt = blockerMeta.computedAt;
    const prevStatus = blockerMeta.status;

    const timer = window.setInterval(async () => {
      if (cancelled) return;
      attempts += 1;
      try {
        const res = await getLessonBlockers(lesson.id);
        if (cancelled) return;
        const swapped =
          (Boolean(res.computedAt) && res.computedAt !== prevComputedAt) ||
          (prevStatus === 'heuristic_fallback' && res.status === 'ready');
        if (swapped || !res.recomputing) {
          applyBlockerSnapshot(res, swapped);
        }
        if (!res.recomputing || attempts >= 24) {
          window.clearInterval(timer);
        }
      } catch {
        if (attempts >= 24) window.clearInterval(timer);
      }
    }, 2500);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [lesson?.id, blockerMeta?.recomputing, blockerMeta?.computedAt, blockerMeta?.status, applyBlockerSnapshot]);

  const handleRefreshBlockers = useCallback(() => {
    if (!lesson?.id) return;
    setBlockerMeta((prev) => prev
      ? { ...prev, recomputing: true }
      : { status: 'heuristic_fallback', source: 'heuristic', recomputing: true, computedAt: null, seriesTotalParts: 1 });
    void recomputeLessonBlockers(lesson.id).catch(() => {});
  }, [lesson?.id]);

  // 单词卡 Jev 概率仅作展示信息，绝不反改本篇冻结的卡点集合
  const handleCardComprehensionLoaded = useCallback((_word: string, _res: WordComprehension) => {
    // Intentionally a no-op for keyBlockerWords: blockers remain frozen within the snapshot.
  }, []);

  // NOTE: 不在此处重置 lessonSeeds / capturedSeeds / keyBlockerWords —— LessonReader 以 id 为 key
  // 重挂载，且接口可能在 effect 之前迅速返回；在这里清空会把刚拿到的数据擦掉。
  useEffect(() => {
    ahaToastsOnPage.current = 0;
    ahaLastAt.current = 0;
    for (const timer of ahaTimers.current.values()) window.clearTimeout(timer);
    ahaTimers.current.clear();
  }, [lesson?.id]);

  useEffect(() => () => {
    if (blockerNoticeTimerRef.current !== null) {
      window.clearTimeout(blockerNoticeTimerRef.current);
      blockerNoticeTimerRef.current = null;
    }
  }, []);

  // Calculate progress
  const knownCount = wordListEntries.filter(entry => entry.level === 4).length;
  const progress = wordListEntries.length ? Math.round(knownCount / wordListEntries.length * 100) : 0;

  // Get context sentence for selected word
  // Helper: join token texts with appropriate separator based on language
  function joinTokenTexts(tokens: TokenData[]): string {
    if (!lesson) return tokens.map(t => t.text).join('');
    const spaceLangs = ['german', 'italian', 'korean'];
    const sep = spaceLangs.includes(lesson.language) ? ' ' : '';
    return tokens.map(t => t.text).join(sep);
  }

  const contextSentence = useMemo(() => {
    if (!lesson || !selectedTokenData) return '';
    const sentence = lesson.tokens.filter(token => token.sentenceIndex === selectedTokenData.sentenceIndex);
    return joinExampleSentence(sentence, lesson.language);
  }, [lesson, selectedTokenData]);

  // Floating gloss chip anchored to the selected token (LingQ iPad reader).
  useEffect(() => {
    if (!selectedWord || !selectedTokenData) { setChipPos(null); return; }
    const key = `${selectedWord}@${selectedTokenData.position}`;
    if (chipDismissed === key) { setChipPos(null); return; }
    const update = () => {
      const el = document.querySelector<HTMLElement>('.reader-token[aria-pressed="true"]');
      if (!el) { setChipPos(null); return; }
      const rect = el.getBoundingClientRect();
      setChipPos({ left: Math.min(rect.left, window.innerWidth - 190), top: rect.bottom + 10 });
    };
    const raf = requestAnimationFrame(update);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    return () => { cancelAnimationFrame(raf); window.removeEventListener('resize', update); window.removeEventListener('scroll', update, true); };
  }, [selectedWord, selectedTokenData, chipDismissed]);

  useEffect(() => {
    if (!contextSentence || !lesson) { setContextTranslation(''); return; }
    let cancelled = false;
    translateSentence(contextSentence, lesson.language)
      .then(r => { if (!cancelled) setContextTranslation(r.translation || ''); })
      .catch(() => { if (!cancelled) setContextTranslation(''); });
    return () => { cancelled = true; };
  }, [contextSentence, lesson]);


  if (loading) {
    return <div style={{ padding: '40px', textAlign: 'center' }}>加载中...</div>;
  }

  if (error || !lesson) {
    return (
      <div style={{ padding: '40px', textAlign: 'center' }}>
        <p>{error || '课程不存在'}</p>
        <Link to="/lessons">返回课程列表</Link>
      </div>
    );
  }

  const phraseText = selectedPhrase ? joinTokenTexts(selectedPhrase) : null;


  // Determine if the selected word is actually a saved phrase
  const isSelectedPhrase = selectedWord !== null && phraseTexts.includes(selectedWord);

  // Determine if the selected single word is a MEMBER of some phrase (not the phrase itself).
  // Used to show a "属于词组「...」" hint with a link to switch to editing that phrase.
  const memberOfPhraseText = (() => {
    if (!selectedWord || isSelectedPhrase || !selectedTokenData) return null;
    const memberText = phrasePositions.get(selectedTokenData.position);
    return memberText || null;
  })();

  // Switch selection from a phrase-member word to the phrase itself
  function handleEditPhrase(phraseText: string) {
    setSelection({ word: phraseText });
    setSelectedPhrase(null);
  }

  // Delete phrase handler
  async function handleDeletePhrase() {
    if (!selectedWord || !lesson) return;
    try {
      const phrases = await getPhrasesForLesson(lesson.id);
      // The same phrase text may have been saved more than once — remove them all
      const matching = phrases.filter(p => p.text === selectedWord);
      if (matching.length > 0) {
        await Promise.all(matching.map(p => deletePhraseById(p.id)));
        setPhraseTexts(prev => prev.filter(t => t !== selectedWord));
        setSelection(null);
      }
    } catch (e) {
      clientFailed('reader', 'delete_phrase', e);
    }
  }

  return (
    <div className={`reader-page lq-reader${zenMode ? ' is-zen' : ''} ${readingFormClass(readingForm)}`} data-reading-form={readingForm} data-material-surface="reader" style={styles.page}>
      {/* Top bar - hidden in zen mode */}
      {!zenMode && (
        <>
          {topPillOpen && (
            <div className="lq-reader-pill">
              <Link to="/account" className="lq-reader-pill-main" aria-label="个人中心">
                <span className="lq-reader-pill-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="currentColor"><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0z" /></svg></span>
                <span className="lq-reader-pill-copy"><strong>个人</strong><small>打开</small></span>
              </Link>
              <button type="button" className="lq-reader-pill-close" aria-label="关闭" onClick={() => setTopPillOpen(false)}>×</button>
            </div>
          )}
          <ReaderTopBar
            title={lesson.title}
            language={lesson.language}
            lessonId={lesson.id}
            progress={progress}
            stats={stats}
            reviewCount={reviewCount}
            panelOpen={wordPanelOpen}
            onTogglePanel={() => setWordPanelOpen((v) => !v)}
            onSimplify={handleSimplify}
            simplifying={simplifying}
          />
          {/* 学习页元信息：天气 / 城市 / 时间（与 course 学习页共用同一组件与数据源，LRC-1）。
              沉浸模式下完整条随顶栏一起隐藏，小时钟改挂在 zen 顶栏（ArticleArea）。 */}
          <StudyMetaBar />
          <div className="lq-reader-title">
            <span className="lq-reader-cover" aria-hidden="true">{Array.from(lesson.title.trim())[0] || '课'}</span>
            <span className="lq-reader-title-copy">
              <strong>{lesson.title}</strong>
              <small>{lesson.language === 'german' ? '德语课程' : lesson.language === 'japanese' ? '日语课程' : lesson.language === 'cantonese' ? '粤语课程' : `${lesson.language} 课程`}</small>
            </span>
          </div>
          {lesson.sourceUrl && (
            <div style={{
              padding: '6px 16px',
              backgroundColor: '#eff6ff',
              borderBottom: '1px solid #bfdbfe',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '13px',
              color: '#1d4ed8',
            }}>
              <span>来源：{lesson.sourceUrl.replace(/^https?:\/\//, '').split('/')[0]}</span>
              <a href={lesson.sourceUrl} target="_blank" rel="noreferrer" style={{ color: '#1d4ed8', fontWeight: 600, textDecoration: 'none' }}>
                查看网页原文 ↗
              </a>
            </div>
          )}
          {lesson.audioUrl && (
            <div style={{
              padding: '8px 16px',
              backgroundColor: '#f0fdf4',
              borderBottom: '1px solid #bbf7d0',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}>
              <span style={{ fontSize: '13px', color: '#15803d', fontWeight: 600 }}>原文音频</span>
              <TrackedAudio src={lesson.audioUrl} language={lesson.language} />
            </div>
          )}


        </>
      )}


      {/* Main content */}
      <div className="reader-layout" style={styles.content}>
        <ArticleArea
          title={lesson.title}
          tokens={lesson.tokens}
          wordLevels={wordLevels}
          onWordClick={handleWordClick}
          selectedPosition={selectedTokenData?.position}
          selectedWord={selectedWord}
          onMarkPageKnown={markPageWordsKnown}
          onPhraseSelect={handlePhraseSelect}
          phrasePositions={phrasePositions}
          language={lesson.language}
          readingForm={readingForm}
          onReadingFormChange={setReadingForm}
          onZenModeChange={setZenMode}
          readingAidsMeta={readingAidsMeta}
          onScanPhrases={handleScanPhrases}
          scanning={scanning}
          suggestedPhrases={suggestedPhrases}
          onAcceptSuggestion={handleAcceptSuggestion}
          onDismissSuggestion={handleDismissSuggestion}
          suggestedNouns={suggestedNouns}
          onIgnoreAllNouns={handleIgnoreAllNouns}
          onIgnoreNoun={handleIgnoreNoun}
          keyBlockerWords={keyBlockerWords}
          seedCompanions={lessonSeeds}
          capturedSeeds={capturedSeeds}
          onSeedHoverStart={scheduleAhaConfirm}
          onSeedHoverEnd={handleSeedHoverEnd}
          ahaEnabled={ahaEnabled}
        />
        <div
          className={[
            'reader-card-shell',
            selectedWord || phraseText ? 'is-open' : '',
            zenMode ? 'is-zen' : '',
          ].filter(Boolean).join(' ')}
        >
          <button
            type="button"
            className="reader-sheet-backdrop"
            onClick={handleCloseCard}
            aria-label="关闭词卡"
          />
          <div
            className="reader-sheet-surface"
            role={selectedWord || phraseText ? (mobileLayout ? 'dialog' : 'complementary') : undefined}
            aria-modal={mobileLayout && (selectedWord || phraseText) ? 'true' : undefined}
            aria-label={phraseText ? '创建词组' : selectedWord ? `${selectedWord} 的词卡` : undefined}
          >
            <div className="reader-sheet-handle" aria-hidden="true" />
            <CardArea
              key={JSON.stringify([lesson.id, selectedWord, selectedTokenData?.position, phraseText])}
              origin={selectedTokenData ? { lessonId: lesson.id, position: selectedTokenData.position } : undefined}
              word={selectedWord}
              level={selectedWord ? wordLevels.get(wordKey(selectedWord)) ?? 1 : 1}
              definitions={selectedWord ? wordDefs.get(wordKey(selectedWord)) ?? [] : []}
              companion={selectedWord ? companions.get(wordKey(selectedWord)) ?? null : null}
              contextSentence={contextSentence}
              contextTranslation={contextTranslation}
              language={lesson.language}
              onStatusChange={handleStatusChange}
              onClose={handleCloseCard}
              phraseText={phraseText}
              onCreatePhrase={handleCreatePhrase}
              onDeletePhrase={isSelectedPhrase ? handleDeletePhrase : undefined}
              isPhrase={isSelectedPhrase}
              memberOfPhraseText={memberOfPhraseText}
              onEditPhrase={handleEditPhrase}
              reading={selectedTokenData?.reading}
              partOfSpeech={selectedTokenData?.partOfSpeech}
              baseForm={selectedTokenData?.baseForm}
              immersion={immersionOn}
              articleImpact={(() => {
                if (!selectedWord) return null;
                const blocker = keyBlockerWords.get(wordKey(selectedWord));
                return blocker ? { impact: blocker.impact, isKeyBlocker: true } : null;
              })()}
              onComprehensionLoaded={handleCardComprehensionLoaded}
            />
          </div>
        </div>
        {/* The vocabulary list is a study surface, not a reading one. In
            极简模式 the reading canvas gets the full width; the word's card
            still opens on click, so nothing becomes unreachable. */}
        {!zenMode && !minimalist && wordPanelOpen && (
          <WordListPanel
            entries={wordListEntries}
            selectedWord={selectedWord}
            onSelectWord={handleWordListSelect}
            keyBlockerWords={keyBlockerWords}
            blockerMeta={blockerMeta}
            onRefreshBlockers={handleRefreshBlockers}
            onClose={() => setWordPanelOpen(false)}
          />
        )}
      </div>
      {/* Floating gloss chip next to the selected token (iPad reader). */}
      {selectedWord && chipPos && !phraseText && (
        <button
          type="button"
          className="lq-word-chip"
          style={{ left: chipPos.left, top: chipPos.top }}
          aria-label={`${selectedWord} 释义`}
          onClick={() => setChipDismissed(`${selectedWord}@${selectedTokenData?.position}`)}
        >
          <span className="lq-word-chip-level">{wordLevels.get(wordKey(selectedWord)) ?? 1}</span>
          <span className="lq-word-chip-gloss">{wordDefs.get(wordKey(selectedWord))?.[0] || '查看释义'}</span>
          <span className="lq-word-chip-arrow" aria-hidden="true">›</span>
        </button>
      )}

      {/* Bottom chrome: play, layout/vocab pills, writing mascot (iPad). */}
      {!zenMode && (
        <div className="lq-reader-bottom">
          <button
            type="button" className="lq-reader-play" aria-label="朗读本句"
            onClick={() => {
              const first = lesson.tokens.filter(t => t.sentenceIndex === (selectedTokenData?.sentenceIndex ?? lesson.tokens[0]?.sentenceIndex ?? 0));
              if (first.length) speak(joinExampleSentence(first, lesson.language), lesson.language);
            }}
          ><svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5.5v13l11-6.5z" /></svg></button>
          <span className="lq-reader-bottom-pills">
            <button type="button" aria-label="阅读外观与注音设置" onClick={() => document.querySelector<HTMLElement>('button[title^="外观设置"]')?.click()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M8 9h8M8 13h5" /></svg>
            </button>
            <button type="button" aria-label={wordPanelOpen ? '收起词汇面板' : '展开词汇面板'} aria-pressed={wordPanelOpen} onClick={() => setWordPanelOpen(v => !v)}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="4" width="16" height="16" rx="3" /><path d="M9 4v16" /><path d="M13 9h4M13 13h4" /></svg>
            </button>
            <button type="button" aria-label="下一页" onClick={() => document.querySelector<HTMLElement>('.reader-desktop-next:not(:disabled)')?.click()}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="m7 14 5-5 5 5" /></svg>
            </button>
          </span>
          <Link to={`/writing?lessonId=${encodeURIComponent(lesson.id)}&language=${encodeURIComponent(lesson.language)}`} className="lq-reader-mascot" aria-label="AI 写作教练">
            <svg viewBox="0 0 24 24" fill="currentColor"><path d="M5 10a7 7 0 0 1 14 0v6a5 5 0 0 1-5 5h-4a5 5 0 0 1-5-5z" /><circle cx="9.2" cy="13.5" r="1" fill="#fff" /><circle cx="14.8" cy="13.5" r="1" fill="#fff" /><path d="M7 9 5.5 5.5M17 9l1.5-3.5" stroke="currentColor" strokeWidth="1.7" fill="none" strokeLinecap="round" /></svg>
          </Link>
        </div>
      )}

      {blockerNotice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="blocker-updated-notice"
          style={{
            position: 'fixed',
            bottom: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            padding: '8px 14px',
            borderRadius: '999px',
            backgroundColor: 'rgba(17, 24, 39, 0.88)',
            color: '#fff',
            fontSize: '12px',
            fontWeight: 600,
            zIndex: 60,
            pointerEvents: 'none',
            boxShadow: '0 4px 12px rgba(0,0,0,0.18)',
          }}
        >
          {blockerNotice}
        </div>
      )}

      {/* Reading Aid Panel - visible only in zen mode (task 6.2) */}
      {zenMode && lesson && (
        <ReadingAidPanel
          language={lesson.language}
          onAidsChange={handleAidsChange}
        />
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    height: '100vh',
    display: 'flex',
    flexDirection: 'column',
  },
  content: {
    flex: 1,
    display: 'flex',
    overflow: 'hidden',
  },
};
