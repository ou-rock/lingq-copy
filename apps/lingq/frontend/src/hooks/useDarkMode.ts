import { useSyncExternalStore } from 'react';
import { subscribe, getSnapshot } from '../utils/dark-mode';

/**
 * Subscribe to the global 黑夜模式 flag.
 *
 * Works the same way as useMinimalist — no provider needed.
 */
export function useDarkMode(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
