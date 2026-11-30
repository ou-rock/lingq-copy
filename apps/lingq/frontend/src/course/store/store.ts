// 客户端全局状态：从 apps/immerso/public/js/store.js 移植。
// 进度、设置、当前课程、到期复习数。
//
// 与旧版的唯一结构差异：set() 以「替换整个 state 对象」的方式提交变化
// （未变化的切片保持引用）——这是 useSyncExternalStore 的快照稳定性前提：
// 只有真正变化的切片才换新对象，选择器钩子不会虚假重渲染。
import { fetchProgress, postSettings } from '../api/api';
import type { Course, Progress, Settings } from '../types';

export const DEFAULT_SETTINGS: Settings = {
  hints: true,
  speechRate: 0.75,
  voiceURI: null,
  difficulty: 'easy',
  kanaMode: 'standard',
  tone: 'neutral',
  ttsVoices: {},
};

export interface CourseState {
  courses: Course[];
  progress: Progress | null;
  settings: Settings;
  ready: boolean;
  dueCount: number | null;
}

const initialState: CourseState = {
  courses: [],
  progress: null,
  settings: DEFAULT_SETTINGS,
  ready: false,
  dueCount: null,
};

let state: CourseState = initialState;
const listeners = new Set<() => void>();

export function getState(): CourseState {
  return state;
}

/** useSyncExternalStore 的 subscribe；返回取消订阅函数。 */
export function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

/** 旧 store.js 的导出名保留（非 React 调用方沿用）。 */
export const onStateChange = subscribe;

function set(patch: Partial<CourseState>): void {
  state = { ...state, ...patch };
  for (const fn of listeners) fn();
}

export async function initState(courses: Course[]): Promise<void> {
  const { progress } = await fetchProgress();
  set({
    courses,
    progress,
    settings: progress?.settings ? { ...state.settings, ...progress.settings } : state.settings,
    ready: true,
  });
}

export function setProgress(progress: Progress | null): void {
  if (!progress) return;
  set({
    progress,
    settings: progress.settings ? { ...state.settings, ...progress.settings } : state.settings,
  });
}

export async function updateSettings(patch: Partial<Settings>): Promise<void> {
  const next = { ...state.settings, ...patch };
  set({ settings: next }); // 乐观更新：先本地生效，再落库
  const progress = await postSettings(patch);
  if (progress) setProgress(progress);
}

export function setDueCount(n: number | null): void {
  set({ dueCount: n });
}

/* ---------------- 选择器（纯函数，hooks 与视图共用） ---------------- */

export function lessonDone(lessonId: string): boolean {
  return !!state.progress?.lessons?.[lessonId];
}

export function lessonScore(lessonId: string): number | null {
  return state.progress?.lessons?.[lessonId]?.score ?? null;
}

export function courseProgress(courseId: string): { done: number; total: number; pct: number } {
  const course = state.courses.find((c) => c.id === courseId);
  if (!course) return { done: 0, total: 0, pct: 0 };
  const lessons = (course.units || []).flatMap((u) => (
    u.kind === 'book' ? [] : u.lessons.filter(lesson => !lesson.supplemental)
  ));
  const done = lessons.filter((l) => lessonDone(l.id)).length;
  return { done, total: lessons.length, pct: lessons.length ? Math.round((done / lessons.length) * 100) : 0 };
}

const FALLBACK_STATS = { streak: 0, xp: 0, dailyGoal: 1, todayCount: 0 };

export function stats(): typeof FALLBACK_STATS {
  return state.progress?.stats || FALLBACK_STATS;
}
