import { clientFailed } from '../../utils/client-log';

import { useState, useEffect, useRef } from 'react';
import { updateWordStatus, addWordDefinition, markWordKnown, lookupDictionary, DictionaryResult, type WordOrigin, getImmersionDefinition, getWordComprehension, type WordComprehension, type CompanionItem } from '../../api/client';
import { speak } from '../../utils/tts';
import { useDarkMode } from '../../hooks/useDarkMode';
import { CompanionLineage } from './SeedCompanions';

/** Dark-mode surface colors for this panel's cards/inputs (component uses raw hex, not tokens). */
const SURFACE = {
  light: { bg: 'var(--lr-gloss)', card: '#fffaf4', border: '#b99eb5', inputBorder: '#826b81', text: '#281c33', textMuted: '#58475a', textFaint: '#665468', textFainter: '#665468' },
  dark: { bg: 'var(--lr-gloss)', card: '#393040', border: '#715e75', inputBorder: '#a58da8', text: '#fff2e9', textMuted: '#d7c9d9', textFaint: '#cbb7cd', textFainter: '#cbb7cd' },
};

interface CardAreaProps {
  word: string | null;
  level: number;
  definitions: string[];
  contextSentence: string;
  contextTranslation?: string;
  origin?: WordOrigin;
  language: string;
  onStatusChange: (word: string, newLevel: number, newDefinition?: string) => void;
  onClose?: () => void;
  // Phrase mode
  phraseText?: string | null;
  onCreatePhrase?: () => void;
  onDeletePhrase?: () => void;
  isPhrase?: boolean;
  memberOfPhraseText?: string | null;
  onEditPhrase?: (phraseText: string) => void;
  // Linguistic info
  reading?: string;
  partOfSpeech?: string;
  baseForm?: string;
  /** Immersion mode: explanations must be in the target language only. */
  immersion?: boolean | null;
  /** Present when Jev analysis flagged this word as blocking whole-article comprehension. */
  articleImpact?: { impact: number; isKeyBlocker: boolean } | null;
  /** Called when single-word Jev evaluation finishes so the side panel can reflect the sharper single-word score. */
  onComprehensionLoaded?: (word: string, result: WordComprehension) => void;
  /** 词友记条目：存在时词卡显示「它的轨迹」折叠区（PRD §5.3 / SEED-REQ-16）。 */
  companion?: CompanionItem | null;
}

export default function CardArea({
  word,
  level,
  definitions,
  contextSentence,
  contextTranslation,
  origin,
  language,
  onStatusChange,
  onClose,
  phraseText,
  onCreatePhrase,
  onDeletePhrase,
  isPhrase,
  memberOfPhraseText,
  onEditPhrase,
  reading,
  partOfSpeech,
  baseForm,
  immersion = false,
  articleImpact = null,
  onComprehensionLoaded,
  companion = null,
}: CardAreaProps) {
  const dark = useDarkMode();
  const sf = dark ? SURFACE.dark : SURFACE.light;
  const [newDefinition, setNewDefinition] = useState('');
  const [loading, setLoading] = useState(false);
  const [saveNotice, setSaveNotice] = useState('');
  const [showAllDefs, setShowAllDefs] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Dictionary lookup state
  const [dictResults, setDictResults] = useState<DictionaryResult[]>([]);
  const [dictLoading, setDictLoading] = useState(false);
  const [lookupAttempt, setLookupAttempt] = useState(0);

  // Jev understanding probability state
  const [comprehension, setComprehension] = useState<WordComprehension | null>(null);
  const [compLoading, setCompLoading] = useState(false);

  // Immersion definition: target language only, built from known words.
  const [immersionDef, setImmersionDef] = useState<string | null>(null);
  const [immersionLoading, setImmersionLoading] = useState(false);
  // Native-language definitions stay available but collapsed, so immersion is
  // the default experience without trapping the learner when they're stuck.
  const [nativePanel, setNativePanel] = useState<{ key: string; open: boolean } | null>(null);
  const dictionaryKey = JSON.stringify([language, word]);
  const requestedNative = nativePanel?.key === dictionaryKey;
  const showNative = requestedNative && nativePanel.open;
  const shouldLookup = immersion === false || requestedNative;
  const nativeVisible = immersion === false || showNative;

  useEffect(() => {
    if (!immersion || !word || !language) {
      setImmersionDef(null);
      return;
    }
    let cancelled = false;
    setImmersionLoading(true);
    setImmersionDef(null);
    getImmersionDefinition(language, word)
      .then((r) => { if (!cancelled) setImmersionDef(r.definition); })
      .catch(() => { if (!cancelled) setImmersionDef(null); })
      .finally(() => { if (!cancelled) setImmersionLoading(false); });
    return () => { cancelled = true; };
  }, [immersion, word, language]);

  // No auto-focus — keyboard shortcuts (1/2/3/4/-) take priority
  // User manually clicks the input to add definitions

  const onCompLoadedRef = useRef(onComprehensionLoaded);
  onCompLoadedRef.current = onComprehensionLoaded;

  useEffect(() => {
    if (!word || !language) {
      setComprehension(null);
      setCompLoading(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    setCompLoading(true);
    setComprehension(null);
    getWordComprehension(word, language, { baseForm, isPhrase, signal: controller.signal })
      .then((res) => {
        if (cancelled) return;
        if (res && typeof res.understands === 'number' && Number.isFinite(res.understands)) {
          setComprehension(res);
          onCompLoadedRef.current?.(word, res);
        } else {
          setComprehension(null);
        }
      })
      .catch(() => {
        if (!cancelled) setComprehension(null);
      })
      .finally(() => {
        if (!cancelled) setCompLoading(false);
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [word, language, baseForm, isPhrase, level]);

  // A requested dictionary may finish while collapsed; reopening reuses that result.
  useEffect(() => {
    if (!word || !language || !shouldLookup) {
      setDictResults([]);
      return;
    }
    let cancelled = false;
    setDictLoading(true);
    lookupDictionary(word, language, lookupAttempt > 0)
      .then((results) => {
        if (!cancelled) setDictResults(results);
      })
      .catch(() => {
        if (!cancelled) setDictResults([{ source: '词典', type: 'api', definitions: [], error: '词典查询失败' }]);
      })
      .finally(() => {
        if (!cancelled) setDictLoading(false);
      });
    return () => { cancelled = true; };
  }, [word, language, lookupAttempt, shouldLookup]);

  if (!word && !phraseText) {
    return (
      <div className="reader-card-area is-empty" style={{ ...styles.container, backgroundColor: sf.bg }}>
        <div style={styles.placeholder}>
          <p style={{ color: sf.textFaint, fontSize: '16px', fontWeight: 700, margin: 0 }}>点击词汇查看释义</p>
          <p style={{ color: sf.textFainter, fontSize: '12px', marginTop: '4px' }}>
            Shift+点击选择词组
          </p>
        </div>
      </div>
    );
  }

  // Phrase mode
  if (phraseText && !word) {
    return (
      <div className="reader-card-area is-phrase-draft" style={{ ...styles.container, backgroundColor: sf.bg }}>
        <div style={styles.header}>
          <h2 style={{ ...styles.wordText, color: sf.text }}>{phraseText}</h2>
          {onClose && (
            <button className="reader-card-close" onClick={onClose} style={{ ...styles.closeBtn, color: sf.textMuted, borderColor: sf.inputBorder }} aria-label="关闭词卡">×</button>
          )}
        </div>
        <div style={styles.section}>
          {onCreatePhrase && (
            <button onClick={onCreatePhrase} style={styles.createPhraseBtn}>
              创建词组
            </button>
          )}
        </div>
      </div>
    );
  }

  async function handleLevelChange(newLevel: number) {
    if (!word) return;
    setLoading(true);
    try {
      await updateWordStatus(word, newLevel, language, origin);
      onStatusChange(word, newLevel);
    } catch (e) {
      clientFailed('reader_card', 'update_word_status', e);
    } finally {
      setLoading(false);
    }
  }

  async function saveDefinition(definition: string, clearDraft: boolean) {
    if (loading || !word || !definition) return;
    setLoading(true);
    setSaveNotice('');
    try {
      await addWordDefinition(word, definition, language, origin);
      onStatusChange(word, Math.max(level, 2), definition);
      if (clearDraft) setNewDefinition('');
      setSaveNotice('释义已保存到词汇表');
    } catch (e) {
      setSaveNotice('未能保存，请重试');
      clientFailed('reader_card', 'add_definition', e);
    } finally {
      setLoading(false);
    }
  }

  async function handleMarkKnown() {
    if (!word) return;
    setLoading(true);
    try {
      await markWordKnown(word, language);
      onStatusChange(word, 4);
    } catch (e) {
      clientFailed('reader_card', 'mark_word_known', e);
    } finally {
      setLoading(false);
    }
  }

  const isBlue = level === 1;
  const isLearning = level === 2 || level === 3;
  const showBaseForm = baseForm && baseForm !== word;
  const probPercent = comprehension && typeof comprehension.understands === 'number'
    ? Math.round(Math.min(1, Math.max(0, comprehension.understands)) * 100)
    : null;
  const compSourceLabel = comprehension ? getComprehensionSourceLabel(comprehension.source) : '';
  const probTooltip = comprehension && probPercent !== null
    ? (comprehension.source === 'jev' || comprehension.source === 'cache'
      ? (level <= 1
        ? `由 Jev 仅根据你的已掌握词库推测的先验理解概率（${probPercent}%，尚未在平台标记）`
        : `由 Jev 结合「${getLevelLabel(level)}」状态与已掌握词库评估的理解概率（${probPercent}%）`)
      : comprehension.source === 'heuristic'
        ? `Jev 暂不可用，当前为本地估算（${probPercent}%）${comprehension.error ? `：${comprehension.error}` : ''}`
        : `由备用模型估算的理解概率（${probPercent}%）`)
    : '基于 Jev 模型评估你理解这个单词的概率';

  return (
    <div className="reader-card-area" style={{ ...styles.container, backgroundColor: sf.bg }}>
      {/* Header: word + reading on same line */}
      <div style={styles.header}>
        <div style={styles.wordRow}>
          <h2 style={{ ...styles.wordText, color: sf.text }}>{word}</h2>
          <button
            className="reader-card-speak"
            onClick={() => word && speak(language === 'japanese' && reading ? reading : word, language)}
            style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '16px', padding: '0 2px' }}
            title="朗读单词"
            aria-label="朗读单词"
          >🔊</button>
          {reading && (
            <span style={{ ...styles.reading, color: sf.textMuted }}>{reading}</span>
          )}
          {isPhrase ? (
            <span style={{ fontSize: '10px', padding: '1px 6px', borderRadius: '8px', backgroundColor: dark ? 'rgba(252,228,236,0.15)' : '#fce4ec', color: dark ? '#f48fb1' : '#c62828', fontWeight: 'bold' }}>
              词组
            </span>
          ) : (
            <span className="reader-card-coin" style={{
              ...styles.levelBadge,
              backgroundColor: isBlue ? '#6cb0ff' : isLearning ? '#ffff00' : '#4caf50',
              color: isBlue ? '#fff' : '#333',
            }}>
              {level}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', gap: '4px' }}>
          {isPhrase && onDeletePhrase && (
            <button onClick={onDeletePhrase} style={{ background: 'none', border: '1px solid #e57373', borderRadius: '4px', color: '#e57373', fontSize: '11px', padding: '2px 6px', cursor: 'pointer' }} title="删除词组">
              删除
            </button>
          )}
          {onClose && (
            <button className="reader-card-close" onClick={onClose} style={{ ...styles.closeBtn, color: sf.textMuted, borderColor: sf.inputBorder }} aria-label="关闭词卡">×</button>
          )}
        </div>
      </div>

      {/* Part of speech and base form */}
      {(partOfSpeech || showBaseForm) && (
        <div className="lq-sheet-meta" style={styles.metaRow}>
          {partOfSpeech && (
            <span style={{ ...styles.posTag, backgroundColor: dark ? 'rgba(63,81,181,0.2)' : '#e8eaf6', color: dark ? '#9FA8DA' : '#3f51b5' }}>{partOfSpeech}</span>
          )}
          {showBaseForm && (
            <span style={{ ...styles.baseForm, color: sf.textMuted }}>原形: {baseForm}</span>
          )}
        </div>
      )}

      {/* Phrase membership hint */}
      {memberOfPhraseText && (
        <div style={{ backgroundColor: dark ? 'rgba(252,228,236,0.12)' : '#fce4ec', borderRadius: '6px', padding: '6px 10px', marginBottom: '8px', borderLeft: '3px solid #e57373', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
          <span style={{ fontSize: '12px', color: dark ? '#f48fb1' : '#c62828' }}>属于词组「{memberOfPhraseText}」</span>
          {onEditPhrase && (
            <button
              onClick={() => onEditPhrase(memberOfPhraseText)}
              style={{ fontSize: '11px', padding: '2px 8px', border: '1px solid #e57373', borderRadius: '4px', background: sf.card, color: dark ? '#f48fb1' : '#c62828', cursor: 'pointer', whiteSpace: 'nowrap' }}
            >
              编辑词组
            </button>
          )}
        </div>
      )}

      {/* Blue word prompt */}
      {isBlue && (
        <div className="lq-sheet-blueprompt" style={{ ...styles.bluePrompt, backgroundColor: dark ? 'rgba(108,176,255,0.12)' : '#e8f4fd' }}>
          <p style={{ ...styles.bluePromptText, color: dark ? '#8FC0FF' : '#1976d2' }}>保存释义后，这个词会加入词汇表。</p>
        </div>
      )}

      {immersion !== false && (
        <div style={styles.section}>
          {immersion === null ? (
            <p role="status" style={{ color: sf.textMuted }}>正在读取词卡设置…</p>
          ) : <div style={{ ...styles.immersionBox, backgroundColor: dark ? 'rgba(58,90,68,0.25)' : '#F4F8F5', borderColor: dark ? '#3A5A44' : '#CFE3D6' }}>
            {immersionLoading ? (
              <span style={{ ...styles.immersionMuted, color: sf.textMuted }}>生成沉浸式释义…</span>
            ) : immersionDef ? (
              <span style={{ ...styles.immersionText, color: dark ? '#B7D9C2' : '#22402C' }}>{immersionDef}</span>
            ) : (
              <span style={{ ...styles.immersionMuted, color: sf.textMuted }}>暂无沉浸式释义</span>
            )}
          </div>}
          {/* An escape hatch: immersion shouldn't become a dead end. */}
          <button aria-expanded={showNative} onClick={() => setNativePanel({ key: dictionaryKey, open: !showNative })} style={styles.moreDefsBtn}>
            {showNative ? '隐藏母语释义' : '查看母语释义'}
          </button>
        </div>
      )}

      {/* Definitions - collapsible for long lists.
          In immersion mode these are native-language, so they stay hidden until
          explicitly requested. */}
      {definitions.length > 0 && nativeVisible && (
        <div className="lq-sheet-meaning" style={styles.section}>
          <div style={{
            ...(isLearning ? styles.definitionBoxHighlight : styles.definitionBox),
            backgroundColor: isLearning ? (dark ? 'rgba(255,235,59,0.08)' : '#fffde7') : sf.card,
            borderColor: isLearning ? (dark ? 'rgba(255,235,59,0.3)' : '#ffeb3b') : sf.border,
          }}>
            {(showAllDefs ? definitions : definitions.slice(0, 2)).map((def, i) => (
              <div key={i} style={styles.definitionItem}>
                <span style={{ color: '#4a9eff', marginRight: '4px' }}>•</span>
                <span style={{ fontSize: '14px', lineHeight: '1.3', color: sf.text }}>{def}</span>
              </div>
            ))}
            {definitions.length > 2 && (
              <button
                onClick={() => setShowAllDefs(!showAllDefs)}
                style={styles.moreDefsBtn}
              >
                {showAllDefs ? '收起' : `更多释义 (${definitions.length - 2})`}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 它的轨迹（PRD §5.3 / SEED-REQ-16）：词友记折叠区，空态不显示从未遇见的词 */}
      {companion && (
        <div style={styles.section}>
          <CompanionLineage companion={companion} dark={dark} />
        </div>
      )}

      {/* Add definition input */}
      <div className="lq-sheet-notes" style={styles.section}>
        <div className="lq-sheet-notes-head">
          <span>笔记</span>
          <button
            type="button"
            className="lq-generate-btn"
            onClick={() => {
              const first = dictResults.flatMap(r => r.definitions)[0];
              if (first) setNewDefinition(first);
              else { setLookupAttempt(a => a + 1); inputRef.current?.focus(); }
            }}
          >生成</button>
        </div>
        <div style={styles.inputRow}>
          <input
            ref={inputRef}
            type="text"
            aria-label="词语释义"
            disabled={loading}
            value={newDefinition}
            onChange={(e) => setNewDefinition(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.repeat && !e.nativeEvent.isComposing) void saveDefinition(newDefinition.trim(), true);
            }}
            placeholder="输入释义"
            style={{ ...styles.input, borderColor: sf.inputBorder, backgroundColor: sf.card, color: sf.text }}
          />
          <button
            onClick={() => void saveDefinition(newDefinition.trim(), true)}
            className="reader-save-definition"
            disabled={loading || !newDefinition.trim()}
            style={styles.addBtn}
          >
            {loading ? '处理中' : '保存'}
          </button>
        </div>
        <p role="status" className="definition-status">{saveNotice}</p>
      </div>

      {/* Level selector - horizontal slider */}
      <div className="lq-sheet-status" style={styles.section}>
        <div className="lq-stepper" aria-label="词汇状态">
          <button type="button" aria-label="编辑笔记" onClick={() => inputRef.current?.focus()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20h4L20 8l-4-4L4 16z" /><path d="m13.5 6.5 4 4" /></svg>
          </button>
          {[1, 2, 3, 4].map(lvl => (
            <button
              key={lvl} type="button" aria-label={`状态 ${lvl}`} aria-pressed={level === lvl}
              className={level === lvl ? 'is-active' : ''}
              onClick={() => void handleLevelChange(lvl)}
            >{lvl}</button>
          ))}
          <button type="button" aria-label="标记为已掌握" onClick={() => void handleMarkKnown()}>
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="m4.5 12.5 5 5 10-11" /></svg>
          </button>
        </div>
        <div style={styles.levelRow}>
          <span style={{ ...styles.labelInline, color: sf.textMuted }}>等级</span>
          <input
            type="range"
            min={1}
            max={4}
            step={1}
            value={level}
            onChange={(e) => handleLevelChange(parseInt(e.target.value, 10))}
            disabled={loading}
            style={styles.levelSlider}
            aria-label="词汇等级"
          />
          <span style={{
            ...styles.levelNumber,
            backgroundColor: getLevelColor(level),
            color: level === 1 ? '#fff' : '#333',
          }}>
            {level}
          </span>
          <span style={{ ...styles.levelLabel, color: sf.textMuted }}>{getLevelLabel(level)}</span>
          <button
            onClick={handleMarkKnown}
            disabled={loading || level === 4}
            style={{
              ...styles.knownBtnInline,
              opacity: level === 4 ? 0.5 : 1,
            }}
          >
            {level === 4 ? '✓' : '✓ 已知'}
          </button>
        </div>
        <div style={styles.probRow} title={probTooltip}>
          <span style={{ ...styles.labelInline, color: sf.textMuted }}>理解概率</span>
          <div
            style={{
              ...styles.probTrack,
              backgroundColor: dark ? 'rgba(255,255,255,0.12)' : 'rgba(40,28,51,0.10)',
            }}
            aria-hidden="true"
          >
            {probPercent !== null && (
              <div
                style={{
                  ...styles.probFill,
                  width: `${probPercent}%`,
                  backgroundColor: getProbColor(probPercent),
                }}
              />
            )}
          </div>
          <span style={{ ...styles.probValue, color: sf.text }} data-testid="word-comprehension-prob">
            {compLoading ? '测算中…' : probPercent !== null ? `${probPercent}%` : '—'}
          </span>
          {!compLoading && compSourceLabel && (
            <span style={{ ...styles.probSource, color: sf.textFaint, borderColor: sf.border }}>
              {compSourceLabel}
            </span>
          )}
        </div>
        {articleImpact?.isKeyBlocker && level < 4 && (
          <div
            style={{
              ...styles.keyBlockerBanner,
              backgroundColor: dark ? 'rgba(249, 115, 22, 0.18)' : '#ffedd5',
              borderColor: dark ? 'rgba(251, 146, 60, 0.45)' : '#fdba74',
              color: dark ? '#fed7aa' : '#9a3412',
            }}
          >
            🎯 重点学习：不理解此词会影响全文理解（影响度 {Math.round(articleImpact.impact * 100)}%）
          </div>
        )}
      </div>

      {/* Context sentence */}
      {contextSentence && (
        <div className="lq-sheet-sentence" style={styles.section}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
            <p style={{ ...styles.context, flex: 1, color: sf.textMuted, backgroundColor: sf.card, borderColor: sf.border }}>
              {contextSentence}
              {contextTranslation && <span className="lq-sheet-translation">{contextTranslation}</span>}
            </p>
            <button
              onClick={() => speak(contextSentence, language)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: '6px 2px', flexShrink: 0 }}
              title="朗读句子"
              aria-label="朗读句子"
            >🔊</button>
            <button
              className="lq-copy-sentence"
              onClick={() => { void navigator.clipboard?.writeText(contextSentence).catch(() => {}); }}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: '6px 2px', flexShrink: 0 }}
              title="复制句子"
              aria-label="复制句子"
            >⧉</button>
          </div>
        </div>
      )}

      {/* Dictionary section. Hidden in immersion mode unless the learner asked
          for native help — these results are Chinese/English glosses. */}
      {word && nativeVisible && (
        <div className="lq-sheet-dict" style={styles.section}>
          <div style={styles.dictHeader}>
            <span style={{ ...styles.dictTitle, color: sf.textMuted }}>词典</span>
          </div>
          {dictLoading ? (
            <div style={{ ...styles.dictLoading, color: sf.textFaint }}>查询词典中...</div>
          ) : dictResults.length > 0 ? (
            <div style={styles.dictResultsContainer}>
              {dictResults.some(result => result.error) && (
                <button type="button" onClick={() => setLookupAttempt(attempt => attempt + 1)}>重试词典查询</button>
              )}
              {dictResults.map((result, idx) => (
                <div key={idx} style={{ ...styles.dictResultItem, backgroundColor: sf.card, borderColor: sf.border }}>
                  <div style={styles.dictSourceRow}>
                    <span style={styles.dictSourceName}>{result.source}</span>
                    {result.type === 'link' && result.url && (
                      <a
                        href={result.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={styles.dictLink}
                      >
                        →
                      </a>
                    )}
                  </div>
                  {result.error && <p role="status">{result.error}</p>}
                  {result.type === 'api' && !result.error && result.definitions.length > 0 && (
                    <div style={styles.dictDefinitions}>
                      {result.definitions.map((def, di) => (
                        <div key={di} style={styles.dictDefRow}>
                          <span style={{ ...styles.dictDefText, color: sf.text }}>{def}</span>
                          <button
                            onClick={() => void saveDefinition(def, false)}
                            disabled={loading}
                            style={styles.dictUseBtn}
                          >
                            使用此释义
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                  {result.type === 'link' && result.url && (
                    <a
                      href={result.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      style={styles.dictLinkFull}
                    >
                      在 {result.source} 中查看 →
                    </a>
                  )}
                </div>
              ))}
            </div>
          ) : (
            <div style={{ ...styles.dictEmpty, color: sf.textFainter }}>暂无词典结果</div>
          )}
        </div>
      )}
    </div>
  );
}

function getLevelColor(level: number): string {
  switch (level) {
    case 1: return '#6cb0ff';
    case 2: return '#ffff00';
    case 3: return '#ffffc0';
    case 4: return '#4caf50';
    default: return '#f0f0f0';
  }
}

function getLevelLabel(level: number): string {
  switch (level) {
    case 1: return '新词';
    case 2: return '学习中';
    case 3: return '接近掌握';
    case 4: return '已认识';
    default: return '';
  }
}

function getProbColor(percent: number): string {
  if (percent >= 75) return '#4caf50';
  if (percent >= 45) return '#f59e0b';
  return '#6cb0ff';
}

function getComprehensionSourceLabel(source: WordComprehension['source']): string {
  if (source === 'jev' || source === 'cache') return 'Jev';
  if (source === 'heuristic') return '估算';
  return 'AI';
}

const styles: Record<string, React.CSSProperties> = {
  container: {
    flex: 2.5,
    padding: 'clamp(14px, 2vw, 28px)',
    overflowY: 'auto',
    backgroundColor: '#fafafa',
  },
  placeholder: {
    display: 'flex',
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
    height: '100%',
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '8px',
  },
  wordRow: {
    display: 'flex',
    alignItems: 'baseline',
    gap: '8px',
  },
  wordText: {
    fontSize: 'clamp(22px, 2.5vw, 38px)',
    overflowWrap: 'anywhere',
    margin: 0,
    fontWeight: 800,
  },
  reading: {
    fontSize: '13px',
    color: '#888',
  },
  levelBadge: {
    fontSize: '10px',
    padding: '1px 6px',
    borderRadius: '8px',
    fontWeight: 'bold',
  },
  closeBtn: {
    background: 'none',
    border: '1px solid #ddd',
    borderRadius: '50%',
    width: '24px',
    height: '24px',
    fontSize: '14px',
    cursor: 'pointer',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    color: '#999',
  },
  metaRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginBottom: '8px',
  },
  posTag: {
    fontSize: '11px',
    padding: '1px 6px',
    borderRadius: '3px',
    backgroundColor: '#e8eaf6',
    color: '#3f51b5',
    fontWeight: 500,
  },
  baseForm: {
    fontSize: '11px',
    color: '#888',
  },
  bluePrompt: {
    backgroundColor: '#e8f4fd',
    borderRadius: '6px',
    padding: '6px 10px',
    marginBottom: '8px',
    borderLeft: '3px solid #6cb0ff',
  },
  bluePromptText: {
    margin: 0,
    fontSize: '12px',
    color: '#1976d2',
  },
  section: {
    marginBottom: '10px',
  },
  immersionBox: {
    padding: '10px 12px',
    backgroundColor: '#F4F8F5',
    border: '1px solid #CFE3D6',
    borderRadius: '6px',
    marginBottom: '6px',
  },
  immersionText: {
    fontSize: '15px',
    lineHeight: 1.6,
    color: '#22402C',
  },
  immersionMuted: {
    fontSize: '13px',
    color: '#8B8D98',
  },
  definitionBox: {
    backgroundColor: '#fff',
    borderRadius: '6px',
    padding: '8px 10px',
    border: '1px solid #eee',
  },
  definitionBoxHighlight: {
    backgroundColor: '#fffde7',
    borderRadius: '6px',
    padding: '8px 10px',
    border: '1px solid #ffeb3b',
  },
  definitionItem: {
    display: 'flex',
    alignItems: 'flex-start',
    marginBottom: '2px',
  },
  moreDefsBtn: {
    marginTop: '4px',
    padding: '2px 0',
    background: 'none',
    border: 'none',
    color: '#4a9eff',
    fontSize: '12px',
    cursor: 'pointer',
    fontWeight: 500,
  },
  inputRow: {
    display: 'flex',
    gap: '6px',
  },
  input: {
    flex: 1,
    minWidth: 0,
    padding: '6px 10px',
    border: '1px solid #ddd',
    borderRadius: '4px',
    fontSize: '13px',
  },
  addBtn: {
    padding: '6px 12px',
    backgroundColor: 'var(--lr-ink)',
    color: 'var(--lr-inverse)',
    border: 'none',
    borderRadius: '12px',
    minHeight: '42px',
    cursor: 'pointer',
    fontSize: '14px',
    fontWeight: 'bold',
  },
  levelRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
  },
  labelInline: {
    fontSize: '12px',
    color: '#888',
    whiteSpace: 'nowrap',
  },
  levelSlider: {
    width: '80px',
    height: '4px',
    cursor: 'pointer',
    accentColor: 'var(--lr-accent)',
  },
  levelNumber: {
    fontSize: '11px',
    padding: '2px 7px',
    borderRadius: '8px',
    fontWeight: 'bold',
    minWidth: '18px',
    textAlign: 'center',
  },
  levelLabel: {
    fontSize: '11px',
    color: '#888',
    whiteSpace: 'nowrap',
  },
  knownBtnInline: {
    marginLeft: 'auto',
    padding: '4px 10px',
    backgroundColor: 'var(--lr-mint)',
    color: 'var(--lr-ink)',
    border: 'none',
    borderRadius: '9px',
    fontSize: '11px',
    fontWeight: 'bold',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
  },
  probRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '8px',
    marginTop: '8px',
  },
  probTrack: {
    flex: 1,
    height: '6px',
    borderRadius: '999px',
    overflow: 'hidden',
    minWidth: '48px',
  },
  probFill: {
    height: '100%',
    borderRadius: '999px',
    transition: 'width 200ms ease',
  },
  probValue: {
    fontSize: '12px',
    fontWeight: 700,
    fontVariantNumeric: 'tabular-nums',
    whiteSpace: 'nowrap',
  },
  probSource: {
    fontSize: '10px',
    padding: '0 5px',
    borderRadius: '6px',
    border: '1px solid #ddd',
    lineHeight: '16px',
    whiteSpace: 'nowrap',
  },
  keyBlockerBanner: {
    marginTop: '6px',
    padding: '5px 8px',
    borderRadius: '6px',
    border: '1px solid #fdba74',
    fontSize: '11px',
    fontWeight: 600,
    lineHeight: 1.4,
  },
  context: {
    fontSize: '13px',
    color: '#555',
    backgroundColor: '#fff',
    padding: '8px',
    borderRadius: '4px',
    border: '1px solid #eee',
    margin: 0,
    lineHeight: '1.5',
  },
  createPhraseBtn: {
    width: '100%',
    padding: '8px',
    backgroundColor: '#ff9800',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
    fontSize: '13px',
    fontWeight: 'bold',
    cursor: 'pointer',
  },
  dictHeader: {
    display: 'flex',
    alignItems: 'center',
    marginBottom: '6px',
  },
  dictTitle: {
    fontSize: '13px',
    fontWeight: 600,
    color: '#555',
  },
  dictLoading: {
    fontSize: '12px',
    color: '#999',
    padding: '8px',
    textAlign: 'center' as const,
  },
  dictResultsContainer: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '8px',
  },
  dictResultItem: {
    backgroundColor: '#fff',
    borderRadius: '6px',
    padding: '8px 10px',
    border: '1px solid #eee',
  },
  dictSourceRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: '4px',
  },
  dictSourceName: {
    fontSize: '12px',
    fontWeight: 600,
    color: 'var(--lr-accent)',
  },
  dictLink: {
    fontSize: '14px',
    color: 'var(--lr-accent)',
    textDecoration: 'none',
    fontWeight: 'bold',
  },
  dictDefinitions: {
    display: 'flex',
    flexDirection: 'column' as const,
    gap: '4px',
  },
  dictDefRow: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: '8px',
  },
  dictDefText: {
    fontSize: '13px',
    color: '#333',
    flex: 1,
  },
  dictUseBtn: {
    padding: '2px 8px',
    backgroundColor: '#e8f5e9',
    color: '#2e7d32',
    border: '1px solid #c8e6c9',
    borderRadius: '3px',
    fontSize: '11px',
    cursor: 'pointer',
    whiteSpace: 'nowrap' as const,
    fontWeight: 500,
  },
  dictLinkFull: {
    fontSize: '12px',
    color: 'var(--lr-accent)',
    textDecoration: 'none',
  },
  dictEmpty: {
    fontSize: '12px',
    color: '#bbb',
    padding: '8px',
    textAlign: 'center' as const,
  },
};
