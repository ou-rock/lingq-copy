import { describe, it, expect, beforeEach, vi } from 'vitest';
import { saveToggleStates, loadToggleStates, ReadingAidType } from './reading-aids-storage';

describe('reading-aids-storage', () => {
  let store: Record<string, string>;

  beforeEach(() => {
    store = {};
    const localStorageMock = {
      getItem: vi.fn((key: string) => store[key] ?? null),
      setItem: vi.fn((key: string, value: string) => { store[key] = value; }),
      removeItem: vi.fn((key: string) => { delete store[key]; }),
      clear: vi.fn(() => { store = {}; }),
      get length() { return Object.keys(store).length; },
      key: vi.fn((i: number) => Object.keys(store)[i] ?? null),
    };
    vi.stubGlobal('localStorage', localStorageMock);
  });

  describe('saveToggleStates', () => {
    it('saves states as JSON under the correct key', () => {
      const states = { levelColor: true, furigana: false };
      saveToggleStates('japanese', states);
      expect(store['reading-aids-japanese']).toBe(JSON.stringify(states));
    });

    it('handles localStorage.setItem throwing without crashing', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('localStorage', {
        getItem: vi.fn(),
        setItem: vi.fn(() => { throw new Error('QuotaExceeded'); }),
        removeItem: vi.fn(),
        clear: vi.fn(),
      });

      expect(() => saveToggleStates('japanese', { levelColor: true })).not.toThrow();
      expect(warnSpy).toHaveBeenCalledTimes(1);
      const line = String(warnSpy.mock.calls[0][0]);
      expect(JSON.parse(line)).toMatchObject({
        service: 'lingq-web', level: 'warn', code: 'CLIENT_DEGRADED', operation: 'save_preferences',
      });
      expect(line).not.toContain('QuotaExceeded');
      warnSpy.mockRestore();
    });
  });

  describe('loadToggleStates', () => {
    const availableAids: ReadingAidType[] = ['levelColor', 'furigana', 'posHighlight'];

    it('returns all-enabled defaults when no stored data exists', () => {
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,
        furigana: true,
        posHighlight: true,
      });
    });

    it('round-trips saved states correctly', () => {
      const states = { levelColor: true, furigana: false, posHighlight: true };
      saveToggleStates('japanese', states);
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual(states);
    });

    it('defaults to all-enabled when stored data is corrupted JSON', () => {
      store['reading-aids-japanese'] = 'not-valid-json{{{';
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,
        furigana: true,
        posHighlight: true,
      });
    });

    it('defaults to all-enabled when stored data is a non-object (string)', () => {
      store['reading-aids-japanese'] = '"just a string"';
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,
        furigana: true,
        posHighlight: true,
      });
    });

    it('defaults to all-enabled when stored data is null JSON', () => {
      store['reading-aids-japanese'] = 'null';
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,
        furigana: true,
        posHighlight: true,
      });
    });

    it('defaults new aids to true when stored data has partial entries', () => {
      // Only levelColor was stored previously; furigana and posHighlight are new
      store['reading-aids-japanese'] = JSON.stringify({ levelColor: false });
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: false,
        furigana: true,
        posHighlight: true,
      });
    });

    it('ignores stored aids not in the availableAids list', () => {
      store['reading-aids-japanese'] = JSON.stringify({
        levelColor: false,
        furigana: true,
        posHighlight: false,
        bionic: true, // not in availableAids for japanese
      });
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: false,
        furigana: true,
        posHighlight: false,
      });
      expect(result).not.toHaveProperty('bionic');
    });

    it('ignores non-boolean values in stored data and uses defaults', () => {
      store['reading-aids-japanese'] = JSON.stringify({
        levelColor: 'yes',
        furigana: 42,
        posHighlight: false,
      });
      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,     // 'yes' is not boolean, defaults to true
        furigana: true,       // 42 is not boolean, defaults to true
        posHighlight: false,  // valid boolean
      });
    });

    it('handles localStorage.getItem throwing gracefully', () => {
      const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
      vi.stubGlobal('localStorage', {
        getItem: vi.fn(() => { throw new Error('SecurityError'); }),
        setItem: vi.fn(),
        removeItem: vi.fn(),
        clear: vi.fn(),
      });

      const result = loadToggleStates('japanese', availableAids);
      expect(result).toEqual({
        levelColor: true,
        furigana: true,
        posHighlight: true,
      });
      expect(warnSpy).toHaveBeenCalled();
      warnSpy.mockRestore();
    });

    it('uses separate storage per language', () => {
      saveToggleStates('japanese', { levelColor: false, furigana: true, posHighlight: true });
      saveToggleStates('german', { levelColor: true, bionic: false, morpheme: true });

      const japaneseResult = loadToggleStates('japanese', ['levelColor', 'furigana', 'posHighlight']);
      expect(japaneseResult).toEqual({ levelColor: false, furigana: true, posHighlight: true });

      const germanResult = loadToggleStates('german', ['levelColor', 'bionic', 'morpheme']);
      expect(germanResult).toEqual({ levelColor: true, bionic: false, morpheme: true });
    });
  });
});
