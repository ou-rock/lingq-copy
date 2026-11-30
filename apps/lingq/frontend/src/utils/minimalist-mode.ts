/**
 * 极简模式 (Minimalist Mode) — global toggle.
 *
 * Based on Occam's razor: strip redundant colour signals and duplicated controls
 * so the reader can focus on the text itself. This is a *global* preference, not
 * a per-lesson one, so it lives in an external store rather than component state.
 *
 * The rest of this codebase persists preferences with module-level
 * load/save helpers (see reader-theme.ts, TypographyPanel.tsx). That pattern
 * breaks down here because several unrelated trees — LessonListPage, ReaderPage,
 * SettingsPage — must react to the same flag. An external store keeps the
 * localStorage convention while letting every subscriber re-render on change,
 * without introducing the app's first context provider.
 */

import { notifyDesktopAppearance } from './desktop-appearance';

const STORAGE_KEY = 'minimalist-mode';

type Listener = () => void;
const listeners = new Set<Listener>();

function read(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'true';
  } catch {
    return false; // storage unavailable (private mode, disabled cookies)
  }
}

/** Cached so getSnapshot returns a stable value between writes. */
let current = read();

function applyToDocument() {
  if (typeof document !== 'undefined') document.documentElement.dataset.minimalist = String(current);
}

applyToDocument();

export function isMinimalist(): boolean {
  return current;
}

export function setMinimalist(enabled: boolean): void {
  if (current === enabled) return;
  current = enabled;
  applyToDocument();
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
    notifyDesktopAppearance();
  } catch {
    /* storage unavailable — keep the in-memory value for this session */
  }
  listeners.forEach((l) => l());
}

export function toggleMinimalist(): void {
  setMinimalist(!current);
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Keep other tabs in sync. */
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const next = e.newValue === 'true';
    if (next === current) return;
    current = next;
    applyToDocument();
    listeners.forEach((l) => l());
  });
}

export function getSnapshot(): boolean {
  return current;
}
