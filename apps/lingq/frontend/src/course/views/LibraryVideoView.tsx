// 语料库视频页：从 public/js/views/library.js 的 renderLibraryVideo 移植。
// 播放器 + 可点击字幕 + 理解度缺口分析 + 学习闭环入口（BUG-R20-01：入口带语种）。
import { useEffect, useState } from 'react';
import {
  downloadCoursePack, fetchLibraryPlan, fetchTranscript, postPhrase, postVideoSession,
} from '../api/api';
import { getState, setProgress } from '../store/store';
import { LoadingBox } from '../components/LoadingBox';
import { SpeakerButton } from '../components/SpeakerButton';
import { ComprehensionProfileCard, PostWatchFeedbackCard } from '../components/ComprehensionPanel';
import { toast } from '../components/ToastHost';
import { speak, ttsVoiceFor } from '../speech/speech';
import type { RouteParams } from '../routes';
import type { LibraryPlan, PlanWord, PlanStats, Transcript } from '../types';
import { KeySettingsLink } from '../components/KeySettingsLink';

const LANG_OPTIONS = [
  { value: 'ja', label: '🇯🇵 日语' },
  { value: 'de', label: '🇩🇪 德语' },
];

const SPEECH_LANG: Record<string, string> = { ja: 'ja-JP', de: 'de-DE' };

// reader 词级 → 展示标签与配色。4（已掌握）/5（已忽略）不会出现在缺口列表里，
// 它们已在后端计入覆盖率，这里只展示「还没掌握」的三档。
const READER_LEVEL_TAG: Record<number, { label: string; color: string }> = {
  0: { label: '未见过', color: '#842a58' },
  1: { label: '未学会', color: '#884219' },
  2: { label: '学习中', color: 'var(--gold)' },
  3: { label: '接近掌握', color: '#47611f' },
  4: { label: '已掌握', color: 'var(--green)' },
  5: { label: '已忽略', color: 'var(--muted)' },
};

const readerTag = (w: PlanWord) => READER_LEVEL_TAG[w.readerLevel ?? 0] || READER_LEVEL_TAG[0];

// 精力档位 → 标签与颜色。四档从「已理解」到「重点攻克」，颜色由冷到暖。
const EFFORT_TAG: Record<string, { label: string; color: string }> = {
  skip: { label: '已理解', color: 'var(--green)' },
  light: { label: '轻量', color: '#47611f' },
  normal: { label: '待学', color: 'var(--gold)' },
  intensive: { label: '重点练习', color: 'var(--coral)' },
};

const effortTag = (w: PlanWord) => EFFORT_TAG[String(w.effort || '')] || EFFORT_TAG.normal;

/** 覆盖率账目：让用户看到「已掌握词汇到底有没有被算进来」。 */
function statsLine(st?: PlanStats): string | null {
  if (!st || !st.tokenTotal) return null;
  return `字幕中已掌握 ${st.knownTokens ?? 0} / ${st.tokenTotal} 个内容词，已忽略 ${st.ignoredTokens ?? 0} 个。`;
}

function fmtTime(sec: number): string {
  const s = Math.floor(sec);
  const m = Math.floor(s / 60);
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

const badge = (text: string, color: string) => (
  <span style={{
    background: `${color}22`, color, border: `1px solid ${color}55`,
    borderRadius: '99px', padding: '3px 12px', fontSize: '13px', fontWeight: 700,
  }}
  >
    {text}
  </span>
);

export function LibraryVideoView({ videoId }: RouteParams) {
  const state = getState();
  const [transcript, setTranscript] = useState<Transcript | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [plan, setPlan] = useState<LibraryPlan | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const [analysisCourse, setAnalysisCourse] = useState('ja');
  const [learned, setLearned] = useState<Set<string>>(new Set());
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [seekTo, setSeekTo] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [rewatchRating, setRewatchRating] = useState<number | null>(null);
  const [attribution, setAttribution] = useState<string[]>([]);
  const [gistResult, setGistResult] = useState<{ correct: boolean; selectedIndex: number } | null>(null);

  // 字幕加载
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        let savedCourse = 'ja';
        try { savedCourse = sessionStorage.getItem('immerso-lib-course') || 'ja'; } catch { /* 隐私模式 */ }
        const data = await fetchTranscript(videoId || '', savedCourse);
        if (!alive) return;
        setTranscript(data);
        setAnalysisCourse(data.lang === 'de' ? 'de' : 'ja');
      } catch (err) {
        if (alive) setLoadError((err as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [videoId]);

  // 理解度缺口分析（随分析语种重拉）
  useEffect(() => {
    if (!transcript) return;
    let alive = true;
    setPlan(null);
    setPlanError(null);
    setLearned(new Set());
    setSubmitted(false);
    setRewatchRating(null);
    setAttribution([]);
    setGistResult(null);
    (async () => {
      try {
        const p = await fetchLibraryPlan(videoId || '', analysisCourse);
        if (!alive) return;
        setPlan(p);
        // transcript 接口不返回标题，用 info/plan 的标题补全页面头部
        if (p.video?.title) setTitle(p.video.title);
        if (p.video?.author) setAuthor(p.video.author);
      } catch (err) {
        if (alive) setPlanError((err as Error).message);
      }
    })();
    return () => { alive = false; };
  }, [transcript, analysisCourse, videoId]);

  if (loadError) {
    return (
      <div className="page">
        <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center' }}>
          <a className="mini-btn" href="#/library">← 返回搜索</a>
          <span className="eyebrow" style={{ margin: 0 }}>{videoId}</span>
        </div>
        <div className="empty">
          <div className="big">😕</div>
          <b>字幕加载失败</b>
          <p>{loadError}</p>
          <KeySettingsLink error={loadError} />
        </div>
      </div>
    );
  }

  if (!transcript) {
    return (
      <div className="page">
        <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center' }}>
          <a className="mini-btn" href="#/library">← 返回搜索</a>
          <span className="eyebrow" style={{ margin: 0 }}>{videoId}</span>
        </div>
        <LoadingBox text="正在加载字幕…" />
      </div>
    );
  }

  const pageTitle = title || transcript.title || videoId || '';
  const frameSrc = `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1${seekTo !== null ? `&autoplay=1&start=${Math.max(0, Math.floor(seekTo))}` : ''}`;
  const speechLang = SPEECH_LANG[transcript.lang || ''] || (transcript.lang === 'de' ? 'de-DE' : 'ja-JP');
  const words: PlanWord[] = plan?.analysis?.keyWords || [];
  const covBefore = plan?.analysis?.coverageBefore ?? 0;
  const covAfter = plan?.analysis?.coverageAfter ?? covBefore;
  const stats = plan?.analysis?.stats;
  const statsText = statsLine(stats);
  const understood: PlanWord[] = plan?.analysis?.alreadyUnderstood || [];

  const submitSession = async () => {
    setSubmitting(true);
    try {
      const progress = await postVideoSession({
        videoId: videoId || '',
        courseId: analysisCourse,
        // 带上模型当初的词级覆盖预测，供后端做「预测 vs 实际」校准
        words: words.map((w) => ({
          key: w.key,
          text: w.surface,
          understands: w.vocabCoverage ?? w.understands,
          vocabCoverage: w.vocabCoverage ?? w.understands,
          effort: w.effort,
          jevSource: w.jevSource,
        })),
        initialCoverage: covBefore,
        targetCoverage: covAfter,
        rewatchCompleted: true,
        rewatchMode: 'captions',
        ...(rewatchRating !== null ? { rewatchRating } : {}),
        ...(attribution.length ? { attribution } : {}),
        ...(gistResult ? { gistQuiz: gistResult } : {}),
        grammarPatterns: (plan?.textDemand?.grammarPatterns || plan?.analysis?.grammarPatterns || [])
          .map((p) => ({ id: p.id, label: p.label, level: p.level })),
        domains: plan?.textDemand?.domains || plan?.comprehensionProfile?.dimensions.domain.domains || [],
        speechCps: plan?.textDemand?.speechCps ?? plan?.analysis?.speechCps ?? null,
        predictedOverall: plan?.comprehensionProfile?.overall ?? null,
      });
      if (progress) setProgress(progress);
      toast(`学习完成：词汇覆盖 ${covBefore}% → ${covAfter}%，${words.length} 个生词已进入复习队列`, 'ok');
      setSubmitted(true);
    } catch (err) {
      toast(`提交失败：${(err as Error).message}`, 'warn');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="page">
      <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center' }}>
        <a className="mini-btn" href="#/library">← 返回搜索</a>
        <button
          type="button"
          className="mini-btn"
          onClick={async () => {
            try {
              const name = await downloadCoursePack(videoId || '', analysisCourse);
              toast(`已导出 ${name}`, 'ok');
            } catch (err) {
              toast(`导出失败：${(err as Error).message}`, 'warn');
            }
          }}
        >
          导出课程包
        </button>
        <span className="eyebrow" style={{ margin: 0 }}>{`${author ? `${author} · ` : ''}${videoId}`}</span>
      </div>
      <h1 className="page-title" style={{ fontSize: '26px' }}>{pageTitle}</h1>

      <div className="lib-grid" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,5fr) minmax(0,4fr)', gap: '20px', alignItems: 'start' }}>
        <style>{'@media (max-width:900px){.lib-grid{grid-template-columns:1fr !important}}'}</style>
        <div>
          <iframe
            src={frameSrc}
            title={pageTitle}
            referrerPolicy="origin"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture"
            allowFullScreen
            style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: '16px', background: '#000', boxShadow: 'var(--shadow-lg)' }}
          />
          <div className="speech-note" style={{ marginTop: '10px' }}>
            {`共 ${transcript.sentences.length} 句字幕${transcript.cached ? '（缓存）' : ''}。点字幕可跳到对应片段。`}
          </div>
          <div style={{ marginTop: '12px' }}>
            <a className="btn btn-primary" href={`#/library/learn/${videoId}/${analysisCourse}`}>
              开始视频练习
            </a>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '70vh', overflowY: 'auto', paddingRight: '4px' }}>
          {transcript.sentences.map((s, i) => (
            <div
              className="story-line"
              style={{ cursor: 'pointer', padding: '12px 14px', marginBottom: 0 }}
              key={i}
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('button')) return;
                if (s.start !== null) setSeekTo(s.start);
              }}
            >
              <div style={{ flex: 1 }}>
                <div className="text" style={{ fontSize: '17px' }}>{s.text}</div>
                {s.start !== null && <small style={{ color: 'var(--muted)', fontFamily: 'var(--mono)' }}>{fmtTime(s.start)}</small>}
              </div>
              <SpeakerButton text={s.text} lang={speechLang} settings={state.settings} label="▶" />
              <button
                className="mini-btn"
                title="收藏到生词簿"
                onClick={async () => {
                  const p = await postPhrase('add', {
                    courseId: transcript.lang === 'de' ? 'de' : 'ja',
                    text: s.text,
                    scene: '🎬',
                    lang: speechLang,
                  });
                  if (p) { setProgress(p); toast('已加入生词簿', 'ok'); }
                }}
              >
                ＋
              </button>
            </div>
          ))}
        </div>
      </div>

      {/* 理解度缺口 + 视频学习闭环 */}
      <div className="settings-card" style={{ marginBottom: '18px', marginTop: '20px' }}>
        {planError ? (
          <div className="speech-note">{`理解度分析不可用：${planError}`}</div>
        ) : !plan ? (
          <div className="speech-note">正在分析理解度缺口…</div>
        ) : submitted ? (
          <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'center' }}>
            {badge(`词汇覆盖 ${covBefore}% → ${covAfter}%`, '#4ade80')}
            <span className="speech-note">{`${words.length} 个生词已写入间隔复习队列`}</span>
            <a className="btn btn-ghost" href="#/review">去复习 →</a>
          </div>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
              <h3 style={{ fontFamily: 'var(--serif)', fontSize: '19px', marginRight: 'auto' }}>理解度与生词分析</h3>
              <select
                value={analysisCourse}
                onChange={(e) => setAnalysisCourse(e.target.value)}
                style={{ background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '10px', padding: '8px 12px', fontFamily: 'var(--sans)' }}
              >
                {LANG_OPTIONS.map((o) => <option value={o.value} key={o.value}>{o.label}</option>)}
              </select>
            </div>
            {plan.captionWarning && (
              <div className="speech-note" style={{ color: 'var(--gold)', marginBottom: '10px' }}>{`⚠️ ${plan.captionWarning}`}</div>
            )}
            {plan.reader && !plan.reader.available && (
              <div className="speech-note" style={{ color: 'var(--gold)', marginBottom: '10px' }}>
                {`⚠️ reader 词库/真实分词器不可用（${plan.reader.error || 'dist 未构建'}）：本次只用课程侧已掌握词和规则分词，已掌握词汇可能被漏算、缺口偏大。`}
              </div>
            )}
            {plan.jev && !plan.jev.available && (
              <div className="speech-note" style={{ color: 'var(--gold)', marginBottom: '10px' }}>
                {`⚠️ Jev 词级熟悉度模型不可用（${plan.jev.error || '未配置'}）：词汇覆盖改用本地启发式，「要不要学」的判断会偏保守。`}
              </div>
            )}
            {plan.jev?.available && plan.jev.knownTruncated && (
              <div className="speech-note" style={{ color: 'var(--gold)', marginBottom: '10px' }}>
                {`本次只计入最近的 ${plan.jev.knownSent} 个已学词，预计词汇覆盖可能偏低。`}
              </div>
            )}
            {plan.comprehensionProfile && (
              <ComprehensionProfileCard
                profile={plan.comprehensionProfile}
                textDemand={plan.textDemand}
              />
            )}
            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', marginBottom: '12px' }}>
              {badge(`词汇覆盖 ${covBefore}%`, '#fbbf24')}
              {badge(`预计学完覆盖 ${covAfter}%`, '#4ade80')}
              {badge(`关键生词 ${words.length}`, '#f472b6')}
            </div>
            {statsText && <div className="speech-note" style={{ marginBottom: '12px' }}>{statsText}</div>}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '14px' }}>
              {words.map((w) => {
                const clip = w.clips?.[0];
                const tag = readerTag(w);
                const et = effortTag(w);
                const vocabProb = w.vocabCoverage ?? w.understands;
                return (
                  <label
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', background: 'var(--surface)', border: '1px solid var(--line)', borderRadius: '12px', padding: '6px 10px', cursor: 'pointer' }}
                    key={w.key}
                  >
                    <button
                      className="tile"
                      title={`${w.reason || `${w.count} 次出现`}${clip ? ' · 点击跳转原视频' : ''}`}
                      onClick={() => {
                        if (clip && typeof clip.start === 'number') setSeekTo(clip.start);
                        speak(w.surface, { lang: speechLang, speed: state.settings.speechRate, voiceURI: state.settings.voiceURI, voice: ttsVoiceFor(speechLang, state.settings), tone: state.settings.tone });
                      }}
                    >
                      {`${w.surface} ×${w.count}`}
                    </button>
                    <small style={{ color: tag.color, fontWeight: 700, fontSize: '11px', whiteSpace: 'nowrap' }}>
                      {w.kind === 'chunk' ? `表达 · ${tag.label}` : tag.label}
                    </small>
                    {vocabProb !== undefined && (
                      <small
                        style={{ color: et.color, fontWeight: 700, fontSize: '11px', whiteSpace: 'nowrap' }}
                        title={w.jevSource === 'heuristic' ? '本地启发式估计（Jev 不可用）' : `词级覆盖熟悉度 · 置信度 ${Math.round((w.effortConfidence ?? 0) * 100)}%`}
                      >
                        {`词熟 ${Math.round(vocabProb * 100)}% · ${et.label}`}
                      </small>
                    )}
                    <input
                      type="checkbox"
                      checked={learned.has(w.key)}
                      onChange={(e) => {
                        setLearned((prev) => {
                          const next = new Set(prev);
                          if (e.target.checked) next.add(w.key); else next.delete(w.key);
                          return next;
                        });
                      }}
                      style={{ width: '18px', height: '18px', accentColor: '#4ade80', cursor: 'pointer' }}
                    />
                  </label>
                );
              })}
              {!words.length && <span className="speech-note">没有需要预习的词。</span>}
            </div>

            {understood.length > 0 && (
              <div className="speech-note" style={{ marginBottom: '14px' }}>
                {`Jev 判定词汇已熟悉、因而不列入缺口的 ${understood.length} 项：`}
                <span style={{ opacity: 0.8 }}>{understood.map((w) => `${w.surface}（词熟 ${Math.round((w.vocabCoverage ?? w.understands ?? 0) * 100)}%）`).join('、')}</span>
              </div>
            )}

            <PostWatchFeedbackCard
              videoId={videoId || ''}
              courseId={analysisCourse}
              title={pageTitle}
              vocabCoverage={Math.max(covBefore, covAfter) / 100}
              predictedOverall={plan.comprehensionProfile?.overall ?? null}
              grammarPatterns={plan.textDemand?.grammarPatterns || plan.analysis?.grammarPatterns}
              domains={plan.textDemand?.domains || plan.comprehensionProfile?.dimensions.domain.domains}
              speechCps={plan.textDemand?.speechCps ?? plan.analysis?.speechCps ?? null}
              rating={rewatchRating}
              onRatingChange={setRewatchRating}
              attribution={attribution}
              onAttributionChange={setAttribution}
              gistResult={gistResult}
              onGistResult={setGistResult}
            />

            <button
              className="btn btn-primary"
              disabled={words.length > 0 && learned.size < words.length}
              onClick={submitSession}
            >
              {submitting ? '提交中…' : words.length ? `完成学习（${learned.size}/${words.length}）` : '完成学习'}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

export default LibraryVideoView;
