import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import app from '../server';
import { closeDatabase, getDatabase } from '../db/database';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { createSession, createUser } from './auth-service';
import { lookupWord } from './dictionary-service';
import { scanPhrasesForArticle } from './phrase-scanner-service';

let dbPath: string;
let authCookie: string;

beforeEach(() => {
  vi.stubEnv('LINGQ_DATA_DIR', '');
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-model-routing-'));
  dbPath = path.join(tempDir, 'test.db');
  getDatabase(dbPath);
  const user = createUser('model-user', 'password123');
  authCookie = `${SESSION_COOKIE_NAME}=${createSession(user.id)}`;
});

function mockDeepSeekResponse(content: string) {
  const fetchMock = vi.fn().mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content } }],
    }),
  } as Response);

  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

function getRequestBody(fetchMock: ReturnType<typeof vi.fn>) {
  const options = fetchMock.mock.calls[0]?.[1] as RequestInit;
  return JSON.parse(String(options.body));
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  closeDatabase();
  if (dbPath && fs.existsSync(dbPath)) {
    fs.unlinkSync(dbPath);
    fs.rmdirSync(path.dirname(dbPath));
  }
});

describe('DeepSeek model routing and prompts', () => {
  it('uses Flash for a dictionary lookup', async () => {
    const fetchMock = mockDeepSeekResponse('学习\n研习');
    const word = `lernen-${Date.now()}`;

    const results = await lookupWord(word, 'german');
    const body = getRequestBody(fetchMock);

    expect(body.model).toBe('deepseek-v4-flash');
    expect(body.temperature).toBe(0.1);
    expect(body.messages[0]).toMatchObject({ role: 'system' });
    expect(body.messages[0].content).toContain('双语词典编辑');
    expect(body.messages[1].content).toContain(`<term>${word}</term>`);
    expect(results[0].definitions).toEqual(['学习', '研习']);
  });

  it('uses Flash for sentence translation', async () => {
    const fetchMock = mockDeepSeekResponse('我今天学习德语。');

    const response = await request(app)
      .get('/api/translate/german')
      .set('Cookie', authCookie)
      .query({ text: 'Ich lerne heute Deutsch.' })
      .expect(200);
    const body = getRequestBody(fetchMock);

    expect(body.model).toBe('deepseek-v4-flash');
    expect(body.messages[0].content).toContain('只输出译文');
    expect(body.messages[1].content).toContain(
      '<sentence>Ich lerne heute Deutsch.</sentence>'
    );
    expect(response.body).toEqual({ translation: '我今天学习德语。', cached: false });
  });

  it('returns a retryable public error after malformed provider JSON and network failures', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-a');
    vi.stubEnv('ARK_API_KEY', 'fixture-b');
    vi.stubEnv('STEPFUN_API_KEY', 'fixture-c');
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(new Response('fixture-private-invalid-json', { status: 200 }))
      .mockRejectedValue(new Error('fixture-private-network-error'));
    vi.stubGlobal('fetch', fetchMock);
    const response = await request(app).get('/api/translate/german').set('Cookie', authCookie)
      .query({ text: 'fixture-private-sentence' }).expect(500);
    expect(response.body).toEqual({ error: '翻译暂时不可用，请重试' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(response.text).not.toContain('fixture-private');
  });

  it('uses Pro for phrase scanning and maps multi-token results', async () => {
    const fetchMock = mockDeepSeekResponse(JSON.stringify({
      phrases: [
        { phrase: 'Guten Morgen', meaning: '早上好' },
        { phrase: 'Guten Morgen', meaning: '重复项应被忽略' },
      ],
      properNouns: [{ text: 'New York', type: 'place' }],
    }));
    const tokens = ['Guten', 'Morgen', 'in', 'New', 'York'];

    const result = await scanPhrasesForArticle(tokens, 'german');
    const body = getRequestBody(fetchMock);

    expect(body.model).toBe('deepseek-v4-pro');
    expect(body.temperature).toBe(0.1);
    expect(body.messages[0].content).toContain('连续的 2-6 个 token');
    expect(body.messages[1].content).toContain(JSON.stringify(tokens));
    expect(result).toEqual({
      phrases: [{
        text: 'Guten Morgen',
        meaning: '早上好',
        startToken: 0,
        endToken: 1,
      }],
      properNouns: [{
        text: 'New York',
        type: 'place',
        tokenIndex: 3,
      }],
    });
  });
});
