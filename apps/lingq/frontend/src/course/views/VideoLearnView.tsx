// 视频学习闭环：从 public/js/views/video.js 的 VideoLearn class 移植为函数组件。
// 阶段：analyze（理解度缺口）→ intro（图音初识）→ cloze（原视频切片听辨）
//       → shadow（原声影子跟读）→ quiz（快速复测）→ rewatch（二刷原视频验收）。
import { useEffect, useRef, useState } from 'react';
import { downloadCoursePack, fetchCourse, fetchLibraryPlan, fetchShard, postVideoSession } from '../api/api';
import { getState, setProgress } from '../store/store';
import { useSettings } from '../store/hooks';
import { SceneNode } from '../components/SceneNode';
import { LoadingBox } from '../components/LoadingBox';
import { ComprehensionProfileCard, PostWatchFeedbackCard } from '../components/ComprehensionPanel';
import { toast } from '../components/ToastHost';
import {
  isListening, listen, mediaRecorderAvailable, recognitionAvailable,
  record, sameText, scorePronunciation, speak, stopListening, transcribeAudio,
  ttsVoiceFor, verdictOf,
} from '../speech/speech';
import { diffText, diffSummary } from '../speech/speech';
import { DiffLine } from '../components/DiffLine';
import { createVad, vadAvailable } from '../speech/vad';
import type { RouteParams } from '../routes';
import type { LibraryPlan, PlanWord, PlanStats, TranscriptSentence } from '../types';
import type { RecordingHandle } from '../speech/speech';
import type { VadHandle } from '../speech/vad';
import { KeySettingsLink } from '../components/KeySettingsLink';

const SPEECH_LANG: Record<string, string> = { ja: 'ja-JP', de: 'de-DE' };
const LANG_LABEL: Record<string, string> = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };

// reader 词级 → 展示标签与配色（与 LibraryVideoView 同一套口径）。
const READER_LEVEL_TAG: Record<number, { label: string; color: string }> = {
  0: { label: '未见过', color: '#842a58' },
  1: { label: '未学会', color: '#884219' },
  2: { label: '学习中', color: 'var(--gold)' },
  3: { label: '接近掌握', color: '#47611f' },
  4: { label: '已掌握', color: 'var(--green)' },
  5: { label: '已忽略', color: 'var(--muted)' },
};

// 精力档位 → 标签与配色（与 LibraryVideoView 同一套口径）。
const EFFORT_TAG: Record<string, { label: string; color: string }> = {
  skip: { label: '已理解', color: 'var(--green)' },
  light: { label: '轻量', color: '#47611f' },
  normal: { label: '待学', color: 'var(--gold)' },
  intensive: { label: '重点练习', color: 'var(--coral)' },
};

/** 覆盖率账目（与 LibraryVideoView 同一套口径，单独一份避免跨视图 import 循环）。 */
function statsLine(st?: PlanStats): string {
  if (!st || !st.tokenTotal) return '';
  return `字幕中已掌握 ${st.knownTokens ?? 0} / ${st.tokenTotal} 个内容词，已忽略 ${st.ignoredTokens ?? 0} 个。`;
}

const STEPS = [
  { key: 'intro', label: '看图听词', hint: '点喇叭听读音。' },
  { key: 'cloze', label: '听句填词', hint: '听片段，补全字幕。' },
  { key: 'shadow', label: '跟读', hint: '听原声，再录下自己的读音。' },
  { key: 'quiz', label: '小测', hint: '选择正确答案。' },
  { key: 'rewatch', label: '重看视频', hint: '' },
];

type Phase = 'loading' | 'analyze' | 'intro' | 'cloze' | 'shadow' | 'quiz' | 'rewatch' | 'done';

function fmtTime(sec: number): string {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function VideoLearnView({ videoId, lang: initialLang = 'ja' }: RouteParams) {
  const settings = useSettings();
  const tone = settings.tone || 'neutral';

  const [courseId, setCourseId] = useState(initialLang === 'de' ? 'de' : 'ja');
  const [scenes, setScenes] = useState<Record<string, string | null>>({});
  useEffect(() => {
    let alive = true;
    setScenes({});
    fetchCourse(courseId).then(course => course?.scenesShard ? fetchShard<Record<string, string | null>>(course.scenesShard) : {})
      .then(result => { if (alive) setScenes(result); }).catch(() => {});
    return () => { alive = false; };
  }, [courseId]);
  const [phase, setPhase] = useState<Phase>('loading');
  const [plan, setPlan] = useState<LibraryPlan | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recomputing, setRecomputing] = useState(false);
  const [words, setWords] = useState<PlanWord[]>([]);
  const [sentences, setSentences] = useState<TranscriptSentence[]>([]);

  const [introMarks, setIntroMarks] = useState<Record<string, 'known' | 'unknown'>>({});
  const [clozeIdx, setClozeIdx] = useState(0);
  const [clozeResults, setClozeResults] = useState<Array<{ key: string; surface: string; ok: boolean; speechCps?: number | null; predicted?: number | null }>>([]);
  const [shadowIdx, setShadowIdx] = useState(0);
  const [quizIdx, setQuizIdx] = useState(0);
  const [quizCorrect, setQuizCorrect] = useState(0);
  const [quizResults, setQuizResults] = useState<Array<{ key: string; surface: string; ok: boolean; predicted?: number | null }>>([]);
  const [rewatchMode, setRewatchMode] = useState<'off' | 'captions' | 'lookup'>('captions');
  const [rewatchRating, setRewatchRating] = useState<number | null>(null);
  const [attribution, setAttribution] = useState<string[]>([]);
  const [gistResult, setGistResult] = useState<{ correct: boolean; selectedIndex: number } | null>(null);
  const [slowMode, setSlowMode] = useState(false);

  const recordingRef = useRef<RecordingHandle | null>(null);
  const vadRef = useRef<VadHandle | null>(null);
  const micBusyRef = useRef(false);

  const speechLang = SPEECH_LANG[courseId];
  const voice = () => ttsVoiceFor(speechLang, settings);

  // 加载学习计划
  useEffect(() => {
    let alive = true;
    setPhase('loading');
    setPlan(null);
    setLoadError(null);
    setIntroMarks({});
    setClozeIdx(0);
    setClozeResults([]);
    setShadowIdx(0);
    setQuizIdx(0);
    setQuizCorrect(0);
    setQuizResults([]);
    setRewatchRating(null);
    setAttribution([]);
    setGistResult(null);
    setSlowMode(false);
    (async () => {
      try {
        const p = await fetchLibraryPlan(videoId || '', courseId);
        if (!alive) return;
        applyPlan(p);
      } catch (err) {
        if (alive) setLoadError((err as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [videoId, courseId]);

  // 离开视图释放麦克风
  useEffect(() => () => { stopCapture(); }, []);

  const stopCapture = () => {
    stopListening();
    if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
    if (recordingRef.current) {
      try { recordingRef.current.stop(); } catch { /* 已停止 */ }
      recordingRef.current = null;
    }
  };

  const applyPlan = (p: LibraryPlan) => {
    setPlan(p);
    const analysis = p.analysis || {};
    setWords(analysis.keyWords || []);
    setSentences(analysis.sentences || []);
    if (p.comprehensionProfile?.primaryBottleneck === 'discourse') {
      setSlowMode(true);
    }
    if (!(analysis.keyWords || []).length && !p.comprehensionProfile) {
      setPhase('done');
    } else {
      setPhase('analyze');
    }
  };

  const recomputePlan = async () => {
    setRecomputing(true);
    try {
      const p = await fetchLibraryPlan(videoId || '', courseId, { recompute: true });
      applyPlan(p);
      toast(p.pack?.source === 'pack-recomputed' ? '已按你当前词库重算学习计划' : '已重新分析学习计划', 'ok');
    } catch (err) {
      toast(`重算失败，仍使用课程包快照：${(err as Error).message}`, 'warn');
    } finally {
      setRecomputing(false);
    }
  };

  const finishSession = async () => {
    const a = plan?.analysis || {};
    try {
      const progress = await postVideoSession({
        videoId: videoId || '',
        courseId,
        words: words.map((w) => ({
          key: w.key,
          text: w.surface,
          understands: w.vocabCoverage ?? w.understands,
          vocabCoverage: w.vocabCoverage ?? w.understands,
          effort: w.effort,
          jevSource: w.jevSource,
        })),
        initialCoverage: a.coverageBefore ?? 0,
        targetCoverage: a.coverageAfter ?? 0,
        rewatchCompleted: true,
        introMarks,
        clozeResults,
        quizResults,
        rewatchMode,
        ...(rewatchRating !== null ? { rewatchRating } : {}),
        ...(attribution.length ? { attribution } : {}),
        ...(gistResult ? { gistQuiz: gistResult } : {}),
        grammarPatterns: (plan?.textDemand?.grammarPatterns || a.grammarPatterns || [])
          .map((p) => ({ id: p.id, label: p.label, level: p.level })),
        domains: plan?.textDemand?.domains || plan?.comprehensionProfile?.dimensions.domain.domains || [],
        speechCps: plan?.textDemand?.speechCps ?? a.speechCps ?? null,
        predictedOverall: plan?.comprehensionProfile?.overall ?? null,
      });
      if (progress) setProgress(progress);
    } catch (err) {
      toast(`提交失败：${(err as Error).message}`, 'warn');
    }
    setPhase('done');
  };

  /* ---------- 框架 ---------- */

  const header = (title: string, sub?: string) => (
    <div style={{ marginBottom: '14px' }}>
      <div className="eyebrow">{`${LANG_LABEL[courseId]} · ${plan?.video?.title || videoId}`}</div>
      <h1 className="page-title" style={{ fontSize: '26px' }}>{title}</h1>
      {sub && <p className="page-sub">{sub}</p>}
    </div>
  );

  const langBar = () => (
    <div style={{ display: 'flex', gap: '8px', marginBottom: '12px' }}>
      {['ja', 'de'].map((l) => (
        <button
          className={`mini-btn${courseId === l ? ' picked' : ''}`}
          key={l}
          onClick={() => setCourseId(l)}
        >
          {LANG_LABEL[l]}
        </button>
      ))}
    </div>
  );

  const stepper = () => {
    const order = STEPS.map((s) => s.key);
    const current = order.indexOf(phase === 'analyze' ? 'intro' : phase === 'done' ? 'rewatch' : phase);
    return (
      <div className="video-steps">
        {STEPS.map((step, i) => (
          <span className={`video-step ${i === current ? 'cur' : i < current ? 'done' : ''}`} key={step.key}>
            {step.label}
          </span>
        ))}
      </div>
    );
  };

  const shell = (children: React.ReactNode) => (
    <div className="page">
      <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
        <a className="mini-btn" href="#/library">← 返回语料库</a>
        <a className="mini-btn" href={`#/library/video/${videoId}`}>字幕浏览</a>
        <button
          type="button"
          className="mini-btn"
          onClick={async () => {
            try {
              const name = await downloadCoursePack(videoId || '', courseId);
              toast(`已导出 ${name}`, 'ok');
            } catch (err) {
              toast(`导出失败：${(err as Error).message}`, 'warn');
            }
          }}
        >
          导出课程包
        </button>
      </div>
      {children}
    </div>
  );

  /* ---------- 加载 / 失败 / 空态 ---------- */

  if (phase === 'loading' && !loadError) {
    return shell(<LoadingBox text="正在分析视频与你的词库…" />);
  }
  if (loadError) {
    return shell(
      <div className="empty">
        <div className="big">😕</div>
        <b>无法加载学习计划</b>
        <p>{loadError}</p>
        <KeySettingsLink error={loadError} />
      </div>,
    );
  }
  if (phase === 'loading') {
    return shell(<LoadingBox text="正在分析视频与你的词库…" />);
  }
  if (!words.length && phase !== 'done' && !plan?.comprehensionProfile) {
    const a = plan?.analysis || {};
    return shell(
      <div className="empty">
        <div className="big">🎉</div>
        <b>这个视频里的词你都掌握了</b>
        <p>{`词汇覆盖预估 ${a.coverageBefore ?? 0}%，直接去看原片吧。`}</p>
        <p style={{ marginTop: '12px' }}>
          <a className="btn btn-primary" href={`#/library/video/${videoId}`}>打开视频</a>
        </p>
      </div>,
    );
  }

  /* ---------- 阶段 0：理解度缺口与四维瓶颈分流 ---------- */

  if (phase === 'analyze') {
    const a = plan!.analysis || {};
    return shell(
      <>
        {header('视频理解度与预习')}
        {langBar()}
        {stepper()}
        {plan!.pack?.source && (
          <div className="speech-note" style={{ marginBottom: '12px' }}>
            {plan!.pack.source === 'pack-recomputed'
              ? '已按你当前词库重算学习计划。课程包里的原快照仍保留，无 API Key 也可继续学习。'
              : '当前学习计划来自课程包导出时的快照，没有 API Key 也可以完整学习。'}
            <div style={{ marginTop: '8px' }}>
              <button type="button" className="mini-btn" disabled={recomputing} onClick={() => { void recomputePlan(); }}>
                {recomputing ? '正在按词库重算…' : '按我的词库重算'}
              </button>
            </div>
          </div>
        )}
        {plan!.comprehensionProfile && (
          <ComprehensionProfileCard
            profile={plan!.comprehensionProfile}
            textDemand={plan!.textDemand}
            onStartVocabPractice={words.length ? () => setPhase('intro') : undefined}
            onStartSlowPractice={() => {
              setSlowMode(true);
              setPhase(words.length ? 'cloze' : 'rewatch');
            }}
            onDirectRewatch={() => setPhase('rewatch')}
          />
        )}
        <div className="gap-card">
          <div className="gap-row">
            <div className="gap-num">{`${a.coverageBefore ?? 0}%`}</div>
            <div className="gap-arrow">→</div>
            <div className="gap-num target">{`${a.coverageAfter ?? 0}%`}</div>
          </div>
          <div className="gap-note">
            预习前后词汇覆盖率变化
          </div>
          <div className="gap-bar">
            <i style={{ width: `${a.coverageBefore ?? 0}%` }} />
            <i className="target" style={{ width: `${a.coverageAfter ?? 0}%` }} />
          </div>
        </div>
        {a.stats && (
          <div className="speech-note" style={{ marginTop: '10px' }}>
            {statsLine(a.stats)}
          </div>
        )}
        {plan!.jev && !plan!.jev.available && (
          <div className="speech-note" style={{ color: 'var(--amber,#fbbf24)' }}>
            词级熟悉度模型暂不可用，已改用本地估算。
          </div>
        )}
        {plan!.reader && !plan!.reader.available && (
          <div className="speech-note" style={{ color: 'var(--amber,#fbbf24)' }}>
            阅读词库暂不可用，部分已学词可能未计入。
          </div>
        )}
        {plan!.captionWarning && (
          <div className="speech-note" style={{ color: 'var(--amber,#fbbf24)' }}>{`⚠ ${plan!.captionWarning}`}</div>
        )}
        {plan!.session?.rewatchCompleted && (
          <div className="speech-note" style={{ color: 'var(--green)' }}>
            已学过这个视频，可再次练习或直接重看。
          </div>
        )}
        <div className="section-head"><h2>{`关键生词与表达（${words.length}）`}</h2></div>
        <div className="word-chips">
          {words.map((w) => {
            const tag = READER_LEVEL_TAG[w.readerLevel ?? 0] || READER_LEVEL_TAG[0];
            const vocabProb = w.vocabCoverage ?? w.understands;
            return (
              <span className="word-chip" key={w.key} title={w.reason || ''}>
                <b>{w.surface}</b>
                {w.count > 1 && <small>{`×${w.count}`}</small>}
                <small style={{ color: tag.color, marginLeft: '4px' }}>
                  {w.kind === 'chunk' ? `表达·${tag.label}` : tag.label}
                </small>
                {vocabProb !== undefined && (
                  <small style={{ color: (EFFORT_TAG[String(w.effort || '')] || EFFORT_TAG.normal).color, marginLeft: '4px' }}>
                    {`词熟 ${Math.round(vocabProb * 100)}%`}
                  </small>
                )}
              </span>
            );
          })}
          {!words.length && <span className="speech-note">本视频生词已全部掌握，可直接进入原片二刷。</span>}
        </div>
        <div className="actions" style={{ marginTop: '20px', display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
          {words.length > 0 && <button className="btn btn-primary" onClick={() => setPhase('intro')}>开始预习</button>}
          <button className={words.length > 0 ? 'btn btn-ghost' : 'btn btn-primary'} onClick={() => setPhase('rewatch')}>直接看视频</button>
        </div>
      </>,
    );
  }

  /* ---------- 阶段 1：图音初识 ---------- */

  if (phase === 'intro') {
    const knownCount = Object.keys(introMarks).length;
    const allKnown = Object.values(introMarks).every((m) => m === 'known') && knownCount === words.length;
    return shell(
      <>
        {header(STEPS[0].label, STEPS[0].hint)}
        {stepper()}
        <div className="word-grid">
          {words.map((w) => {
            const mark = introMarks[w.key];
            const scene = scenes[w.surface] || sceneFor(w.surface, courseId);
            return (
              <div className={`word-card${mark ? ' marked' : ''}`} key={w.key}>
                {scene ? <SceneNode scene={scene} small /> : <div className="scene small">🎬</div>}
                <div className="word-surface">{w.surface}</div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                  <button className="mini-btn" onClick={() => speak(w.surface, { lang: speechLang, speed: 0.75, voice: voice(), tone })}>🐢 0.75×</button>
                  <button className="mini-btn" onClick={() => speak(w.surface, { lang: speechLang, speed: 1, voice: voice(), tone })}>▶ 1.0×</button>
                </div>
                <div style={{ display: 'flex', gap: '8px', justifyContent: 'center', marginTop: '8px' }}>
                  <button
                    className={`mini-btn${mark === 'known' ? ' picked' : ''}`}
                    onClick={() => setIntroMarks((prev) => ({ ...prev, [w.key]: 'known' }))}
                  >
                    认识
                  </button>
                  <button
                    className={`mini-btn${mark === 'unknown' ? ' picked' : ''}`}
                    onClick={() => setIntroMarks((prev) => ({ ...prev, [w.key]: 'unknown' }))}
                  >
                    不认识
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: '16px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn btn-primary" disabled={knownCount < words.length} onClick={() => setPhase('cloze')}>
            下一步：听句填词
          </button>
          {allKnown && (
            <button className="btn btn-ghost" onClick={() => setPhase('quiz')}>直接小测</button>
          )}
          <span className="speech-note">
            {allKnown ? '已全部标记' : `已标记 ${knownCount} / ${words.length}`}
          </span>
        </div>
      </>,
    );
  }

  /* ---------- 阶段 2：原视频切片听辨 ---------- */

  if (phase === 'cloze') {
    return shell(
      <>
        {header(STEPS[1].label, slowMode ? '已启用 0.75× 慢速听辨建议：可点慢速朗读辅助听清连读。' : STEPS[1].hint)}
        {stepper()}
        <ClozeStep
          key={`cloze-${clozeIdx}`}
          word={words[clozeIdx]}
          words={words}
          idx={clozeIdx}
          videoId={videoId || ''}
          sentences={sentences}
          speechLang={speechLang}
          voice={voice()}
          tone={tone}
          slowRecommended={slowMode}
          onAnswer={(ok, clipCps) => {
            const w = words[clozeIdx];
            setClozeResults((prev) => [
              ...prev.filter((r) => r.key !== w.key),
              { key: w.key, surface: w.surface, ok, speechCps: clipCps, predicted: w.vocabCoverage ?? w.understands ?? null },
            ]);
          }}
          onAdvance={() => {
            if (clozeIdx + 1 < words.length) setClozeIdx(clozeIdx + 1);
            else setPhase('shadow');
          }}
        />
      </>,
    );
  }

  /* ---------- 阶段 3：原声影子跟读 ---------- */

  if (phase === 'shadow') {
    return shell(
      <>
        {header(STEPS[2].label, STEPS[2].hint)}
        {stepper()}
        <ShadowStep
          key={`shadow-${shadowIdx}`}
          word={words[shadowIdx]}
          words={words}
          idx={shadowIdx}
          videoId={videoId || ''}
          speechLang={speechLang}
          onAdvance={() => {
            stopCapture();
            if (shadowIdx + 1 < words.length) setShadowIdx(shadowIdx + 1);
            else setPhase('quiz');
          }}
          recordingRef={recordingRef}
          vadRef={vadRef}
          micBusyRef={micBusyRef}
          stopCapture={stopCapture}
        />
      </>,
    );
  }

  /* ---------- 阶段 4：快速复测 ---------- */

  if (phase === 'quiz') {
    const total = words.length;
    const pct = total ? Math.round((quizCorrect / total) * 100) : 0;
    const passed = pct >= 80;
    if (quizIdx >= words.length) {
      return shell(
        <>
          {header(STEPS[3].label, STEPS[3].hint)}
          {stepper()}
          <div className="summary">
            <div className="eyebrow">复测结果</div>
            <div className="score-num">{`${pct}`}<small> 分</small></div>
            <div className={`verdict ${passed ? 'good' : 'low'}`}>
              {passed ? '小测通过' : '未通过，可重新练习。'}
            </div>
            <div className="actions" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '14px' }}>
              {passed
                ? <button className="btn btn-primary" onClick={() => setPhase('rewatch')}>重看视频</button>
                : <button className="btn btn-ghost" onClick={() => { setQuizIdx(0); setQuizCorrect(0); setPhase('intro'); }}>◀ 重新预习</button>}
              {!passed && <button className="btn btn-ghost" onClick={() => setPhase('rewatch')}>直接看视频</button>}
            </div>
          </div>
        </>,
      );
    }
    return shell(
      <>
        {header(STEPS[3].label, STEPS[3].hint)}
        {stepper()}
        <QuizStep
          key={`quiz-${quizIdx}`}
          word={words[quizIdx]}
          words={words}
          idx={quizIdx}
          onAnswer={(ok) => {
            if (ok) setQuizCorrect((n) => n + 1);
            const w = words[quizIdx];
            setQuizResults((prev) => [
              ...prev.filter((r) => r.key !== w.key),
              { key: w.key, surface: w.surface, ok, predicted: w.vocabCoverage ?? w.understands ?? null },
            ]);
          }}
          onAdvance={() => setQuizIdx(quizIdx + 1)}
        />
      </>,
    );
  }

  /* ---------- 阶段 5：二刷原视频验收 ---------- */

  if (phase === 'rewatch') {
    const a = plan?.analysis || {};
    return shell(
      <>
        {header('重看视频')}
        {stepper()}
        <RewatchPanel
          videoId={videoId || ''}
          courseId={courseId}
          title={plan?.video?.title || undefined}
          mode={rewatchMode}
          onMode={setRewatchMode}
          sentences={sentences}
          speechLang={speechLang}
          speed={slowMode ? 0.75 : (settings.speechRate || 1)}
          voice={voice()}
          tone={tone}
          vocabCoverage={Math.max(a.coverageBefore ?? 0, a.coverageAfter ?? 0) / 100}
          predictedOverall={plan?.comprehensionProfile?.overall ?? null}
          grammarPatterns={plan?.textDemand?.grammarPatterns || a.grammarPatterns}
          domains={plan?.textDemand?.domains || plan?.comprehensionProfile?.dimensions.domain.domains}
          speechCps={plan?.textDemand?.speechCps ?? a.speechCps ?? null}
          rating={rewatchRating}
          onRatingChange={setRewatchRating}
          attribution={attribution}
          onAttributionChange={setAttribution}
          gistResult={gistResult}
          onGistResult={setGistResult}
          onFinish={finishSession}
        />
      </>,
    );
  }

  /* ---------- 完成 ---------- */

  const a = plan?.analysis || {};
  return shell(
    <>
      {header('学习完成')}
      <div className="summary">
        <div className="big">🎉</div>
        <b>{`本次练习 ${words.length} 个词语`}</b>
        <p>{`词汇覆盖 ${a.coverageBefore ?? 0}% → ${a.coverageAfter ?? 0}%，并获得 ${words.length * 2} 经验值。`}</p>
        <div className="actions" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '12px' }}>
          <a className="btn btn-primary" href="#/review">◷ 去复习</a>
          <a className="btn btn-ghost" href="#/library">再找一部视频</a>
          <a className="btn btn-ghost" href="#/">⌂ 回首页</a>
        </div>
      </div>
    </>,
  );
}

/* ---------- 子组件 ---------- */

// 课程词表里的场景图（图音初识复用概念图库）。
function sceneFor(surface: string, courseId: string): string | null {
  const course = (getState().courses || []).find((c) => c.id === courseId);
  for (const unit of course?.units || []) {
    for (const lesson of unit.lessons || []) {
      for (const screen of lesson.screens || []) {
        if ((screen.type === 'intro' || screen.type === 'speak') && screen.text === surface) return screen.scene || null;
        if (screen.type === 'match') {
          const pair = (screen.pairs || []).find((p) => p.text === surface);
          if (pair) return pair.scene || null;
        }
      }
    }
  }
  return null;
}

function clipSrc(videoId: string, clip: { start: number; end?: number }): string {
  const start = Math.max(0, Math.floor(Number(clip.start) || 0));
  const end = clip.end ? Math.ceil(Number(clip.end)) : start + 6;
  return `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&autoplay=1&start=${start}&end=${end}`;
}

function ClozeStep({
  word, words, idx, videoId, sentences, speechLang, voice, tone, slowRecommended, onAnswer, onAdvance,
}: {
  word: PlanWord;
  words: PlanWord[];
  idx: number;
  videoId: string;
  sentences: TranscriptSentence[];
  speechLang: string;
  voice: string | null;
  tone: string;
  slowRecommended?: boolean;
  onAnswer: (ok: boolean, clipCps: number | null) => void;
  onAdvance: () => void;
}) {
  const clip = word.clips?.[0];
  const sentence = clip ? sentences[clip.sentenceIndex] : null;
  const [typed, setTyped] = useState('');
  const [checked, setChecked] = useState(false);
  const [ok, setOk] = useState(false);

  const blanked = sentence ? sentence.text.split(word.surface).join('＿＿＿') : '（该词未在字幕中定位到，直接凭记忆输入）';

  const clipCps = (() => {
    if (!clip || !sentence) return null;
    const dur = clip.end && clip.end > clip.start ? clip.end - clip.start : (sentence.duration ?? 0);
    if (!dur || dur <= 0.1) return null;
    const chars = sentence.text.replace(/[\s\p{P}\p{S}]/gu, '').length;
    return chars > 0 ? Math.round((chars / dur) * 100) / 100 : null;
  })();

  const submit = () => {
    const value = typed.trim();
    if (!value) { toast('先输入你听到的词', 'warn'); return; }
    const correct = sameText(value, word.surface);
    setOk(correct);
    setChecked(true);
    onAnswer(correct, clipCps);
  };

  return (
    <div className="cloze-stage">
      <div className="cloze-layout">
        <div>
          <iframe
            src={clip ? clipSrc(videoId, clip) : `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`}
            title="video clip"
            referrerPolicy="origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media"
            allowFullScreen
            style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: '14px', background: '#000', maxWidth: '520px' }}
          />
          <div style={{ marginTop: '8px', display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
            <button className="btn btn-ghost" onClick={(e) => {
              if (!clip) return;
              const frame = (e.currentTarget.closest('.cloze-layout')?.querySelector('iframe') as HTMLIFrameElement | null);
              if (frame) frame.src = clipSrc(videoId, clip);
            }}
            >
              再听一次
            </button>
            {sentence && (
              <button
                className={slowRecommended ? 'btn btn-primary' : 'btn btn-ghost'}
                onClick={() => speak(sentence.text, { lang: speechLang, speed: 0.75, voice, tone })}
              >
                🐢 0.75× 慢速听句
              </button>
            )}
          </div>
        </div>
        <div>
          <div className="eyebrow">{`听辨 ${idx + 1} / ${words.length}`}</div>
          <div className="cloze-line">
            <div className="cloze-sentence">{blanked}</div>
            {sentence && <small style={{ color: 'var(--muted)' }}>🔊 听原声，填入空缺的词</small>}
          </div>
          <input
            type="text"
            placeholder="输入你听到的词"
            value={typed}
            disabled={checked}
            autoComplete="off"
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter' && !checked) submit(); }}
            style={{ background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '12px', padding: '12px 16px', fontSize: '18px', width: 'min(320px,80%)', textAlign: 'center', fontFamily: 'var(--sans)' }}
          />
          <div style={{ marginTop: '10px', display: 'flex', gap: '8px', alignItems: 'center' }}>
            {!checked ? (
              <button className="btn btn-primary" onClick={submit}>检查</button>
            ) : (
              <button className="btn btn-primary" onClick={onAdvance}>
                {idx + 1 < words.length ? '下一个词 →' : '下一步：影子跟读 →'}
              </button>
            )}
          </div>
          <div className="speech-note" style={{ minHeight: '24px', color: checked ? (ok ? 'var(--green)' : 'var(--red,#f87171)') : undefined }}>
            {checked ? (ok ? '✓ 正确！' : `✗ 正确答案是「${word.surface}」`) : ''}
          </div>
        </div>
      </div>
    </div>
  );
}

function ShadowStep({ word, words, idx, videoId, speechLang, onAdvance, recordingRef, vadRef, micBusyRef, stopCapture }: {
  word: PlanWord;
  words: PlanWord[];
  idx: number;
  videoId: string;
  speechLang: string;
  onAdvance: () => void;
  recordingRef: React.MutableRefObject<RecordingHandle | null>;
  vadRef: React.MutableRefObject<VadHandle | null>;
  micBusyRef: React.MutableRefObject<boolean>;
  stopCapture: () => void;
}) {
  const clip = word.clips?.[0];
  const [note, setNote] = useState('');
  const [result, setResult] = useState<React.ReactNode>(null);

  const showScore = (score: number, transcript: string, engine: string) => {
    const v = verdictOf(score);
    const segments = transcript ? diffText(word.surface, transcript) : [];
    const summary = diffSummary(segments);
    setResult(
      <>
        <div className="score-num">{`${score}`}<small> 分</small></div>
        <div className={`verdict ${v.cls}`}>{v.label}</div>
        <div className="speech-note">{`识别：${transcript || '（空）'} · ${engine}`}</div>
        {transcript && (summary
          ? (
            <>
              <div className="speech-note" style={{ color: 'var(--gold)' }}>{`纠音：${summary}`}</div>
              <DiffLine segments={segments} />
            </>
          )
          : <div className="speech-note" style={{ color: 'var(--green)' }}>发音正确</div>)}
      </>,
    );
  };

  const selfRate = (url: string | null) => {
    setResult(
      <>
        <div className="speech-note">暂不支持自动评分。对照示范，听录音自评。</div>
        {url && (
          <button className="mini-btn" onClick={() => { new Audio(url).play().catch(() => {}); }}>▶ 播放我的录音</button>
        )}
        <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
          {[
            { label: '😖 还不行', score: 30 },
            { label: '🙂 差不多', score: 65 },
            { label: '😃 很棒', score: 90 },
          ].map((b) => (
            <button className="mini-btn" key={b.label} onClick={() => showScore(b.score, '', '自评')}>
              {b.label}
            </button>
          ))}
        </div>
      </>,
    );
  };

  const micClick = async () => {
    if (micBusyRef.current) {
      if (isListening()) stopListening();
      return;
    }
    micBusyRef.current = true;
    try {
      const recording = recordingRef.current;
      if (recording) {
        const { blob, url } = await recording.stop();
        recordingRef.current = null;
        if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
        setNote('正在分析发音…');
        setResult(null);
        const asr = await transcribeAudio(blob, speechLang);
        if (asr.ok) {
          showScore(scorePronunciation(word.surface, asr.text), asr.text, 'StepFun');
          return;
        }
        selfRate(url);
      } else if (recognitionAvailable()) {
        setNote('正在聆听…请跟着原声跟读（再次点击可停止）');
        setResult(null);
        try {
          const r = await listen({ lang: speechLang });
          showScore(scorePronunciation(word.surface, r.transcript), r.transcript, '浏览器识别');
        } catch (err) {
          if (!recognitionAvailable()) {
            if (!mediaRecorderAvailable()) selfRate(null);
            else setNote('浏览器识别暂不可用，请再点麦克风开始录音');
          } else if ((err as Error)?.message === 'recognition-cancelled') {
            setNote('已停止聆听，可重新点击跟读');
          } else {
            setNote('没有听到声音，再试一次');
          }
        }
      } else if (mediaRecorderAvailable()) {
        const rec = await record();
        recordingRef.current = rec;
        setNote('录音中…说完自动停止（也可点击按钮手动停止）');
        setResult(null);
        // VAD：检测到说话后连续静音自动判停
        if (vadAvailable()) {
          try {
            vadRef.current = await createVad({
              onSpeechEnd: () => { void micClick(); },
            });
          } catch { /* VAD 启动失败不影响手动录音 */ }
        }
      } else {
        selfRate(null);
      }
    } finally {
      micBusyRef.current = false;
    }
  };

  return (
    <div className="shadow-stage">
      <div className="cloze-layout">
        <div>
          <iframe
            src={clip ? clipSrc(videoId, clip) : `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`}
            title="shadow clip"
            referrerPolicy="origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media"
            allowFullScreen
            style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: '14px', background: '#000', maxWidth: '520px' }}
          />
          <div style={{ marginTop: '8px' }}>
            <button className="mini-btn" onClick={(e) => {
              if (!clip) return;
              const frame = (e.currentTarget.closest('.cloze-layout')?.querySelector('iframe') as HTMLIFrameElement | null);
              if (frame) frame.src = clipSrc(videoId, clip);
            }}
            >
              🔁 再播一次
            </button>
          </div>
        </div>
        <div>
          <div className="eyebrow">{`跟读 ${idx + 1} / ${words.length}`}</div>
          <div className="cloze-sentence" style={{ fontSize: '24px' }}>{word.surface}</div>
          <div style={{ margin: '12px 0' }}>
            <button className="mic-btn" title="跟读" onClick={micClick}>🎤</button>
          </div>
          <div className="speech-note" style={{ minHeight: '24px' }}>{note}</div>
          {result}
          <div style={{ marginTop: '10px' }}>
            <button className="btn btn-primary" onClick={() => { stopCapture(); onAdvance(); }}>
              {idx + 1 < words.length ? '下一个词 →' : '下一步：快速复测 →'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function QuizStep({ word, words, idx, onAnswer, onAdvance }: {
  word: PlanWord;
  words: PlanWord[];
  idx: number;
  onAnswer: (ok: boolean) => void;
  onAdvance: () => void;
}) {
  const [answered, setAnswered] = useState(false);
  const [pickedKey, setPickedKey] = useState<string | null>(null);

  const others = words.filter((w) => w.key !== word.key);
  const distractors = others.slice(0, 3);
  while (distractors.length < 3 && others.length) distractors.push(others[distractors.length % others.length]);
  const options = distractors.length
    ? [...distractors, word].sort((a, b) => (a.key < b.key ? -1 : 1))
    : [word];

  const pick = (opt: PlanWord) => {
    if (answered) return;
    const ok = opt.key === word.key;
    setAnswered(true);
    setPickedKey(opt.key);
    onAnswer(ok);
  };

  return (
    <div className="quiz-stage">
      <div className="eyebrow">{`复测 ${idx + 1} / ${words.length}`}</div>
      <div className="cloze-sentence" style={{ margin: '10px 0' }}>{`哪个是「${word.surface}」对应的词？`}</div>
      <div className="options">
        {options.map((opt) => (
          <button
            className={`option${answered ? (opt.key === word.key ? ' right' : opt.key === pickedKey ? ' wrong' : '') : ''}`}
            disabled={answered}
            key={opt.key}
            onClick={() => pick(opt)}
          >
            {opt.surface}
          </button>
        ))}
      </div>
      <div className="speech-note" style={{ minHeight: '24px' }}>
        {answered ? (pickedKey === word.key ? '✓ 答对了' : `✗ 正确答案：${word.surface}`) : ''}
      </div>
      {answered && (
        <div style={{ marginTop: '12px' }}>
          <button className="btn btn-primary" onClick={onAdvance}>
            {idx + 1 < words.length ? '下一个 →' : '查看结果 →'}
          </button>
        </div>
      )}
    </div>
  );
}

function RewatchPanel({
  videoId, courseId, title, mode, onMode, sentences, speechLang, speed, voice, tone,
  vocabCoverage, predictedOverall, grammarPatterns, domains, speechCps,
  rating, onRatingChange, attribution, onAttributionChange, gistResult, onGistResult, onFinish,
}: {
  videoId: string;
  courseId: string;
  title?: string;
  mode: 'off' | 'captions' | 'lookup';
  onMode: (m: 'off' | 'captions' | 'lookup') => void;
  sentences: TranscriptSentence[];
  speechLang: string;
  speed: number;
  voice: string | null;
  tone: string;
  vocabCoverage: number;
  predictedOverall?: number | null;
  grammarPatterns?: import('../types').GrammarPattern[];
  domains?: string[];
  speechCps?: number | null;
  rating: number | null;
  onRatingChange: (y: number | null) => void;
  attribution: string[];
  onAttributionChange: (next: string[]) => void;
  gistResult: { correct: boolean; selectedIndex: number } | null;
  onGistResult: (r: { correct: boolean; selectedIndex: number }) => void;
  onFinish: () => void;
}) {
  const modes = [
    { key: 'off' as const, label: '🚫 无字幕盲听' },
    { key: 'captions' as const, label: '💬 外语字幕' },
    { key: 'lookup' as const, label: '🔍 点击查词' },
  ];
  return (
    <>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '12px' }}>
        {modes.map((m) => (
          <button
            className={`mini-btn${mode === m.key ? ' picked' : ''}`}
            key={m.key}
            onClick={() => onMode(m.key)}
          >
            {m.label}
          </button>
        ))}
      </div>
      <div className="rewatch-layout">
        <div>
          <iframe
            src={`https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`}
            title="authentic video"
            referrerPolicy="origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
            allowFullScreen
            style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: '16px', background: '#000', boxShadow: 'var(--shadow-lg)' }}
          />
          <PostWatchFeedbackCard
            videoId={videoId}
            courseId={courseId}
            title={title}
            vocabCoverage={vocabCoverage}
            predictedOverall={predictedOverall}
            grammarPatterns={grammarPatterns}
            domains={domains}
            speechCps={speechCps}
            rating={rating}
            onRatingChange={onRatingChange}
            attribution={attribution}
            onAttributionChange={onAttributionChange}
            gistResult={gistResult}
            onGistResult={onGistResult}
          />
          <div style={{ marginTop: '10px' }}>
            <button className="btn btn-primary" onClick={onFinish}>完成学习</button>
          </div>
        </div>
        <div className="caption-panel">
          {mode === 'off' ? (
            <div className="speech-note">已关闭字幕。切换到「点击查词」可以查看字幕。</div>
          ) : (
            <>
              <div className="speech-note" style={{ marginBottom: '8px' }}>
                {mode === 'captions' ? '点击句子跳转到对应时刻。' : '点击任意词朗读（无翻译，直接建立声音关联）。'}
              </div>
              <div className="story-list">
                {sentences.map((s, i) => (mode === 'captions' ? (
                  <div
                    className="story-line"
                    style={{ cursor: 'pointer' }}
                    key={i}
                    onClick={(e) => {
                      const frame = (e.currentTarget.closest('.rewatch-layout')?.querySelector('iframe') as HTMLIFrameElement | null);
                      if (frame) frame.src = `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1&autoplay=1&start=${Math.floor(s.start || 0)}`;
                    }}
                  >
                    <div className="text">{s.text}</div>
                    {s.start !== null && <small style={{ color: 'var(--muted)' }}>{fmtTime(s.start)}</small>}
                  </div>
                ) : (
                  <div className="story-line" style={{ flexWrap: 'wrap' }} key={i}>
                    {s.text.split(/(\s+)/).map((token, j) => (
                      token.trim() ? (
                        <button
                          className="token-btn"
                          key={j}
                          onClick={async () => {
                            await speak(token, { lang: speechLang, speed, voice, tone });
                            toast(`已朗读：${token}`);
                          }}
                        >
                          {token}
                        </button>
                      ) : <span key={j}> </span>
                    ))}
                  </div>
                )))}
              </div>
            </>
          )}
        </div>
      </div>
    </>
  );
}

export default VideoLearnView;
