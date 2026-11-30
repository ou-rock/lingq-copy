// 间隔复习（SRS 闪卡）：从 public/js/views/review.js 移植。
import { useEffect, useRef, useState } from 'react';
import { fetchDueItems, newSubmissionId, postReview } from '../api/api';
import { getState, setProgress } from '../store/store';
import { PhotoCredits, WordScene } from '../components/WordImage';
import { senseOf, useWordImages } from '../shared/word-images';
import { LoadingBox } from '../components/LoadingBox';
import { toast } from '../components/ToastHost';
import { speak, ttsVoiceFor } from '../speech/speech';
import type { RouteParams } from '../routes';
import type { ReviewItem } from '../types';

// F-33 完善：UI 三档直通 FSRS 评分档——记住了→Good，有点模糊→Hard（不再是 Again），
// 忘记了→Again。FSRS 对 Hard 的间隔介于 Good 与 Again 之间，模糊记忆不被浪费。
const GRADES = [
  { label: '😖 忘记了', ok: false, rating: 'again', cls: 'btn-forget' },
  { label: '🤔 有点模糊', ok: false, rating: 'hard', cls: 'btn-mid' },
  { label: '😃 记住了', ok: true, rating: 'good', cls: 'btn-good' },
];

function ReviewHeader({ courseId }: { courseId?: string }) {
  return (
    <>
      <div style={{ marginBottom: '18px' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">{courseId ? '课程复习' : '今日复习'}</h1>
    </>
  );
}

export function ReviewView({ courseId }: RouteParams) {
  const [round, setRound] = useState(0);
  return <ReviewRound key={`${courseId ?? ''}:${round}`} courseId={courseId} reload={() => setRound((n) => n + 1)} />;
}

function ReviewRound({ courseId, reload }: { courseId?: string; reload: () => void }) {
  const [items, setItems] = useState<ReviewItem[] | null>();
  const [idx, setIdx] = useState(0);
  const [revealed, setRevealed] = useState(false);
  const [correctCount, setCorrectCount] = useState(0);
  const [xpEarned, setXpEarned] = useState(0);
  const [finished, setFinished] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const attemptRef = useRef<{ idx: number; id: string; rating: string; busy: boolean } | null>(null);
  const mounted = useRef(false);
  const { imageFor, imageFailed } = useWordImages();

  const state = getState();
  const settings = state.settings;
  const langOf = (item: ReviewItem) =>
    item.lang || state.courses.find((c) => c.id === item.courseId)?.speechLang || 'ja-JP';

  useEffect(() => {
    mounted.current = true;
    let alive = true;
    fetchDueItems(courseId).then((list) => { if (alive) setItems(list); });
    return () => { alive = false; mounted.current = false; };
  }, [courseId]);

  const item = items && !finished ? items[idx] : null;
  const image = item ? imageFor(senseOf(item.courseId, item.text), true) : undefined;

  // 展示卡片即自动发音（复刻旧 showCard 末尾的 await speak）
  useEffect(() => {
    if (!item) return;
    let alive = true;
    (async () => {
      await speak(item.text, {
        lang: langOf(item),
        speed: settings.speechRate,
        voiceURI: settings.voiceURI,
        voice: ttsVoiceFor(langOf(item), settings),
        tone: settings.tone,
      });
      if (!alive) return;
    })();
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, idx]);

  if (items === undefined) {
    return (
      <div className="page">
        <ReviewHeader courseId={courseId} />
        <LoadingBox />
      </div>
    );
  }

  if (items === null) {
    return (
      <div className="page">
        <ReviewHeader courseId={courseId} />
        <p role="status">暂时无法同步到期队列。请联网后重试。</p>
        <button className="btn btn-ghost" onClick={reload}>重新加载</button>
      </div>
    );
  }

  if (!items.length) {
    return (
      <div className="page">
        <ReviewHeader courseId={courseId} />
        <div className="empty">
          <div className="big">🎯</div>
          <b>今天没有到期的复习</b>
          <p>学完一课，再来复习。</p>
          <p style={{ marginTop: '14px' }}><a className="btn btn-primary" href="#/">去学习一课</a></p>
        </div>
      </div>
    );
  }

  if (finished) {
    return (
      <div className="page">
        <ReviewHeader courseId={courseId} />
        <div className="empty">
          <div className="big">🎉</div>
          <b>{`复习完成：${correctCount} / ${items.length}`}</b>
          <p>{`本轮获得 ${xpEarned} 经验值。`}</p>
          <p style={{ marginTop: '14px' }}>
            <a className="btn btn-primary" href="#/">回首页</a>
            {' '}
            {courseId
              ? <a className="btn btn-ghost" href="#/review">再看一轮</a>
              : <button className="btn btn-ghost" onClick={reload}>再看一轮</button>}
          </p>
        </div>
      </div>
    );
  }

  const reveal = async () => {
    setRevealed(true);
    await speak(item!.text, {
      lang: langOf(item!),
      speed: settings.speechRate,
      voiceURI: settings.voiceURI,
      voice: ttsVoiceFor(langOf(item!), settings),
      tone: settings.tone,
    });
  };

  const grade = async (g: (typeof GRADES)[number]) => {
    if (attemptRef.current?.idx !== idx) {
      attemptRef.current = { idx, id: newSubmissionId(), rating: g.rating, busy: false };
    }
    const attempt = attemptRef.current;
    if (attempt.busy || attempt.rating !== g.rating) return;
    attempt.busy = true;
    setSaveState('saving');
    const progress = await postReview(item!, g.ok, g.rating, attempt.id);
    if (!progress) {
      attempt.busy = false;
      if (mounted.current) setSaveState('failed');
      return;
    }
    setProgress(progress);
    if (!mounted.current) return;
    setSaveState('idle');
    if (g.ok) {
      setCorrectCount((n) => n + 1);
      setXpEarned((n) => n + 2);
      toast('+2 经验值', 'ok');
    }
    if (idx + 1 < items.length) {
      setIdx(idx + 1);
      setRevealed(false);
    } else {
      setFinished(true);
    }
  };

  return (
    <div className="page">
      <ReviewHeader courseId={courseId} />
      <div className="review-stage">
        <div className="eyebrow" style={{ margin: 0 }}>{`${idx + 1} / ${items.length}`}</div>
        <div className="flashcard">
          <WordScene scene={item!.scene} image={image} small concealed={!revealed} onFailure={imageFailed} />
          <div className="word">{revealed ? item!.text : null}</div>
          {!revealed ? (
            <button className="btn btn-ghost" onClick={reveal}>显示答案</button>
          ) : (
            <div className="review-btns">
              {GRADES.map((g) => (
                <button
                  className={`btn ${g.cls}`}
                  key={g.rating}
                  disabled={saveState === 'saving' || (saveState === 'failed' && attemptRef.current?.rating !== g.rating)}
                  onClick={() => grade(g)}
                >
                  {g.label}
                </button>
              ))}
            </div>
          )}
        </div>
        {saveState === 'saving' && <p role="status">正在保存评分…</p>}
        {saveState === 'failed' && <p role="alert">评分未获服务器确认。请检查网络，再次点击刚才的评分重试。</p>}
        {revealed && <PhotoCredits images={[image]} />}
      </div>
    </div>
  );
}

export default ReviewView;
