import { useSyncExternalStore } from 'react';
import { getWritingSnapshot, subscribeWriting } from '../utils/writing-store';
export function useWriting() { return useSyncExternalStore(subscribeWriting, getWritingSnapshot, getWritingSnapshot); }
