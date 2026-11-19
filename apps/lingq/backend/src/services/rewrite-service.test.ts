/**
 * Tests for the 认知极简 rewrite service.
 *
 * The DeepSeek call is stubbed — these cover the parts that can break silently:
 * output cleaning, known-word selection, and the guard rails around
 * re-simplifying or rewriting empty lessons.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { cleanRewriteOutput, getKnownWords, simplifyLesson, TITLE_SUFFIX } from './rewrite-service';
import { getDatabase, closeDatabase } from '../db/database';
import { importText } from './import-service';
import path from 'path';
import fs from 'fs';
import os from 'os';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-rewrite-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('cleanRewriteOutput', () => {
  it('strips a fenced code block wrapper', () => {
    expect(cleanRewriteOutput('```\n彼女は窓のそばに立っていた。\n```')).toBe(
      '彼女は窓のそばに立っていた。'
    );
  });

  it('strips a language-tagged fence', () => {
    expect(cleanRewriteOutput('```japanese\n短い文です。\n```')).toBe('短い文です。');
  });

  it('removes echoed article and known tags', () => {
    expect(cleanRewriteOutput('<article>本文だけ残る</article>')).toBe('本文だけ残る');
  });

  it('drops a short leading meta line ending in a colon', () => {
    const raw = '改写后的文章：\n彼女は窓のそばに立っていた。';
    expect(cleanRewriteOutput(raw)).toBe('彼女は窓のそばに立っていた。');
  });

  it('keeps a long first line even when it ends in a colon', () => {
    // Real prose can end in a colon; only short meta lines should be dropped.
    const long = '彼はこう言いました、そしてその言葉は長く心に残ることになったのです：';
    const raw = `${long}\n次の段落。`;
    expect(cleanRewriteOutput(raw)).toBe(`${long}\n次の段落。`);
  });

  it('preserves paragraph breaks but collapses excess blank lines', () => {
    expect(cleanRewriteOutput('一段目。\n\n\n\n二段目。')).toBe('一段目。\n\n二段目。');
  });

  it('returns an empty string for whitespace-only input', () => {
    expect(cleanRewriteOutput('   \n  \n ')).toBe('');
  });
});

/**
 * German is used for the DB-backed cases on purpose: it tokenizes on spaces,
 * so these tests don't need the async kuromoji/jieba initialization that
 * Japanese and Cantonese require at startup.
 */
describe('rewrite service with database', () => {
  let dbPath: string;

  beforeEach(() => {
    dbPath = getTempDbPath();
    getDatabase(dbPath);
  });

  afterEach(() => {
    closeDatabase();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  function insertWord(text: string, level: number, language = 'german') {
    getDatabase()
      .prepare(
        "INSERT INTO words (text, language, level, created_at, updated_at) VALUES (?, ?, ?, datetime('now'), datetime('now'))"
      )
      .run(text, language, level);
  }

  function stubDeepSeek(content: string) {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content } }] }),
    });
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  }

  describe('getKnownWords', () => {
    it('returns only words at level 3 or above', () => {
      insertWord('neu', 1);
      insertWord('lernend', 2);
      insertWord('fast', 3);
      insertWord('bekannt', 4);
      insertWord('ignoriert', 5);

      const known = getKnownWords('german');
      expect(known).toContain('fast');
      expect(known).toContain('bekannt');
      // Level 5 = ignored still counts as known, matching immersion-service
      expect(known).toContain('ignoriert');
      expect(known).not.toContain('neu');
      expect(known).not.toContain('lernend');
    });

    it('does not leak words from another language', () => {
      insertWord('Haus', 4, 'german');
      insertWord('casa', 4, 'italian');

      expect(getKnownWords('german')).toContain('Haus');
      expect(getKnownWords('german')).not.toContain('casa');
      expect(getKnownWords('italian')).toContain('casa');
    });

    it('honours the limit and prefers longer words', () => {
      insertWord('ab', 4);
      insertWord('abcdefghij', 4);
      insertWord('abcd', 4);

      const known = getKnownWords('german', 2);
      expect(known).toHaveLength(2);
      expect(known[0]).toBe('abcdefghij');
      expect(known).not.toContain('ab');
    });
  });

  describe('simplifyLesson', () => {
    it('rejects a missing lesson with 404', async () => {
      await expect(simplifyLesson('does-not-exist')).rejects.toMatchObject({ status: 404 });
    });

    it('refuses to re-simplify an already simplified lesson', async () => {
      const lesson = importText('Ein Satz.', 'german', `Titel${TITLE_SUFFIX}`);
      await expect(simplifyLesson(lesson.id)).rejects.toMatchObject({ status: 400 });
    });

    it('creates a new lesson and leaves the original untouched', async () => {
      const source = 'Ein sehr komplizierter und langer Satz mit vielen Nebensaetzen.';
      const original = importText(source, 'german', 'Originaltitel');
      stubDeepSeek('Ein kurzer Satz.');

      const result = await simplifyLesson(original.id);

      expect(result.lesson.id).not.toBe(original.id);
      expect(result.lesson.title).toBe(`Originaltitel${TITLE_SUFFIX}`);
      expect(result.lesson.content).toBe('Ein kurzer Satz.');
      expect(result.lesson.language).toBe('german');
      expect(result.truncated).toBe(false);

      const row = getDatabase()
        .prepare('SELECT title, content FROM lessons WHERE id = ?')
        .get(original.id) as { title: string; content: string } | undefined;
      expect(row?.title).toBe('Originaltitel');
      expect(row?.content).toBe(source);
    });

    it('sends the known-word list and the article in tagged form', async () => {
      insertWord('bekannt', 4);
      const lesson = importText('Originaltext.', 'german', 'Titel');
      const fetchMock = stubDeepSeek('Neuer Text.');

      const result = await simplifyLesson(lesson.id);

      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      const userMsg = body.messages.find((m: any) => m.role === 'user').content;
      expect(userMsg).toContain('<known>');
      expect(userMsg).toContain('bekannt');
      expect(userMsg).toContain('<article>Originaltext.</article>');

      // Prompt must be written in the target language, not Chinese
      const systemMsg = body.messages.find((m: any) => m.role === 'system').content;
      expect(systemMsg).toContain('Vereinfachen');

      // Rewriting a whole article is reasoning-heavy — the stronger model applies
      expect(body.model).toBe('deepseek-v4-pro');
      expect(result.knownWordCount).toBe(1);
    });

    it('registers the rewritten vocabulary so the new lesson is readable', async () => {
      const lesson = importText('Originaltext hier.', 'german', 'Titel');
      stubDeepSeek('Ganz neues Wort.');

      const created = await simplifyLesson(lesson.id);

      const tokens = getDatabase()
        .prepare('SELECT text FROM lesson_tokens WHERE lesson_id = ? ORDER BY position')
        .all(created.lesson.id) as { text: string }[];
      expect(tokens.map((t) => t.text)).toContain('neues');
    });

    it('flags truncation for an over-long article', async () => {
      // Import now splits anything over 5000 chars into multiple lessons, so no
      // imported lesson can exceed MAX_INPUT_CHARS (6000). Truncation survives as
      // a backstop for lessons stored before that split existed, so write the
      // over-long content straight to the row to exercise that path.
      const lesson = importText('Ein Satz.', 'german', 'Langer Titel');
      const long = 'Ein Satz. '.repeat(800);
      getDatabase()
        .prepare('UPDATE lessons SET content = ? WHERE id = ?')
        .run(long, lesson.id);

      const fetchMock = stubDeepSeek('Kurz.');

      const result = await simplifyLesson(lesson.id);

      expect(result.truncated).toBe(true);
      const body = JSON.parse(fetchMock.mock.calls[0][1].body);
      const userMsg = body.messages.find((m: any) => m.role === 'user').content;
      // The article payload must be capped, not sent whole
      expect(userMsg.length).toBeLessThan(long.length);
    });

    it('surfaces a clear error when the model returns nothing usable', async () => {
      const lesson = importText('Originaltext.', 'german', 'Titel');
      stubDeepSeek('```\n\n```');

      await expect(simplifyLesson(lesson.id)).rejects.toThrow(/为空|重试/);
    });

    it('reports an API failure without creating a lesson', async () => {
      const lesson = importText('Originaltext.', 'german', 'Titel');
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: false,
          status: 429,
          text: async () => 'rate limited',
        })
      );

      await expect(simplifyLesson(lesson.id)).rejects.toThrow(/HTTP 429/);

      const count = getDatabase().prepare('SELECT COUNT(*) as c FROM lessons').get() as { c: number };
      expect(count.c).toBe(1); // only the original
    });

    it('reuses an existing simplified version instead of calling the API again', async () => {
      const original = importText('Ein langer Satz hier.', 'german', 'Titel');
      const fetchMock = stubDeepSeek('Ein kurzer Satz.');

      const first = await simplifyLesson(original.id);
      expect(first.reused).toBe(false);
      expect(fetchMock).toHaveBeenCalledTimes(1);

      // Second click: same lesson comes back, no further quota spent.
      const second = await simplifyLesson(original.id);
      expect(second.reused).toBe(true);
      expect(second.lesson.id).toBe(first.lesson.id);
      expect(second.usage).toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('does not create a duplicate lesson on a repeated simplify', async () => {
      const original = importText('Ein langer Satz hier.', 'german', 'Titel');
      stubDeepSeek('Ein kurzer Satz.');

      await simplifyLesson(original.id);
      await simplifyLesson(original.id);
      await simplifyLesson(original.id);

      const count = getDatabase()
        .prepare("SELECT COUNT(*) c FROM lessons WHERE title LIKE '%认知极简版%'")
        .get() as { c: number };
      expect(count.c).toBe(1);
    });

    it('reports token usage from the API response', async () => {
      const lesson = importText('Originaltext hier.', 'german', 'Titel');
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'Neuer Text hier.' }, finish_reason: 'stop' }],
            usage: {
              prompt_tokens: 4854,
              completion_tokens: 615,
              total_tokens: 5469,
              prompt_cache_hit_tokens: 4736,
            },
          }),
        })
      );

      const result = await simplifyLesson(lesson.id);
      expect(result.usage).toEqual({
        promptTokens: 4854,
        completionTokens: 615,
        totalTokens: 5469,
        cachedTokens: 4736,
      });
    });

    it('reports the output ratio so a summarized rewrite is detectable', async () => {
      const source = 'Ein Satz. '.repeat(40); // 400 chars
      const lesson = importText(source, 'german', 'Titel');
      stubDeepSeek('Kurz.'); // ~1% of the input

      const result = await simplifyLesson(lesson.id);
      expect(result.outputRatio).toBeLessThan(0.4);
    });

    it('reports a healthy ratio for a normal rewrite', async () => {
      // A real rewrite shortens the text somewhat but keeps every idea, so the
      // ratio lands well above the summarization threshold.
      const source = 'Ein sehr langer und komplizierter Satz hier. '.repeat(10);
      const lesson = importText(source, 'german', 'Titel');
      stubDeepSeek('Ein kurzer Satz hier. '.repeat(16));

      const result = await simplifyLesson(lesson.id);
      expect(result.outputRatio).toBeGreaterThan(0.4);
    });

    it('does not create a lesson when the request times out', async () => {
      const lesson = importText('Originaltext.', 'german', 'Titel');
      vi.stubGlobal(
        'fetch',
        vi.fn().mockRejectedValue(Object.assign(new Error('aborted'), { name: 'AbortError' }))
      );

      await expect(simplifyLesson(lesson.id)).rejects.toThrow(/超时/);

      const count = getDatabase().prepare('SELECT COUNT(*) as c FROM lessons').get() as { c: number };
      expect(count.c).toBe(1);
    });
  });
});
