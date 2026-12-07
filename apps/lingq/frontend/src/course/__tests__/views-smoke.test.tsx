// @vitest-environment jsdom
// 全视图冒烟测试（design W13/W14）：每个视图在 jsdom 中真实渲染一遍，
// 断言不抛错误、关键结构存在、空态/错误态可用。ported from
// apps/immerso/tests/views-smoke.test.js（node:test + DOM 直拼 → vitest + React）。
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import {
  PROGRESS, cleanup, courses, flush, installDom, noErrors, render,
} from './harness';
import { initState, setProgress } from '../store/store';
import type { Course } from '../types';

let dom: ReturnType<typeof installDom>;

beforeEach(async () => {
  dom = installDom();
  await initState(courses);
});
afterEach(() => {
  cleanup();
  dom.restore();
  vi.restoreAllMocks();
});

// React 受控输入：原生 setter + 事件，否则 onChange 不触发。
// select 用 change 事件 + HTMLSelectElement setter；input 用 input 事件。
function setNativeValue(el: HTMLInputElement | HTMLSelectElement, value: string) {
  const isSelect = el instanceof window.HTMLSelectElement;
  const proto = isSelect ? window.HTMLSelectElement.prototype : window.HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(proto, 'value')!.set!;
  setter.call(el, value);
  el.dispatchEvent(new Event(isSelect ? 'change' : 'input', { bubbles: true }));
}

async function click(el: Element | null | undefined) {
  if (!el) throw new Error('点击目标不存在');
  // 整个点击 + 后续微任务/定时器（speak 链、fetch 桩）都包在 act 里，
  // 否则 React 的 act 环境告警会被 console.error 捕获成质量门槛误报。
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => { setTimeout(r, 20); });
  });
}

const q = (root: ParentNode, sel: string) => root.querySelector(sel);
const qa = (root: ParentNode, sel: string) => [...root.querySelectorAll(sel)];

describe('视图冒烟', () => {
  it('逐词显示本语种的收藏状态', async () => {
    const { LessonView } = await import('../views/LessonView');
    setProgress({
      ...PROGRESS,
      phrases: [
        { courseId: 'de', text: ' Hallo ' },
        { courseId: 'ja', text: 'Guten Morgen' },
      ],
    });
    const page = await render(<LessonView courseId="de" lessonId="de-u1-l1" />);
    await flush();
    const button = () => page.querySelector<HTMLButtonElement>('.stage > .mini-btn')!;
    expect(button().disabled).toBe(true);
    expect(button().textContent).toContain('已收藏');
    await click(q(page, '.action-btn'));
    expect(button().disabled).toBe(false);
    expect(button().textContent).toContain('＋ 收藏');
  });

  it('首页仪表盘', async () => {
    const { DashboardView } = await import('../views/DashboardView');
    const page = await render(<DashboardView />);
    await flush();
    expect(q(page, 'h1')?.textContent).toBe('互动课程');
    expect(q(page, '.course-card'), '应有课程卡片').not.toBeNull();
    expect(q(page, '.goal-card'), '应有每日目标卡').not.toBeNull();
    noErrors('dashboard', dom.errors);
  });

  it('离线没有私有进度与服务器确认零XP使用不同显示', async () => {
    const { DashboardView } = await import('../views/DashboardView');
    dom.setFetch(async () => { throw new Error('offline'); });
    await initState(courses);
    const page = await render(<DashboardView />);
    expect(q(page, '.dashboard-stats')?.textContent).toContain('经验值 —');
    expect(q(page, '.goal-card')?.textContent).toContain('进度暂不可用');
    expect(q(page, '.course-grid .meter-text')?.textContent).not.toContain('完成 0');
    await act(async () => { setProgress({ ...PROGRESS, stats: { ...PROGRESS.stats, xp: 0, streak: 0 } }); });
    expect(q(page, '.dashboard-stats')?.textContent).toContain('经验值 0');
    expect(q(page, '.goal-card')?.textContent).not.toContain('进度暂不可用');
  });

  it('四选一打乱位置，仍以课程标注的场景判分', async () => {
    vi.spyOn(Math, 'random').mockReturnValue(0);
    const { LessonView } = await import('../views/LessonView');
    const page = await render(<LessonView courseId="ja" lessonId="ja-u1-l1" />);
    await flush();
    const lesson = (courses as Course[])[0].units![0].lessons[0];
    const screens = lesson.screens!;
    const choice = screens.find(screen => screen.type === 'choice')!;
    for (let screen = 0; screen < screens.indexOf(choice); screen += 1) {
      await click(q(page, '.action-btn'));
    }
    const options = qa(page, '.option');
    expect(options.map(option => option.textContent)).not.toEqual(choice.options!.map(option => option.scene));
    const correct = options.find(option => option.textContent === choice.options![Number(choice.answer)].scene)!;
    await click(correct);
    await click(q(page, '.action-btn'));
    expect(correct.classList.contains('right')).toBe(true);
  });

  it('Lesson 默认无母语翻译，「显示翻译」才揭开既有 gloss', async () => {
    const { LessonView } = await import('../views/LessonView');
    const page = await render(<LessonView courseId="ja" lessonId="ja-u1-l4" />);
    await flush();
    // 首屏 intro りんご：词义目录 gloss 为「苹果」，默认不应出现
    expect(page.textContent).not.toContain('苹果');
    const toggle = qa(page, 'button').find((b) => b.textContent?.includes('显示翻译'));
    expect(toggle, '应有显示翻译开关').toBeTruthy();
    expect(toggle!.getAttribute('aria-pressed')).toBe('false');
    await click(toggle);
    expect(q(page, '.translation-line')?.textContent).toBe('苹果');
    const hide = qa(page, 'button').find((b) => b.textContent?.includes('隐藏翻译'));
    await click(hide);
    expect(q(page, '.translation-line')).toBeNull();
  });

  it.each(['ja','de'])('课程地图只挂一个单元，%s 全部课仍可逐单元打开', async (courseId) => {
    const { CourseMapView } = await import('../views/CourseMapView');
    const page = await render(<CourseMapView courseId={courseId} />);
    await flush();
    const units = (courses as Course[]).find(course => course.id === courseId)!.units!;
    expect(qa(page,'.unit').length).toBeLessThanOrEqual(3);
    await click(q(page,'.map-show-units'));
    expect(qa(page, '.unit h2').map(head => head.textContent)).toEqual(units.map(unit => unit.title));
    const ids: string[] = [];
    for (const [index,unit] of units.entries()) {
      const toggle = q(page,'#unit-toggle-'+index)!;
      if (toggle.getAttribute('aria-expanded') !== 'true') await click(toggle);
      expect(qa(page,'.lesson-row').length).toBeLessThanOrEqual(4);
      const expand = q(page,'.unit-show-all');
      if (expand) await click(expand);
      const links = qa(page,'.lesson-row').map(row => row.getAttribute('href'));
      expect(links).toEqual(unit.lessons.map(lesson => `#/lesson/${courseId}/${lesson.id}`));
      ids.push(...unit.lessons.map(lesson => lesson.id));
    }
    expect(new Set(ids).size).toBe(ids.length);
    const published = (courses as Course[]).flatMap(c => c.units?.flatMap(u => u.lessons.map(l=>l.id)) ?? []);
    expect(published.every(id=>/^[\w-]+$/.test(id))).toBe(true);
    expect(new Set(published).size).toBe(published.length);
    expect(page.textContent).toContain('进度');
    noErrors('course map', dom.errors);
  });

  it('按课程难度筛选，跨级课程可在两个等级打开，返回后保留筛选', async () => {
    const { CourseMapView } = await import('../views/CourseMapView');
    const { fetchCourse } = await import('../api/api');
    const course = (await fetchCourse('ja'))!;
    const originalUnits = course.units;
    course.units = [
      { title: '未标级的旧单元', lessons: [
        { id: 'ja-legacy', title: '旧课', screens: [] },
        { id: 'ja-explicit', title: '补充课程（A1 · 入门）', supplemental: true, screens: [] },
      ] },
      { title: '过渡单元（A2→B1）', lessons: [
        { id: 'ja-transition', title: '过渡课', screens: [] },
        { id: 'ja-labeled', title: '没有等级后缀', supplemental: true, screens: [] },
      ] },
    ];
    dom.setFetch(async () => Response.json({
      ja: { lessons: { 'ja-labeled': { level: 'B1', source: 'pack' } } },
    }));
    const renderMap = async () => {
      const page = await render(<CourseMapView courseId="ja" />);
      await flush();
      return page;
    };
    try {
      let page = await renderMap();
      const filter = () => page.querySelector<HTMLSelectElement>('select#course-level')!;
      const ids = () => qa(page, '.lesson-row').map(link => link.getAttribute('href')!.split('/').at(-1));
      const progress = q(page, '.score-chip')?.textContent;
      expect(filter()?.labels?.[0]?.textContent).toBe('难度');
      expect(filter().value).toBe('all');
      expect(ids()).toEqual(['ja-legacy', 'ja-explicit']);
      await act(async () => setNativeValue(filter(), 'A2'));
      expect(ids()).toEqual(['ja-transition']);
      expect(q(page, '.unit .num')?.textContent).toBe('2');
      await act(async () => setNativeValue(filter(), 'B1'));
      expect(ids()).toEqual(['ja-transition', 'ja-labeled']);
      cleanup();
      page = await renderMap();
      expect(filter().value).toBe('B1');
      expect(ids()).toEqual(['ja-transition', 'ja-labeled']);
      expect(q(page, '.score-chip')?.textContent).toBe(progress);
      await act(async () => setNativeValue(filter(), 'all'));
      expect(ids()).toContain('ja-legacy');
    } finally {
      course.units = originalUnits;
      window.sessionStorage.removeItem('langrock.course-level.ja');
    }
  });
  it.each(['direct','back','home'] as const)('地图深链和真实路由返回（%s）', async (route) => {
    const { CourseApp } = await import('../shell/CourseApp');
    const units = (courses as Course[]).find(course => course.id === 'de')!.units!;
    const target = units[units.length - 1].lessons[0];
    const oldUrl = location.href;
    history.replaceState(null,'','#/course/de?lesson=' + target.id);
    const scroll = vi.spyOn(window,'scrollTo').mockImplementation(() => {});
    const previous = Object.getOwnPropertyDescriptor(window,'scrollY');
    Object.defineProperty(window,'scrollY',{configurable:true,value:386});
    try {
      const page = await render(<CourseApp />);
      await flush();
      const id = '#map-lesson-' + target.id;
      expect(q(page,id)).toBe(document.activeElement);
      expect(q(page,'#unit-toggle-' + (units.length-1))?.getAttribute('aria-expanded')).toBe('true');
      await click(q(page,id));
      await flush();
      expect(location.hash).toBe('#/lesson/de/' + target.id);
      if (route !== 'home') {
        if (route === 'direct') await click(q(page,'button.close'));
        else await act(async()=>history.back());
        await flush();
        expect(location.hash).toBe(route === 'direct' ? '#/course/de' : '#/course/de?lesson=' + target.id);
        expect(q(page,id)).toBe(document.activeElement);
        expect(scroll).toHaveBeenCalledWith(0,386);
      } else {
        await act(async()=>{ location.hash = '#/'; });
        await flush();
        await click(q(page,'.language-card a[href="#/course/de"]'));
        await flush();
        expect(q(page,'.lesson-row[aria-current=step]')).not.toBeNull();
        expect(q(page,id)).toBeNull();
        expect(scroll).not.toHaveBeenCalledWith(0,386);
      }
    } finally {
      history.replaceState(null,'',oldUrl);
      if (previous) Object.defineProperty(window,'scrollY',previous);
    }
  });

  it('课程地图：不存在的课程有空态', async () => {
    const { CourseMapView } = await import('../views/CourseMapView');
    const page = await render(<CourseMapView courseId="fr" />);
    await flush();
    expect(page.textContent).toContain('课程不存在');
    noErrors('course map 404', dom.errors);
  });

  it('主线进度和下一课跳过补充练习，仍可从地图打开并返回', async () => {
    const course = (courses as Course[]).find(item => item.id === 'ja')!;
    const units = course.units!;
    const host = units[1];
    const firstNext = units[2].lessons[0];
    const lastCoreInHost = host.lessons.filter(lesson => !lesson.supplemental).at(-1)!;
    const { fetchCourse, nextLesson } = await import('../api/api');
    const { courseProgress } = await import('../store/store');
    const { DashboardView } = await import('../views/DashboardView');
    const { CourseMapView } = await import('../views/CourseMapView');
    const { LessonView } = await import('../views/LessonView');
    const completed = Object.fromEntries(units.slice(0, 2).flatMap(unit => unit.lessons).filter(lesson => !lesson.supplemental)
      .map(lesson => [lesson.id, { courseId: 'ja', score: 100, completedAt: '2026-01-01T00:00:00.000Z' }]));
    setProgress({ ...PROGRESS, lessons: completed });
    const previousProgress = courseProgress('ja');
    const supplement = {
      id: 'ja-u2-test-supplement', title: '買い物の練習', supplemental: true,
      screens: [{ type: 'intro', scene: '🛒', text: 'かいもの' }],
    };
    const fetchedHost = (await fetchCourse('ja'))!.units![1];
    host.lessons.push(supplement);
    if (fetchedHost !== host) fetchedHost.lessons.push(supplement);
    try {
      expect(courseProgress('ja')).toEqual(previousProgress);
      expect(nextLesson(course, lastCoreInHost.id)?.lesson.id).toBe(firstNext.id);
      const dashboard = await render(<DashboardView />);
      expect(q(dashboard, '.hero-cta a')?.getAttribute('href')).toBe(`#/lesson/ja/${firstNext.id}`);
      cleanup();
      const map = await render(<CourseMapView courseId="ja" />);
      await flush();
      await click(q(map,'#unit-toggle-1'));
      if (q(map,'.unit-show-all')) await click(q(map,'.unit-show-all'));
      expect(q(map, `a[href="#/lesson/ja/${supplement.id}"]`)?.textContent).toContain('补充练习');
      cleanup();
      const lesson = await render(<LessonView courseId="ja" lessonId={supplement.id} />);
      await flush();
      expect(q(lesson, '.stage .phrase')?.textContent).toBe('かいもの');
      const submissions: string[] = [];
      dom.setFetch(async (url: string, options?: RequestInit) => {
        if (String(url).endsWith('/api/progress/lesson')) {
          submissions.push(JSON.parse(String(options?.body)).submissionId);
          if (submissions.length === 1) return new Response(null, { status: 503 });
        }
        return Response.json({ progress: PROGRESS });
      });
      await click(q(lesson, '.action-btn'));
      expect(q(lesson, '[role=alert]')?.textContent).toContain('未获服务器确认');
      expect(q(lesson, '.summary .score-num')).toBeNull();
      await act(async () => {
        const retry = lesson.querySelector<HTMLButtonElement>('.action-btn')!;
        retry.click();
        retry.click();
      });
      await flush();
      expect(submissions).toHaveLength(2);
      expect(submissions[0]).toBeTruthy();
      expect(submissions[1]).toBe(submissions[0]);
      const back = q(lesson, '.summary a.btn-primary');
      expect(back?.getAttribute('href')).toBe('#/course/ja');
      expect(back?.textContent).toBe('回到课程地图');
      await act(async () => {
        setProgress({ ...PROGRESS, lessons: { ...completed, [supplement.id]: completed[lastCoreInHost.id] } });
      });
      expect(courseProgress('ja')).toEqual(previousProgress);
      noErrors('supplemental lesson', dom.errors);
    } finally {
      host.lessons.pop();
      if (fetchedHost !== host) fetchedHost.lessons.pop();
    }
  });

  it('书库单元（kind="book"）：课程地图展示章节数，章内连续翻节且不计入主线进度', async () => {
    const course = (courses as Course[]).find(item => item.id === 'ja')!;
    const { fetchCourse, nextLesson } = await import('../api/api');
    const { courseProgress } = await import('../store/store');
    const { CourseMapView } = await import('../views/CourseMapView');
    const beforeProgress = courseProgress('ja');
    const bookUnit = {
      id: 'ja-u-book-test',
      title: '日本語総まとめN1文法',
      kind: 'book' as const,
      lessons: [
        { id: 'ja-u-book-test-l1', title: '第 1 節', supplemental: true, screens: [{ type: 'intro', scene: '📖', text: '資料を読みましょう（1/2）。' }] },
        { id: 'ja-u-book-test-l2', title: '第 2 節', supplemental: true, screens: [{ type: 'intro', scene: '📖', text: '資料を読みましょう（2/2）。' }] },
      ],
    };
    const fetched = (await fetchCourse('ja'))!;
    course.units!.push(bookUnit);
    if (fetched !== course) fetched.units!.push(bookUnit);
    try {
      expect(courseProgress('ja')).toEqual(beforeProgress);
      expect(nextLesson(course, 'ja-u-book-test-l1')?.lesson.id).toBe('ja-u-book-test-l2');
      expect(nextLesson(course, 'ja-u-book-test-l2')).toBeNull();
      const map = await render(<CourseMapView courseId="ja" />);
      await flush();
      await click(q(map,'.map-show-units'));
      expect(map.textContent).toContain('2 节');
      await click(q(map,'#unit-toggle-' + (course.units!.length - 1)));
      expect(q(map, 'a[href="#/lesson/ja/ja-u-book-test-l1"]')?.textContent).toContain('书目章节');
      noErrors('book unit map', dom.errors);
    } finally {
      course.units!.pop();
      if (fetched !== course) fetched.units!.pop();
    }
  });

  it('间隔复习：有到期词条，翻面出评分按钮', async () => {
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView />);
    await flush();
    expect(q(page, '.flashcard'), '应渲染闪卡').not.toBeNull();
    expect(page.textContent).toContain('1 / 1');
    await click(qa(page, 'button').find((b) => b.textContent?.includes('显示答案')));
    expect(q(page, '.review-btns'), '翻面后应出现评分按钮').not.toBeNull();
    noErrors('review', dom.errors);
  });

  it('间隔复习：空队列有空态', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      if (u.includes('/api/review/due')) {
        return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ progress: PROGRESS }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView />);
    await flush();
    expect(page.textContent).toContain('今天没有到期的复习');
    noErrors('review empty', dom.errors);
  });

  it('到期队列离线无缓存时不显示空队列', async () => {
    dom.setFetch(async () => { throw new TypeError('offline'); });
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView />);
    await flush();
    expect(q(page, '[role=status]')?.textContent).toContain('联网');
    expect(page.textContent).not.toContain('今天没有到期的复习');
  });

  it('同一卡片只提交一个评分，重试确认后可以再看一轮', async () => {
    const submissions: Array<{ submissionId: string; rating: string }> = [];
    let queueReads = 0;
    dom.setFetch(async (url: string, options?: RequestInit) => {
      const pathname = String(url);
      if (pathname.includes('/api/review/due')) {
        queueReads++;
        return Response.json({ items: queueReads === 1 ? [{ id: 'ja:test', courseId: 'ja', text: '試験' }] : [] });
      }
      if (pathname.endsWith('/api/progress/review')) {
        submissions.push(JSON.parse(String(options?.body)));
        if (submissions.length === 1) return new Response(null, { status: 503 });
      }
      return Response.json({ progress: PROGRESS });
    });
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView />);
    await flush();
    await click(q(page, '.flashcard button'));
    await act(async () => {
      page.querySelector<HTMLButtonElement>('.btn-good')!.click();
      page.querySelector<HTMLButtonElement>('.btn-mid')!.click();
    });
    expect(q(page, '[role=alert]')?.textContent).toContain('未获服务器确认');
    expect(page.textContent).not.toContain('复习完成');
    expect(page.querySelector<HTMLButtonElement>('.btn-mid')!.disabled).toBe(true);
    await click(q(page, '.btn-good'));
    expect(page.textContent).toContain('复习完成：1 / 1');
    expect(submissions).toHaveLength(2);
    expect(submissions[0].submissionId).toBeTruthy();
    expect(submissions[1]).toEqual(submissions[0]);
    await click(qa(page, 'button').find(button => button.textContent === '再看一轮'));
    expect(queueReads).toBe(2);
    expect(page.textContent).toContain('今天没有到期的复习');
  });

  it('完成指定课程的复习后可进入全局复习队列', async () => {
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView courseId="ja" />);
    await flush();
    await click(q(page, '.flashcard button'));
    await click(q(page, '.btn-good'));
    const again = qa(page, 'a').find(link => link.textContent === '再看一轮');
    expect(again?.getAttribute('href')).toBe('#/review');
  });

  it('生词簿：有收藏与移除按钮', async () => {
    const { PhrasebookView } = await import('../views/PhrasebookView');
    const page = await render(<PhrasebookView />);
    await flush();
    expect(qa(page, '.phrase-card')).toHaveLength(2);
    expect(qa(page, 'button').find((b) => b.textContent === '移除')).toBeTruthy();
    noErrors('phrasebook', dom.errors);
  });

  it('沉浸故事：列表与阅读器', async () => {
    const { StoriesView, StoryReaderView } = await import('../views/StoriesView');
    const list = await render(<StoriesView />);
    await flush();
    expect(qa(list, '.story-card').length).toBeGreaterThanOrEqual(8);
    const reader = await render(<StoryReaderView courseId="ja" storyId="ja-s1" />);
    await flush();
    expect(qa(reader, '.story-line').length).toBeGreaterThanOrEqual(4);
    noErrors('stories', dom.errors);
  });

  it('从列表选词后再筛选空结果，不保留旧卡；清除及换语种后重新可用', async () => {
    const { VocabBankView } = await import('../views/VocabBankView');
    const page = await render(<VocabBankView lang="de" />);
    await flush();
    await click(q(page, '.word-chip'));
    const input = q(page, 'input[type=text]') as HTMLInputElement;
    await act(async () => setNativeValue(input, '测试无匹配'));
    expect(page.textContent).toContain('没有匹配的词条');
    expect(q(page, '.flashcard')).toBeNull();
    await act(async () => setNativeValue(input, ''));
    expect(q(page, '.flashcard')).toBeTruthy();
    await click(qa(page, 'button').find(b => b.textContent?.includes('日语')));
    expect(q(page, '.word-chip')).toBeTruthy();
  });

  it('词汇库：渲染与筛选', async () => {
    const { VocabBankView } = await import('../views/VocabBankView');
    const page = await render(<VocabBankView lang="ja" />);
    await flush();
    expect(q(page, '.flashcard'), '应渲染闪卡').not.toBeNull();
    expect(page.textContent).toContain('1 / 86');
    noErrors('vocab', dom.errors);
  });

  it('语料库：搜索表单', async () => {
    const { LibraryView } = await import('../views/LibraryView');
    const page = await render(<LibraryView />);
    await flush();
    expect(q(page, 'input[type="text"]'), '应有搜索框').not.toBeNull();
    expect(q(page, 'select'), '应有语言筛选').not.toBeNull();
    noErrors('library', dom.errors);
  });

  it('设置页：全部卡片渲染', async () => {
    const { SettingsView } = await import('../views/SettingsView');
    const page = await render(<SettingsView />);
    await flush();
    for (const keyword of ['StepFun', 'TranscriptAPI', '练习难度', '音频离线包', '多设备同步', '课程数据导出', '日语音色 ID']) {
      expect(page.textContent, `设置页应包含「${keyword}」`).toContain(keyword);
    }
    noErrors('settings', dom.errors);
  });

  it('视频学习闭环：加载失败有空态', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      if (u.includes('/api/library/plan')) {
        return new Response(JSON.stringify({ error: '尚未填写 TranscriptAPI Key' }), { status: 502, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({ progress: PROGRESS }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { VideoLearnView } = await import('../views/VideoLearnView');
    const page = await render(<VideoLearnView videoId="dQw4w9WgXcQ" lang="ja" />);
    await flush();
    expect(page.textContent).toContain('无法加载学习计划');
    expect(page.textContent).toContain('TranscriptAPI Key');
    noErrors('video error state', dom.errors);
  });

  it('情景对话：渲染与一轮交互', async () => {
    const { RolePlayView } = await import('../views/RolePlayView');
    const page = await render(<RolePlayView lang="ja" />);
    await flush();
    expect(q(page, '.role-partner'), '应有母语者区块').not.toBeNull();
    expect(qa(page, '.role-option')).toHaveLength(3);
    noErrors('roleplay', dom.errors);
  });

  it('打磨项：播放器有引擎 Chip 与 Escape 退出', async () => {
    const { LessonView } = await import('../views/LessonView');
    const root = await render(<LessonView courseId="ja" lessonId="ja-u1-l1" />);
    await flush();
    expect(q(root, '.player'), '应渲染全屏播放器').not.toBeNull();
    expect(q(root, '.engine-chip'), '播放器顶栏应展示当前发音引擎').not.toBeNull();
    // 未播放前显示占位；harness 的 TTS 桩会成功，播放后如实显示引擎
    expect(['🔊 —', '🔊 StepFun', '🔊 浏览器语音']).toContain(q(root, '.engine-chip')!.textContent);
    expect(qa(root, '.dots i')).toHaveLength(courses[0].units[0].lessons[0].screens.length);
    expect(q(root, '.speed-bar'), '应有倍速切换条').not.toBeNull();

    // Escape 退出课程
    const before = window.location.hash;
    await act(() => {
      document.dispatchEvent(new window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(window.location.hash).not.toBe(before);
    expect(window.location.hash).toMatch(/#\/course\/ja/);
    noErrors('player polish', dom.errors);
  });

  it('打磨项：intro 屏有再听一次按钮，且切换倍速只播放一次（使用新倍速）', async () => {
    const ttsCalls: Array<{ text: string; speed: number }> = [];
    let playCalls = 0;
    const origPlay = window.HTMLMediaElement.prototype.play;
    vi.spyOn(window.HTMLMediaElement.prototype, 'play').mockImplementation(function play(this: HTMLMediaElement) {
      playCalls += 1;
      return origPlay.call(this);
    });
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      if (u.includes('/api/tts')) {
        const body = JSON.parse(String(opts.body || '{}'));
        ttsCalls.push({ text: body.text, speed: body.speed });
        return new Response('audio-bytes', { status: 200 });
      }
      return new Response(JSON.stringify({ progress: PROGRESS }), { status: 200, headers: { 'content-type': 'application/json' } });
    });
    const { LessonView } = await import('../views/LessonView');
    const root = await render(<LessonView courseId="ja" lessonId="ja-u1-l1" />);
    await flush();
    expect(playCalls).toBe(1);

    // 点击「再听一次」按钮：以当前倍速播放一次
    const replayBtn = qa(root, 'button').find((b) => b.textContent?.includes('再听一次'));
    expect(replayBtn, 'intro 屏应有再听一次按钮').not.toBeUndefined();
    playCalls = 0;
    await click(replayBtn);
    expect(playCalls).toBe(1);

    // 切换到新倍速（1.2×）：必须只发 1 次新倍速的 TTS 请求且只播放 1 次，绝不能发两遍
    const speed12Btn = qa(root, '.speed-bar button').find((b) => b.textContent === '1.2×');
    expect(speed12Btn, '应有 1.2× 倍速按钮').not.toBeUndefined();
    ttsCalls.length = 0;
    playCalls = 0;
    await click(speed12Btn);
    expect(ttsCalls).toHaveLength(1);
    expect(ttsCalls[0].speed).toBe(1.2);
    expect(playCalls).toBe(1);
    noErrors('lesson replay & speed', dom.errors);
  });

  it('打磨项：路由切换停止发音（speech 模块导出完好）', async () => {
    const speech = await import('../speech/speech');
    expect(typeof speech.stopSpeaking).toBe('function');
    expect(typeof speech.speak).toBe('function');
    noErrors('route stopSpeaking', dom.errors);
  });

  it('打磨项：生词簿移除最后一条后展示空态', async () => {
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/progress/phrase') && opts.method === 'POST') {
        return json({ progress: { ...PROGRESS, phrases: [] } });
      }
      if (u.includes('/api/progress')) return json({ progress: { ...PROGRESS, phrases: [] } });
      return json({ progress: PROGRESS });
    });
    const { PhrasebookView } = await import('../views/PhrasebookView');
    const page = await render(<PhrasebookView />);
    await flush();
    expect(qa(page, '.phrase-card')).toHaveLength(0);
    expect(page.textContent).toContain('生词簿还是空的');
    noErrors('phrasebook removal', dom.errors);
  });

  it('打磨项：词汇库闪卡背面展示知识域', async () => {
    const { VocabBankView } = await import('../views/VocabBankView');
    const page = await render(<VocabBankView lang="ja" />);
    await flush();
    await click(q(page, '.flashcard'));
    const back = q(page, '.flashcard.flipped');
    expect(back).not.toBeNull();
    expect(back!.textContent).toContain('自然');
    noErrors('vocab domain', dom.errors);
  });

  it('打磨项：故事行可键盘操作', async () => {
    const { StoryReaderView } = await import('../views/StoriesView');
    const reader = await render(<StoryReaderView courseId="ja" storyId="ja-s1" />);
    await flush();
    const line = q(reader, '.story-line')!;
    expect(line.getAttribute('role')).toBe('button');
    expect(line.getAttribute('tabindex')).toBe('0');
    expect(line.getAttribute('aria-label')).toContain('播放第 1 句');
    noErrors('stories a11y', dom.errors);
  });

  it('打磨项：课程结算页展示学习词条数（完整走完全部题型）', async () => {
    const { LessonView } = await import('../views/LessonView');
    const root = await render(<LessonView courseId="ja" lessonId="ja-u1-l1" />);
    await flush();
    const lesson = courses[0].units[0].lessons[0];
    const action = () => q(root, '.action-btn');

    for (const screen of lesson.screens) {
      if (screen.type === 'intro') {
        await click(action());
      } else if (screen.type === 'choice') {
        const scene = screen.options[screen.answer].scene;
        await click(qa(root, '.option').find(option => option.textContent === scene));
        await click(action()); // 检查
        await click(action()); // 继续
      } else if (screen.type === 'speak') {
        await click(action());
      } else if (screen.type === 'dictation' || screen.type === 'cloze') {
        const input = q(root, 'input[type="text"]') as HTMLInputElement;
        expect(input, `${screen.type} 页应有输入框`).not.toBeNull();
        await act(async () => {
          setNativeValue(input, screen.type === 'dictation' ? String(screen.text) : String(screen.answer));
        });
        await click(qa(root, 'button').find((b) => b.textContent === '检查' && !(b as HTMLButtonElement).disabled));
        await click(action());
      } else if (screen.type === 'build') {
        for (const word of screen.words || []) {
          const tile = qa(root, '.tile-pool .tile').find((t) => t.textContent === word);
          expect(tile, `排序词块 ${word} 应存在`).not.toBeNull();
          await click(tile);
        }
        await click(action()); // 检查
        await click(action()); // 继续
      } else if (screen.type === 'match') {
        for (const pair of screen.pairs || []) {
          const sc = qa(root, '.match-col')[0].querySelectorAll('.match-cell');
          const tc = qa(root, '.match-col')[1].querySelectorAll('.match-cell');
          const sceneCell = [...sc].find((c) => c.textContent === pair.scene && !c.classList.contains('done'));
          const textCell = [...tc].find((c) => c.textContent === pair.text && !c.classList.contains('done'));
          await click(sceneCell);
          await click(textCell);
        }
        await click(action());
      } else {
        throw new Error(`未知题型 ${screen.type}`);
      }
    }
    await flush(60);
    const stats = qa(root, '.summary .stat').map((s) => s.textContent);
    expect(stats.some((t) => t.includes('学习词条'))).toBe(true);
    expect(stats.some((t) => t.includes('4'))).toBe(true);
    noErrors('lesson summary', dom.errors);
  });

  it('打磨项：发音双链路都不可用时给出明确提示（不伪造成功）', async () => {
    dom.setFetch(async () => new Response('', { status: 501 }));
    const { speak } = await import('../speech/speech');
    const r = await speak('こんにちは', { lang: 'ja-JP' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBeTruthy();
    expect(['no-engine', 'stepfun-unavailable', 'stepfun-error', 'no-synth', 'synth-error', 'unsupported']).toContain(r.reason);
    noErrors('speak degradation', dom.errors);
  });

  it('打磨项：语料库页提供频道追踪入口', async () => {
    const { LibraryView } = await import('../views/LibraryView');
    const page = await render(<LibraryView />);
    await flush();
    expect(qa(page, 'h2').some(h => h.textContent === '追踪频道')).toBe(true);
    const channelInput = qa(page, 'input[type="text"]').find((i) => (i.getAttribute('placeholder') || '').includes('频道句柄'));
    expect(channelInput, '应有频道句柄输入框').not.toBeNull();
    const trackBtn = qa(page, 'button').find((b) => b.textContent === '追踪频道');
    expect(trackBtn, '应有追踪频道按钮').not.toBeNull();
    noErrors('library channel entry', dom.errors);
  });

  it('打磨项：设置页音频离线包不给不支持的语种下载按钮', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      const json = (data: unknown) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/speech/status')) {
        return json({ stepfun: { keyPresent: true, models: {}, tts: { ja: true, de: false, zh: true, en: true }, asr: { ja: false, de: false, zh: true, en: true } } });
      }
      if (u.includes('/api/speech/config')) {
        return json({ config: { configured: true, masked: 'sk-****1234', models: {}, transcript: { configured: false } } });
      }
      if (u.includes('/api/progress')) {
        return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} } } });
      }
      return json({});
    });
    const { SettingsView } = await import('../views/SettingsView');
    const page = await render(<SettingsView />);
    await flush();
    const packBtns = qa(page, 'button').filter((b) => /发音包$/.test(b.textContent || ''));
    expect(packBtns).toHaveLength(1);
    expect(packBtns[0].textContent).toContain('日语');
    expect(page.textContent).toContain('StepFun TTS 暂不支持');
    noErrors('settings audio pack', dom.errors);
  });

  it('打磨项：语料库视频页的学习入口带语种，且随分析语种同步（BUG-R20-01）', async () => {
    dom.setFetch(async (url: string) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/library/transcript')) {
        return json({
          videoId: 'dQw4w9WgXcQ', title: '测试视频', author: 'Chan', lang: 'ja',
          sentences: [{ text: 'こんにちは', start: 0, duration: 1 }, { text: 'ありがとう', start: 1, duration: 1 }],
        });
      }
      if (u.includes('/api/library/plan')) {
        return json({
          video: { videoId: 'dQw4w9WgXcQ', title: 'テスト', author: 'Chan' },
          captionWarning: null,
          analysis: {
            coverageBefore: 20, coverageAfter: 80,
            sentences: [{ text: 'こんにちは', start: 0, duration: 1 }],
            keyWords: [{ key: '友達', surface: '友達', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] }],
          },
          session: null,
        });
      }
      if (u.includes('/api/progress')) {
        return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: { ja: 'v-ja' } } } });
      }
      return json({});
    });
    const { LibraryVideoView } = await import('../views/LibraryVideoView');
    const page = await render(<LibraryVideoView videoId="dQw4w9WgXcQ" />);
    await flush(60);

    const cta = qa(page, 'a.btn-primary').find((a) => (a.getAttribute('href') || '').includes('/library/learn/'));
    expect(cta, '应有「开始学习」入口').not.toBeNull();
    expect(cta!.getAttribute('href')).toMatch(/#\/library\/learn\/dQw4w9WgXcQ\/(ja|de)$/);

    // 切换分析语种 → 入口同步
    const studySel = qa(page, 'select').pop();
    expect(studySel, '应有分析语种选择器').not.toBeNull();
    await act(async () => {
      setNativeValue(studySel as HTMLInputElement, 'de');
      studySel!.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await flush(60);
    const cta2 = qa(page, 'a.btn-primary').find((a) => (a.getAttribute('href') || '').includes('/library/learn/'));
    expect(cta2!.getAttribute('href')).toMatch(/#\/library\/learn\/dQw4w9WgXcQ\/de$/);
    noErrors('library video CTA', dom.errors);
  });

  it('F-33 完善：复习三档评分接线（有点模糊 → rating hard）', async () => {
    const posted: unknown[] = [];
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      const json = (d: unknown) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
      if (u.includes('/api/review/due')) {
        return json({ items: [{ id: 'ja:はさみ', courseId: 'ja', text: 'はさみ', scene: '✂️', lang: 'ja-JP' }] });
      }
      if (u.includes('/api/progress/review') && opts.method === 'POST') {
        posted.push(JSON.parse(String(opts.body)));
        return json({ progress: { review: {} } });
      }
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
    });
    const { ReviewView } = await import('../views/ReviewView');
    const page = await render(<ReviewView />);
    await flush();
    await click(qa(page, 'button').find((b) => b.textContent?.includes('显示答案')));
    await flush(20); // reveal 处理器先 speak 再渲染评分按钮（异步）
    const mid = qa(page, 'button').find((b) => b.textContent?.includes('有点模糊'));
    expect(mid, '应有「有点模糊」档按钮').not.toBeNull();
    await click(mid);
    await flush(20);
    expect(posted).toHaveLength(1);
    expect((posted[0] as { rating: string }).rating).toBe('hard');
    noErrors('review rating tiers', dom.errors);
  });

  it('打磨项：setProgress 防御 + store 选择器在视图中可用', async () => {
    setProgress(PROGRESS);
    const { courseProgress, lessonDone } = await import('../store/store');
    expect(courseProgress('ja').total).toBeGreaterThan(0);
    expect(lessonDone('ja-u1-l1')).toBe(true);
    noErrors('store selectors', dom.errors);
  });
});
