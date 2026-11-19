import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { getDatabase, closeDatabase } from '../db/database';
import {
  getImmersionSettings,
  setImmersionSettings,
  checkImmersionEligibility,
  getImmersionDefinition,
  getLevel3PlusCount,
} from './immersion-service';
import { updateWordStatus } from './vocabulary-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-immersion-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('Immersion Service', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = getTempDbPath();
    getDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) {
        fs.rmdirSync(dir);
      }
    }
  });

  describe('getImmersionSettings', () => {
    it('should return default settings when nothing is configured', () => {
      const settings = getImmersionSettings('japanese');
      expect(settings.language).toBe('japanese');
      expect(settings.enabled).toBe(false);
      expect(settings.threshold).toBe(50);
    });

    it('should return saved settings after configuration', () => {
      // Set up enough vocabulary to enable
      for (let i = 0; i < 30; i++) {
        updateWordStatus(`word${i}`, 'german', 3);
      }
      setImmersionSettings('german', true, 30);

      const settings = getImmersionSettings('german');
      expect(settings.language).toBe('german');
      expect(settings.enabled).toBe(true);
      expect(settings.threshold).toBe(30);
    });

    it('should return language-specific settings independently', () => {
      // Set up enough vocabulary for german
      for (let i = 0; i < 20; i++) {
        updateWordStatus(`wort${i}`, 'german', 3);
      }
      setImmersionSettings('german', true, 20);
      setImmersionSettings('japanese', false, 100);

      const german = getImmersionSettings('german');
      const japanese = getImmersionSettings('japanese');

      expect(german.enabled).toBe(true);
      expect(german.threshold).toBe(20);
      expect(japanese.enabled).toBe(false);
      expect(japanese.threshold).toBe(100);
    });
  });

  describe('setImmersionSettings', () => {
    it('should successfully enable immersion mode when vocabulary meets threshold', () => {
      // Add enough Level 3+ words
      for (let i = 0; i < 10; i++) {
        updateWordStatus(`word${i}`, 'japanese', 3);
      }

      const result = setImmersionSettings('japanese', true, 10);
      expect(result.success).toBe(true);
      expect(result.error).toBeUndefined();
    });

    it('should fail to enable when vocabulary is below threshold', () => {
      // Only add 5 Level 3+ words, threshold is 10
      for (let i = 0; i < 5; i++) {
        updateWordStatus(`word${i}`, 'japanese', 3);
      }

      const result = setImmersionSettings('japanese', true, 10);
      expect(result.success).toBe(false);
      expect(result.error).toContain('5');
      expect(result.gap).toBe(5);
    });

    it('should always allow disabling immersion mode', () => {
      const result = setImmersionSettings('german', false, 50);
      expect(result.success).toBe(true);
    });

    it('should save the threshold even if enabling fails', () => {
      const result = setImmersionSettings('italian', true, 200);
      expect(result.success).toBe(false);

      const settings = getImmersionSettings('italian');
      expect(settings.threshold).toBe(200);
    });

    it('should not save enabled=true when eligibility check fails', () => {
      setImmersionSettings('cantonese', true, 100);

      const settings = getImmersionSettings('cantonese');
      expect(settings.enabled).toBe(false);
    });
  });

  describe('checkImmersionEligibility', () => {
    it('should return not eligible when vocabulary is below threshold', () => {
      // Add 3 Level 3+ words, default threshold is 50
      updateWordStatus('word1', 'japanese', 3);
      updateWordStatus('word2', 'japanese', 4);
      updateWordStatus('word3', 'japanese', 3);

      const result = checkImmersionEligibility('japanese');
      expect(result.eligible).toBe(false);
      expect(result.currentCount).toBe(3);
      expect(result.threshold).toBe(50);
      expect(result.gap).toBe(47);
    });

    it('should return eligible when vocabulary meets threshold', () => {
      // Set threshold to 5 first
      setImmersionSettings('german', false, 5);

      // Add 5 Level 3+ words
      for (let i = 0; i < 5; i++) {
        updateWordStatus(`wort${i}`, 'german', 3);
      }

      const result = checkImmersionEligibility('german');
      expect(result.eligible).toBe(true);
      expect(result.currentCount).toBe(5);
      expect(result.threshold).toBe(5);
      expect(result.gap).toBe(0);
    });

    it('should return eligible when vocabulary exceeds threshold', () => {
      setImmersionSettings('italian', false, 3);

      for (let i = 0; i < 10; i++) {
        updateWordStatus(`parola${i}`, 'italian', 4);
      }

      const result = checkImmersionEligibility('italian');
      expect(result.eligible).toBe(true);
      expect(result.currentCount).toBe(10);
      expect(result.gap).toBe(0);
    });

    it('should not count Level 1 or Level 2 words', () => {
      setImmersionSettings('japanese', false, 5);

      updateWordStatus('word1', 'japanese', 1);
      updateWordStatus('word2', 'japanese', 2);
      updateWordStatus('word3', 'japanese', 3);
      updateWordStatus('word4', 'japanese', 4);

      const result = checkImmersionEligibility('japanese');
      expect(result.currentCount).toBe(2); // Only Level 3 and Level 4
    });
  });

  describe('getLevel3PlusCount', () => {
    it('should return 0 when no words exist', () => {
      const count = getLevel3PlusCount('japanese');
      expect(count).toBe(0);
    });

    it('should count only Level 3 and Level 4 words', () => {
      updateWordStatus('word1', 'german', 1);
      updateWordStatus('word2', 'german', 2);
      updateWordStatus('word3', 'german', 3);
      updateWordStatus('word4', 'german', 4);
      updateWordStatus('word5', 'german', 3);

      const count = getLevel3PlusCount('german');
      expect(count).toBe(3); // word3, word4, word5
    });

    it('should only count words for the specified language', () => {
      updateWordStatus('word1', 'german', 3);
      updateWordStatus('word2', 'german', 4);
      updateWordStatus('word3', 'japanese', 3);
      updateWordStatus('word4', 'japanese', 4);
      updateWordStatus('word5', 'japanese', 4);

      expect(getLevel3PlusCount('german')).toBe(2);
      expect(getLevel3PlusCount('japanese')).toBe(3);
    });
  });

  describe('getImmersionDefinition', () => {
    it('should return null when no immersion definition exists', () => {
      updateWordStatus('test', 'japanese', 1);
      const result = getImmersionDefinition('test', 'japanese');
      expect(result).toBeNull();
    });

    it('should return immersion definition when it exists and is valid', () => {
      const db = getDatabase();

      // Add Level 3+ words that make up the definition
      updateWordStatus('大きい', 'japanese', 3);
      updateWordStatus('物', 'japanese', 4);

      // Add an immersion definition using those words
      const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
      db.prepare(
        'INSERT INTO word_definitions (word_text, language, definition, is_immersion, created_at) VALUES (?, ?, ?, 1, ?)'
      ).run('巨大', 'japanese', '大きい 物', now);

      const result = getImmersionDefinition('巨大', 'japanese');
      expect(result).toBe('大きい 物');
    });

    it('should return null when immersion definition uses words below Level 3', () => {
      const db = getDatabase();

      // Only one word is Level 3+, the other is Level 2
      updateWordStatus('大きい', 'japanese', 3);
      updateWordStatus('物', 'japanese', 2); // Not Level 3+

      // Add an immersion definition that references Level 2 word
      const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
      db.prepare(
        'INSERT INTO word_definitions (word_text, language, definition, is_immersion, created_at) VALUES (?, ?, ?, 1, ?)'
      ).run('巨大', 'japanese', '大きい 物', now);

      const result = getImmersionDefinition('巨大', 'japanese');
      expect(result).toBeNull();
    });
  });
});
