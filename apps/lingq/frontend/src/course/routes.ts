// 哈希路由表：从 apps/immerso/public/js/app.js:18-33 的 14 条路由逐字移植。
// pattern 与旧版逐字一致（__tests__/routes.test.ts 的契约测试守着）；
// view 函数 → React 组件（组件内部自行做数据加载，见各 View）。
//
// 不引 react-router（design §3 递延项）：course 的 14 条 hash 路由与 reader 的
// react-router 路由模型不同，且旧 SPA 的全部行为都挂在 hashchange 上。
import type { ComponentType } from 'react';
import type { MapVisit } from './map-visit';
import { DashboardView } from './views/DashboardView';
import { CourseMapView } from './views/CourseMapView';
import { LessonView } from './views/LessonView';
import { ReviewView } from './views/ReviewView';
import { PhrasebookView } from './views/PhrasebookView';
import { StoriesView, StoryReaderView } from './views/StoriesView';
import { RolePlayView } from './views/RolePlayView';
import { VocabBankView } from './views/VocabBankView';
import { LibraryView } from './views/LibraryView';
import { LibraryVideoView } from './views/LibraryVideoView';
import { VideoLearnView } from './views/VideoLearnView';
import { SettingsView } from './views/SettingsView';

export interface RouteParams {
  mapVisit?: MapVisit;
  courseId?: string;
  lessonId?: string;
  storyId?: string;
  videoId?: string;
  lang?: string;
}

export interface RouteDef {
  /** 与旧 app.js:18-33 逐字一致的哈希路由正则（契约测试守护，勿改）。 */
  pattern: RegExp;
  component: ComponentType<RouteParams>;
  params: (m: RegExpMatchArray) => RouteParams;
}

export const ROUTES: RouteDef[] = [
  { pattern: /^#?\/?$/, component: DashboardView, params: () => ({}) },
  { pattern: /^#\/course\/([\w-]+)$/, component: CourseMapView, params: (m) => ({ courseId: m[1] }) },
  { pattern: /^#\/lesson\/([\w-]+)\/([\w-]+)$/, component: LessonView, params: (m) => ({ courseId: m[1], lessonId: m[2] }) },
  { pattern: /^#\/review$/, component: ReviewView, params: () => ({}) },
  { pattern: /^#\/review\/([\w-]+)$/, component: ReviewView, params: (m) => ({ courseId: m[1] }) },
  { pattern: /^#\/phrasebook$/, component: PhrasebookView, params: () => ({}) },
  { pattern: /^#\/stories$/, component: StoriesView, params: () => ({}) },
  { pattern: /^#\/roleplay(?:\/([\w-]+))?$/, component: RolePlayView, params: (m) => ({ lang: m[1] || 'ja' }) },
  { pattern: /^#\/vocab(?:\/([\w-]+))?$/, component: VocabBankView, params: (m) => ({ lang: m[1] || 'ja' }) },
  { pattern: /^#\/story\/([\w-]+)\/([\w-]+)$/, component: StoryReaderView, params: (m) => ({ courseId: m[1], storyId: m[2] }) },
  { pattern: /^#\/library$/, component: LibraryView, params: () => ({}) },
  { pattern: /^#\/library\/video\/([\w-]+)$/, component: LibraryVideoView, params: (m) => ({ videoId: m[1] }) },
  { pattern: /^#\/library\/learn\/([\w-]+)(?:\/([\w-]+))?$/, component: VideoLearnView, params: (m) => ({ videoId: m[1], lang: m[2] || 'ja' }) },
  { pattern: /^#\/settings$/, component: SettingsView, params: () => ({}) },
];

/** 当前哈希路径（复刻 app.js 的 currentPath：缺省 '#/'，无 '#' 前缀时补上）。 */
export function currentPath(): string {
  const h = location.hash || '#/';
  return h.startsWith('#') ? h : `#${h}`;
}

export interface RouteMatch {
  route: RouteDef;
  params: RouteParams;
}

/** 按序匹配路由表；未命中返回 null（调用方出 404 页）。 */
export function matchRoute(path: string): RouteMatch | null {
  // A map link may select a lesson without opening its player. Preserve
  // the legacy route patterns for every other hash.
  const selected = /^(#\/course\/[\w-]+)\?lesson=([\w-]+)$/.exec(path);
  for (const r of ROUTES) {
    const m = (selected?.[1] ?? path).match(r.pattern);
    if (m) return { route: r, params: { ...r.params(m), ...(selected && { lessonId: selected[2] }) } };
  }
  return null;
}

/** 导航高亮键（复刻 app.js 的 markNav 归类口径）。 */
export function navKeyOf(path: string): string {
  if (path === '#/' || path === '') return 'home';
  if (path.startsWith('#/course') || path.startsWith('#/lesson')) return 'home';
  return path.split('/')[1] || 'home';
}
