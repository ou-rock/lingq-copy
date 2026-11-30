import { clientDegraded } from './client-log';
import { notifyDesktopAppearance } from './desktop-appearance';

export type ReadingAidType = 'levelColor' | 'bionic' | 'morpheme' | 'furigana' | 'posHighlight' | 'jyutping' | 'romanization';

const STORAGE_KEY_PREFIX = 'reading-aids-';

/**
 * Saves toggle states to localStorage keyed by language.
 * Key format: `reading-aids-${language}`
 * Value: JSON stringified Record<ReadingAidType, boolean>
 */
export function saveToggleStates(language: string, states: Record<string, boolean>): void {
  try {
    localStorage.setItem(`${STORAGE_KEY_PREFIX}${language}`, JSON.stringify(states));
    notifyDesktopAppearance();
  } catch (e) {
    clientDegraded('reading_aids', 'save_preferences', 'storage_unavailable', e);
  }
}

/**
 * Loads toggle states from localStorage.
 * If not found, corrupted, or localStorage unavailable → returns all aids enabled.
 * Only returns state for aids in the availableAids list.
 */
export function loadToggleStates(language: string, availableAids: ReadingAidType[]): Record<string, boolean> {
  const defaults: Record<string, boolean> = {};
  for (const aid of availableAids) {
    defaults[aid] = true; // Default: all enabled
  }

  try {
    const raw = localStorage.getItem(`${STORAGE_KEY_PREFIX}${language}`);
    if (!raw) return defaults;

    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'object' || parsed === null) return defaults;

    // Merge: use stored values for known aids, default for new/unknown aids
    const result: Record<string, boolean> = { ...defaults };
    for (const aid of availableAids) {
      if (typeof parsed[aid] === 'boolean') {
        result[aid] = parsed[aid];
      }
    }
    return result;
  } catch (e) {
    clientDegraded('reading_aids', 'load_preferences', 'storage_unavailable', e);
    return defaults;
  }
}
