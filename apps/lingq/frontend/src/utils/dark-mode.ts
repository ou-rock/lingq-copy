/**
 * 黑夜模式 (Dark Mode) — global toggle.
 *
 * Follows the same external-store pattern as minimalist-mode.ts:
 * localStorage-backed, cross-tab sync, useSyncExternalStore-compatible.
 *
 * On first load, if no preference is stored, we respect the OS-level
 * `prefers-color-scheme: dark` media query.
 */

import { notifyDesktopAppearance } from './desktop-appearance';

const STORAGE_KEY = 'dark-mode';

type Listener = () => void;
const listeners = new Set<Listener>();

function read(): boolean {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored !== null) return stored === 'true';
    // Fall back to system preference
    return window.matchMedia('(prefers-color-scheme: dark)').matches;
  } catch {
    return false;
  }
}

/** Cached so getSnapshot returns a stable value between writes. */
let current = read();

export function isDarkMode(): boolean {
  return current;
}

export function setDarkMode(enabled: boolean): void {
  if (current === enabled) return;
  current = enabled;
  try {
    localStorage.setItem(STORAGE_KEY, String(enabled));
  } catch {
    /* storage unavailable */
  }
  applyToDOM(enabled);
  syncReaderPaper(enabled);
  notifyDesktopAppearance();
  listeners.forEach((l) => l());
}

/**
 * The reader has its own paper theme (light/sepia/mint/navy/dark), independent
 * of this app-wide toggle — a learner might want a sepia page on an otherwise
 * dark app. But the common case is someone flipping this switch expecting
 * everything, including the largest surface on screen, to go dark. So: only
 * nudge the paper between the two neutral ends ('light' <-> 'dark') and leave
 * an explicit colour choice (sepia/mint/navy) alone — that's a deliberate
 * reading preference, not an oversight.
 */
function syncReaderPaper(dark: boolean): void {
  try {
    const READER_THEME_KEY = 'reader-theme';
    const paper = localStorage.getItem(READER_THEME_KEY);
    if (dark && (paper === 'light' || paper === null)) {
      localStorage.setItem(READER_THEME_KEY, 'dark');
    } else if (!dark && paper === 'dark') {
      localStorage.setItem(READER_THEME_KEY, 'light');
    }
  } catch {
    /* storage unavailable */
  }
}

export function toggleDarkMode(): void {
  setDarkMode(!current);
}

export function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSnapshot(): boolean {
  return current;
}

/**
 * Apply a `data-theme` attribute on <html> so index.css can use it,
 * and also toggle a class for easy global selectors.
 */
function applyToDOM(dark: boolean): void {
  const root = document.documentElement;
  root.setAttribute('data-theme', dark ? 'dark' : 'light');
}

// ─── Initialise on load ─────────────────────────────────────────────────────

if (typeof window !== 'undefined') {
  // Apply on first load
  applyToDOM(current);

  // Keep other tabs in sync
  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY) return;
    const next = e.newValue === 'true';
    if (next === current) return;
    current = next;
    applyToDOM(next);
    listeners.forEach((l) => l());
  });

  // React to OS preference changes (only if no explicit preference stored)
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => {
    try {
      if (localStorage.getItem(STORAGE_KEY) !== null) return;
    } catch {
      return;
    }
    const next = e.matches;
    if (next === current) return;
    current = next;
    applyToDOM(next);
    listeners.forEach((l) => l());
  });
}
