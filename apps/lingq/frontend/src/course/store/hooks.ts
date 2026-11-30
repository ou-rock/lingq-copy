// React 绑定层：useSyncExternalStore 订阅外部 store（design W7）。
//
// 快照稳定性约定（store.ts 的 set() 保证）：只有变化的切片换新对象，
// 未变化切片保持引用——因此这里的选择器可以直接取切片引用，
// 不会因整树替换导致虚假重渲染。
import { useSyncExternalStore } from 'react';
import { getState, subscribe } from './store';
import type { CourseState } from './store';
import type { Progress, Settings, Stats } from '../types';

// 无进度时的统计兜底：模块级常量保证快照引用稳定
// （progress?.stats 为 undefined 时不能每次返回新对象，否则无限重渲染）。
const EMPTY_STATS: Stats = { streak: 0, xp: 0, dailyGoal: 1, todayCount: 0 };

export function useCourseState(): CourseState {
  return useSyncExternalStore(subscribe, getState, getState);
}

export function useSettings(): Settings {
  return useSyncExternalStore(subscribe, () => getState().settings);
}

export function useProgress(): Progress | null {
  return useSyncExternalStore(subscribe, () => getState().progress);
}

export function useStats(): Stats {
  return useSyncExternalStore(subscribe, () => getState().progress?.stats ?? EMPTY_STATS);
}

export function useDueCount(): number | null {
  return useSyncExternalStore(subscribe, () => getState().dueCount);
}
