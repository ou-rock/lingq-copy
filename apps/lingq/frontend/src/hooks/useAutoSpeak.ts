import { useSyncExternalStore } from 'react';
import { subscribe, getSnapshot } from '../utils/auto-speak';

/** Subscribe to the auto-speak preference (default ON). */
export function useAutoSpeak(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
