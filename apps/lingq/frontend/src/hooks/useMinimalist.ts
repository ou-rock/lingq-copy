import { useSyncExternalStore } from 'react';
import { subscribe, getSnapshot } from '../utils/minimalist-mode';

/**
 * Subscribe to the global 极简模式 flag.
 *
 * Any component can call this without a provider; every subscriber re-renders
 * when the flag flips from anywhere (settings page, reader top bar, another tab).
 */
export function useMinimalist(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
