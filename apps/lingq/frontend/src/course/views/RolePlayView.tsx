// 情景对话（Role Play）：从 public/js/views/roleplay.js 的 RolePlay class 移植为函数组件。
// 每轮「母语者」说一句已教内容，学习者选出应答并开口跟读；
// 选对 + 跟读达标都会推进该短语的 SRS 复习盒位。
import { useEffect, useRef, useState } from 'react';
import { postReview } from '../api/api';
import { setProgress } from '../store/store';
import { useSettings } from '../store/hooks';
import { SceneNode } from '../components/SceneNode';
import { LoadingBox } from '../components/LoadingBox';
import {
  isListening, listen, mediaRecorderAvailable, recognitionAvailable,
  record, scorePronunciation, speak, stopListening, transcribeAudio, verdictOf,
} from '../speech/speech';
import { difficultyPreset } from '../shared/curriculum';
import { publicAsset } from '../api/api';
import type { RouteParams } from '../routes';
import type { RecordingHandle } from '../speech/speech';
import type { VadHandle } from '../speech/vad';

const SPEECH_LANG: Record<string, string> = { ja: 'ja-JP', de: 'de-DE' };
const LANG_LABEL: Record<string, string> = { ja: '🇯🇵 日语', de: '🇩🇪 德语' };

interface Turn {
  scene?: string;
  partner: string;
  options: string[];
  answer: number;
}

const SELF_RATE_BUTTONS = [
  { label: '😖 还不行', score: 30 },
  { label: '🙂 差不多', score: 65 },
  { label: '😃 很棒', score: 90 },
];

export function RolePlayView({ lang: initialLang = 'ja' }: RouteParams) {
  const settings = useSettings();
  const preset = difficultyPreset(settings.difficulty);
  const speed = Number(settings.speechRate) || preset.speed;
  const tone = settings.tone || 'neutral';

  // 语种来自路由参数，组件内不切换（与旧 RolePlay class 一致）
  const lang = initialLang === 'de' ? 'de' : 'ja';
  const speechLang = SPEECH_LANG[lang];
  const [turns, setTurns] = useState<Turn[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [picked, setPicked] = useState<number | null>(null);
  const [phase, setPhase] = useState<'choose' | 'speak' | 'summary'>('choose');
  const [correctPicks, setCorrectPicks] = useState(0);
  const [speakScores, setSpeakScores] = useState<number[]>([]);

  // 录音 / VAD 句柄：ref 承载，切轮/卸载时统一释放（BUG-R18-01）
  const recordingRef = useRef<RecordingHandle | null>(null);
  const vadRef = useRef<VadHandle | null>(null);
  const micBusyRef = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch(publicAsset('/data/dialogues.json'));
        const data = await res.json();
        if (alive) setTurns(data.dialogues?.[lang] || []);
      } catch {
        if (alive) setTurns([]);
      }
    })();
    return () => { alive = false; };
  }, [lang]);

  // 离开视图时释放录音资源
  useEffect(() => () => { stopCapture(recordingRef, vadRef); }, []);

  if (turns === null) {
    return (
      <div className="page">
        <BackBar />
        <LoadingBox text="正在加载对话脚本…" />
      </div>
    );
  }
  if (!turns.length) {
    return (
      <div className="page">
        <BackBar />
        <div className="empty">
          <div className="big">💬</div>
          <b>对话脚本加载失败</b>
          <p>请稍后重试。</p>
        </div>
      </div>
    );
  }

  const turn = turns[Math.min(idx, turns.length - 1)];

  if (phase === 'summary') {
    const avg = speakScores.length
      ? Math.round(speakScores.reduce((a, b) => a + b, 0) / speakScores.length)
      : 0;
    return (
      <div className="page">
        <BackBar />
        <div style={{ marginBottom: '14px' }}>
          <div className="eyebrow">{`${LANG_LABEL[lang]} · 情景对话`}</div>
          <h1 className="page-title" style={{ fontSize: '26px' }}>对话完成</h1>
        </div>
        <div className="summary">
          <div className="big">💬</div>
          <div className="score-num">{`${avg}`}<small> 分（跟读均分）</small></div>
          <p>{`答对 ${correctPicks} / ${turns.length} 轮。`}</p>
          <div className="actions" style={{ display: 'flex', gap: '10px', flexWrap: 'wrap', justifyContent: 'center' }}>
            <button
              className="btn btn-primary"
              onClick={() => { setIdx(0); setCorrectPicks(0); setSpeakScores([]); setPhase('choose'); setPicked(null); }}
            >
              再来一轮
            </button>
            <a className="btn btn-ghost" href="#/review">◷ 去复习</a>
            <a className="btn btn-ghost" href="#/">⌂ 回首页</a>
          </div>
        </div>
      </div>
    );
  }

  const check = () => {
    if (picked === null) return;
    const ok = picked === turn.answer;
    setPhase('speak');
    if (ok) setCorrectPicks((n) => n + 1);
  };

  const done = async (score: number, transcript: string, engine: string, reply: string) => {
    setSpeakScores((prev) => [...prev, score]);
    const item = { id: `${lang}:${reply}`, courseId: lang, text: reply, scene: turn.scene, lang: speechLang };
    const p = await postReview(item, score >= 60);
    if (p) setProgress(p);
    void transcript;
    void engine;
  };

  const next = () => {
    stopCapture(recordingRef, vadRef); // 离开本轮前释放录音（BUG-R18-01）
    if (idx + 1 < turns.length) {
      setIdx(idx + 1);
      setPicked(null);
      setPhase('choose');
    } else {
      setPhase('summary');
    }
  };

  const speakReply = async (reply: string, replySpeed = speed) => {
    await speak(reply, { lang: speechLang, speed: replySpeed, tone });
  };

  return (
    <div className="page">
      <BackBar />
      <div style={{ marginBottom: '14px' }}>
        <div className="eyebrow">{`${LANG_LABEL[lang]} · 情景对话`}</div>
        <h1 className="page-title" style={{ fontSize: '26px' }}>{`第 ${idx + 1} / ${turns.length} 轮`}</h1>
        <p className="page-sub">听对话，选回复。</p>
      </div>

      {/* 对方这一句 */}
      <PartnerTurn
        key={`partner-${idx}`}
        turn={turn}
        speechLang={speechLang}
        speed={speed}
        tone={tone}
      />

      {/* 应答选项 */}
      <div className="options role-options">
        {turn.options.map((text, i) => (
          <button
            className={`option role-option${picked === i ? ' picked' : ''}${phase === 'speak' ? (i === turn.answer ? ' right' : i === picked ? ' wrong' : '') : ''}`}
            disabled={phase === 'speak'}
            key={i}
            onClick={() => setPicked(i)}
          >
            {text}
          </button>
        ))}
      </div>

      {phase === 'choose' ? (
        <div style={{ marginTop: '12px' }}>
          <button className="btn btn-primary" disabled={picked === null} onClick={check}>检查</button>
        </div>
      ) : (
        <SpeakStage
          key={`speak-${idx}`}
          reply={picked === turn.answer ? turn.options[turn.answer] : turn.options[turn.answer]}
          speechLang={speechLang}
          onDone={done}
          onNext={next}
          isLast={idx + 1 >= turns.length}
          speakReply={speakReply}
          recordingRef={recordingRef}
          micBusyRef={micBusyRef}
        />
      )}
    </div>
  );
}

function BackBar() {
  return (
    <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap' }}>
      <a className="mini-btn" href="#/">← 返回首页</a>
    </div>
  );
}

function PartnerTurn({ turn, speechLang, speed, tone }: {
  turn: Turn; speechLang: string; speed: number; tone: string;
}) {
  const [lineVisible, setLineVisible] = useState(false);
  useEffect(() => {
    let alive = true;
    // 退出兜底：无论 speak 成功、降级、取消或超时，最终都显示台词，绝不让台词永久隐藏
    const revealGuard = setTimeout(() => { if (alive) setLineVisible(true); }, 9000);
    speak(turn.partner, { lang: speechLang, speed, tone })
      .finally(() => {
        clearTimeout(revealGuard);
        if (alive) setLineVisible(true);
      });
    return () => {
      alive = false;
      clearTimeout(revealGuard);
    };
  }, [turn.partner, speechLang, speed, tone]);

  return (
    <div className="role-partner">
      <div className="role-who">🗣 母语者</div>
      <SceneNode scene={turn.scene} small />
      <div className="role-line" style={{ visibility: lineVisible ? 'visible' : 'hidden' }}>{turn.partner}</div>
      <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
        <button
          className="mini-btn"
          onClick={async () => {
            await speak(turn.partner, { lang: speechLang, speed, tone });
            setLineVisible(true);
          }}
        >
          ▶ 听一遍
        </button>
        <button
          className="mini-btn"
          onClick={async () => {
            await speak(turn.partner, { lang: speechLang, speed: 0.75, tone });
            setLineVisible(true);
          }}
        >
          🐢 慢速
        </button>
      </div>
    </div>
  );
}

function SpeakStage({
  reply, speechLang, onDone, onNext, isLast, speakReply,
  recordingRef, micBusyRef,
}: {
  reply: string;
  speechLang: string;
  onDone: (score: number, transcript: string, engine: string, reply: string) => void | Promise<void>;
  onNext: () => void;
  isLast: boolean;
  speakReply: (reply: string, speed?: number) => Promise<void>;
  recordingRef: React.MutableRefObject<RecordingHandle | null>;
  micBusyRef: React.MutableRefObject<boolean>;
}) {
  const [note, setNote] = useState('选好了？现在开口跟读这句话');
  const [result, setResult] = useState<React.ReactNode>(null);
  const [showNext, setShowNext] = useState(false);

  useEffect(() => {
    speakReply(reply);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reply]);

  const finish = (score: number, transcript: string, engine: string) => {
    const v = verdictOf(score);
    setResult(
      <>
        <div className="score-num">{`${score}`}<small> 分</small></div>
        <div className={`verdict ${v.cls}`}>{v.label}</div>
        <div className="speech-note">{`识别：${transcript || '（空）'} · ${engine}`}</div>
      </>,
    );
    onDone(score, transcript, engine, reply);
    setShowNext(true);
  };

  const selfRate = (url: string | null) => {
    setResult(
      <>
        <div className="speech-note">当前环境无法自动评分：播放录音对比示范后自评（不伪造分数）。</div>
        {url && (
          <button className="mini-btn" onClick={() => { new Audio(url).play().catch(() => {}); }}>
            ▶ 播放我的录音
          </button>
        )}
        <div style={{ display: 'flex', gap: '8px', marginTop: '6px' }}>
          {SELF_RATE_BUTTONS.map((b) => (
            <button className="mini-btn" key={b.label} onClick={() => finish(b.score, '', '自评')}>
              {b.label}
            </button>
          ))}
        </div>
      </>,
    );
  };

  const micClick = async () => {
    if (micBusyRef.current) {
      // 退出兜底：浏览器语音识别等待中再次点击麦克风可立即取消，避免按钮锁死
      if (isListening()) stopListening();
      return;
    }
    micBusyRef.current = true;
    try {
      const recording = recordingRef.current;
      if (recording) {
        const { blob, url } = await recording.stop();
        recordingRef.current = null;
        setNote('正在分析发音…');
        setResult(null);
        const asr = await transcribeAudio(blob, speechLang);
        if (asr.ok) {
          finish(scorePronunciation(reply, asr.text), asr.text, 'StepFun');
          return;
        }
        selfRate(url);
      } else if (recognitionAvailable()) {
        setNote('正在聆听…请开口跟读（再次点击可停止）');
        setResult(null);
        try {
          const r = await listen({ lang: speechLang });
          finish(scorePronunciation(reply, r.transcript), r.transcript, '浏览器识别');
        } catch (err) {
          if (!recognitionAvailable()) {
            // 浏览器识别已确认不可达：若无录音能力则直接自评兜底，否则提示切换录音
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
        setNote('录音中…说完点击按钮停止');
        setResult(null);
      } else {
        selfRate(null);
      }
    } finally {
      micBusyRef.current = false;
    }
  };

  return (
    <div className="role-speak">
      <div className="cloze-sentence" style={{ fontSize: '24px' }}>{reply}</div>
      <div style={{ display: 'flex', gap: '10px', alignItems: 'center', margin: '12px 0' }}>
        <button className="mic-btn" title="跟读" onClick={micClick}>🎤</button>
        <button className="mini-btn" onClick={() => speakReply(reply)}>🔊 听示范</button>
      </div>
      <div className="speech-note" style={{ minHeight: '22px' }}>{note}</div>
      {result && <div className="speech-note" style={{ minHeight: '22px' }}>{result}</div>}
      {showNext && (
        <div style={{ marginTop: '10px' }}>
          <button className="btn btn-primary" onClick={onNext}>
            {isLast ? '查看总结 →' : '下一轮 →'}
          </button>
        </div>
      )}
    </div>
  );
}

function stopCapture(
  recordingRef: React.MutableRefObject<RecordingHandle | null>,
  vadRef: React.MutableRefObject<VadHandle | null>,
) {
  stopListening();
  if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
  if (recordingRef.current) {
    try { recordingRef.current.stop(); } catch { /* 已停止 */ }
    recordingRef.current = null;
  }
}

// 供 lesson/video 复用同语义的停止助手（类型出口，避免各处重复声明）
export default RolePlayView;
