import { useState, useEffect, useRef } from 'react';
import { updateWordStatus, addWordDefinition, markWordKnown, lookupDictionary, DictionaryResult, getImmersionDefinition } from '../../api/client';
import { speak } from '../../utils/tts';
import { useDarkMode } from '../../hooks/useDarkMode';

/** Dark-mode surface colors for this panel's cards/inputs (component uses raw hex, not tokens). */
const SURFACE = {
  light: { bg: '#fafafa', card: '#fff', border: '#eee', inputBorder: '#ddd', text: '#333', textMuted: '#888', textFaint: '#999', textFainter: '#bbb' },
  dark: { bg: '#1e1e22', card: '#26262b', border: '#35353a', inputBorder: '#44444c', text: '#e8e8ea', textMuted: '#9a9aa2', textFaint: '#7a7a82', textFainter: '#5c5c64' },
};

interface CardAreaProps {
  word: string | null;
  level: number;
  definitions: string[];
  contextSentence: string;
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
  immersion?: boolean;
}

export default function CardArea({
  word,
  level,
  definitions,
  contextSentence,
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
}: CardAreaProps) {
  const dark = useDarkMode();
  const sf = dark ? SURFACE.dark : SURFACE.light;
  const [newDefinition, setNewDefinition] = useState('');
  const [loading, setLoading] = useState(false);
  const [showAllDefs, setShowAllDefs] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Dictionary lookup state
  const [dictResults, setDictResults] = useState<DictionaryResult[]>([]);
  const [dictLoading, setDictLoading] = useState(false);

  // Immersion definition: target language only, built from known words.
  const [immersionDef, setImmersionDef] = useState<string | null>(null);
  const [immersionLoading, setImmersionLoading] = useState(false);
  // Native-language definitions stay available but collapsed, so immersion is
  // the default experience without trapping the learner when they're stuck.
  const [showNative, setShowNative] = useState(false);

  useEffect(() => {
    setShowNative(false);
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

  // Fetch dictionary results when word changes
  useEffect(() => {
    if (!word || !language) {
      setDictResults([]);
      return;
    }
    let cancelled = false;
    setDictLoading(true);
    lookupDictionary(word, language)
      .then((results) => {
        if (!cancelled) setDictResults(results);
      })
      .catch(() => {
        if (!cancelled) setDictResults([]);
      })
      .finally(() => {
        if (!cancelled) setDictLoading(false);
      });
    return () => { cancelled = true; };
  }, [word, language]);

  if (!word && !phraseText) {
    return (
      <div className="reader-card-area is-empty" style={{ ...styles.container, backgroundColor: sf.bg }}>
        <div style={styles.placeholder}>
          <p style={{ color: sf.textFaint, fontSize: '14px', margin: 0 }}>← 点击词汇查看详情</p>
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
          <p style={{ fontSize: '13px', color: sf.textMuted, margin: '0 0 8px' }}>已选择词组</p>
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
      await updateWordStatus(word, newLevel, language);
      onStatusChange(word, newLevel);
    } catch (e) {
      console.error('Failed to update word status:', e);
    } finally {
      setLoading(false);
    }
  }

  async function handleAddDefinition() {
    if (!word || !newDefinition.trim()) return;
    setLoading(true);
    try {
      await addWordDefinition(word, newDefinition.trim(), language);
      onStatusChange(word, Math.max(level, 2), newDefinition.trim());
      setNewDefinition('');
    } catch (e) {
      console.error('Failed to add definition:', e);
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
      console.error('Failed to mark word as known:', e);
    } finally {
      setLoading(false);
    }
  }

  async function handleUseDictDefinition(definition: string) {
    if (!word) return;
    setLoading(true);
    try {
      await addWordDefinition(word, definition, language);
      onStatusChange(word, Math.max(level, 2), definition);
    } catch (e) {
      console.error('Failed to add dictionary definition:', e);
    } finally {
      setLoading(false);
    }
  }

  const isBlue = level === 1;
  const isLearning = level === 2 || level === 3;
  const showBaseForm = baseForm && baseForm !== word;

  return (
    <div className="reader-card-area" style={{ ...styles.container, backgroundColor: sf.bg }}>
      {/* Header: word + reading on same line */}
      <div style={styles.header}>
        <div style={styles.wordRow}>
          <h2 style={{ ...styles.wordText, color: sf.text }}>{word}</h2>
          <button
            onClick={() => word && speak(word, language)}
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
            <span style={{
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
        <div style={styles.metaRow}>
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
        <div style={{ ...styles.bluePrompt, backgroundColor: dark ? 'rgba(108,176,255,0.12)' : '#e8f4fd' }}>
          <p style={{ ...styles.bluePromptText, color: dark ? '#8FC0FF' : '#1976d2' }}>添加释义以开始学习</p>
        </div>
      )}

      {/* Immersion definition — target language only */}
      {immersion && (
        <div style={styles.section}>
          <div style={{ ...styles.immersionBox, backgroundColor: dark ? 'rgba(58,90,68,0.25)' : '#F4F8F5', borderColor: dark ? '#3A5A44' : '#CFE3D6' }}>
            {immersionLoading ? (
              <span style={{ ...styles.immersionMuted, color: sf.textMuted }}>生成沉浸式释义…</span>
            ) : immersionDef ? (
              <span style={{ ...styles.immersionText, color: dark ? '#B7D9C2' : '#22402C' }}>{immersionDef}</span>
            ) : (
              <span style={{ ...styles.immersionMuted, color: sf.textMuted }}>暂无沉浸式释义</span>
            )}
          </div>
          {/* An escape hatch: immersion shouldn't become a dead end. */}
          {definitions.length > 0 && (
            <button onClick={() => setShowNative((v) => !v)} style={styles.moreDefsBtn}>
              {showNative ? '隐藏母语释义' : '查看母语释义'}
            </button>
          )}
        </div>
      )}

      {/* Definitions - collapsible for long lists.
          In immersion mode these are native-language, so they stay hidden until
          explicitly requested. */}
      {definitions.length > 0 && (!immersion || showNative) && (
        <div style={styles.section}>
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

      {/* Add definition input */}
      <div style={styles.section}>
        <div style={styles.inputRow}>
          <input
            ref={inputRef}
            type="text"
            value={newDefinition}
            onChange={(e) => setNewDefinition(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleAddDefinition()}
            placeholder={isBlue ? '输入释义...' : '添加释义...'}
            style={{ ...styles.input, borderColor: sf.inputBorder, backgroundColor: sf.card, color: sf.text }}
          />
          <button
            onClick={handleAddDefinition}
            disabled={loading || !newDefinition.trim()}
            style={styles.addBtn}
          >
            +
          </button>
        </div>
      </div>

      {/* Level selector - horizontal slider */}
      <div style={styles.section}>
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
      </div>

      {/* Context sentence */}
      {contextSentence && (
        <div style={styles.section}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
            <p style={{ ...styles.context, flex: 1, color: sf.textMuted, backgroundColor: sf.card, borderColor: sf.border }}>{contextSentence}</p>
            <button
              onClick={() => speak(contextSentence, language)}
              style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '14px', padding: '6px 2px', flexShrink: 0 }}
              title="朗读句子"
              aria-label="朗读句子"
            >🔊</button>
          </div>
        </div>
      )}

      {/* Dictionary section. Hidden in immersion mode unless the learner asked
          for native help — these results are Chinese/English glosses. */}
      {word && (!immersion || showNative) && (
        <div style={styles.section}>
          <div style={styles.dictHeader}>
            <span style={{ ...styles.dictTitle, color: sf.textMuted }}>词典</span>
          </div>
          {dictLoading ? (
            <div style={{ ...styles.dictLoading, color: sf.textFaint }}>查询词典中...</div>
          ) : dictResults.length > 0 ? (
            <div style={styles.dictResultsContainer}>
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
                  {result.type === 'api' && result.definitions.length > 0 && (
                    <div style={styles.dictDefinitions}>
                      {result.definitions.map((def, di) => (
                        <div key={di} style={styles.dictDefRow}>
                          <span style={{ ...styles.dictDefText, color: sf.text }}>{def}</span>
                          <button
                            onClick={() => handleUseDictDefinition(def)}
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

const styles: Record<string, React.CSSProperties> = {
  container: {
    flex: 2.5,
    padding: '12px 14px',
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
    fontSize: '20px',
    margin: 0,
    fontWeight: 600,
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
    padding: '6px 10px',
    border: '1px solid #ddd',
    borderRadius: '4px',
    fontSize: '13px',
  },
  addBtn: {
    padding: '6px 12px',
    backgroundColor: '#4a9eff',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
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
    accentColor: '#4a9eff',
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
    backgroundColor: '#4caf50',
    color: '#fff',
    border: 'none',
    borderRadius: '4px',
    fontSize: '11px',
    fontWeight: 'bold',
    cursor: 'pointer',
    whiteSpace: 'nowrap',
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
    color: '#4a9eff',
  },
  dictLink: {
    fontSize: '14px',
    color: '#4a9eff',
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
    color: '#4a9eff',
    textDecoration: 'none',
  },
  dictEmpty: {
    fontSize: '12px',
    color: '#bbb',
    padding: '8px',
    textAlign: 'center' as const,
  },
};
