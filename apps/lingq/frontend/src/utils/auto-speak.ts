/**
 * Auto-speak preference — speak a word automatically when it's clicked/selected.
 *
 * Default: ON (saves a tap on the speaker icon for every word).
 * Persisted in localStorage following the same pattern as minimalist-mode.
 */

const STORAGE_KEY = 'auto-speak-on-click';

type Listener = () => void;
const listeners = new Set<Listener>();
let current = read();

function read(): boolean {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    // Default is ON: only explicitly stored 'false' disables it.
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function isAutoSpeak(): boolean {
  return current;
}

export function setAutoSpeak(enabled: boolean): void {
  if (current === enabled) return;
  current = enabled;
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch { /* storage unavailable */ }
  listeners.forEach((l) => l());
}

export function toggleAutoSpeak(): void {
  setAutoSpeak(!current);
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function getSnapshot(): boolean {
  return current;
}

if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const next = e.newValue !== 'false';
    if (next === current) return;
    current = next;
    listeners.forEach((l) => l());
  });
}
