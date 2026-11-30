// 四维理解度拆解卡片 + 按主瓶颈学习分流 + 二刷 1-tap 回执/残差归因/L1 中文主旨微测（§14.3 / §14.5）。
import { useState } from 'react';
import { fetchGistQuiz, postGistQuizAnswer } from '../api/api';
import type {
  ComprehensionDimensionKey,
  ComprehensionProfile,
  GistQuiz,
  GistQuizGradeResult,
  GrammarPattern,
  TextDemandProfile,
} from '../types';

const DIM_LABEL: Record<ComprehensionDimensionKey, string> = {
  vocab: '词汇覆盖',
  grammar: '语法构式',
  discourse: '篇章与语速',
  domain: '领域背景',
};

const DOMAIN_ZH: Record<string, string> = {
  daily: '日常口语',
  news_econ: '时政财经',
  tech: '科技工程',
  culture: '人文文化',
  academic: '学术科普',
};

const RATING_OPTIONS: Array<{ value: number; label: string }> = [
  { value: 0.95, label: '基本全懂 (90%+)' },
  { value: 0.70, label: '懂大半 (70%)' },
  { value: 0.50, label: '懂一半 (50%)' },
  { value: 0.25, label: '很吃力 (<30%)' },
];

const ATTRIBUTION_OPTIONS: Array<{ key: string; label: string }> = [
  { key: 'grammar', label: '句式/语法绕' },
  { key: 'speed', label: '语速太快/连读' },
  { key: 'discourse', label: '上下文没跟上' },
  { key: 'domain', label: '话题背景不熟' },
];

export function ComprehensionProfileCard({
  profile,
  textDemand,
  onStartSlowPractice,
  onStartVocabPractice,
  onDirectRewatch,
}: {
  profile: ComprehensionProfile;
  textDemand?: TextDemandProfile;
  onStartSlowPractice?: () => void;
  onStartVocabPractice?: () => void;
  onDirectRewatch?: () => void;
}) {
  const d = profile.dimensions;
  const bottleneck = profile.primaryBottleneck;
  const overallPct = Math.round(profile.overall * 100);
  const vocabPct = Math.round(d.vocab.coverage * 100);

  const rows: Array<{
    key: ComprehensionDimensionKey;
    label: string;
    blocking: number;
    basis: 'observed' | 'text_prior';
    observations: number;
    detail: string;
  }> = [
    {
      key: 'vocab',
      label: DIM_LABEL.vocab,
      blocking: d.vocab.blocking,
      basis: d.vocab.basis,
      observations: d.vocab.observations,
      detail: `词级覆盖 ${vocabPct}%（词库样本 ${d.vocab.observations}）`,
    },
    {
      key: 'grammar',
      label: DIM_LABEL.grammar,
      blocking: d.grammar.blocking,
      basis: d.grammar.basis,
      observations: d.grammar.observations,
      detail: d.grammar.unseenPatterns.length
        ? `构式覆盖 ${Math.round(d.grammar.patternCoverage * 100)}% · 未掌握 ${d.grammar.unseenPatterns.length} 项`
        : `构式覆盖 ${Math.round(d.grammar.patternCoverage * 100)}%`,
    },
    {
      key: 'discourse',
      label: DIM_LABEL.discourse,
      blocking: d.discourse.blocking,
      basis: d.discourse.basis,
      observations: d.discourse.observations,
      detail: d.discourse.speechCps != null
        ? `实测语速 ${d.discourse.speechCps.toFixed(1)} 字/秒（舒适区 ${d.discourse.comfortCps.toFixed(1)}）`
        : '文章模式（无语速压力）',
    },
    {
      key: 'domain',
      label: DIM_LABEL.domain,
      blocking: d.domain.blocking,
      basis: d.domain.basis,
      observations: d.domain.observations,
      detail: `题材：${d.domain.domains.map((x) => DOMAIN_ZH[x] || x).join(' / ') || '日常'}`,
    },
  ];

  return (
    <div className="comp-card" data-testid="comprehension-profile-card">
      <div className="comp-head">
        <div>
          <div className="eyebrow" style={{ margin: 0 }}>四维合取综合理解度</div>
          <div className="comp-overall">{`${overallPct}%`}</div>
        </div>
        <span className="comp-bottleneck-pill">
          {`主瓶颈：${DIM_LABEL[bottleneck]}`}
        </span>
      </div>

      <div className="comp-dims">
        {rows.map((r) => {
          const isPrior = r.basis === 'text_prior' || r.observations < 3;
          const blockPct = Math.round(r.blocking * 100);
          return (
            <div
              className={`comp-dim${isPrior ? ' dim-prior' : ''}${r.key === bottleneck ? ' is-primary' : ''}`}
              key={r.key}
              data-dim={r.key}
              data-basis={isPrior ? 'text_prior' : 'observed'}
            >
              <div className="comp-dim-top">
                <b>{r.label}</b>
                <span className="comp-dim-meta">
                  {isPrior ? '先验估计·待校准' : `已观测 (${r.observations})`}
                  {` · 阻塞 ${blockPct}%`}
                </span>
              </div>
              <div className="comp-bar">
                <i style={{ width: `${Math.max(4, blockPct)}%` }} />
              </div>
              <div className="comp-dim-detail">{r.detail}</div>
            </div>
          );
        })}
      </div>

      {/* 按主瓶颈分流学习动作（§14.5） */}
      <div className="bottleneck-box" data-bottleneck={bottleneck}>
        {bottleneck === 'vocab' && (
          <>
            <b>建议路径：四步生词预习微课</b>
            <p className="speech-note">
              {`当前词汇覆盖 ${vocabPct}%（低于 85% 舒适阈限），优先扫清下方核心生词与搭配再看原片。`}
            </p>
            {onStartVocabPractice && (
              <button className="btn btn-primary" onClick={onStartVocabPractice}>开始四步生词预习</button>
            )}
          </>
        )}

        {bottleneck === 'grammar' && (
          <>
            <b>建议路径：未掌握语法构式切片与结构拆解</b>
            <p className="speech-note">
              {`词汇覆盖已达 ${vocabPct}%，主要阻力来自本视频的句法构式：`}
            </p>
            {d.grammar.unseenPatterns.length > 0 && (
              <div className="comp-tags">
                {d.grammar.unseenPatterns.slice(0, 8).map((p) => (
                  <span className="comp-tag" key={p}>{p}</span>
                ))}
              </div>
            )}
            {onDirectRewatch && (
              <div style={{ marginTop: '8px' }}>
                <button className="btn btn-primary" onClick={onDirectRewatch}>对照构式看原片</button>
              </div>
            )}
          </>
        )}

        {bottleneck === 'discourse' && (
          <>
            <b>建议路径：0.75× 慢速切片听辨与影子跟读</b>
            <p className="speech-note">
              {d.discourse.speechCps != null
                ? `原片语速 ${d.discourse.speechCps.toFixed(1)} 字/秒，高于当前舒适语速（${d.discourse.comfortCps.toFixed(1)} 字/秒），建议先用 0.75× 慢速做听句填词与影子跟读。`
                : '本篇逻辑跨度/指代省略较高，建议分段慢速精听并开启影子跟读。'}
            </p>
            {onStartSlowPractice && (
              <button className="btn btn-primary" onClick={onStartSlowPractice}>进入 0.75× 慢速听辨</button>
            )}
          </>
        )}

        {bottleneck === 'domain' && (
          <>
            <b>建议路径：先读 3 行中文背景导读再看原片</b>
            <ul className="comp-brief">
              {(textDemand?.domainBrief || [
                '本篇涉及专业领域背景，建议先把握整体议题与主体关系。',
                '遇到领域专有名词先按语境角色理解，不必逐字停顿。',
                '抓住因果与转折线索即可跟住整段逻辑。',
              ]).slice(0, 3).map((line, i) => (
                <li key={i}>{line}</li>
              ))}
            </ul>
            {onDirectRewatch && (
              <div style={{ marginTop: '8px' }}>
                <button className="btn btn-primary" onClick={onDirectRewatch}>读完导读，看原片</button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}

export function PostWatchFeedbackCard({
  videoId,
  courseId,
  title,
  vocabCoverage,
  predictedOverall,
  grammarPatterns,
  domains,
  speechCps,
  rating,
  onRatingChange,
  attribution,
  onAttributionChange,
  gistResult,
  onGistResult,
}: {
  videoId: string;
  courseId: string;
  title?: string;
  /** 0..1 的词级覆盖率，用于判断高词汇覆盖低实感理解的残差归因触发条件（>=0.85 && y<=0.55）。 */
  vocabCoverage: number;
  predictedOverall?: number | null;
  grammarPatterns?: GrammarPattern[];
  domains?: string[];
  speechCps?: number | null;
  rating: number | null;
  onRatingChange: (y: number | null) => void;
  attribution: string[];
  onAttributionChange: (next: string[]) => void;
  gistResult: { correct: boolean; selectedIndex: number } | null;
  onGistResult: (r: { correct: boolean; selectedIndex: number }) => void;
}) {
  const [quiz, setQuiz] = useState<GistQuiz | null>(null);
  const [quizLoading, setQuizLoading] = useState(false);
  const [quizError, setQuizError] = useState<string | null>(null);
  const [graded, setGraded] = useState<GistQuizGradeResult | null>(null);
  const [selectedOpt, setSelectedOpt] = useState<number | null>(null);

  const showResidualAttr = vocabCoverage >= 0.85 && rating !== null && rating <= 0.55;

  const toggleAttr = (key: string) => {
    if (attribution.includes(key)) {
      onAttributionChange(attribution.filter((k) => k !== key));
    } else {
      onAttributionChange([...attribution, key]);
    }
  };

  const loadQuiz = async () => {
    if (quiz || quizLoading) return;
    setQuizLoading(true);
    setQuizError(null);
    try {
      const q = await fetchGistQuiz(videoId, courseId, title);
      setQuiz(q);
    } catch (err) {
      setQuizError((err as Error).message);
    } finally {
      setQuizLoading(false);
    }
  };

  const submitAnswer = async (idx: number) => {
    if (graded || !quiz) return;
    setSelectedOpt(idx);
    try {
      const res = await postGistQuizAnswer({
        videoId,
        courseId,
        selectedIndex: idx,
        predictedOverall,
        grammarPatterns: grammarPatterns?.map((p) => ({ id: p.id, label: p.label, level: p.level })),
        domains,
        speechCps,
      });
      setGraded(res);
      onGistResult({ correct: res.correct, selectedIndex: idx });
    } catch (err) {
      setQuizError((err as Error).message);
    }
  };

  return (
    <div className="feedback-box" data-testid="post-watch-feedback">
      <div className="feedback-row">
        <div className="feedback-title">这次整体听懂/看懂了多少？（可选，3 秒校准模型）</div>
        <div className="feedback-pills">
          {RATING_OPTIONS.map((opt) => (
            <button
              type="button"
              key={opt.value}
              className={`mini-btn${rating === opt.value ? ' picked' : ''}`}
              onClick={() => {
                const next = rating === opt.value ? null : opt.value;
                onRatingChange(next);
                if (next === null || next > 0.55) onAttributionChange([]);
              }}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {showResidualAttr && (
        <div className="feedback-row residual-row" data-testid="residual-attribution">
          <div className="feedback-title">词大多认识但没懂，主要卡在？（可多选）</div>
          <div className="feedback-pills">
            {ATTRIBUTION_OPTIONS.map((opt) => (
              <button
                type="button"
                key={opt.key}
                className={`mini-btn${attribution.includes(opt.key) ? ' picked' : ''}`}
                onClick={() => toggleAttr(opt.key)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="gist-box">
        {!quiz ? (
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
            <button type="button" className="mini-btn" disabled={quizLoading} onClick={loadQuiz}>
              {quizLoading ? '生成主旨微测中…' : '📝 测一道中文主旨题（可选）'}
            </button>
            {gistResult && (
              <span className="speech-note">
                {gistResult.correct ? '✓ 主旨题答对，已校准篇章理解' : '✗ 主旨题答错，已记录校准'}
              </span>
            )}
            {quizError && <span className="speech-note" style={{ color: 'var(--gold)' }}>{quizError}</span>}
          </div>
        ) : (
          <div>
            <div className="eyebrow" style={{ margin: '0 0 6px' }}>中文主旨微测（1 题 · 可跳过）</div>
            <div style={{ fontWeight: 700, marginBottom: '8px' }}>{quiz.question}</div>
            <div className="options">
              {quiz.options.map((opt, idx) => (
                <button
                  type="button"
                  key={idx}
                  disabled={!!graded}
                  className={`option${graded ? (idx === graded.answerIndex ? ' right' : idx === selectedOpt ? ' wrong' : '') : ''}`}
                  onClick={() => submitAnswer(idx)}
                >
                  {opt}
                </button>
              ))}
            </div>
            {graded && (
              <div className="speech-note" style={{ marginTop: '8px', color: graded.correct ? 'var(--green)' : 'var(--gold)' }}>
                {graded.correct ? `✓ 回答正确！${graded.explanation}` : `✗ ${graded.explanation}`}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
