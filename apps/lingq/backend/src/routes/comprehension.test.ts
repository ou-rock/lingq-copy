import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDatabase, closeDatabase } from '../db/database';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';
import * as comprehension from '../course/comprehension';
import * as llmClient from '../services/llm-client';
import app from '../server';

describe('GET /api/comprehension/:language/:word', () => {
  let tmpDir: string;
  let dbPath: string;
  let authCookie: string;
  let userId: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-word-comp-test-'));
    dbPath = path.join(tmpDir, 'test.db');
    process.env.TYPESAFE_CONFIG_PATH = path.join(tmpDir, 'typesafe.json');
    process.env.JEV_CACHE_DIR = path.join(tmpDir, 'jev-cache');

    const db = getDatabase(dbPath);
    const user = createUser('comp-user', 'password123');
    userId = user.id;
    authCookie = `${SESSION_COOKIE_NAME}=${createSession(user.id)}`;

    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, '食べる', 'japanese', 4, '2024-01-01 10:00:00', '2024-01-01 10:00:00');
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, 'ナイキ', 'japanese', 1, '2024-01-01 10:00:00', '2024-01-01 10:00:00');
  });

  afterEach(() => {
    vi.restoreAllMocks();
    closeDatabase();
    delete process.env.TYPESAFE_CONFIG_PATH;
    delete process.env.JEV_CACHE_DIR;
    if (tmpDir && fs.existsSync(tmpDir)) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('passes user known words to judgeComprehension and returns the Jev verdict', async () => {
    const spy = vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 1,
      knownRelevant: 1,
      model: 'jev-1.14.0',
      verdicts: {
        'ナイキ': {
          understands: 0.78,
          vocabCoverage: 0.78,
          effort: 'light',
          effortConfidence: 0.85,
          effortProbabilities: { light: 0.85 },
          source: 'jev',
          model: 'jev-1.14.0',
        },
      },
    });

    const res = await request(app)
      .get(`/api/comprehension/japanese/${encodeURIComponent('ナイキ')}`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(spy).toHaveBeenCalledTimes(1);
    const callArg = spy.mock.calls[0][0];
    expect(callArg.lang).toBe('ja');
    expect([...callArg.known]).toEqual(['食べる']);
    expect(callArg.items[0]).toMatchObject({
      key: 'ナイキ',
      surface: 'ナイキ',
      kind: 'word',
      readerLevel: 1,
    });

    expect(res.body).toEqual({
      word: 'ナイキ',
      language: 'japanese',
      understands: 0.78,
      effort: 'light',
      source: 'jev',
      model: 'jev-1.14.0',
      available: true,
      error: null,
    });
  });

  it('rejects unsupported languages with 400', async () => {
    await request(app)
      .get('/api/comprehension/klingon/test')
      .set('Cookie', authCookie)
      .expect(400);
  });

  it('batch-evaluates words via POST /api/comprehension/:language/batch', async () => {
    const spy = vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 1,
      knownRelevant: 1,
      model: 'jev-1.14.0',
      verdicts: {
        'に': {
          understands: 0.79,
          vocabCoverage: 0.79,
          effort: 'light',
          effortConfidence: 0.8,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
        '大学': {
          understands: 0.83,
          vocabCoverage: 0.83,
          effort: 'light',
          effortConfidence: 0.85,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
      },
    });

    const res = await request(app)
      .post('/api/comprehension/japanese/batch')
      .set('Cookie', authCookie)
      .send({ items: [{ word: 'に' }, { word: '大学' }] })
      .expect(200);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(res.body.available).toBe(true);
    expect(res.body.results['に'].understands).toBe(0.79);
    expect(res.body.results['大学'].understands).toBe(0.83);
  });

  it('flags low-understanding high-impact words as key blockers when articleText is supplied', async () => {
    vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 1,
      knownRelevant: 1,
      model: 'jev-1.14.0',
      verdicts: {
        '創業': {
          understands: 0.25,
          vocabCoverage: 0.25,
          effort: 'intensive',
          effortConfidence: 0.9,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
        '大学': {
          understands: 0.83,
          vocabCoverage: 0.83,
          effort: 'light',
          effortConfidence: 0.85,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
      },
    });
    const impactSpy = vi.spyOn(comprehension, 'judgeArticleImpact').mockResolvedValue({
      available: true,
      verdicts: {
        '創業': { impact: 0.88, source: 'jev' },
      },
    });

    const res = await request(app)
      .post('/api/comprehension/japanese/batch')
      .set('Cookie', authCookie)
      .send({
        articleTitle: 'ナイキ創業の伝説',
        articleText: 'ナイキの創業は大学時代の出会いから始まった。',
        items: [
          { word: '創業', count: 3, partOfSpeech: '名詞' },
          { word: '大学', count: 1, partOfSpeech: '名詞' },
        ],
      })
      .expect(200);

    expect(impactSpy).toHaveBeenCalledTimes(1);
    expect(res.body.results['創業'].impact).toBe(0.88);
    expect(res.body.results['創業'].isKeyBlocker).toBe(true);
    expect(res.body.results['大学'].isKeyBlocker).toBeUndefined();
  });

  it('strips SRT timestamps and chunks judgeArticleImpact cleanly', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'impact-srt-'));
    const cfg = path.join(tmp, 'typesafe.json');
    fs.writeFileSync(cfg, JSON.stringify({ apiKey: 'test-key', baseUrl: 'https://typesafe.test', model: 'jev-latest' }));
    const prevCfg = process.env.TYPESAFE_CONFIG_PATH;
    process.env.TYPESAFE_CONFIG_PATH = cfg;
    let capturedBody: any = null;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({
        model: 'jev-1.14.0',
        answers: { '創業': { type: 'noul', noul: 0.82 } },
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }));
    try {
      const res = await comprehension.judgeArticleImpact({
        lang: 'ja',
        title: 'ナイキの伝説',
        excerpt: '1\n00:00:00,190-->00:00:05,110\nナイキの創業物語。\n2\n00:00:05,110-->00:00:10,000\nシューズが売れた。',
        items: [{ key: '創業', surface: '創業', count: 4, inTitle: false, partOfSpeech: '名詞' }],
        noCache: true,
      });
      expect(res.available).toBe(true);
      expect(res.verdicts['創業'].impact).toBe(0.82);
      expect(capturedBody.state.article_excerpt).not.toContain('-->');
      expect(capturedBody.state.article_excerpt).toContain('ナイキの創業物語');
      expect(capturedBody.questions['創業'].instructions).toContain('"創業"');
    } finally {
      vi.unstubAllGlobals();
      process.env.TYPESAFE_CONFIG_PATH = prevCfg;
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('aggregates sibling parts (1/3..3/3) and scales impactLimit with series length', async () => {
    const db = getDatabase();
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('p1', userId, 'ナイキの伝説 (1/3)', 'japanese', 'ナイキの創業が始まった。', '2024-01-01 10:00:00');
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('p2', userId, 'ナイキの伝説 (2/3)', 'japanese', '創業と契約の話。', '2024-01-01 10:01:00');
    db.prepare('INSERT INTO lessons (id, user_id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run('p3', userId, 'ナイキの伝説 (3/3)', 'japanese', '創業後の成長。', '2024-01-01 10:02:00');
    for (const [lid, pos] of [['p1', 0], ['p2', 0], ['p3', 0]] as const) {
      db.prepare('INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)')
        .run(lid, '創業', pos, 0);
    }

    vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true, error: null, knownTruncated: false, knownSent: 1, knownRelevant: 1, model: 'jev-1.14.0',
      verdicts: {
        '創業': { understands: 0.25, vocabCoverage: 0.25, effort: 'intensive', effortConfidence: 0.9, effortProbabilities: {}, source: 'jev', model: 'jev-1.14.0' },
      },
    });
    const impactSpy = vi.spyOn(comprehension, 'judgeArticleImpact').mockResolvedValue({
      available: true,
      verdicts: { '創業': { impact: 0.85, source: 'jev' } },
    });

    const res = await request(app)
      .post('/api/comprehension/japanese/batch')
      .set('Cookie', authCookie)
      .send({
        lessonId: 'p1',
        items: [{ word: '創業', count: 1, partOfSpeech: '名詞' }],
      })
      .expect(200);

    expect(res.body.seriesInfo.totalParts).toBe(3);
    expect(res.body.results['創業'].seriesCount).toBe(3);
    expect(res.body.results['創業'].partsAppeared).toBe(3);
    expect(impactSpy.mock.calls[0][0].items[0]).toMatchObject({ seriesCount: 3, partsAppeared: 3, totalParts: 3 });
  });

  it('batch-updates word statuses atomically via PUT /api/words/batch-status', async () => {
    const res = await request(app)
      .put('/api/words/batch-status')
      .set('Cookie', authCookie)
      .send({ language: 'japanese', level: 4, words: ['に', '大学'] })
      .expect(200);

    expect(res.body.updated).toBe(2);
    const db = getDatabase();
    const rows = db.prepare(
      `SELECT text, level FROM words WHERE user_id = ? AND language = 'japanese' AND text IN ('に', '大学') ORDER BY text`
    ).all(userId) as { text: string; level: number }[];
    expect(rows).toEqual([
      { text: 'に', level: 4 },
      { text: '大学', level: 4 },
    ]);
  });

  it('resolves single-word readerLevel with lowercase and baseForm fallback', async () => {
    const db = getDatabase();
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(userId, 'universität', 'german', 3, '2024-01-01 10:00:00', '2024-01-01 10:00:00');

    const spy = vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 0,
      knownRelevant: 0,
      model: 'jev-1.14.0',
      verdicts: {
        'universität': {
          understands: 0.88,
          vocabCoverage: 0.88,
          effort: 'light',
          effortConfidence: 0.8,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
        '食べる': {
          understands: 0.96,
          vocabCoverage: 0.96,
          effort: 'skip',
          effortConfidence: 0.95,
          effortProbabilities: {},
          source: 'jev',
          model: 'jev-1.14.0',
        },
      },
    });

    await request(app)
      .get(`/api/comprehension/german/${encodeURIComponent('Universität')}`)
      .set('Cookie', authCookie)
      .expect(200);
    expect(spy.mock.calls[0][0].items[0].readerLevel).toBe(3);

    await request(app)
      .get(`/api/comprehension/japanese/${encodeURIComponent('食べた')}?baseForm=${encodeURIComponent('食べる')}`)
      .set('Cookie', authCookie)
      .expect(200);
    expect(spy.mock.calls[1][0].items[0].readerLevel).toBe(4);
  });

  it('matches readerLevel between single-word and /batch even with duplicate case-only rows', async () => {
    const db = getDatabase();
    db.prepare('INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, 'Bank', 'german', 3, '2024-01-01 10:00:00', '2024-01-01 10:00:00');
    db.prepare('INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, 'bank', 'german', 1, '2024-01-01 10:01:00', '2024-01-01 10:01:00');
    db.prepare('INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, 'Essen', 'german', 4, '2024-01-01 10:02:00', '2024-01-01 10:02:00');
    db.prepare('INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(userId, 'essen', 'german', 2, '2024-01-01 10:03:00', '2024-01-01 10:03:00');

    const spy = vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 1,
      knownRelevant: 1,
      model: 'jev-1.14.0',
      verdicts: {
        bank: { understands: 0.5, vocabCoverage: 0.5, effort: 'normal', effortConfidence: 0.7, effortProbabilities: {}, source: 'jev' },
        BANK: { understands: 0.5, vocabCoverage: 0.5, effort: 'normal', effortConfidence: 0.7, effortProbabilities: {}, source: 'jev' },
        essen: { understands: 0.9, vocabCoverage: 0.9, effort: 'light', effortConfidence: 0.9, effortProbabilities: {}, source: 'jev' },
        aß: { understands: 0.9, vocabCoverage: 0.9, effort: 'light', effortConfidence: 0.9, effortProbabilities: {}, source: 'jev' },
      },
    });

    await request(app)
      .get('/api/comprehension/german/BANK')
      .set('Cookie', authCookie)
      .expect(200);
    await request(app)
      .get(`/api/comprehension/german/${encodeURIComponent('aß')}?baseForm=Essen`)
      .set('Cookie', authCookie)
      .expect(200);
    await request(app)
      .post('/api/comprehension/german/batch')
      .set('Cookie', authCookie)
      .send({ items: [{ word: 'BANK' }, { word: 'aß', baseForm: 'Essen' }] })
      .expect(200);

    const singleBankLevel = spy.mock.calls[0][0].items[0].readerLevel;
    const singleBaseLevel = spy.mock.calls[1][0].items[0].readerLevel;
    const batchItems = spy.mock.calls[2][0].items;
    expect(singleBankLevel).toBe(1);
    expect(batchItems.find(i => i.surface === 'BANK')?.readerLevel).toBe(1);
    expect(singleBaseLevel).toBe(4);
    expect(batchItems.find(i => i.surface === 'aß')?.readerLevel).toBe(4);
  });

  it('keeps inflected variants sharing the same baseForm distinct in /batch and enforces readerLevel < 4 for key blockers', async () => {
    const compSpy = vi.spyOn(comprehension, 'judgeComprehension').mockResolvedValue({
      available: true,
      error: null,
      knownTruncated: false,
      knownSent: 1,
      knownRelevant: 1,
      model: 'jev-1.14.0',
      verdicts: {
        '泳いだ': { understands: 0.35, vocabCoverage: 0.35, effort: 'normal', effortConfidence: 0.7, effortProbabilities: {}, source: 'jev' },
        '泳ぎます': { understands: 0.45, vocabCoverage: 0.45, effort: 'normal', effortConfidence: 0.7, effortProbabilities: {}, source: 'jev' },
        '食べる': { understands: 0.25, vocabCoverage: 0.25, effort: 'intensive', effortConfidence: 0.9, effortProbabilities: {}, source: 'jev' },
      },
    });
    const impactSpy = vi.spyOn(comprehension, 'judgeArticleImpact').mockResolvedValue({
      available: true,
      verdicts: {
        '泳いだ': { impact: 0.80, source: 'jev' },
        '泳ぎます': { impact: 0.65, source: 'jev' },
      },
    });

    const res = await request(app)
      .post('/api/comprehension/japanese/batch')
      .set('Cookie', authCookie)
      .send({
        articleTitle: '水泳',
        articleText: '泳いだ。泳ぎます。食べる。',
        items: [
          { word: '泳いだ', baseForm: '泳ぐ', count: 2, partOfSpeech: '動詞' },
          { word: '泳ぎます', baseForm: '泳ぐ', count: 1, partOfSpeech: '動詞' },
          { word: '食べる', baseForm: '食べる', count: 3, partOfSpeech: '動詞' }, // level=4 in DB
        ],
      })
      .expect(200);

    const passedKeys = compSpy.mock.calls[0][0].items.map(i => i.key);
    expect(new Set(passedKeys).size).toBe(3);
    expect(res.body.results['泳いだ'].understands).toBe(0.35);
    expect(res.body.results['泳ぎます'].understands).toBe(0.45);
    expect(res.body.results['泳いだ'].isKeyBlocker).toBe(true);
    expect(res.body.results['泳ぎます'].isKeyBlocker).toBe(true);
    // Level 4 word '食べる' must be excluded from impact evaluation and never flagged isKeyBlocker
    expect(impactSpy.mock.calls[0][0].items.map(i => i.word)).not.toContain('食べる');
    expect(res.body.results['食べる'].isKeyBlocker).toBeUndefined();
  });

  it('uses unified 20000ms timeout for GET /api/translate/:language', async () => {
    vi.stubEnv('LINGQ_DATA_DIR', tmpDir);
    const chatSpy = vi.spyOn(llmClient, 'chat').mockResolvedValue({
      content: '你好',
      provider: 'DeepSeek',
      model: 'deepseek-chat',
    });
    try {
      const res = await request(app)
        .get(`/api/translate/german?text=${encodeURIComponent('Guten Tag')}`)
        .set('Cookie', authCookie)
        .expect(200);
      expect(res.body.translation).toBe('你好');
      expect(chatSpy).toHaveBeenCalledWith(expect.objectContaining({ timeoutMs: 20_000 }));
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
