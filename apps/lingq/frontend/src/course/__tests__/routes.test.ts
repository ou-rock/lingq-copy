// @vitest-environment jsdom
// routes.ts 契约测试（design W12）：旧 app.js:18-33 的 14 条正则原样抄入本测试逐条比对，
// 另加行为测试（每条路由命中 canonical hash + 参数提取 + 未命中返回 null）。
import { describe, it, expect, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROUTES, matchRoute, navKeyOf, currentPath } from '../routes';

// routes.ts 静态导入全部视图 → GoalRing 复用 reader 的 ProgressRing →
// useDarkMode → utils/dark-mode.ts 在模块加载期查询 matchMedia（jsdom 未实现）。
// vi.hoisted：必须跑在 import 之前（ES 模块导入会提升，普通赋值来不及）。
vi.hoisted(() => {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  });
});

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(__dirname, '..', '..', '..', '..', '..', '..');

// 旧 apps/immerso/public/js/app.js:18-33 的 14 条路由正则（逐字抄录；
// W18 清理旧 SPA 源码后本数组成为唯一事实源，交叉检查自动退场）。
const OLD_APP_PATTERNS = [
  '/^#?\\/?$/',
  '/^#\\/course\\/([\\w-]+)$/',
  '/^#\\/lesson\\/([\\w-]+)\\/([\\w-]+)$/',
  '/^#\\/review$/',
  '/^#\\/review\\/([\\w-]+)$/',
  '/^#\\/phrasebook$/',
  '/^#\\/stories$/',
  '/^#\\/roleplay(?:\\/([\\w-]+))?$/',
  '/^#\\/vocab(?:\\/([\\w-]+))?$/',
  '/^#\\/story\\/([\\w-]+)\\/([\\w-]+)$/',
  '/^#\\/library$/',
  '/^#\\/library\\/video\\/([\\w-]+)$/',
  '/^#\\/library\\/learn\\/([\\w-]+)(?:\\/([\\w-]+))?$/',
  '/^#\\/settings$/',
];

describe('路由表契约', () => {
  it('恰好 14 条，正则与旧 app.js:18-33 逐字一致', () => {
    expect(ROUTES).toHaveLength(14);
    const sources = ROUTES.map((r) => r.pattern.source);
    expect(sources).toEqual(OLD_APP_PATTERNS.map((p) => p.slice(1, -1)));
    // flags 也一致（无 i/g/m）
    for (const r of ROUTES) expect(r.pattern.flags).toBe('');
  });

  it('迁移期交叉检查：与旧 app.js 源码里的 pattern 字面量一致（旧源码清理后自动退场）', () => {
    const oldApp = path.join(REPO, 'apps', 'immerso', 'public', 'js', 'app.js');
    if (!fs.existsSync(oldApp)) return; // W18 清理后旧 SPA 源码已不在
    const src = fs.readFileSync(oldApp, 'utf8');
    const found = [...src.matchAll(/pattern:\s*(\/\^[^]*?\/),/g)].map((m) => m[1]);
    expect(found).toEqual(OLD_APP_PATTERNS);
  });
});

describe('路由匹配行为', () => {
  const hit = (hash: string) => matchRoute(hash);

  it('首页：空哈希 / # / #/ 都命中 Dashboard', () => {
    expect(hit('')?.route.component.name).toBe('DashboardView');
    expect(hit('#')?.route.component.name).toBe('DashboardView');
    expect(hit('#/')?.route.component.name).toBe('DashboardView');
    expect(hit('/')?.route.component.name).toBe('DashboardView'); // 无 # 前缀也认
  });

  it('课程地图 / 课程播放：参数提取', () => {
    expect(hit('#/course/ja')).toMatchObject({ params: { courseId: 'ja' } });
    expect(hit('#/course/ja?lesson=ja-u1-l1')).toMatchObject({ params: { courseId: 'ja', lessonId: 'ja-u1-l1' } });
    expect(hit('#/lesson/ja/ja-u1-l1')).toMatchObject({ params: { courseId: 'ja', lessonId: 'ja-u1-l1' } });
    // 旧口径：course 与 lesson 都归 home 高亮
    expect(navKeyOf('#/course/ja')).toBe('home');
    expect(navKeyOf('#/lesson/ja/ja-u1-l1')).toBe('home');
  });

  it('复习：无参 / 带课程两种形态', () => {
    expect(hit('#/review')).toMatchObject({ params: {} });
    expect(hit('#/review/de')).toMatchObject({ params: { courseId: 'de' } });
    expect(navKeyOf('#/review')).toBe('review');
  });

  it('情景对话 / 词汇库：语种缺省 ja', () => {
    expect(hit('#/roleplay')).toMatchObject({ params: { lang: 'ja' } });
    expect(hit('#/roleplay/de')).toMatchObject({ params: { lang: 'de' } });
    expect(hit('#/vocab')).toMatchObject({ params: { lang: 'ja' } });
    expect(hit('#/vocab/de')).toMatchObject({ params: { lang: 'de' } });
    expect(navKeyOf('#/roleplay')).toBe('roleplay');
  });

  it('故事列表 / 阅读器', () => {
    expect(hit('#/stories')?.route.component.name).toBe('StoriesView');
    expect(hit('#/story/ja/ja-s1')).toMatchObject({ params: { courseId: 'ja', storyId: 'ja-s1' } });
  });

  it('语料库三态：列表 / 视频字幕 / 学习闭环（语种缺省 ja）', () => {
    expect(hit('#/library')?.route.component.name).toBe('LibraryView');
    expect(hit('#/library/video/dQw4w9WgXcQ')).toMatchObject({ params: { videoId: 'dQw4w9WgXcQ' } });
    expect(hit('#/library/learn/abc')).toMatchObject({ params: { videoId: 'abc', lang: 'ja' } });
    expect(hit('#/library/learn/abc/de')).toMatchObject({ params: { videoId: 'abc', lang: 'de' } });
  });

  it('生词簿 / 设置', () => {
    expect(hit('#/phrasebook')?.route.component.name).toBe('PhrasebookView');
    expect(hit('#/settings')?.route.component.name).toBe('SettingsView');
  });

  it('未命中返回 null（外壳出 404 页）', () => {
    expect(hit('#/nope')).toBeNull();
    expect(hit('#/course/')).toBeNull();
    expect(hit('#/lesson/ja')).toBeNull();
    expect(hit('#/library/unknown')).toBeNull();
  });

  it('大小写敏感：旧正则无 i flag', () => {
    expect(hit('#/SETTINGS')).toBeNull();
    expect(hit('#/Course/ja')).toBeNull();
  });
});

describe('currentPath / navKeyOf', () => {
  it('currentPath：缺省 #/，无 # 前缀时补上', () => {
    // jsdom 默认 location.hash 为 ''
    expect(currentPath()).toBe('#/');
    location.hash = '#/settings';
    expect(currentPath()).toBe('#/settings');
    location.hash = '';
  });

  it('navKeyOf：空串与 #/ 归 home', () => {
    expect(navKeyOf('')).toBe('home');
    expect(navKeyOf('#/')).toBe('home');
    expect(navKeyOf('#/phrasebook')).toBe('phrasebook');
    expect(navKeyOf('#/stories')).toBe('stories');
  });
});
