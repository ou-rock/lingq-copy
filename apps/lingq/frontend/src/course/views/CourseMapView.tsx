// 课程地图：从 public/js/views/course.js 移植。单元 → 课程列表与进度。
import { useEffect, useLayoutEffect, useState } from 'react';
import { courseProgress, getState, lessonDone, lessonScore } from '../store/store';
import { fetchCourse, fetchCourseLevels } from '../api/api';
import { rememberMapDeparture, type MapVisit } from '../map-visit';
import { LoadingBox } from '../components/LoadingBox';
import { ScenePicture } from '../components/SceneNode';
import type { RouteParams } from '../routes';
import type { Course, CourseLevel, CourseLessonLevels, Lesson, Unit } from '../types';

const LEVELS: CourseLevel[] = ['A1', 'A2', 'B1', 'B2', 'C1'];
type Difficulty = CourseLevel | 'all';

function isLevel(value: unknown): value is CourseLevel {
  return LEVELS.some(level => level === value);
}

function titleLevels(title: string) {
  const label = /[（(]\s*((?:A[12]|B[12]|C1)(?:\s*→\s*(?:A[12]|B[12]|C1))?)\s*(?=[·）)])/.exec(title)?.[1];
  return label?.split(/\s*→\s*/).filter(isLevel) ?? [];
}

function lessonLevels(lesson: Lesson, unit: Unit, levels: CourseLessonLevels) {
  const entry = levels[lesson.id];
  if (isLevel(entry?.level)) return [entry.level, entry.from].filter(isLevel);
  const title = titleLevels(lesson.title);
  return title.length ? title : titleLevels(unit.title);
}

const FIRST_LESSONS = 4;
function CourseMap({ course, levels, target, visit }: { course: Course; levels: CourseLessonLevels; target?: string; visit?: MapVisit }) {
  const storageKey = 'langrock.course-level.' + course.id;
  const [difficulty, setDifficulty] = useState<Difficulty>(() => {
    try {
      const saved = window.sessionStorage.getItem(storageKey);
      if (target && isLevel(saved)) {
        const unit = course.units?.find(u => u.lessons.some(l => l.id === target));
        const lesson = unit?.lessons.find(l => l.id === target);
        if (unit && lesson && !lessonLevels(lesson, unit, levels).includes(saved)) return 'all';
      }
      return isLevel(saved) ? saved : 'all';
    } catch {
      return 'all';
    }
  });
  const p = courseProgress(course.id);
  const units = (course.units || []).map((unit, index) => ({
    unit,
    index,
    lessons: (unit.lessons || []).filter(lesson => difficulty === 'all' || lessonLevels(lesson, unit, levels).includes(difficulty)),
  }));
  const visible = units.filter(({ lessons }) => difficulty === 'all' || lessons.length > 0);
  const matches = visible.reduce((count, { lessons }) => count + lessons.length, 0);
  const currentUnit = visible.find(({unit, lessons}) => unit.kind !== 'book'
    && lessons.some(lesson => !lesson.supplemental && !lessonDone(lesson.id))) ?? visible[0];
  const nextLesson = currentUnit?.lessons.find(lesson => !lesson.supplemental && !lessonDone(lesson.id));
  const targetUnit = target ? visible.find(({lessons}) => lessons.some(l => l.id === target)) : undefined;
  const [chosenUnit, chooseUnit] = useState<number | null>();
  const [lastToggle, setLastToggle] = useState<number>();
  const openIndex = chosenUnit === undefined ? (targetUnit ?? currentUnit)?.index : chosenUnit;
  const [allUnits, setAllUnits] = useState(visit?.allUnits ?? false);
  const activePosition = Math.max(0, visible.findIndex(entry => entry.index === (openIndex ?? lastToggle ?? currentUnit?.index)));
  const mountedUnits = allUnits || visible.length <= 3 ? visible : visible.slice(Math.max(0,activePosition-1),activePosition+2);
  const [fullUnit, showFullUnit] = useState<number | undefined>(() => (
    visit?.full ? targetUnit?.index : undefined
  ));
  const openLessons = visible.find(entry => entry.index === openIndex)?.lessons ?? [];
  const anchorIndex = openLessons.findIndex(l => l.id === (targetUnit?.index === openIndex ? target : nextLesson?.id));
  const firstIndex = Math.floor(Math.max(0,anchorIndex) / FIRST_LESSONS) * FIRST_LESSONS;
  const mounted = fullUnit === openIndex ? openLessons : openLessons.slice(firstIndex,firstIndex + FIRST_LESSONS);
  useLayoutEffect(() => {
    if (!target) return;
    const link = document.getElementById('map-lesson-' + target);
    if (!link) return;
    link.focus({preventScroll:true});
    if (visit?.scroll !== undefined) window.scrollTo(0,visit.scroll);
    else link.scrollIntoView?.({block:'center'});
  }, [course.id, target, visit]);
  useLayoutEffect(() => {
    if (!target && currentUnit && currentUnit.index !== visible[0]?.index)
      document.getElementById('unit-toggle-' + currentUnit.index)?.scrollIntoView?.({block:'start'});
    // Only on entry. Filtering and manually opening a unit keep the control in focus.
  }, []);

  return (
    <div className="page course-map" style={{ '--accent': course.accent } as React.CSSProperties}>
      <div style={{ marginBottom: '18px' }}>
        <a className="mini-btn" href="#/">← 返回首页</a>
      </div>
      <h1 className="page-title">{course.name}</h1>
      <div style={{ display: 'flex', gap: '12px', margin: '20px 0 8px', flexWrap: 'wrap' }}>
        <a className="btn btn-primary" href={'#/review/' + course.id}>复习本课程</a>
        <a className="btn btn-ghost" href="#/stories">故事</a>
        <span className="score-chip" style={{ alignSelf: 'center' }}>{'进度 ' + p.done + '/' + p.total}</span>
      </div>

      <div className="course-level-filter">
        <label htmlFor="course-level">难度</label>
        <select id="course-level" value={difficulty} onChange={(event) => {
          const value = event.currentTarget.value;
          const chosen = isLevel(value) ? value : 'all';
          setDifficulty(chosen);
          chooseUnit(undefined);
          setLastToggle(undefined);
          showFullUnit(undefined);
          setAllUnits(false);
          try {
            window.sessionStorage.setItem(storageKey, chosen);
          } catch {
            // 存储不可用时，当前页面仍可正常筛选。
          }
        }}>
          <option value="all">全部</option>
          {LEVELS.map(level => <option key={level} value={level}>{level}</option>)}
        </select>
        <span role="status">{matches ? '显示 ' + matches + ' 课' : '这个难度暂无课程'}</span>
      </div>

      {visible.length > 3 && <button type="button" className="mini-btn map-show-units" aria-expanded={allUnits}
        onClick={() => setAllUnits(value => !value)}>{allUnits ? '收起其他单元' : '查看全部 ' + visible.length + ' 个单元'}</button>}
      {mountedUnits.map(({ unit, index, lessons }) => (
        <section className="unit" data-open={index === openIndex} key={unit.id || unit.title}>
          <div className="unit-head">
            <div className="num">{String(index + 1)}</div>
            <h2><button type="button" id={'unit-toggle-' + index} aria-expanded={index === openIndex}
              aria-controls={'map-unit-' + index} onClick={() => { setLastToggle(index); chooseUnit(index === openIndex ? null : index); }}>
              {unit.title}
            </button></h2>
            <span className="count">{unit.kind === 'book'
              ? `${lessons.length} 节`
              : `${(difficulty === 'all' ? lessons.filter(lesson => !lesson.supplemental).length : lessons.length)} 课`}</span>
          </div>
          <div id={'map-unit-' + index} hidden={index !== openIndex}>
          {index === openIndex && lessons.length > FIRST_LESSONS && (
            <button type="button" className="mini-btn unit-show-all" aria-expanded={fullUnit === index}
              onClick={() => showFullUnit(fullUnit === index ? undefined : index)}>
              {fullUnit === index ? '收起课程' : '显示本单元全部 ' + lessons.length + (unit.kind === 'book' ? ' 节' : ' 课')}
            </button>
          )}
          {index === openIndex && mounted.map((lesson) => {
            const done = lessonDone(lesson.id);
            const score = lessonScore(lesson.id);
            const prefix = unit.kind === 'book' ? '书目章节 · ' : (lesson.supplemental ? '补充练习 · ' : '');
            return (
              // 用锚点而非按钮：支持键盘 Tab/Enter、中键新标签页打开等原生导航行为
              <a
                className={'lesson-row' + (done ? ' done' : '')}
                href={'#/lesson/' + course.id + '/' + lesson.id}
                key={lesson.id}
                id={'map-lesson-' + lesson.id}
                aria-current={nextLesson?.id === lesson.id ? 'step' : undefined}
                onClick={event => {
                  if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey)
                    rememberMapDeparture({ course: course.id, lesson: lesson.id, scroll: window.scrollY, full: fullUnit === index, allUnits });
                }}
              >
                <div className="state">{done ? '✓' : '›'}</div>
                {lesson.screens?.[0] && (
                  <span className="lesson-thumb" aria-hidden="true"><ScenePicture {...lesson.screens[0]}>{lesson.screens[0].scene}</ScenePicture></span>
                )}
                <div className="info">
                  <b>{lesson.title}</b>
                  <small>{prefix}{done ? '已完成 · 得分 ' + score : (lesson.screenCount ?? lesson.screens?.length ?? 0) + ' 个活动'}</small>
                </div>
                {score !== null ? <span className="score-chip">{score + ' 分'}</span> : <span className="go">→</span>}
              </a>
            );
          })}
          </div>
        </section>
      ))}
    </div>
  );
}

export function CourseMapView({ courseId, lessonId, mapVisit }: RouteParams) {
  const [result, setResult] = useState<{ id?: string; course: Course | null; levels: CourseLessonLevels }>();
  const target = mapVisit?.lesson ?? lessonId;
  const cached = getState().courses.find(course => course.id === courseId);
  const loaded = cached?.levels ? { id: courseId, course: cached, levels: cached.levels } : result;

  useEffect(() => {
    if (cached?.levels) return;
    let alive = true;
    Promise.all([fetchCourse(courseId || ''), fetchCourseLevels(courseId || '')])
      .then(([course, levels]) => { if (alive) setResult({ id: courseId, course, levels }); });
    return () => { alive = false; };
  }, [courseId,cached]);

  if (!loaded || loaded.id !== courseId) {
    return (
      <div className="page">
        <LoadingBox text="正在加载课程…" />
      </div>
    );
  }
  if (!loaded.course) {
    return (
      <div className="page">
        <div className="empty">
          <div className="big">🔍</div>
          <b>课程不存在</b>
        </div>
      </div>
    );
  }

  return <CourseMap key={loaded.course.id + ':' + (target ?? '')} course={loaded.course} levels={loaded.levels} target={target} visit={mapVisit} />;
}

export default CourseMapView;
