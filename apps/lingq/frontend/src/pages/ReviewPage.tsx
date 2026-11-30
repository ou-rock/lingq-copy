import { useEffect, useRef, useState } from 'react';
import { clientFailed } from '../utils/client-log';
import { useParams, Link } from 'react-router-dom';
import { getReviewCards, submitReviewResult, ReviewCard } from '../api/client';
import { speak } from '../utils/tts';
import Button from '../components/ui/Button';
import { useDarkMode } from '../hooks/useDarkMode';
import { colors, darkColors, spacing, radius, typography, transitions, shadows, darkShadows } from '../styles/tokens';

type CardStyle = 'word-to-def' | 'def-to-word' | 'cloze';

export default function ReviewPage() {
  const { language } = useParams<{ language: string }>();
  return language ? <ReviewSession key={language} language={language} /> : null;
}

function ReviewSession({ language }: { language: string }) {
  const dark = useDarkMode();
  const c = dark ? darkColors : colors;
  const s = dark ? darkShadows : shadows;
  const [cards, setCards] = useState<ReviewCard[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [showBack, setShowBack] = useState(false);
  const [cardStyle, setCardStyle] = useState<CardStyle>('word-to-def');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<'retry' | 'stale' | null>(null);
  const [saving, setSaving] = useState(false);
  const requestPending = useRef(false);

  useEffect(() => {
    loadCards(language);
  }, [language]);

  async function loadCards(lang: string) {
    setLoading(true);
    setError(null);
    setSaveError(null);
    try {
      const data = await getReviewCards(lang);
      setCards(data);
      setCurrentIndex(0);
      setShowBack(false);
    } catch (e) {
      setError('加载复习卡片失败');
      clientFailed('review', 'load_cards', e);
    } finally {
      setLoading(false);
    }
  }

  async function handleResult(result: 'remembered' | 'forgotten') {
    const card = cards[currentIndex];
    if (!card || requestPending.current) return;

    requestPending.current = true;
    setSaving(true);
    setSaveError(null);
    try {
      await submitReviewResult(card.word, result, language, card.nextReviewDate);
    } catch (error) {
      clientFailed('review', 'submit_result', error);
      setSaveError((error as { status?: number } | null)?.status === 409 ? 'stale' : 'retry');
      return;
    } finally {
      requestPending.current = false;
      setSaving(false);
    }

    if (currentIndex + 1 < cards.length) {
      setCurrentIndex((prev) => prev + 1);
      setShowBack(false);
    } else {
      setCards([]);
    }
  }

  function getLanguageLabel(lang: string): string {
    const map: Record<string, string> = {
      cantonese: '粤语', japanese: '日语', german: '德语',
      italian: '意大利语', korean: '韩语',
    };
    return map[lang] || lang;
  }

  if (loading) {
    return (
      <div className="review-center" style={styles.center}>
        <p style={{ ...styles.loadingText, color: c.textMuted }}>加载中...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="review-center" style={styles.center}>
        <p style={{ color: c.danger, fontSize: typography.md }}>{error}</p>
        <Link to="/lessons" style={{ ...styles.backLink, color: c.primary }}>返回课程列表</Link>
      </div>
    );
  }

  if (cards.length === 0) {
    return (
      <div className="review-center" style={styles.center}>
        <div style={styles.emptyCard}>
          <h2 style={{ ...styles.emptyTitle, color: c.textPrimary }}>暂无待复习词汇</h2>
          <Link to="/lessons" style={{ textDecoration: 'none' }}>
            <Button variant="secondary">返回课程列表</Button>
          </Link>
        </div>
      </div>
    );
  }

  const card = cards[currentIndex];
  const progressPct = (currentIndex / cards.length) * 100;

  const lacksContext = cardStyle === 'cloze' && !card.contextSentence?.includes(card.word);
  const effectiveStyle = lacksContext ? 'word-to-def' : cardStyle;

  function renderFront() {
    switch (effectiveStyle) {
      case 'word-to-def':
        return (
          <>
            <h2 style={{ ...styles.cardWord, color: c.textPrimary }}>
              {card.word}
              <button
                onClick={(e) => { e.stopPropagation(); speak(card.word, language || ''); }}
                style={styles.speakBtn}
                title="朗读"
                aria-label="朗读单词"
              >🔊</button>
            </h2>
            {lacksContext && <p style={{ ...styles.hint, color: c.textMuted }}>暂无原文例句，请回忆这个词的意思。</p>}
            {card.contextSentence && (
              <p style={{ ...styles.context, color: c.textSecondary }}>{card.contextSentence}</p>
            )}
          </>
        );
      case 'def-to-word':
        return (
          <>
            <h2 style={{ ...styles.cardWord, color: c.textPrimary }}>{card.definition || '无释义'}</h2>
            <p style={{ ...styles.hint, color: c.textMuted }}>猜猜是哪个词？</p>
          </>
        );
      case 'cloze':
        return (
          <>
            <p style={{ ...styles.clozeText, color: c.textPrimary }}>
              {card.contextSentence
                ? card.contextSentence.replace(card.word, '______')
                : '______'}
            </p>
            <p style={{ ...styles.hint, color: c.textMuted }}>填入缺失的词</p>
          </>
        );
    }
  }

  function renderBack() {
    switch (effectiveStyle) {
      case 'word-to-def':
        return (
          <>
            <p style={{ ...styles.definition, color: c.textPrimary }}>{card.definition || '无释义'}</p>
            <span style={{ ...styles.levelTag, backgroundColor: c.bgTertiary, color: c.textMuted }}>Level {card.level}</span>
          </>
        );
      case 'def-to-word':
        return (
          <>
            <h2 style={{ ...styles.cardWord, color: c.textPrimary }}>{card.word}</h2>
            {card.contextSentence && <p style={{ ...styles.context, color: c.textSecondary }}>{card.contextSentence}</p>}
            <span style={{ ...styles.levelTag, backgroundColor: c.bgTertiary, color: c.textMuted }}>Level {card.level}</span>
          </>
        );
      case 'cloze':
        return (
          <>
            <h2 style={{ ...styles.cardWord, color: c.textPrimary }}>{card.word}</h2>
            <p style={{ ...styles.definition, color: c.textPrimary }}>{card.definition || '无释义'}</p>
            <span style={{ ...styles.levelTag, backgroundColor: c.bgTertiary, color: c.textMuted }}>Level {card.level}</span>
          </>
        );
    }
  }

  return (
    <div className="review-page" style={styles.page}>
      {/* Header */}
      <div className="review-header" style={styles.header}>
        <Link to="/lessons" style={{ ...styles.backLink, color: c.primary }}>← 返回</Link>
        <h1 style={{ ...styles.title, color: c.textPrimary }}>复习 · {getLanguageLabel(language || '')}</h1>
        <span style={{ ...styles.progress, color: c.textMuted }}>{currentIndex + 1} / {cards.length}</span>
      </div>

      {/* Progress bar */}
      <div style={{ ...styles.progressBar, backgroundColor: c.bgTertiary }}>
        <div style={{ ...styles.progressFill, width: `${progressPct}%`, backgroundColor: c.primary }} />
      </div>

      {/* Card style selector */}
      <div className="review-mode-selector" style={styles.styleSelector}>
        {([
          { value: 'word-to-def', label: '词→义' },
          { value: 'def-to-word', label: '义→词' },
          { value: 'cloze', label: '挖空' },
        ] as const).map((item) => (
          <button
            key={item.value}
            onClick={() => setCardStyle(item.value)}
            aria-pressed={cardStyle === item.value}
            style={{
              ...styles.styleBtn,
              backgroundColor: cardStyle === item.value ? c.primary : c.bgPrimary,
              color: cardStyle === item.value ? c.primaryText : c.textMuted,
              borderColor: cardStyle === item.value ? c.primary : c.border,
            }}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* Flashcard */}
      <div className="review-card-stage" style={styles.cardContainer}>
        <div
          className="review-card"
          style={{ ...styles.card, backgroundColor: c.bgSecondary, borderColor: c.border, boxShadow: s.md }}
          onClick={() => !showBack && setShowBack(true)}
          onKeyDown={(event) => {
            if (!showBack && (event.key === 'Enter' || event.key === ' ')) {
              event.preventDefault();
              setShowBack(true);
            }
          }}
          role="button"
          tabIndex={0}
          aria-label={showBack ? '复习卡片答案' : '显示复习卡片答案'}
        >
          <div className="review-card__face" style={styles.cardFace}>
            {!showBack ? (
              <>
                {renderFront()}
                <p style={{ ...styles.tapHint, color: c.textMuted }}>点击翻转</p>
              </>
            ) : (
              renderBack()
            )}
          </div>
        </div>
      </div>

      {/* Action buttons */}
      {saveError === 'retry' && <p role="alert" style={{ color: c.danger }}>评分未获确认。请检查连接后重试。</p>}
      {saveError === 'stale' && (
        <div role="alert" style={{ color: c.danger }}>
          这张卡的复习状态已更新。 <Button variant="secondary" onClick={() => loadCards(language)}>重新加载卡片</Button>
        </div>
      )}
      {showBack && saveError !== 'stale' && (
        <div className="review-actions" style={styles.actions} aria-busy={saving}>
          <button disabled={saving} onClick={() => handleResult('forgotten')} style={{ ...styles.forgotBtn, backgroundColor: c.dangerLight, color: c.danger, borderColor: c.danger }}>
            ❌ 忘记了
          </button>
          <button disabled={saving} onClick={() => handleResult('remembered')} style={{ ...styles.rememberBtn, backgroundColor: c.successLight, color: c.success, borderColor: c.success }}>
            ✅ 记住了
          </button>
        </div>
      )}
    </div>
  );
}

const styles: Record<string, React.CSSProperties> = {
  page: {
    maxWidth: '560px',
    margin: '0 auto',
    padding: `${spacing.xl} ${spacing.xl}`,
    minHeight: '100vh',
    display: 'flex',
    flexDirection: 'column',
  },
  center: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '100vh',
    padding: spacing.xl,
  },
  loadingText: {
    color: colors.textMuted,
    fontSize: typography.base,
  },
  emptyCard: {
    textAlign: 'center',
    padding: spacing['3xl'],
  },
  emptyIcon: {
    fontSize: '56px',
    marginBottom: spacing.lg,
  },
  emptyTitle: {
    fontSize: typography.xl,
    fontWeight: typography.bold,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.sm}`,
  },
  emptyDesc: {
    fontSize: typography.base,
    color: colors.textMuted,
    margin: `0 0 ${spacing.xl}`,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    gap: spacing.lg,
    marginBottom: spacing.lg,
  },
  backLink: {
    color: colors.primary,
    textDecoration: 'none',
    fontSize: typography.sm,
    fontWeight: typography.medium,
  },
  title: {
    flex: 1,
    fontSize: typography.lg,
    fontWeight: typography.semibold,
    color: colors.textPrimary,
    margin: 0,
  },
  progress: {
    fontSize: typography.sm,
    color: colors.textMuted,
    fontWeight: typography.medium,
  },
  progressBar: {
    width: '100%',
    height: '4px',
    backgroundColor: colors.bgTertiary,
    borderRadius: '2px',
    overflow: 'hidden',
    marginBottom: spacing.xl,
  },
  progressFill: {
    height: '100%',
    backgroundColor: colors.primary,
    borderRadius: '2px',
    transition: `width ${transitions.normal}`,
  },
  styleSelector: {
    display: 'flex',
    justifyContent: 'center',
    gap: spacing.sm,
    marginBottom: spacing.xl,
  },
  styleBtn: {
    padding: `${spacing.sm} ${spacing.lg}`,
    border: `1px solid ${colors.border}`,
    borderRadius: '20px',
    background: colors.bgPrimary,
    cursor: 'pointer',
    fontSize: typography.sm,
    color: colors.textMuted,
    fontWeight: typography.medium,
    transition: `all ${transitions.fast}`,
  },
  styleBtnActive: {
    background: colors.primary,
    color: '#fff',
    borderColor: colors.primary,
  },
  cardContainer: {
    flex: 1,
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: '280px',
  },
  card: {
    width: '100%',
    minHeight: '260px',
    backgroundColor: colors.bgPrimary,
    border: `1px solid ${colors.border}`,
    borderRadius: radius.xl,
    boxShadow: shadows.md,
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    transition: `all ${transitions.normal}`,
  },
  cardFace: {
    padding: spacing['3xl'],
    textAlign: 'center',
    width: '100%',
  },
  cardWord: {
    fontSize: '30px',
    fontWeight: typography.bold,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.lg}`,
  },
  speakBtn: {
    background: 'none',
    border: 'none',
    cursor: 'pointer',
    fontSize: '18px',
    padding: '0 4px',
    verticalAlign: 'middle',
  },
  context: {
    fontSize: typography.md,
    color: colors.textSecondary,
    lineHeight: typography.relaxed,
    margin: `0 0 ${spacing.md}`,
  },
  definition: {
    fontSize: typography.lg,
    color: colors.textPrimary,
    margin: `0 0 ${spacing.md}`,
  },
  levelTag: {
    fontSize: typography.xs,
    color: colors.textMuted,
    padding: `2px ${spacing.sm}`,
    backgroundColor: colors.bgTertiary,
    borderRadius: radius.sm,
  },
  hint: {
    fontSize: typography.sm,
    color: colors.textMuted,
    margin: `${spacing.sm} 0 0`,
  },
  clozeText: {
    fontSize: typography.lg,
    lineHeight: '1.8',
    color: colors.textPrimary,
    margin: `0 0 ${spacing.md}`,
  },
  tapHint: {
    fontSize: typography.xs,
    color: colors.textMuted,
    margin: `${spacing.xl} 0 0`,
    opacity: 0.6,
  },
  actions: {
    display: 'flex',
    gap: spacing.lg,
    justifyContent: 'center',
    padding: `${spacing.xl} 0`,
  },
  forgotBtn: {
    flex: 1,
    padding: `${spacing.md} ${spacing.xl}`,
    backgroundColor: colors.dangerLight,
    color: colors.danger,
    border: `1px solid ${colors.danger}`,
    borderRadius: radius.lg,
    fontSize: typography.md,
    fontWeight: typography.semibold,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
  rememberBtn: {
    flex: 1,
    padding: `${spacing.md} ${spacing.xl}`,
    backgroundColor: colors.successLight,
    color: colors.success,
    border: `1px solid ${colors.success}`,
    borderRadius: radius.lg,
    fontSize: typography.md,
    fontWeight: typography.semibold,
    cursor: 'pointer',
    transition: `all ${transitions.fast}`,
  },
};
