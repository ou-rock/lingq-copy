// 课程播放器：从 public/js/views/lesson.js 的 Player class 移植为函数组件。
// Rosetta Stone 风格的活动页引擎。
// 题型：intro（看图听音）/ choice（四选一）/ speak（跟读评分）/ build（句子排序）
//       / match（配对）/ dictation（听写）/ cloze（完形填空）
// 难度梯度（设计文档 2.2）：简单 = 0.75× + 辅助标识；中等 = 1.0× + 隐藏标识；困难 = 1.2× + 无提示。
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchCourse, fetchShard, newSubmissionId, nextLesson, postLessonResult, postPhrase } from '../api/api';
import { setProgress } from '../store/store';
import { useProgress, useSettings } from '../store/hooks';
import { SceneNode, ScenePicture } from '../components/SceneNode';
import { PhotoCredits, WordPhoto, WordScene } from '../components/WordImage';
import { choiceSenses, glossOf, senseOf, useWordImages } from '../shared/word-images';
import { revisedPictureChoices } from '../shared/picture-choice';
import { Dots } from '../components/Dots';
import { LoadingBox } from '../components/LoadingBox';
// reader 与 course 共用同一个元信息条（天气/城市/时间，LRC-1）：同一组件、同一数据源。
// course 页走 /api/weather，独立部署与经网关都能用（不要硬走 /reader/...）。
import StudyMetaBar from '../../components/shared/StudyMetaBar';
import { COURSE_WEATHER_ENDPOINT } from '../../utils/study-meta';
import { DiffLine } from '../components/DiffLine';
import { toast } from '../components/ToastHost';
import {
  diffSummary, diffText, isListening, listen, mediaRecorderAvailable,
  recognitionAvailable, record, sameText, scorePronunciation, speak,
  stopListening, stopSpeaking, transcribeAudio, ttsVoiceFor, verdictOf,
} from '../speech/speech';
import { createVad, vadAvailable } from '../speech/vad';
import { difficultyPreset, kanaModePreset, SPEED_OPTIONS } from '../shared/curriculum';
import type { RouteParams } from '../routes';
import type { Course, Lesson, Screen, TextLike, Unit } from '../types';
import type { RecordingHandle } from '../speech/speech';
import type { VadHandle } from '../speech/vad';

const GENDER_LABEL: Record<string, string> = { m: 'der', f: 'die', n: 'das' };

// F-40 纯假名档：取屏幕的完整假名读音。优先 screen.kana（整句读音），
// 其次振假名分段拼接（无 kana 的分段退化为原文），最后退化为原文。
function kanaReadingOf(screen: TextLike): string {
  if (screen?.kana) return String(screen.kana);
  if (Array.isArray(screen?.furigana)) {
    const joined = screen.furigana.map((s) => s?.kana || s?.text || '').join('');
    if (joined) return joined;
  }
  return String(screen?.text ?? '');
}

interface LessonData {
  course: Course;
  unit: Unit;
  lesson: Lesson;
}

interface ScreenResult {
  correct: boolean;
  attempts: number;
}

function shuffledIndices(length: number): number[] {
  const indices = Array.from({ length }, (_, index) => index);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }
  return indices;
}

export function LessonView({ courseId, lessonId }: RouteParams) {
  const [data, setData] = useState<LessonData | null | undefined>(undefined);
  const [error, setError] = useState('');
  const settings = useSettings();

  useEffect(() => {
    let alive = true;
    (async () => {
      const course = await fetchCourse(courseId || '');
      if (!course) { if (alive) setData(null); return; }
      for (const unit of course.units || []) {
        for (const lesson of unit.lessons || []) {
          if (lesson.id === lessonId) {
            const full = lesson.shard ? await fetchShard<Lesson>(lesson.shard) : lesson;
            if (alive) setData({ course, unit, lesson: revisedPictureChoices(full) });
            return;
          }
        }
      }
      if (alive) setData(null);
    })().catch(err => { if (alive) setError(String(err.message || err)); });
    return () => { alive = false; };
  }, [courseId, lessonId]);

  if (error) return <div className="page" role="alert">{error}</div>;
  if (data === undefined) {
    return (
      <div className="page">
        <LoadingBox text="正在加载课程…" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <div className="empty">
          <div className="big">🔍</div>
          <b>课程不存在</b>
        </div>
      </div>
    );
  }
  return <Player key={`${data.course.id}-${data.lesson.id}`} course={data.course} unit={data.unit} lesson={data.lesson} initialSettings={settings} />;
}

function Player({ course, unit, lesson, initialSettings }: {
  course: Course;
  unit: Unit;
  lesson: Lesson;
  initialSettings: ReturnType<typeof useSettings>;
}) {
  const screens = lesson.screens || [];

  // 与旧 Player 构造期一致：设置快照 + 难度预设（课程进行中不随设置页变化）
  const preset = difficultyPreset(initialSettings.difficulty);
  const [speed, setSpeed] = useState(() => Number(initialSettings.speechRate) || preset.speed);
  const hints = typeof initialSettings.hints === 'boolean' ? initialSettings.hints : preset.hints;
  const kanaMode = kanaModePreset(initialSettings.kanaMode); // F-40 书写显示三档

  const [idx, setIdx] = useState(0);
  const [results, setResults] = useState<Record<number, ScreenResult>>({});
  const [phase, setPhase] = useState<'play' | 'feedback' | 'summary'>('play');
  const [engineLabel, setEngineLabel] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg?: string } | null>(null);
  // Rosetta 式默认无母语翻译：「显示翻译」手动揭开既有词义目录的 gloss（默认关）。
  const [showTranslation, setShowTranslation] = useState(false);

  // 各题型局部状态
  const [picked, setPicked] = useState<number | null>(null);
  const [placed, setPlaced] = useState<string[]>([]);
  const [matchSel, setMatchSel] = useState<{ scene: number | null; text: number | null }>({ scene: null, text: null });
  const [matchDone, setMatchDone] = useState<Set<number>>(new Set());
  const [matchWrong, setMatchWrong] = useState<{ scene: number; text: number } | null>(null);
  const [typed, setTyped] = useState('');
  const [speakView, setSpeakView] = useState<React.ReactNode>(null);
  const [levelWidth, setLevelWidth] = useState(0);
  const [recording, setRecording] = useState(false);

  // refs：发音代币（迟到结果丢弃）、麦克风忙位、VAD/录音句柄、动作按钮
  const speakTokenRef = useRef(0);
  const micBusyRef = useRef(false);
  const vadRef = useRef<VadHandle | null>(null);
  const recordingRef = useRef<RecordingHandle | null>(null);
  const warnedNoAudioRef = useRef(false);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const actionBtnRef = useRef<HTMLButtonElement | null>(null);

  const screen = screens[idx];
  const summaryActive = phase === 'summary' || !screen;
  const [saveState, setSaveState] = useState<'saving' | 'confirmed' | 'failed'>('saving');
  const submission = useRef<{ id: string; busy: boolean } | null>(null);
  const { imageFor, imageFailed } = useWordImages();
  const choiceOrder = useMemo(() => shuffledIndices(screen?.options?.length || 0), [screen]);
  const matchTextOrder = useMemo(() => {
    const ids = shuffledIndices(screen?.pairs?.length || 0);
    if (ids.length > 1 && ids.every((id, i) => id === i)) ids.push(ids.shift()!);
    return ids;
  }, [screen]);

  /* ---------- 副作用：切屏清理 + 自动发音 ---------- */

  // 离开上一页时停掉仍在运行的 VAD 与录音，避免麦克风泄漏（BUG-R18-01）；
  // 切屏即取消上一屏的自动发音（speakToken++，BUG-03）。
  useEffect(() => {
    stopListening();
    if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
    if (recordingRef.current) {
      try { recordingRef.current.stop(); } catch { /* 已停止 */ }
      recordingRef.current = null;
    }
    stopSpeaking();
    speakTokenRef.current += 1;
    setSpeakView(null);
    setFeedback(null);
    setLevelWidth(0);
    setRecording(false);
    setTyped('');
    setPicked(null);
    setPlaced([]);
    setMatchSel({ scene: null, text: null });
    setMatchDone(new Set());
    setMatchWrong(null);
  }, [idx]);

  // 卸载时收尾：停发音、停录音/VAD
  useEffect(() => () => {
    stopSpeaking();
    if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
    if (recordingRef.current) {
      try { recordingRef.current.stop(); } catch { /* 已停止 */ }
      recordingRef.current = null;
    }
  }, []);

  // 键盘操作：Esc 退出课程（复刻 app.js bindKeys；Enter/Space 由按钮自身处理）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      location.hash = `#/course/${course.id}`;
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [course.id]);

  // 自动发音文本（intro/choice/speak/dictation/cloze/build 各自不同；match 无）
  const autoSpeakText = useMemo(() => {
    if (!screen) return null;
    if (screen.type === 'intro' || screen.type === 'speak' || screen.type === 'dictation' || screen.type === 'cloze') return screen.text;
    if (screen.type === 'choice') return screen.prompt?.text || null;
    if (screen.type === 'build') return screen.answer ? String(screen.answer) : null;
    return null;
  }, [screen]);

  const autoSpeak = async (text: string, overrideSpeed?: number) => {
    const token = speakTokenRef.current;
    const r = await speak(text, {
      tone: initialSettings.tone,
      lang: course.speechLang || 'ja-JP',
      speed: overrideSpeed ?? speed,
      voiceURI: initialSettings.voiceURI,
      voice: ttsVoiceFor(course.speechLang || 'ja-JP', initialSettings),
    });
    // 播放期间已切屏：本屏迟到的结果不再更新引擎 Chip/告警（BUG-03）。
    // 注意不要在这里 stopSpeaking()：音频通道由「后开始的播放」接管，
    // 此处停播反而可能掐掉新屏幕的发音。
    if (speakTokenRef.current !== token) return;
    if (r.engine && r.engine !== engineLabel) setEngineLabel(r.engine);
    // 两条发音链路都不可用时如实告知（每课一次，不刷屏；被新播放/切屏主动打断不告警）
    if (!r.ok && r.reason !== 'cancelled' && !warnedNoAudioRef.current) {
      warnedNoAudioRef.current = true;
      toast('暂时无法播放发音，请检查语音设置。', 'warn');
    }
  };

  // 切屏时自动发音（倍速按钮的 onClick 直接以新倍速播放一次，不在此重复触发）
  useEffect(() => {
    if (!autoSpeakText || summaryActive) return;
    void autoSpeak(autoSpeakText);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSpeakText, idx, summaryActive]);

  /* ---------- 框架 ---------- */

  const graded = Object.values(results).filter(Boolean);
  const correct = graded.filter((r) => r.correct).length;
  const score = graded.length ? Math.round((correct / graded.length) * 100) : 0;

  const saveSummary = useCallback(async () => {
    const attempt = (submission.current ??= { id: newSubmissionId(), busy: false });
    if (attempt.busy) return;
    attempt.busy = true;
    setSaveState('saving');
    const progress = await postLessonResult(lesson.id, course.id, score, attempt.id);
    if (!progress) {
      attempt.busy = false;
      setSaveState('failed');
      return;
    }
    setProgress(progress);
    setSaveState('confirmed');
  }, [course.id, lesson.id, score]);

  useEffect(() => {
    if (summaryActive && !submission.current) void saveSummary();
  }, [summaryActive, saveSummary]);

  const recordResult = (correct: boolean, attempts = 1) => {
    setResults((prev) => ({ ...prev, [idx]: { correct, attempts } }));
  };

  // 键盘可达性：翻页后把焦点交给主操作按钮（仅当焦点原本就在播放器内，
  // 避免首次渲染时抢焦点）。
  const focusAction = () => {
    const active = document.activeElement;
    if (!active || active === document.body) return;
    if (!rootRef.current?.contains(active)) return;
    actionBtnRef.current?.focus({ preventScroll: true });
  };

  const advance = () => {
    setPhase('play');
    const next = idx + 1;
    if (next < screens.length) {
      setIdx(next);
      focusAction();
    } else {
      setPhase('summary');
    }
  };

  /* ---------- 主操作按钮状态机（复刻 setAction 调用序） ---------- */

  const action = (): { label: string; enabled: boolean; fn: () => void; wide: boolean } => {
    if (summaryActive) {
      if (saveState !== 'confirmed') {
        return {
          label: saveState === 'failed' ? '重试保存' : '正在保存…',
          enabled: saveState === 'failed',
          fn: saveSummary,
          wide: false,
        };
      }
      return { label: '完成', enabled: true, fn: () => { location.hash = `#/course/${course.id}`; }, wide: false };
    }
    switch (screen.type) {
      case 'intro':
      case 'speak':
        return { label: '继续', enabled: true, fn: advance, wide: false };
      case 'choice':
        return phase === 'feedback'
          ? { label: '继续', enabled: true, fn: advance, wide: false }
          : { label: '检查', enabled: picked !== null, fn: () => checkChoice(), wide: false };
      case 'build':
        return phase === 'feedback'
          ? { label: '继续', enabled: true, fn: advance, wide: false }
          : { label: '检查', enabled: placed.length === (screen.words || []).length, fn: () => checkBuild(), wide: false };
      case 'match':
        return { label: '继续', enabled: matchDone.size === (screen.pairs || []).length, fn: advance, wide: false };
      case 'dictation':
      case 'cloze':
        return phase === 'feedback'
          ? { label: '继续', enabled: true, fn: advance, wide: false }
          : { label: '检查', enabled: false, fn: () => submitText(), wide: false };
      default:
        return { label: '继续', enabled: true, fn: advance, wide: false };
    }
  };

  /* ---------- 各题型交互 ---------- */

  const checkChoice = () => {
    if (picked === null || !screen) return;
    const ok = picked === screen.answer;
    setPhase('feedback');
    recordResult(ok, 1);
    setFeedback({ ok });
  };

  const checkBuild = () => {
    if (!screen) return;
    const buildWords = screen.words || [];
    if (placed.length !== buildWords.length) return;
    // 日语空格可有可无，按去空格后的序列判分
    const joined = placed.join(' ');
    const ok = joined.replace(/\s+/g, '') === String(screen.answer).replace(/\s+/g, '');
    setPhase('feedback');
    recordResult(ok, 1);
    setFeedback({ ok });
  };

  const tryMatch = (side: 'scene' | 'text', pairId: number) => {
    if (matchDone.has(pairId)) return;
    setMatchSel((prev) => {
      const next = {
        scene: side === 'scene' ? (prev.scene === pairId ? null : pairId) : prev.scene,
        text: side === 'text' ? (prev.text === pairId ? null : pairId) : prev.text,
      };
      // 两侧都选中时判定（放在 updater 外交付更直观，这里用 microtask 判定）
      if (next.scene !== null && next.text !== null) {
        queueMicrotask(() => resolveMatch(next.scene!, next.text!));
      }
      return next;
    });
  };

  const resolveMatch = (a: number, b: number) => {
    if (a === b) {
      setMatchDone((prev) => {
        const next = new Set(prev);
        next.add(a);
        return next;
      });
      setMatchSel({ scene: null, text: null });
    } else {
      setMatchWrong({ scene: a, text: b });
      setTimeout(() => {
        setMatchWrong(null);
        setMatchSel({ scene: null, text: null });
      }, 450);
    }
  };

  const submitText = () => {
    if (!screen) return;
    const value = typed.trim();
    if (screen.type === 'dictation' && !value) { toast('先输入你听到的内容', 'warn'); return; }
    if (screen.type === 'cloze' && !value) { toast('先填入空缺的词', 'warn'); return; }
    const ok = screen.type === 'dictation'
      ? sameText(value, screen.text || '', screen.kana || null)
      : sameText(value, String(screen.answer ?? ''), screen.kana || null);
    setPhase('feedback');
    recordResult(ok, 1);
    setFeedback({ ok });
  };

  /* ---------- 跟读评分 ---------- */

  const showSpeakScore = (score: number, transcript: string, engine: string) => {
    const v = verdictOf(score);
    const segments = transcript ? diffText(screen!.text || '', transcript) : [];
    const summary = diffSummary(segments);
    setSpeakView(
      <>
        <div className="score-num">{`${score}`}<small> 分</small></div>
        <div className={`verdict ${v.cls}`}>{v.label}</div>
        <div className="speech-note">{`识别结果：${transcript || '（空）'} · 引擎：${engine === 'browser' ? '浏览器语音识别' : 'StepFun'}`}</div>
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
    recordResult(score >= 60, 1);
  };

  const showSelfRating = (url: string | null) => {
    setSpeakView(
      <>
        <div className="speech-note">暂不支持自动评分。对照示范，听录音自评。</div>
        {url && (
          <button className="mini-btn" onClick={() => { new Audio(url).play().catch(() => {}); }}>▶ 播放我的录音</button>
        )}
        <div style={{ display: 'flex', gap: '10px', marginTop: '4px' }}>
          {[
            { label: '😖 还不行', score: 30 },
            { label: '🙂 差不多', score: 65 },
            { label: '😃 很棒', score: 90 },
          ].map((b) => (
            <button
              className="mini-btn"
              key={b.label}
              onClick={() => {
                const v = verdictOf(b.score);
                setSpeakView(
                  <>
                    <div className="score-num">{`${b.score}`}<small> 分（自评）</small></div>
                    <div className={`verdict ${v.cls}`}>{v.label}</div>
                  </>,
                );
                recordResult(b.score >= 60, 1);
              }}
            >
              {b.label}
            </button>
          ))}
        </div>
      </>,
    );
  };

  const micClick = async () => {
    if (!screen) return;
    if (micBusyRef.current) {
      if (isListening()) stopListening();
      return;
    }
    micBusyRef.current = true;
    try {
      const recordingHandle = recordingRef.current;
      if (recordingHandle) {
        // 停止录音 → 分析
        if (vadRef.current) { vadRef.current.stop(); vadRef.current = null; }
        const { blob, url } = await recordingHandle.stop();
        recordingRef.current = null;
        setRecording(false);
        setSpeakView(<div className="speech-note">正在分析发音…</div>);
        const asr = await transcribeAudio(blob, course.speechLang || 'ja-JP');
        if (asr.ok) {
          showSpeakScore(scorePronunciation(screen.text || '', asr.text), asr.text, 'stepfun');
          return;
        }
        showSelfRating(url);
      } else if (recognitionAvailable()) {
        setSpeakView(<div className="speech-note">请跟读…（再次点击可停止）</div>);
        try {
          const r = await listen({ lang: course.speechLang || 'ja-JP' });
          showSpeakScore(scorePronunciation(screen.text || '', r.transcript), r.transcript, 'browser');
        } catch (err) {
          if (!recognitionAvailable()) {
            if (!mediaRecorderAvailable()) showSelfRating(null);
            else setSpeakView(<div className="speech-note">浏览器识别暂不可用，请再点麦克风开始录音</div>);
          } else if ((err as Error)?.message === 'recognition-cancelled') {
            setSpeakView(<div className="speech-note">已停止聆听，可重新点击跟读</div>);
          } else {
            setSpeakView(<div className="speech-note">没有听到声音，请再试一次</div>);
          }
        }
      } else if (mediaRecorderAvailable()) {
        try {
          const rec = await record();
          recordingRef.current = rec;
          setRecording(true);
          setSpeakView(
            <>
              <div className="speech-note">正在录音，说完会自动停止。</div>
              <div className="level-bar"><i style={{ width: `${levelWidth}%` }} /></div>
            </>,
          );
          // VAD：检测到说话后连续静音即自动判停
          if (vadAvailable()) {
            try {
              vadRef.current = await createVad({
                onLevel: (rms) => setLevelWidth(Math.min(100, Math.round(rms * 900))),
                onSpeechEnd: () => { void micClick(); },
              });
            } catch { /* VAD 启动失败不影响手动录音 */ }
          }
        } catch {
          setSpeakView(<div className="speech-note">无法访问麦克风，请检查浏览器权限</div>);
        }
      }
    } finally {
      micBusyRef.current = false;
    }
  };

  /* ---------- 渲染 ---------- */

  if (summaryActive) {
    return (
      <PlayerShell
        rootRef={rootRef}
        top={renderTop()}
        bottom={<div className="dots" />}
        actionBtnRef={actionBtnRef}
        action={action()}
        stage={saveState === 'confirmed'
          ? <SummaryStage course={course} lesson={lesson} screens={screens} score={score} />
          : saveState === 'failed'
            ? <p role="alert">成绩未获服务器确认。请检查网络，重试保存本次成绩。</p>
            : <LoadingBox text="正在保存成绩…" />}
        feedback={null}
      />
    );
  }

  return (
    <PlayerShell
      rootRef={rootRef}
      top={renderTop()}
      bottom={<Dots total={screens.length} current={idx} results={resultsToArray()} />}
      actionBtnRef={actionBtnRef}
      action={action()}
      stage={renderScreen()}
      feedback={feedback}
      showTranslation={showTranslation}
      onToggleTranslation={() => setShowTranslation((v) => !v)}
    />
  );

  /* ---------- 顶栏 / 舞台 ---------- */

  function renderTop() {
    return (
      <>
        <button className="close" title="退出课程" onClick={() => { location.hash = `#/course/${course.id}`; }}>✕</button>
        <div>
          <div className="lesson-name">{lesson.title}</div>
          <div className="lesson-course">{`${course.flag} ${course.name} · ${unit.title}`}</div>
        </div>
        <span className="score-chip">{`${score} 分`}</span>
        <span
          className={`engine-chip${engineLabel === 'stepfun' ? ' stepfun' : engineLabel === 'browser' ? ' browser' : ''}`}
          title="当前发音引擎"
        >
          {engineLabel === 'stepfun' ? '🔊 StepFun' : engineLabel === 'browser' ? '🔊 浏览器语音' : '🔊 —'}
        </span>
        {/* 学习页元信息：天气 / 城市 / 时间（与 reader 阅读页共用同一组件与数据源，LRC-1） */}
        <StudyMetaBar weatherEndpoint={COURSE_WEATHER_ENDPOINT} />
      </>
    );
  }

  function resultsToArray(): unknown[] {
    const arr: unknown[] = [];
    for (let i = 0; i < screens.length; i++) arr.push(results[i]);
    return arr;
  }

  function speedBar(text: string) {
    return (
      <div className="speed-bar">
        {SPEED_OPTIONS.map((s) => (
          <button
            className={`mini-btn${Math.abs(s - speed) < 0.01 ? ' picked' : ''}`}
            aria-pressed={Math.abs(s - speed) < 0.01}
            title={`以 ${s}× 播放`}
            key={s}
            onClick={() => { setSpeed(s); if (text) void autoSpeak(text, s); }}
          >
            {`${s}×`}
          </button>
        ))}
      </div>
    );
  }

  function replayButton(text: string) {
    if (!text) return null;
    return (
      <button
        type="button"
        className="mini-btn"
        title="再听一次"
        aria-label="再听一次"
        onClick={() => void autoSpeak(text)}
      >
        🔊 再听一次
      </button>
    );
  }

  // LingTextRenderer：按语种与辅助开关渲染振假名（ruby）或性别色标。
  // F-40 书写三档：kanaOnly 时全文用假名显示（无 ruby）；forceFurigana 时常显振假名（不受 hints 影响）。
  function lingNode(screen: Screen, { cls = 'phrase' }: { cls?: string } = {}) {
    const furigana = !kanaMode.kanaOnly
      && (hints || kanaMode.forceFurigana)
      && Array.isArray(screen.furigana) && screen.furigana.length;
    return (
      <div className={`${cls}${furigana ? ' furigana' : ''}`}>
        {kanaMode.kanaOnly ? (
          kanaReadingOf(screen)
        ) : furigana ? (
          screen.furigana!.map((seg, i) => {
            const text = String(seg?.text ?? '');
            if (!text) return null;
            return seg?.kana
              ? <ruby key={i}>{text}<rt>{seg.kana}</rt></ruby>
              : <span key={i}>{text}</span>;
          })
        ) : (
          String(screen.text ?? '')
        )}
        {hints && screen.gender && (
          <span className={`gender-badge ${screen.gender}`} title={`名词性别：${GENDER_LABEL[screen.gender]}`}>
            {GENDER_LABEL[screen.gender]}
          </span>
        )}
      </div>
    );
  }

  // 展示用文本：纯假名档把课文替换为假名读音（输入评判仍用原文，sameText 已兼容）。
  // 函数声明（非 const）：renderXxx 在 return 之前被调用，须可提升。
  function textOf(s: TextLike): string {
    return kanaMode.kanaOnly ? kanaReadingOf(s) : String(s?.text ?? '');
  }

  // 辅助标识（读音/词性）：仅在开启提示（或振假名常显）时展示；纯假名档下读音已即正文，不再重复。
  function hintNode(screen: Screen) {
    if (kanaMode.kanaOnly) return null;
    if (!(hints || kanaMode.forceFurigana)) return null;
    if (!Array.isArray(screen.furigana) && screen.kana) {
      return <div className="phonetic">{screen.kana}</div>;
    }
    if (screen.phonetic) return <div className="phonetic">{screen.phonetic}</div>;
    return null;
  }

  // 默认隐藏：仅开启「显示翻译」且既有词义目录有该词 gloss 时才渲染，不编造译文。
  function translationNode(text?: string) {
    if (!showTranslation) return null;
    const gloss = glossOf(senseOf(course.id, text));
    if (!gloss) return null;
    return <div className="translation-line" lang="zh-CN">{gloss}</div>;
  }

  function renderScreen() {
    switch (screen.type) {
      case 'intro': return renderIntro();
      case 'choice': return renderChoice();
      case 'speak': return renderSpeak();
      case 'build': return renderBuild();
      case 'match': return renderMatch();
      case 'dictation': return renderDictation();
      case 'cloze': return renderCloze();
      default: return null;
    }
  }

  /* ---- 1. 看图听音 ---- */
  function renderIntro() {
    const image = screen.sceneImage ? undefined : imageFor(senseOf(course.id, screen.text));
    return (
      <>
        {image ? <WordScene scene={screen.scene} image={image} onFailure={imageFailed} /> : <SceneNode {...screen} />}
        {lingNode(screen)}
        {translationNode(screen.text)}
        {hintNode(screen)}
        <PhotoCredits images={[image]} />
        <SavePhraseButton key={`${course.id}:${screen.text}`} text={screen.text || ''} scene={screen.scene} courseId={course.id} speechLang={course.speechLang} />
        <div style={{ marginTop: '6px', display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {replayButton(screen.text || '')}
          {speedBar(screen.text || '')}
        </div>
      </>
    );
  }

  /* ---- 2. 四选一 ---- */
  function renderChoice() {
    const isAudio = screen.prompt?.kind === 'audio';
    const options = screen.options || [];
    const picturePrompt = Boolean(screen.sceneImage && options.length && options.every(opt => opt.text?.trim()));
    const images = choiceSenses(course.id, screens, screen).map(id => imageFor(id));
    const usePhotos = options.length > 0 && !options.some(opt => opt.sceneImage)
      && images.length === options.length && images.every(Boolean);
    return (
      <>
        {picturePrompt && <SceneNode {...screen} small />}
        <div className="prompt-line">
          {!isAudio && <div className="phrase">{textOf(screen.prompt as Screen)}</div>}
          <button className="speaker-btn" title="再听一次" onClick={() => void autoSpeak(screen.prompt?.text || '')}>🔊</button>
          {speedBar(screen.prompt?.text || '')}
        </div>
        {translationNode(screen.prompt?.text)}
        <p className="choice-instruction">{picturePrompt ? '看图，选择与画面相符的表达。' : isAudio ? '听发音，选择对应的场景。' : '选择与词句对应的场景。'}</p>
        <div className={picturePrompt ? 'options material-text-options' : 'options'}>
          {choiceOrder.map((i, position) => (
            <button
              className={`option${picked === i ? ' picked' : ''}${phase === 'feedback' ? (i === screen.answer ? ' right' : i === picked ? ' wrong' : '') : ''}`}
              disabled={phase !== 'play'}
              aria-pressed={picked === i}
              key={i}
              onClick={() => setPicked(i)}
            >
              {picturePrompt ? options[i].text : usePhotos
                ? <WordPhoto image={images[i]!} label={`场景 ${position + 1}`} onFailure={imageFailed} />
                : <ScenePicture {...options[i]} />}
            </button>
          ))}
        </div>
        {!picturePrompt && usePhotos && phase === 'feedback' && <PhotoCredits images={images} />}
      </>
    );
  }

  /* ---- 3. 跟读 ---- */
  function renderSpeak() {
    const note = recognitionAvailable()
      ? '点击麦克风跟读，系统会对比你的发音与示范'
      : mediaRecorderAvailable()
        ? '当前浏览器不支持语音识别：点击录音，停止后可回放对比并自评'
        : '当前环境不支持录音，可直接继续';
    return (
      <>
        <SceneNode {...screen} />
        {lingNode(screen)}
        {translationNode(screen.text)}
        {hintNode(screen)}
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {replayButton(screen.text || '')}
          {speedBar(screen.text || '')}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
          {speakView}
        </div>
        <button className={`mic-btn${recording ? ' rec' : ''}`} title="跟读" onClick={micClick}>
          {recording ? '■' : '🎤'}
        </button>
        <div className="score-bar"><i style={{ width: '0%' }} /></div>
        <div className="speech-note">{note}</div>
      </>
    );
  }

  /* ---- 4. 句子排序 ---- */
  function renderBuild() {
    const buildWords = screen.words || [];
    const remaining = buildWords.filter((w) => {
      const placedCount = placed.filter((p) => p === w).length;
      const totalCount = buildWords.filter((b) => b === w).length;
      return placedCount < totalCount;
    });
    return (
      <>
        <SceneNode {...screen} small />
        <div className={`sentence-slot${placed.length ? ' filled' : ''}`}>
          {!placed.length ? (
            <span style={{ color: 'var(--muted)' }}>点击下方单词，拼出你听到的句子</span>
          ) : (
            placed.map((word, i) => (
              <button
                className={`tile placed${phase === 'feedback' ? (buildOk() ? ' right' : ' wrong') : ''}`}
                key={`${word}-${i}`}
                disabled={phase !== 'play'}
                onClick={() => setPlaced((prev) => prev.filter((_, j) => j !== i))}
              >
                {word}
              </button>
            ))
          )}
        </div>
        <div className="tile-pool">
          {remaining.map((word, i) => (
            <button
              className="tile"
              key={`${word}-${i}`}
              disabled={phase !== 'play'}
              onClick={() => setPlaced((prev) => [...prev, word])}
            >
              {word}
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          {replayButton(String(screen.answer || ''))}
          {speedBar(String(screen.answer || ''))}
        </div>
      </>
    );
  }

  function buildOk(): boolean {
    if (!screen) return false;
    const joined = placed.join(' ');
    return joined.replace(/\s+/g, '') === String(screen.answer).replace(/\s+/g, '');
  }

  /* ---- 5. 配对 ---- */
  function renderMatch() {
    const pairs = (screen.pairs || []).map((p, i) => ({ ...p, id: i }));
    const images = pairs.map(p => imageFor(senseOf(course.id, p.text)));
    const usePhotos = pairs.length > 0 && !pairs.some(pair => pair.sceneImage) && images.every(Boolean);
    return (
      <>
        <div className="match-board">
          <div className="match-col">
            {pairs.map((p) => (
              <button
                className={`match-cell${matchSel.scene === p.id ? ' sel' : ''}${matchDone.has(p.id) ? ' done' : ''}${matchWrong?.scene === p.id ? ' wrong' : ''}`}
                key={`s-${p.id}`}
                disabled={matchDone.has(p.id)}
                onClick={() => tryMatch('scene', p.id)}
              >
                {usePhotos
                  ? <WordPhoto image={images[p.id]!} label={`场景 ${p.id + 1}`} onFailure={imageFailed} />
                  : <ScenePicture {...p} />}
              </button>
            ))}
          </div>
          <div className="match-col">
            {matchTextOrder.map(id => pairs[id]).map((p) => (
              <button
                className={`match-cell${matchSel.text === p.id ? ' sel' : ''}${matchDone.has(p.id) ? ' done' : ''}${matchWrong?.text === p.id ? ' wrong' : ''}`}
                key={`t-${p.id}`}
                disabled={matchDone.has(p.id)}
                onClick={() => tryMatch('text', p.id)}
              >
                {textOf(p)}
              </button>
            ))}
          </div>
        </div>
        {usePhotos && matchDone.size === pairs.length && <PhotoCredits images={images} />}
        <div className="speech-note">把图片和词语配对。</div>
      </>
    );
  }

  /* ---- 6. 听写 ---- */
  function renderDictation() {
    return (
      <>
        <SceneNode {...screen} small />
        {lingNode(screen, { cls: `phrase${phase === 'feedback' ? '' : ' target-hidden'}` })}
        {speedBar(screen.text || '')}
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="mini-btn" onClick={() => void autoSpeak(screen.text || '')}>🔊 再听一次</button>
        </div>
        <input
          type="text"
          placeholder="输入你听到的内容"
          value={typed}
          disabled={phase === 'feedback'}
          autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && phase === 'play') submitText(); }}
          style={{ width: 'min(460px,88vw)', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '14px', padding: '14px 18px', fontSize: '20px', textAlign: 'center', fontFamily: 'var(--serif)' }}
        />
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button className="btn btn-primary" disabled={phase !== 'play'} onClick={submitText}>检查</button>
        </div>
        {phase === 'feedback' && (
          <div
            className="speech-note"
            style={{ minHeight: '22px', color: sameText(typed.trim(), screen.text || '', screen.kana || null) ? 'var(--green)' : 'var(--coral)' }}
          >
            {sameText(typed.trim(), screen.text || '', screen.kana || null)
              ? '✓ 完全正确！'
              : `✗ 你输入的是「${typed.trim()}」，正确答案：${screen.text}`}
          </div>
        )}
        <div className="speech-note">写下听到的句子，大小写和标点不计分。</div>
      </>
    );
  }

  /* ---- 7. 完形填空 ---- */
  function renderCloze() {
    // 句子中挖空目标词
    const answer = String(screen.answer ?? '');
    const blanked = String(screen.text || '').split(answer).join('＿＿＿');
    const ok = sameText(typed.trim(), answer, screen.kana || null);
    return (
      <>
        <SceneNode {...screen} small />
        <div className={`phrase${phase === 'feedback' ? (ok ? ' right' : ' wrong') : ''}`}>
          {phase === 'feedback' ? screen.text : blanked}
        </div>
        {speedBar(screen.text || '')}
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', flexWrap: 'wrap', justifyContent: 'center' }}>
          <button className="mini-btn" onClick={() => void autoSpeak(screen.text || '')}>🔊 再听一次</button>
        </div>
        <input
          type="text"
          placeholder="填入空缺的词"
          value={typed}
          disabled={phase === 'feedback'}
          autoComplete="off"
          onChange={(e) => setTyped(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && phase === 'play') submitText(); }}
          style={{ width: 'min(320px,80vw)', background: 'var(--bg-3)', color: 'var(--ink)', border: '1px solid var(--line)', borderRadius: '14px', padding: '12px 16px', fontSize: '20px', textAlign: 'center', fontFamily: 'var(--serif)' }}
        />
        <div style={{ display: 'flex', gap: '10px', alignItems: 'center' }}>
          <button className="btn btn-primary" disabled={phase !== 'play'} onClick={submitText}>检查</button>
        </div>
        {phase === 'feedback' && (
          <div className="speech-note" style={{ minHeight: '22px', color: ok ? 'var(--green)' : 'var(--coral)' }}>
            {ok ? '✓ 就是它！' : `✗ 正确答案：${screen.answer}`}
          </div>
        )}
        <div className="speech-note">听句子，填入缺少的词。</div>
      </>
    );
  }
}

/* ---------- 外壳与子组件 ---------- */

function PlayerShell({
  rootRef, top, bottom, actionBtnRef, action, stage, feedback, showTranslation, onToggleTranslation,
}: {
  rootRef: React.RefObject<HTMLDivElement>;
  top: React.ReactNode;
  bottom: React.ReactNode;
  actionBtnRef: React.RefObject<HTMLButtonElement>;
  action: { label: string; enabled: boolean; fn: () => void; wide: boolean };
  stage: React.ReactNode;
  feedback: { ok: boolean; msg?: string } | null;
  showTranslation?: boolean;
  onToggleTranslation?: () => void;
}) {
  return (
    <div className="player" ref={rootRef}>
      <div className="player-top">{top}</div>
      <div className="stage">{stage}</div>
      <div className={`player-bottom${feedback ? (feedback.ok ? ' is-correct' : ' is-incorrect') : ''}`}>
        {bottom}
        {feedback && (
          <div className="feedback" role="status">
            <span className="big" aria-hidden="true">{feedback.ok ? '✓' : '×'}</span>
            <span>{feedback.ok ? '答对了' : '答错了'}</span>
            {feedback.msg && <small>{feedback.msg}</small>}
          </div>
        )}
        {onToggleTranslation && (
          <button
            type="button"
            className="mini-btn translation-toggle"
            aria-pressed={!!showTranslation}
            onClick={onToggleTranslation}
          >
            {showTranslation ? '隐藏翻译' : '显示翻译'}
          </button>
        )}
        <button
          className={`action-btn${action.wide ? ' wide' : ''}`}
          disabled={!action.enabled}
          ref={actionBtnRef}
          onClick={action.fn}
        >
          {action.label}
        </button>
      </div>
    </div>
  );
}

function SavePhraseButton({ text, scene, courseId, speechLang }: {
  text: string; scene?: string; courseId: string; speechLang?: string;
}) {
  const progress = useProgress();
  const [saving, setSaving] = useState(false);
  const normalized = text.trim().toLowerCase();
  const saved = progress?.phrases.some(phrase =>
    phrase.courseId === courseId && phrase.text.trim().toLowerCase() === normalized
  ) ?? false;
  return (
    <button
      className="mini-btn"
      disabled={saved || saving || !normalized}
      onClick={async () => {
        setSaving(true);
        const updated = await postPhrase('add', { courseId, text, scene, lang: speechLang });
        if (updated) {
          setProgress(updated);
          toast('已加入生词簿', 'ok');
        } else {
          toast('收藏失败，请重试', 'warn');
        }
        setSaving(false);
      }}
    >
      {saved ? '✓ 已收藏' : saving ? '收藏中…' : '＋ 收藏'}
    </button>
  );
}

function SummaryStage({ course, lesson, screens, score }: {
  course: Course;
  lesson: Lesson;
  screens: Screen[];
  score: number;
}) {
  const stars = score >= 90 ? 3 : score >= 70 ? 2 : score >= 50 ? 1 : 0;
  const next = nextLesson(course, lesson.id);

  // 本课引入的词条数（intro 页的去重文本）
  const learnedCount = () => {
    const seen = new Set<string>();
    for (const s of screens) {
      if (s.type === 'intro' && s.text) seen.add(s.text.trim());
    }
    return seen.size;
  };

  return (
    <div className="summary">
      <div className="eyebrow">课程完成</div>
      <div className="score-num">{`${score}`}<small> 分</small></div>
      <div className="stars">{'★'.repeat(stars) + '☆'.repeat(3 - stars)}</div>
      <div className="stats-row">
        <div className="stat"><b>{`+${Math.round(score / 10)}`}</b><small>经验值</small></div>
        <div className="stat"><b>{String(learnedCount())}</b><small>学习词条</small></div>
        <div className="stat"><b>{String(screens.length)}</b><small>项练习</small></div>
      </div>
      <div className="actions">
        {next ? (
          <button
            className="btn btn-primary"
            onClick={() => { location.hash = `#/lesson/${course.id}/${next.lesson.id}`; }}
          >
            {`下一课：${next.lesson.title} ›`}
          </button>
        ) : (
          <a className="btn btn-primary" href={`#/course/${course.id}`}>{lesson.supplemental ? '回到课程地图' : '本课程已完成 ✓'}</a>
        )}
        <a className="btn btn-ghost" href={`#/review/${course.id}`}>◷ 去复习</a>
        <a className="btn btn-ghost" href="#/">⌂ 回首页</a>
      </div>
    </div>
  );
}

export default LessonView;
