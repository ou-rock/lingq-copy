import { useEffect, useState, useMemo, useRef, useCallback } from 'react';
import { useParams, Link, useNavigate } from 'react-router-dom';
import ArticleArea, { TokenData } from '../components/Reader/ArticleArea';
import CardArea from '../components/Reader/CardArea';
import ReadingAidPanel from '../components/Reader/ReadingAidPanel';
import ReaderTopBar from '../components/Reader/ReaderTopBar';
import WordListPanel, { WordListEntry } from '../components/Reader/WordListPanel';
import YoutubePlayer, { YoutubePlayerHandle } from '../components/Reader/YoutubePlayer';
import SubtitleRail, { SubtitleCue } from '../components/Reader/SubtitleRail';
import { isNonWordToken } from '../utils/token-classify';
import { wordKey } from '../utils/word-key';
import { getLesson, getWords, getReviewCount, createPhrase, markWordKnown, updateWordStatus, WordInfo, getReadingAids, ReadingAidMetadata, getPhrasesForLesson, deletePhraseById, scanArticlePhrases, ScannedPhrase, ScannedProperNoun, simplifyLesson } from '../api/client';
import { useMinimalist } from '../hooks/useMinimalist';
import { useAutoSpeak } from '../hooks/useAutoSpeak';
import { speak } from '../utils/tts';
import { speakChinese } from '../utils/web-speech';
import { getImmersionSettings } from '../api/client';
import type { ReadingAidType } from '../utils/reading-aids-storage';
import '../components/Reader/reader-mobile.css';

interface LessonData {
  id: string;
  title: string;
  language: string;
  tokens: TokenData[];
  sourceUrl?: string;
  audioUrl?: string;
  videoId?: string;
  sourceChannelId?: string;
  captionTrackLanguages?: string;
  /** Raw JSON string of {de,en}[] from the backend (parsed lazily below). */
  translationPairs?: string;
}



export default function ReaderPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const minimalist = useMinimalist();
  const autoSpeak = useAutoSpeak();
  const [lesson, setLesson] = useState<LessonData | null>(null);
  const [wordLevels, setWordLevels] = useState<Map<string, number>>(new Map());
  const [wordDefs, setWordDefs] = useState<Map<string, string[]>>(new Map());
  const [selectedWord, setSelectedWord] = useState<string | null>(null);
  const [selectedPhrase, setSelectedPhrase] = useState<TokenData[] | null>(null);
  // Saved phrase texts for this lesson. Positions are derived, not stored, so the
  // same phrase gets marked at every occurrence in the article.
  const [phraseTexts, setPhraseTexts] = useState<string[]>([]);
  const [reviewCount, setReviewCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [zenMode, setZenMode] = useState(false);
  const [mobileLayout, setMobileLayout] = useState(
    () => typeof window !== 'undefined'
      && typeof window.matchMedia === 'function'
      && window.matchMedia('(max-width: 767px)').matches
  );
  const [wordPanelOpen, setWordPanelOpen] = useState(() => !mobileLayout);
  const [simplifying, setSimplifying] = useState(false);
  // Immersion mode is configured per language in Settings.
  const [immersionOn, setImmersionOn] = useState(false);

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
  // YouTube iframe ref + current playback position (ms) for subtitle tracking.
  const youtubeRef = useRef<YoutubePlayerHandle>(null);
  const [playerTimeMs, setPlayerTimeMs] = useState(0);
  // YouTube lesson display mode: watch the video, background audio only, or
  // pure text reading (the ArticleArea below always carries the normal
  // page/sentence/zen reading modes — this controls the video panel only).
  const [ytMode, setYtMode] = useState<'video' | 'audio' | 'text'>('video');
  const [playing, setPlaying] = useState(false);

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
      console.error('Failed to fetch reading aids:', e);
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
    loadData(id);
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

  async function loadData(lessonId: string) {
    setLoading(true);
    setError(null);
    try {
      const lessonData = await getLesson(lessonId);
      setLesson({
        id: lessonData.id,
        title: lessonData.title,
        language: lessonData.language,
        tokens: (lessonData.tokens || []).map(t => ({
          text: t.text,
          position: t.position,
          sentenceIndex: t.sentenceIndex,
          reading: t.reading,
          partOfSpeech: t.partOfSpeech,
          baseForm: t.baseForm,
          startTime: t.startTime,
          endTime: t.endTime,
        })),
        videoId: lessonData.videoId,
        sourceChannelId: lessonData.sourceChannelId,
        captionTrackLanguages: lessonData.captionTrackLanguages,
        translationPairs: lessonData.translationPairs,
      });

      const words = await getWords(lessonData.language);
      const levels = new Map<string, number>();
      const defs = new Map<string, string[]>();
      // Store under the canonical (lowercased) key only — see utils/word-key.ts.
      // Keeping a second entry under the original casing caused levels to drift
      // when only one of the two copies was updated.
      words.forEach((w: WordInfo) => {
        levels.set(wordKey(w.text), w.level);
        if (w.definitions && w.definitions.length > 0) {
          defs.set(wordKey(w.text), w.definitions);
        }
      });
      setWordLevels(levels);
      setWordDefs(defs);

      try {
        const rc = await getReviewCount(lessonData.language);
        setReviewCount(rc.count);
      } catch {
        // Review count is non-critical
      }

      // Load existing phrases for this lesson.
      // We only keep the phrase TEXTS — the highlighted positions are derived by
      // matching every occurrence in the article, so a phrase saved once shows up
      // everywhere it appears (mirroring how word levels behave).
      try {
        const phrases = await getPhrasesForLesson(lessonId);
        setPhraseTexts(phrases.map((p) => p.text));
      } catch {
        // Phrases non-critical
      }
    } catch (e) {
      setError('加载课程失败');
      console.error(e);
    } finally {
      setLoading(false);
    }
  }

  function handleWordClick(word: string) {
    setSelectedWord(word);
    setSelectedPhrase(null);
    // Auto-speak: pronounce the word immediately so the learner hears it
    // without hunting for the speaker icon. Controlled by a global toggle.
    if (autoSpeak && lesson) {
      speak(word, lesson.language);
    }
  }

  function handleWordListSelect(word: string) {
    handleWordClick(word);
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
        console.error('Failed to re-fetch reading aids after level change:', e);
      });
    }
  }

  // Keyboard shortcuts: 1/2/3/4 to set selected word's level, - to dismiss/ignore
  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (!selectedWord || !lesson) return;
      const key = e.key;
      if (key === '1' || key === '2' || key === '3' || key === '4') {
        const newLevel = parseInt(key, 10);
        const currentLevel = wordLevels.get(wordKey(selectedWord)) ?? 1;
        if (newLevel === currentLevel) return;
        // Update locally
        handleStatusChange(selectedWord, newLevel);
        // Update on backend
        updateWordStatus(selectedWord, newLevel, lesson.language).catch((err) =>
          console.error('Failed to update word level via keyboard:', err)
        );
      } else if (key === '-') {
        // Ignore: mark as permanently ignored (level 5) — never shows highlight, never reviewed
        e.preventDefault();
        const currentLevel = wordLevels.get(wordKey(selectedWord)) ?? 1;
        if (currentLevel === 5) return;
        handleStatusChange(selectedWord, 5);
        updateWordStatus(selectedWord, 5, lesson.language).catch((err) =>
          console.error('Failed to ignore word via keyboard:', err)
        );
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedWord, lesson, wordLevels, zenMode]);

  // Handle page turn: auto-mark remaining blue words as known
  function handlePageTurn(autoMarkedWords: string[]) {
    setWordLevels((prev) => {
      const next = new Map(prev);
      for (const word of autoMarkedWords) {
        next.set(wordKey(word), 4);
      }
      return next;
    });

    // Batch mark known on backend
    if (lesson) {
      for (const word of autoMarkedWords) {
        markWordKnown(word, lesson.language).catch((e) =>
          console.error('Failed to auto-mark word:', e)
        );
      }
    }
  }

  // Handle multi-select phrase
  function handlePhraseSelect(tokens: TokenData[]) {
    setSelectedPhrase(tokens);
    setSelectedWord(null);
  }

  async function handleCreatePhrase() {
    if (!selectedPhrase || !lesson || selectedPhrase.length < 2) return;
    const text = joinTokenTexts(selectedPhrase);
    const startPosition = selectedPhrase[0].position;
    const endPosition = selectedPhrase[selectedPhrase.length - 1].position;

    try {
      await createPhrase({
        lessonId: lesson.id,
        text,
        language: lesson.language,
        startPosition,
        endPosition,
      });

      // Register the phrase text; all its occurrences get marked automatically
      setPhraseTexts(prev => (prev.includes(text) ? prev : [...prev, text]));

      setSelectedWord(text);
      setSelectedPhrase(null);
    } catch (e) {
      console.error('Failed to create phrase:', e);
    }
  }

  function handleCloseCard() {
    setSelectedWord(null);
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
      console.error('Phrase scan failed:', e);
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
      console.error('Cannot map suggestion tokens to positions');
      return;
    }
    try {
      await createPhrase({
        lessonId: lesson.id,
        text: suggestion.text,
        language: lesson.language,
        startPosition: startPos,
        endPosition: endPos,
      });
      // Register the phrase text; all its occurrences get marked automatically
      setPhraseTexts(prev => (prev.includes(suggestion.text) ? prev : [...prev, suggestion.text]));
      // Remove from suggestions
      setSuggestedPhrases(prev => prev.filter(s => s.text !== suggestion.text));
    } catch (e) {
      console.error('Failed to accept phrase suggestion:', e);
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
        console.error('Failed to ignore noun:', e)
      );
    }
    setSuggestedNouns([]);
  }

  // Ignore a single proper noun
  async function handleIgnoreNoun(text: string) {
    if (!lesson) return;
    handleStatusChange(text, 5);
    updateWordStatus(text, 5, lesson.language).catch(e =>
      console.error('Failed to ignore noun:', e)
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
      console.error('Simplify failed:', e);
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

  // Parsed translation-pairs array derived from the JSON string the backend
  // stores. We only parse once per lesson so the ArticleArea's row index stays
  // stable across renders. Malformed JSON is treated as "no translation pairs".
  const parsedTranslationPairs = useMemo<{ de: string; en: string }[]>(() => {
    if (!lesson?.translationPairs) return [];
    try {
      const parsed = JSON.parse(lesson.translationPairs);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((p: any) => p && typeof p.de === 'string' && typeof p.en === 'string')
        .map((p: any) => ({ de: p.de, en: p.en }));
    } catch {
      return [];
    }
  }, [lesson?.translationPairs]);

  // Timestamped subtitle cues for the bottom rail. Backend stores these as
  // { de, en, startMs, endMs }[] in the same translationPairs JSON; entries
  // without a Chinese track carry en="" but keep their timestamps so the rail
  // can still track the original-language audio.
  const parsedSubtitles = useMemo<SubtitleCue[]>(() => {
    if (!lesson?.translationPairs) return [];
    try {
      const parsed = JSON.parse(lesson.translationPairs);
      if (!Array.isArray(parsed)) return [];
      return parsed
        .filter((p: any) => p && typeof p.de === 'string' && typeof p.startMs === 'number' && typeof p.endMs === 'number')
        .map((p: any) => ({ source: p.de, target: p.en ?? '', startMs: p.startMs, endMs: p.endMs }));
    } catch {
      return [];
    }
  }, [lesson?.translationPairs]);

  // Seek the embedded YouTube iframe to a cue's start (no-op when the embed
  // is gated and not playing — the rail still shows the transcript).
  function handleSubtitleSeek(seconds: number) {
    youtubeRef.current?.seekTo(seconds);
  }

  // Read a subtitle line aloud. Prefers the Chinese translation; falls back to
  // the original-language line via the existing TTS service. This works even
  // when the video embed is blocked, so the rail is useful standalone.
  function handleSubtitleSpeak(cue: SubtitleCue) {
    if (cue.target) {
      speakChinese(cue.target);
      return;
    }
    if (cue.source && lesson) {
      speak(cue.source, lesson.language);
    }
  }

  // Play a Chinese line via browser Web Speech. Called from the 对照译文 panel
  // when the lesson is a YouTube import with a Chinese track. Returns silently
  // when the browser has no voices available.
  function handleChineseSpeak(text: string) {
    if (!text) return;
    speakChinese(text);
  }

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
    const seen = new Set<string>();
    const entries: WordListEntry[] = [];
    for (const token of lesson.tokens) {
      const text = token.text.trim();
      // Skip punctuation, symbols and pure numbers — they aren't learnable words
      if (isNonWordToken(text)) continue;
      const key = wordKey(text);
      if (seen.has(key)) continue;
      seen.add(key);
      entries.push({
        text,
        level: wordLevels.get(key) ?? 1,
        definitions: wordDefs.get(key) ?? [],
      });
    }
    return entries;
  }, [lesson, wordLevels, wordDefs]);

  // Calculate progress
  const totalUniqueWords = new Set(lesson?.tokens.map((t) => t.text.trim()).filter(Boolean) || []);
  const knownCount = Array.from(totalUniqueWords).filter(
    (w) => (wordLevels.get(wordKey(w)) ?? 0) >= 4
  ).length;
  const progress = totalUniqueWords.size > 0 ? Math.round((knownCount / totalUniqueWords.size) * 100) : 0;

  // Get context sentence for selected word
  // Helper: join token texts with appropriate separator based on language
  function joinTokenTexts(tokens: TokenData[]): string {
    if (!lesson) return tokens.map(t => t.text).join('');
    const spaceLangs = ['german', 'italian', 'korean'];
    const sep = spaceLangs.includes(lesson.language) ? ' ' : '';
    return tokens.map(t => t.text).join(sep);
  }

  function getContextSentence(): string {
    if (!selectedWord || !lesson) return '';
    const token = lesson.tokens.find((t) => t.text === selectedWord);
    if (!token) return '';
    const sentenceTokens = lesson.tokens.filter((t) => t.sentenceIndex === token.sentenceIndex);
    return joinTokenTexts(sentenceTokens);
  }

  // Get token data for selected word (for reading/POS)
  function getSelectedTokenData(): TokenData | undefined {
    if (!selectedWord || !lesson) return undefined;
    return lesson.tokens.find((t) => t.text === selectedWord);
  }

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
  const selectedTokenData = getSelectedTokenData();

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
    setSelectedWord(phraseText);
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
        setSelectedWord(null);
      }
    } catch (e) {
      console.error('Failed to delete phrase:', e);
    }
  }

  return (
    <div className={`reader-page${zenMode ? ' is-zen' : ''}`} style={styles.page}>
      {/* Top bar - hidden in zen mode */}
      {!zenMode && (
        <>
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
              <span>📡 外部全网推荐课程素材（抓取自：{lesson.sourceUrl.replace(/^https?:\/\//, '').split('/')[0]}）</span>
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
              <span style={{ fontSize: '13px', color: '#15803d', fontWeight: 600 }}>🎵 包含抓取网页原声语音</span>
              <audio controls src={lesson.audioUrl} style={{ height: '32px' }} />
            </div>
          )}
          {lesson.videoId && (
            <div style={{
              padding: '12px 16px',
              backgroundColor: '#fef2f2',
              borderBottom: '1px solid #fecaca',
            }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, gap: 8, flexWrap: 'wrap' }}>
                <span style={{ fontSize: '13px', color: '#991b1b', fontWeight: 600 }}>
                  🎬 YouTube 双语课程（{(() => {
                    try {
                      const langs = lesson.captionTrackLanguages ? JSON.parse(lesson.captionTrackLanguages) : null;
                      const target = langs?.target;
                      return target ? `原文 + ${target}` : '原文（该视频无中文字幕）';
                    } catch { return '原文'; }
                  })()}）
                </span>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                  <div style={{ display: 'flex', border: '1px solid #991b1b', borderRadius: '6px', overflow: 'hidden' }}>
                    {([['video', '📺 看视频'], ['audio', '🎧 背景音'], ['text', '📖 文字']] as const).map(([m, label]) => (
                      <button
                        key={m}
                        onClick={() => {
                          setYtMode(m);
                          if (m === 'text') { setPlaying(false); youtubeRef.current?.pause(); }
                        }}
                        style={{
                          padding: '2px 10px',
                          fontSize: '12px',
                          cursor: 'pointer',
                          fontWeight: 600,
                          border: 'none',
                          background: ytMode === m ? '#991b1b' : 'transparent',
                          color: ytMode === m ? '#fff' : '#991b1b',
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <a href="https://accounts.google.com/ServiceLogin?continue=https%3A//www.youtube.com" target="_blank" rel="noreferrer" style={{ color: '#991b1b', fontSize: '12px', textDecoration: 'none', fontWeight: 600 }}>
                    🔓 登录 YouTube
                  </a>
                  <a href={`https://www.youtube.com/watch?v=${lesson.videoId}`} target="_blank" rel="noreferrer" style={{ color: '#991b1b', fontSize: '12px', textDecoration: 'none' }}>
                    在 YouTube 打开 ↗
                  </a>
                </div>
              </div>
              <p style={{ fontSize: '11px', color: '#b91c1c', margin: '0 0 6px', opacity: 0.85 }}>
                视频无法播放？点「登录 YouTube」在新标签登录后，回到本页按 Ctrl+Shift+R 刷新即可（需允许浏览器第三方 Cookie）。
              </p>
              {/* Player stays mounted across modes so audio keeps playing when
                  switching video → audio. Container visible only in 'video'. */}
              <div style={{ display: ytMode === 'video' ? 'flex' : 'none', gap: 12, alignItems: 'stretch', flexWrap: 'wrap' }}>
                <div style={{ flex: '0 0 58%', minWidth: 280 }}>
                  <YoutubePlayer
                    ref={youtubeRef}
                    videoId={lesson.videoId}
                    onTimeUpdate={setPlayerTimeMs}
                  />
                </div>
                <div style={{ flex: '1 1 0', minWidth: 260, maxHeight: 360, overflow: 'hidden' }}>
                  {parsedSubtitles.length > 0 && (
                    <SubtitleRail
                      subtitles={parsedSubtitles}
                      currentTimeMs={playerTimeMs}
                      onSeekTo={handleSubtitleSeek}
                      onSpeakLine={handleSubtitleSpeak}
                    />
                  )}
                </div>
              </div>

              {/* Background-audio mode: video hidden, compact control bar +
                  full-width subtitle rail so the article below stays readable. */}
              {ytMode === 'audio' && (
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '4px 0 8px' }}>
                    <button
                      onClick={() => {
                        if (playing) { youtubeRef.current?.pause(); setPlaying(false); }
                        else { youtubeRef.current?.play(); setPlaying(true); }
                      }}
                      style={{
                        padding: '4px 14px', fontSize: '13px', cursor: 'pointer',
                        border: '1px solid #991b1b', borderRadius: '6px',
                        background: '#991b1b', color: '#fff', fontWeight: 600,
                      }}
                    >
                      {playing ? '⏸ 暂停' : '▶ 播放'}
                    </button>
                    <span style={{ fontVariantNumeric: 'tabular-nums', fontSize: 13, color: '#7f1d1d' }}>
                      {Math.floor(playerTimeMs / 60000)}:{String(Math.floor((playerTimeMs % 60000) / 1000)).padStart(2, '0')}
                    </span>
                    <span style={{ fontSize: 11, color: '#b91c1c', opacity: 0.75 }}>背景音播放中，字幕跟随高亮</span>
                  </div>
                  {parsedSubtitles.length > 0 && (
                    <div style={{ height: 200, overflow: 'hidden' }}>
                      <SubtitleRail
                        subtitles={parsedSubtitles}
                        currentTimeMs={playerTimeMs}
                        onSeekTo={handleSubtitleSeek}
                        onSpeakLine={handleSubtitleSpeak}
                      />
                    </div>
                  )}
                </div>
              )}

              {/* 'text' mode: nothing here — the ArticleArea below is the whole
                  experience, exactly like a non-YouTube lesson. */}
            </div>
          )}


        </>
      )}


      {/* Main content */}
      <div className="reader-layout" style={styles.content}>
        <ArticleArea
          tokens={lesson.tokens}
          wordLevels={wordLevels}
          onWordClick={handleWordClick}
          selectedWord={selectedWord}
          onPageTurn={handlePageTurn}
          onPhraseSelect={handlePhraseSelect}
          phrasePositions={phrasePositions}
          language={lesson.language}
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
          translationPairs={parsedTranslationPairs}
          onChineseLineSpeak={lesson.videoId ? handleChineseSpeak : undefined}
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
            role={selectedWord || phraseText ? 'dialog' : undefined}
            aria-modal={selectedWord || phraseText ? 'true' : undefined}
            aria-label={phraseText ? '创建词组' : selectedWord ? `${selectedWord} 的词卡` : undefined}
          >
            <div className="reader-sheet-handle" aria-hidden="true" />
            <CardArea
              word={selectedWord}
              level={selectedWord ? wordLevels.get(wordKey(selectedWord)) ?? 1 : 1}
              definitions={selectedWord ? wordDefs.get(wordKey(selectedWord)) ?? [] : []}
              contextSentence={getContextSentence()}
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
            onClose={() => setWordPanelOpen(false)}
          />
        )}
      </div>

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
