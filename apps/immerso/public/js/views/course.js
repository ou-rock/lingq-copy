// 课程地图：单元 → 课程列表与进度。
import { getState, lessonDone, lessonScore, courseProgress } from '../store.js';
import { fetchCourse } from '../api.js';
import { el, clear, toast } from '../components.js';

export async function renderCourseMap(courseId) {
  const course = await fetchCourse(courseId);
  if (!course) {
    const page = el('div', { class: 'page' },
      el('div', { class: 'empty' }, el('div', { class: 'big' }, '🔍'), el('b', {}, '课程不存在')),
    );
    return page;
  }

  const p = courseProgress(course.id);
  const page = el('div', { class: 'page', style: `--accent:${course.accent}` },
    el('div', { style: 'margin-bottom:18px' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
    ),
    el('div', { class: 'eyebrow' }, `${course.flag} ${course.nativeName} · 面向中文使用者`),
    el('h1', { class: 'page-title' }, course.name),
    el('p', { class: 'page-sub' }, course.tagline),
    el('div', { style: 'display:flex;gap:12px;margin:20px 0 8px;flex-wrap:wrap' },
      el('a', { class: 'btn btn-primary', href: '#/review/' + course.id }, '◷ 复习本课程'),
      el('a', { class: 'btn btn-ghost', href: '#/stories' }, '☰ 沉浸故事'),
      el('span', { class: 'score-chip', style: 'align-self:center' }, `进度 ${p.done}/${p.total}`),
    ),
  );

  let unitIndex = 0;
  for (const unit of course.units || []) {
    unitIndex += 1;
    const unitBox = el('section', { class: 'unit' },
      el('div', { class: 'unit-head' },
        el('div', { class: 'num' }, String(unitIndex)),
        el('h2', {}, unit.title),
        el('span', { class: 'count' }, `${unit.lessons?.length || 0} 课`),
      ),
    );
    for (const lesson of unit.lessons || []) {
      const done = lessonDone(lesson.id);
      const score = lessonScore(lesson.id);
      // 用锚点而非按钮：支持键盘 Tab/Enter、中键新标签页打开等原生导航行为
      const row = el('a', {
        class: `lesson-row${done ? ' done' : ''}`,
        href: `#/lesson/${course.id}/${lesson.id}`,
      },
        el('div', { class: 'state' }, done ? '✓' : '›'),
        el('div', { class: 'info' },
          el('b', {}, lesson.title),
          el('small', {}, done ? `已完成 · 得分 ${score}` : `${lesson.screens?.length || 0} 个活动`),
        ),
        score !== null ? el('span', { class: 'score-chip' }, `${score} 分`) : el('span', { class: 'go' }, '→'),
      );
      unitBox.append(row);
    }
    page.append(unitBox);
  }

  return page;
}
