// 沉浸故事：从 public/js/views/stories.js 移植。列表 + 逐句点读阅读器。
import { useEffect, useRef, useState } from 'react';
import { fetchCourses, loadStories } from '../api/api';
import { getState } from '../store/store';
import { SpeakerButton } from '../components/SpeakerButton';
import { LoadingBox } from '../components/LoadingBox';
import { ScenePicture } from '../components/SceneNode';
import { speak, stopSpeaking, ttsVoiceFor } from '../speech/speech';
import type { Course } from '../types';

export function StoriesView() {
  const [courses, setCourses] = useState<Course[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    fetchCourses().then(cs => Promise.all(cs.map(async course => ({ ...course, stories: await loadStories(course) }))))
      .then(cs => { if (alive) setCourses(cs); }).catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; };
  }, []);

  return (
    <div className="page">
      <div style={{ marginBottom: '18px' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">故事</h1>
      {error ? <p role="alert">{error}</p> : courses === null ? <LoadingBox /> : (
        <div className="story-grid">
          {courses.flatMap((course) =>
            (course.stories || []).map((story) => (
              <a className="story-card" href={`#/story/${course.id}/${story.id}`} key={`${course.id}-${story.id}`}>
                <div className="cover"><ScenePicture {...story} /></div>
                <h3>{story.title}</h3>
                <small>{`${course.flag} ${course.name} · ${story.sentences.length} 句`}{story.supplemental && ' · 补充故事'}</small>
              </a>
            )),
          )}
        </div>
      )}
    </div>
  );
}

export function StoryReaderView({ courseId, storyId }: { courseId?: string; storyId?: string }) {
  const [data, setData] = useState<{ course: Course; story: NonNullable<Course['stories']>[number] } | null | undefined>(undefined);
  const [playing, setPlaying] = useState(false);
  const [error, setError] = useState('');
  const [speakingIdx, setSpeakingIdx] = useState(-1);
  // 连续播放的「停止开关」：与旧实现的 playing 标志同语义，
  // 用 ref 承载以便异步循环里读到最新值（stopSpeaking 会让 speak 立即返回）。
  const playingRef = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const courses = await fetchCourses();
      const course = courses.find((c) => c.id === courseId);
      const story = course && (await loadStories(course)).find(s => s.id === storyId);
      if (alive) setData(course && story ? { course, story } : null);
    })().catch(err => { if (alive) setError(err.message); });
    return () => { alive = false; stopSpeaking(); };
  }, [courseId, storyId]);

  if (error) return <div className="page" role="alert">{error}</div>;
  if (data === undefined) {
    return (
      <div className="page">
        <LoadingBox text="正在加载故事…" />
      </div>
    );
  }
  if (!data) {
    return (
      <div className="page">
        <div className="empty">
          <div className="big">🔍</div>
          <b>故事不存在</b>
        </div>
      </div>
    );
  }

  const { course, story } = data;
  const state = getState();
  const lang = course.speechLang || 'ja-JP';

  const speakLine = async (i: number) => {
    setSpeakingIdx(i);
    await speak(story.sentences[i].text, {
      lang,
      speed: state.settings.speechRate,
      voiceURI: state.settings.voiceURI,
      voice: ttsVoiceFor(lang, state.settings),
      tone: state.settings.tone,
    });
    setSpeakingIdx(-1);
  };

  const playAll = async () => {
    if (playingRef.current) {
      stopSpeaking();
      playingRef.current = false;
      setPlaying(false);
      return;
    }
    playingRef.current = true;
    setPlaying(true);
    for (let i = 0; i < story.sentences.length && playingRef.current; i++) {
      await speakLine(i);
    }
    playingRef.current = false;
    setPlaying(false);
    setSpeakingIdx(-1);
  };

  return (
    <div className="page">
      <div style={{ marginBottom: '18px', display: 'flex', gap: '10px', alignItems: 'center' }}>
        <a className="mini-btn" href="#/stories">← 全部故事</a>
        <span className="eyebrow" style={{ margin: 0 }}>{`${course.flag} ${course.name}`}</span>
      </div>
      <h1 className="page-title">{story.title}</h1>

      <div className="story-reader">
        {story.sentences.map((sentence, i) => (
          <div
            className={`story-line${speakingIdx === i ? ' speaking' : ''}`}
            role="button"
            tabIndex={0}
            aria-label={`播放第 ${i + 1} 句：${sentence.text}${sentence.sceneAlt ? `（${sentence.sceneAlt}）` : ''}`}
            key={i}
            onClick={(e) => {
              if ((e.target as HTMLElement).closest('.speaker-btn')) return;
              speakLine(i);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); speakLine(i); }
            }}
          >
            <div className="img"><ScenePicture {...sentence} /></div>
            <div style={{ flex: 1 }}>
              <div className="text">{sentence.text}</div>
            </div>
            <SpeakerButton text={sentence.text} lang={lang} settings={state.settings} />
          </div>
        ))}
      </div>

      <div style={{ marginTop: '20px', display: 'flex', gap: '12px' }}>
        <button className="btn btn-primary" onClick={playAll}>
          {playing ? '■ 停止' : '▶ 连续播放'}
        </button>
        <a className="btn btn-ghost" href={`#/course/${course.id}`}>回到课程</a>
      </div>
    </div>
  );
}

export default StoriesView;
