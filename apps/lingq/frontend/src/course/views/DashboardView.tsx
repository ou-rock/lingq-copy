// 首页仪表盘：从 public/js/views/dashboard.js 移植。
// streak、每日目标、继续学习、课程卡片。同步视图（读 store，无副作用）。
import { courseProgress, lessonDone } from '../store/store';
import { useCourseState } from '../store/hooks';
import { GoalRing } from '../components/GoalRing';
import type { Course } from '../types';

function nextUnfinishedLesson(course: Course) {
  for (const unit of course.units || []) {
    if (unit.kind === 'book') continue;
    for (const lesson of unit.lessons || []) {
      if (!lesson.supplemental && !lessonDone(lesson.id)) return { unit, lesson };
    }
  }
  return null;
}

const SHORTCUTS = [
  { href: '#/review', title: '复习', sub: '待复习' },
  { href: '#/phrasebook', title: '生词簿', sub: '重点词卡' },
  { href: '#/stories', title: '故事', sub: '分级阅读' },
  { href: '#/roleplay', title: '情景对话', sub: '口语练习' },
  { href: '#/vocab', title: '词汇库', sub: '词典检索' },
  { href: '#/library', title: '视频语料', sub: '真实语境' },
];

function CourseCard({ course, hasProgress }: { course: Course; hasProgress: boolean }) {
  const progress = hasProgress ? courseProgress(course.id) : null;
  const next = hasProgress ? nextUnfinishedLesson(course) : null;
  return (
    <article className="course-card language-card">
      <div className="language-cover"><span lang={course.speechLang}>{course.nativeName || course.name}</span></div>
      <div className="language-details">
        <h3>{course.name}</h3>
        {progress && <div className="meter" aria-hidden="true"><i style={{ width: `${progress.pct}%` }} /></div>}
        <div className="meter-text">{progress ? `完成 ${progress.done} / ${progress.total} 课` : '课程进度暂不可用'}</div>
        <div className="language-actions">
          <a className="btn btn-ghost" href={`#/course/${course.id}`}>课程地图</a>
          {next && <a className="btn btn-primary" href={`#/lesson/${course.id}/${next.lesson.id}`}>{progress?.done ? '继续学习' : '开始学习'}</a>}
        </div>
      </div>
    </article>
  );
}

export function DashboardView() {
  const { courses, progress, dueCount: due } = useCourseState();
  const stats = progress?.stats;
  const goal = stats?.dailyGoal || 1;
  const goalDone = Math.min(stats?.todayCount || 0, goal);
  const resumeCourse = progress && courses.find(c => nextUnfinishedLesson(c));
  const resume = resumeCourse && nextUnfinishedLesson(resumeCourse);
  const prompt = resume?.lesson.screens?.find(screen => screen.type === 'intro' && screen.text)?.text;

  return (
    <div className="page dashboard">
      <h1 className="page-title">互动课程</h1>
      <section className="hero" aria-label="继续学习">
        <div className="hero-left">
          <div className="hero-sub">{resumeCourse && resume ? `${resumeCourse.name} / ${resume.unit.title}` : '课程复习'}</div>
          {prompt && <div className="hero-word" lang={resumeCourse?.speechLang}>{prompt}</div>}
          <h2>{resume?.lesson.title || (progress ? '复习已学课程' : '浏览课程')}</h2>
          <div className="hero-cta">
            {resumeCourse && resume && <a className="btn btn-primary" href={`#/lesson/${resumeCourse.id}/${resume.lesson.id}`}>进入练习</a>}
            <a className="btn btn-ghost" href="#/review">{due ? `复习（${due}）` : '去复习'}</a>
          </div>
        </div>
        <div className="goal-card">
          {stats && <GoalRing done={goalDone} goal={goal} />}
          <div className="goal-text">{!stats ? '进度暂不可用' : goalDone >= goal ? '今日目标已达成' : '今日目标'}</div>
        </div>
      </section>
      <div className="dashboard-stats">
        <span>连续学习 <b>{stats?.streak ?? '—'}</b> 天</span><span>经验值 <b>{stats?.xp ?? '—'}</b></span>
        <span title={due === null ? '暂时无法获取到期队列' : undefined}>待复习 <b>{due ?? '—'}</b></span>
      </div>
      <div className="section-head"><h2>选择语言</h2></div>
      <div className="course-grid">{courses.map(course => <CourseCard key={course.id} course={course} hasProgress={!!progress} />)}</div>
      <div className="section-head"><h2>学习工具</h2></div>
      <div className="shortcut-list">
        {SHORTCUTS.map(item => <a key={item.href} href={item.href}><div><b>{item.title}</b><span>{item.href === '#/review' && due ? `${due} ${item.sub}` : item.sub}</span></div><i aria-hidden="true">›</i></a>)}
      </div>
    </div>
  );
}

export default DashboardView;
