/**
 * Immersion definitions — target-language explanations built only from words the
 * learner already knows.
 *
 * This was previously unimplemented: `getImmersionDefinition` existed but was
 * never called and nothing generated a definition, so immersion mode silently
 * kept showing Chinese glosses.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import {
  generateImmersionDefinition,
  getOrCreateImmersionDefinition,
  getStoredImmersionDefinition,
  cleanDefinition,
} from './immersion-service';

describe('cleanDefinition', () => {
  it('takes only the first line', () => {
    expect(cleanDefinition('女の人\n二行目は捨てる')).toBe('女の人');
  });

  it('strips list markers', () => {
    expect(cleanDefinition('- 女の人')).toBe('女の人');
    expect(cleanDefinition('1. 女の人')).toBe('女の人');
  });

  it('strips CJK and ASCII quotes', () => {
    expect(cleanDefinition('「女の人」')).toBe('女の人');
    expect(cleanDefinition('"a woman"')).toBe('a woman');
  });

  it('returns empty for blank input', () => {
    expect(cleanDefinition('   ')).toBe('');
    expect(cleanDefinition('')).toBe('');
  });
});

describe('immersion definition generation', () => {
  let dbPath: string;

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-immersion-def-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);
    // A learner needs known vocabulary before immersion can work at all.
    const insert = getDatabase().prepare(
      "INSERT INTO words (text, language, level, created_at, updated_at) VALUES (?, 'japanese', 4, datetime('now'), datetime('now'))"
    );
    for (const w of ['女', '人', 'とても', '大きい', '建物']) insert.run(w);
  });

  afterEach(() => {
    closeDatabase();
    vi.unstubAllGlobals();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  function stub(content: string) {
    const f = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
      }),
    });
    vi.stubGlobal('fetch', f);
    return f;
  }

  it('generates and stores a target-language definition', async () => {
    stub('女の人');
    const def = await generateImmersionDefinition('彼女', 'japanese');
    expect(def).toBe('女の人');
    // Persisted so the next lookup costs nothing.
    expect(getStoredImmersionDefinition('彼女', 'japanese')).toBe('女の人');
  });

  it('writes the prompt in the target language, not Chinese', async () => {
    const f = stub('女の人');
    await generateImmersionDefinition('彼女', 'japanese');
    const body = JSON.parse(f.mock.calls[0][1].body);
    const system = body.messages[0].content;
    expect(system).toContain('日本語');
  });

  it('sends the learner known-word list', async () => {
    const f = stub('女の人');
    await generateImmersionDefinition('彼女', 'japanese');
    const user = JSON.parse(f.mock.calls[0][1].body).messages[1].content;
    expect(user).toContain('<known>');
    expect(user).toContain('建物');
    expect(user).toContain('<word>彼女</word>');
  });

  it('returns null when the model reports it cannot comply', async () => {
    // Falling back to Chinese here would defeat the whole point of immersion.
    stub('NG');
    expect(await generateImmersionDefinition('彼女', 'japanese')).toBeNull();
  });

  it('rejects a circular definition that reuses the word', async () => {
    stub('彼女は女の人');
    expect(await generateImmersionDefinition('彼女', 'japanese')).toBeNull();
  });

  it('returns null when the learner has no known words', async () => {
    getDatabase().prepare("DELETE FROM words WHERE language = 'japanese'").run();
    const f = stub('女の人');
    expect(await generateImmersionDefinition('彼女', 'japanese')).toBeNull();
    // No point spending a request with an empty vocabulary.
    expect(f).not.toHaveBeenCalled();
  });

  it('returns null rather than throwing when the API fails', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false, status: 500, text: async () => 'boom' }));
    expect(await generateImmersionDefinition('彼女', 'japanese')).toBeNull();
  });

  it('reuses a stored definition instead of calling the API again', async () => {
    const f = stub('女の人');
    await getOrCreateImmersionDefinition('彼女', 'japanese');
    expect(f).toHaveBeenCalledTimes(1);

    await getOrCreateImmersionDefinition('彼女', 'japanese');
    expect(f).toHaveBeenCalledTimes(1); // no second call
  });

  it('keeps definitions separate per language', async () => {
    stub('女の人');
    await generateImmersionDefinition('彼女', 'japanese');
    expect(getStoredImmersionDefinition('彼女', 'german')).toBeNull();
  });

  it('supports every target language', async () => {
    for (const lang of ['japanese', 'cantonese', 'german', 'italian', 'korean'] as const) {
      getDatabase().prepare(
        "INSERT INTO words (text, language, level, created_at, updated_at) VALUES ('x', ?, 4, datetime('now'), datetime('now'))"
      ).run(lang);
      const f = stub('erklärung');
      const def = await generateImmersionDefinition(`word-${lang}`, lang);
      expect(def, `${lang} should produce a definition`).toBe('erklärung');
      expect(f).toHaveBeenCalled();
    }
  });
});
