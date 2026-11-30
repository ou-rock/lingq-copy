/**
 * Persistent translation cache for AI word definitions and sentence translations.
 *
 * Stored alongside SQLite under `<getDataDirectory()>/translation-cache.json` so
 * preloaded pages and previously translated sentences survive restarts and stay
 * instant (<5ms) for iPad and desktop readers alike.
 */

import fs from 'fs';
import path from 'path';
import { getDataDirectory } from '../runtime-paths';

interface TranslationCacheStore {
  version: number;
  words: Record<string, string[]>;
  sentences: Record<string, string>;
}

const MAX_WORDS = 6000;
const MAX_SENTENCES = 4000;
const SAVE_DEBOUNCE_MS = 400;

let loadedPath: string | null = null;
let store: TranslationCacheStore = { version: 1, words: {}, sentences: {} };
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function shouldUseDiskCache(): boolean {
  return !process.env.VITEST || Boolean(process.env.LINGQ_DATA_DIR?.trim());
}

function cacheFilePath(): string {
  return path.join(getDataDirectory(), 'translation-cache.json');
}

function ensureLoaded(): TranslationCacheStore {
  if (!shouldUseDiskCache()) {
    if (loadedPath !== '__vitest_memory__') {
      loadedPath = '__vitest_memory__';
      store = { version: 1, words: {}, sentences: {} };
    }
    return store;
  }
  const target = cacheFilePath();
  if (loadedPath === target) return store;
  loadedPath = target;
  store = { version: 1, words: {}, sentences: {} };

  try {
    if (fs.existsSync(target)) {
      const parsed = JSON.parse(fs.readFileSync(target, 'utf-8'));
      if (parsed && typeof parsed === 'object') {
        if (parsed.words && typeof parsed.words === 'object') {
          store.words = parsed.words;
        }
        if (parsed.sentences && typeof parsed.sentences === 'object') {
          store.sentences = parsed.sentences;
        }
      }
    }
  } catch {
    store = { version: 1, words: {}, sentences: {} };
  }
  return store;
}

function trimMap<T>(record: Record<string, T>, maxEntries: number): void {
  const keys = Object.keys(record);
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  for (let i = 0; i < excess; i++) {
    delete record[keys[i]];
  }
}

function scheduleSave(): void {
  if (!shouldUseDiskCache()) return;
  if (saveTimer) return;
  const target = cacheFilePath();
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const tmp = `${target}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(store), 'utf-8');
      fs.renameSync(tmp, target);
    } catch {
      // Cache persistence is best-effort and must never break reader flows.
    }
  }, SAVE_DEBOUNCE_MS);
  saveTimer.unref?.();
}

function normalizeKey(language: string, text: string): string {
  return `${language}:${text.trim()}`;
}

export function getCachedWordDefinitions(language: string, word: string): string[] | null {
  const key = normalizeKey(language, word);
  const defs = ensureLoaded().words[key];
  return Array.isArray(defs) && defs.length > 0 ? defs : null;
}

export function setCachedWordDefinitions(language: string, word: string, definitions: string[]): void {
  const clean = definitions.map((d) => d.trim()).filter(Boolean).slice(0, 4);
  if (!word.trim() || clean.length === 0) return;
  const s = ensureLoaded();
  s.words[normalizeKey(language, word)] = clean;
  trimMap(s.words, MAX_WORDS);
  scheduleSave();
}

export function getCachedSentenceTranslation(language: string, sentence: string): string | null {
  const key = normalizeKey(language, sentence);
  const val = ensureLoaded().sentences[key];
  return typeof val === 'string' && val.trim().length > 0 ? val : null;
}

export function setCachedSentenceTranslation(language: string, sentence: string, translation: string): void {
  const clean = translation.trim();
  if (!sentence.trim() || !clean) return;
  const s = ensureLoaded();
  s.sentences[normalizeKey(language, sentence)] = clean;
  trimMap(s.sentences, MAX_SENTENCES);
  scheduleSave();
}

/** Flush pending writes immediately (used in tests or graceful shutdown). */
export function flushTranslationCache(): void {
  if (saveTimer) {
    clearTimeout(saveTimer);
    saveTimer = null;
  }
  if (!shouldUseDiskCache()) return;
  const target = cacheFilePath();
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(store), 'utf-8');
    fs.renameSync(tmp, target);
  } catch {
    // ignore
  }
}
