import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { TargetLanguage } from '../api/writing';
import { addWritingCollection, deleteWritingCollection, deleteWritingRecord, getPrompt, getWritingCollection, getWritingRecords, getWritingStats, submitWriting, type FeedbackItem, type WritingRecord, type WritingStats } from '../api/writing';
import FeedbackPanel from '../components/Writing/FeedbackPanel';
import { useWriting } from '../hooks/useWriting';
import { cancelWritingRequests, getWritingVersion, isWritingLanguage, selectWritingLanguage, setWritingDraft, setWritingMode, setWritingState } from '../utils/writing-store';

const LANGUAGES: Array<{ value: TargetLanguage; label: string }> = [
  { value: 'japanese', label: '日语' }, { value: 'cantonese', label: '粤语' },
  { value: 'german', label: '德语' }, { value: 'italian', label: '意大利语' }, { value: 'korean', label: '韩语' },
];
const MODES = [{ value: 'progressive', label: '渐进式' }, { value: 'contrastive', label: '对照式' }, { value: 'proposed', label: '命题式' }] as const;

export default function WritingPage() {
  const [searchParams] = useSearchParams();
  const session = useWriting();
  const [language, setLanguage] = useState<TargetLanguage>('japanese');
  const [immersionOn, setImmersionOn] = useState(false);
  const [records, setRecords] = useState<WritingRecord[]>([]);
  const [collection, setCollection] = useState<Array<{ id: string; expression: string; dimension: string }>>([]);
  const [stats, setStats] = useState<WritingStats | null>(null);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; cancelWritingRequests(); };
  }, []);
  function changeLanguage(next: TargetLanguage) {
    selectWritingLanguage(next);
    setLanguage(next);
    setRecords([]);
    setCollection([]);
    setStats(null);
  }
  const stillCurrent = (version: number) => mounted.current && getWritingVersion() === version;
  const refresh = async () => {
    if (!mounted.current || !isWritingLanguage(language)) return;
    const version = getWritingVersion();
    const [r, c, s] = await Promise.all([getWritingRecords(language), getWritingCollection(language), getWritingStats(language)]);
    if (stillCurrent(version)) { setRecords(r); setCollection(c); setStats(s); }
  };
  useEffect(() => {
    const incomingLanguage = searchParams.get('language');
    const lessonId = searchParams.get('lessonId');
    changeLanguage(incomingLanguage && LANGUAGES.some(item => item.value === incomingLanguage)
      ? incomingLanguage as TargetLanguage : 'japanese');
    setWritingState({ lessonId });
  }, [searchParams]);
  useEffect(() => { void refresh().catch(() => {}); }, [language]);
  async function loadPrompt() {
    const version = getWritingVersion();
    setWritingState({ loading: true, error: null, record: null });
    try { const prompt = await getPrompt(session.mode, language, session.lessonId || undefined); if (stillCurrent(version)) setWritingState({ prompt }); }
    catch (error) { if (stillCurrent(version)) setWritingState({ error: error instanceof Error ? error.message : '无法生成练习' }); }
    finally { if (stillCurrent(version)) setWritingState({ loading: false }); }
  }
  async function submit() {
    const version = getWritingVersion();
    setWritingState({ loading: true, error: null });
    try {
      const response = await submitWriting(session.mode, { language, draft: session.draft, immersionOn, context: session.prompt?.context || undefined });
      if (!stillCurrent(version)) return;
      setWritingState({ record: response.record }); await refresh();
    } catch (error) { if (stillCurrent(version)) setWritingState({ error: error instanceof Error ? error.message : '提交失败，请稍后重试' }); }
    finally { if (stillCurrent(version)) setWritingState({ loading: false }); }
  }
  async function save(item: FeedbackItem) { if (!session.record) return; await addWritingCollection({ sourceRecordId: session.record.id, language, expression: item.suggestion, dimension: item.dimension }); await refresh(); }
  return <div className="mobile-page writing-page" style={{ maxWidth: 960, margin: '0 auto', padding: 28 }}>
    <h1>写作辅导</h1>
    <label>目标语言 <select data-testid="writing-language-select" value={language} onChange={(e) => changeLanguage(e.target.value as TargetLanguage)}>{LANGUAGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>{' '}
    <label><input type="checkbox" checked={immersionOn} onChange={(e) => setImmersionOn(e.target.checked)} /> 沉浸式反馈</label>
    <div role="tablist" aria-label="练习形态" style={{ display: 'flex', gap: 8, margin: '20px 0' }}>
      {MODES.map((mode) => <button key={mode.value} type="button" role="tab" aria-selected={session.mode === mode.value} onClick={() => setWritingMode(mode.value)}>{mode.label}</button>)}
    </div>
    <button type="button" data-testid="writing-load-prompt-button" onClick={() => void loadPrompt()} disabled={session.loading}>获取练习</button>
    {session.prompt && <section aria-live="polite" className="writing-prompt"><strong>{session.prompt.instruction || session.prompt.prompt}</strong><p>{session.prompt.template}</p><small>{session.prompt.hint}</small></section>}
    <label htmlFor="writing-draft" style={{ display: 'block', marginTop: 16 }}>{session.mode === 'contrastive' ? '你想表达的中文意思' : '你的目标语言草稿'}</label>
    <textarea id="writing-draft" data-testid="writing-draft-input" value={session.draft} maxLength={1000} rows={7} style={{ width: '100%', marginTop: 8 }} onChange={(e) => setWritingDraft(e.target.value)} placeholder={session.mode === 'contrastive' ? '例如：我想说今天终于完成了一件重要的事。' : '写下你想练习的句子或短文。'} />
    <div style={{ display: 'flex', justifyContent: 'space-between' }}><small>{session.draft.length}/1000</small><button type="button" data-testid="writing-submit-button" onClick={() => void submit()} disabled={session.loading || !session.draft.trim()}>{session.loading ? '正在辅导…' : '提交并获得反馈'}</button></div>
    {session.error && <p role="alert" style={{ color: '#b42318' }}>{session.error}。草稿仍已保留，可修改后重试。</p>}
    {session.record && <FeedbackPanel draft={session.record.draft} items={session.record.feedback} language={language} onSave={(item) => void save(item)} />}
    <section><h2>练习记录</h2>{records.length === 0 ? <p>还没有该语言的练习记录。</p> : <ul>{records.map((record) => <li key={record.id}><button type="button" onClick={() => setWritingState({ record, draft: record.draft })}>查看 {record.mode} · {record.createdAt.slice(0, 10)}</button>{' '}<button type="button" onClick={() => void deleteWritingRecord(record.id).then(refresh)}>删除</button></li>)}</ul>}</section>
    <section><h2>表达收藏</h2>{collection.length === 0 ? <p>把反馈中的表达收藏到这里。</p> : <ul>{collection.map((item) => <li key={item.id}>{item.expression}（{item.dimension}） <button type="button" onClick={() => void deleteWritingCollection(item.id).then(refresh)}>删除</button></li>)}</ul>}</section>
    <section><h2>写作统计</h2>{stats ? <><p>累计写作字数：{stats.wordCount}</p><ul>{Object.entries(stats.dimensionDistribution).map(([dimension, count]) => <li key={dimension}>{dimension}：{count}</li>)}</ul><h3>进步趋势</h3>{stats.trend.length === 0 ? <p>完成几次练习后，这里会显示每日错误密度。</p> : <ul>{stats.trend.map((point) => <li key={point.date}>{point.date}：{point.draftCount} 篇，平均 {point.errorDensity.toFixed(1)} 条重点反馈/篇</li>)}</ul>}</> : <p>正在加载统计…</p>}</section>
  </div>;
}
