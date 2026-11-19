// 首页仪表盘： streak、每日目标、继续学习、课程卡片。
import { getState, courseProgress, stats, lessonDone, lessonScore } from '../store.js';
import { el, goalRing, speakerButton, clear, toast } from '../components.js';

function nextUnfinishedLesson(course) {
  for (const unit of course.units || []) {
    for (const lesson of unit.lessons || []) {
      if (!lessonDone(lesson.id)) return { unit, lesson };
    }
  }
  return null;
}

function courseCard(course) {
  const p = courseProgress(course.id);
  const next = nextUnfinishedLesson(course);
  const href = next ? `#/lesson/${course.id}/${next.lesson.id}` : `#/course/${course.id}`;
  const cta = next ? '继续学习' : '查看课程';
  return el('a', {
    class: 'course-card', href, style: `--accent:${course.accent}`,
  },
    el('div', { class: 'flag' }, course.flag),
    el('h3', {}, course.name),
    el('div', { class: 'native' }, course.nativeName),
    el('p', {}, course.tagline),
    el('div', { class: 'meter' }, el('i', { style: `width:${p.pct}%` })),
    el('div', { class: 'meter-text' },
      el('span', {}, `${p.done}/${p.total} 课`),
      el('span', {}, cta),
    ),
  );
}

export function renderDashboard() {
  const state = getState();
  const s = stats();
  const due = state._dueCount || 0;
  const goalDone = Math.min(s.todayCount || 0, s.dailyGoal || 1);

  // 找最近学过但未完成的课程作为“继续”
  const courses = state.courses;
  let resume = null;
  for (const c of courses) {
    const n = nextUnfinishedLesson(c);
    if (n) { resume = { course: c, ...n }; break; }
  }

  const page = el('div', { class: 'page' });

  // Hero
  const hero = el('section', { class: 'hero' });
  const left = el('div', { class: 'hero-left' },
    el('div', { class: 'eyebrow' }, 'DYNAMIC IMMERSION · 沉浸式学习'),
    el('h1', {}, '像婴儿学说话一样，', el('br'), '用', el('span', {}, '图像和声音'), '学会一门新语言'),
    el('p', {}, '没有翻译，没有背诵。看着图，听着音，开口说——这就是沉浸语复刻 Rosetta Stone 的核心教学法。'),
    el('div', { class: 'hero-cta' },
      resume
        ? el('a', { class: 'btn btn-primary', href: `#/lesson/${resume.course.id}/${resume.lesson.id}` }, '▶ 继续学习：' + resume.lesson.title)
        : el('a', { class: 'btn btn-primary', href: courses[0] ? `#/course/${courses[0].id}` : '#/' }, '▶ 开始第一课'),
      el('a', { class: 'btn btn-ghost', href: '#/review' }, `◷ 复习${due ? `（${due}）` : ''}`),
    ),
  );
  const right = el('div', { class: 'goal-card' },
    goalRing(goalDone, s.dailyGoal || 1),
    el('div', { class: 'goal-text' }, s.todayCount >= s.dailyGoal ? '今日目标已达成 🎉' : '今日目标'),
  );
  hero.append(left, right);
  page.append(hero);

  // 学习数据
  const statRow = el('div', { class: 'summary stats-row', style: 'justify-content:flex-start;gap:34px;margin-bottom:8px' },
    el('div', { class: 'stat' }, el('b', {}, String(s.streak || 0)), el('small', {}, '连续天数 🔥')),
    el('div', { class: 'stat' }, el('b', {}, String(s.xp || 0)), el('small', {}, '经验值 ✦')),
    el('div', { class: 'stat' }, el('b', {}, String(due)), el('small', {}, '待复习 ◷')),
  );
  page.append(statRow);

  // 课程
  const head = el('div', { class: 'section-head' },
    el('h2', {}, '选择语言'),
    el('span', { style: 'color:var(--muted);font-size:13px' }, '发音由 StepFun 阶跃星辰语音模型驱动'),
  );
  page.append(head);
  const grid = el('div', { class: 'course-grid' });
  for (const c of courses) grid.append(courseCard(c));
  page.append(grid);

  // 快速入口
  const head2 = el('div', { class: 'section-head' }, el('h2', {}, '快速进入'));
  page.append(head2);
  const quick = el('div', { class: 'course-grid' });
  quick.append(
    el('a', { class: 'course-card', href: '#/review', style: '--accent:#fbbf24' },
      el('div', { class: 'flag' }, '◷'),
      el('h3', {}, '间隔复习'),
      el('div', { class: 'native' }, 'SPACED REPETITION'),
      el('p', {}, '按照遗忘曲线安排的口语复习，今天有 ' + due + ' 个词条到期。'),
      el('div', { class: 'meter' }, el('i', { style: `width:${due ? '100' : '0'}%` })),
    ),
    el('a', { class: 'course-card', href: '#/phrasebook', style: '--accent:#f472b6' },
      el('div', { class: 'flag' }, '❐'),
      el('h3', {}, '生词簿'),
      el('div', { class: 'native' }, 'PHRASEBOOK'),
      el('p', {}, '课程中收藏的词组，随时点读复习。'),
    ),
    el('a', { class: 'course-card', href: '#/stories', style: '--accent:#4ade80' },
      el('div', { class: 'flag' }, '☰'),
      el('h3', {}, '沉浸故事'),
      el('div', { class: 'native' }, 'STORIES'),
      el('p', {}, '用学过的词编成的小故事，逐句点读。'),
    ),
    el('a', { class: 'course-card', href: '#/roleplay', style: '--accent:#60a5fa' },
      el('div', { class: 'flag' }, '💬'),
      el('h3', {}, '情景对话'),
      el('div', { class: 'native' }, 'ROLE PLAY'),
      el('p', {}, '听母语者说一句，选出应答并开口跟读——把学过的句子真正用起来。'),
    ),
    el('a', { class: 'course-card', href: '#/vocab', style: '--accent:#a78bfa' },
      el('div', { class: 'flag' }, '🗂'),
      el('h3', {}, '词汇库'),
      el('div', { class: 'native' }, 'VOCAB BANK'),
      el('p', {}, '按知识域浏览 A1 高频词闪卡，先猜后验，可一键加入复习队列。'),
    ),
    el('a', { class: 'course-card', href: '#/library', style: '--accent:#f472b6' },
      el('div', { class: 'flag' }, '▶'),
      el('h3', {}, '真实语料库'),
      el('div', { class: 'native' }, 'AUTHENTIC · YOUTUBE'),
      el('p', {}, 'TranscriptAPI 提供的母语者视频与官方字幕：理解度缺口分析 + 四步预习微课 + 二刷原视频验收。'),
    ),
  );
  page.append(quick);

  return page;
}
