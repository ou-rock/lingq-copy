import { createServer } from 'node:http';
import { join } from 'node:path';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chat } from './llm-client';
import { chat as capabilityChat } from '../ai/capabilities/chat';
import { capabilityStatus, getAdapters } from '../ai/registry';
import { expandContexts } from '../course/context-expand';
import { analyzeTextDemand, judgeComprehension } from '../course/comprehension';
import { localChatConfig, LOCAL_CHAT_LABEL } from '../ai/local-chat';
import app from '../server';
import { closeDatabase, getDatabase } from '../db/database';
import { createSession, createUser } from './auth-service';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { getOrCreateGistQuiz } from '../course/lib/gist-quiz';

const prompt = { system: 'system', user: 'user' };
const sentence = { text: 'Ich fahre zur Arbeit.', scene: '通勤', level: 1 };
const ok = (content: string) => ({ choices: [{ message: { content }, finish_reason: 'stop' }] });

describe('server-managed local chat', () => {
  beforeEach(() => {
    vi.stubEnv('LANGROCK_CHAT_MODE', 'local');
    vi.stubEnv('LANGROCK_LOCAL_CHAT_BASE_URL', 'http://127.0.0.1:8080/v1/');
    vi.stubEnv('LANGROCK_LOCAL_CHAT_MODEL', 'fixture-model');
    vi.stubEnv('LANGROCK_LOCAL_CHAT_API_KEY', '');
    vi.stubEnv('DEEPSEEK_API_KEY', 'fixture-cloud');
    vi.stubEnv('TYPESAFE_API_KEY', 'fixture-decision');
    vi.stubEnv('AI_CONFIG_PATH', join(__dirname, 'fixtures', 'absent-local-ai.json'));
    vi.stubEnv('STEPFUN_CONFIG_PATH', join(__dirname, 'fixtures', 'absent-local-speech.json'));
  });
  afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

  it('sends Course prompts to a live loopback completion endpoint without vendor extensions or mandatory tokens', async () => {
    const calls: Array<{ path?: string; auth?: string; body: any }> = [];
    const server = createServer(async (req, res) => {
      let raw = '';
      for await (const chunk of req) raw += chunk;
      calls.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(raw) });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ok(JSON.stringify({ sentences: [sentence] }))));
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('missing fixture port');
      const origin = 'http://127.0.0.1:' + address.port;
      vi.stubEnv('LANGROCK_LOCAL_CHAT_BASE_URL', origin);
      const result = await expandContexts({ lang: 'de', surface: 'fahren', noCache: true });
      expect(result).toMatchObject({ available: true, provider: LOCAL_CHAT_LABEL, sentences: [sentence] });
      vi.stubEnv('LANGROCK_LOCAL_CHAT_BASE_URL', origin + '/v1/');
      vi.stubEnv('LANGROCK_LOCAL_CHAT_API_KEY', 'fixture-local');
      await capabilityChat(prompt);
      expect(calls.map(c => c.path)).toEqual(['/v1/chat/completions', '/v1/chat/completions']);
      expect(calls.map(c => c.auth)).toEqual([undefined, 'Bearer fixture-local']);
      expect(calls[0].body.messages[1].content).toContain('fahren');
      expect(calls[1].body).toEqual({
        model: 'fixture-model', messages: [{ role: 'system', content: 'system' }, { role: 'user', content: 'user' }],
        temperature: 0.1, max_tokens: 800, stream: false,
      });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(err => err ? reject(err) : resolve()));
    }
  });

  it('limits status and all chat attempts to local mode, including upstream errors and redirects', async () => {
    const fetch = vi.fn().mockResolvedValue(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    expect(capabilityStatus().find(c => c.capability === 'chat')?.availableProviders).toEqual(['local-chat']);
    expect(getAdapters().some(a => a.id === 'deepseek')).toBe(false);
    await expect(chat({ ...prompt, stepfunModel: 'cloud-model' })).rejects.toMatchObject({ status: 502, upstreamStatus: 503 });
    fetch.mockResolvedValue(new Response(null, { status: 307, headers: { Location: 'https://example.invalid' } }));
    await expect(capabilityChat(prompt)).rejects.toMatchObject({ status: 502, upstreamStatus: 307 });
    expect(fetch.mock.calls.map(([url, init]) => [url, init.redirect])).toEqual([
      ['http://127.0.0.1:8080/v1/chat/completions', 'manual'], ['http://127.0.0.1:8080/v1/chat/completions', 'manual'],
    ]);
  });

  it('publishes the active provider only to signed-in settings clients and enforces server-managed configuration', async () => {
    vi.stubEnv('LANGROCK_LOCAL_CHAT_API_KEY', 'fixture-local-secret');
    getDatabase(':memory:');
    try {
      const account = createUser('chat-settings', 'test-settings-password');
      const cookie = SESSION_COOKIE_NAME + '=' + createSession(account.id);
      await request(app).get('/api/settings/ai').expect(401);
      const settings = await request(app).get('/api/settings/ai').set('Cookie', cookie).expect(200);
      expect(settings.body.providers).toContainEqual(expect.objectContaining({
        id: 'local-chat', serverManaged: true, configured: true, fields: [], maskedKey: '',
      }));
      expect(settings.text).not.toMatch(/127\.0\.0\.1|fixture-local-secret/);
      await request(app).put('/api/settings/ai/providers/local-chat').set('Cookie', cookie)
        .send({ baseUrl: 'https://example.invalid', enabled: false }).expect(403);
    } finally { closeDatabase(); }
  });

  it.each(['', 'garbage', 'file:///local', 'http://secret@localhost', 'http://localhost?token=x', 'http://localhost/#secret'])(
    'rejects incomplete or invalid configuration without contacting a provider (%s)', async base => {
      vi.stubEnv('LANGROCK_LOCAL_CHAT_BASE_URL', base);
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      await expect(chat(prompt)).rejects.toMatchObject({ status: 500 });
      expect(fetch).not.toHaveBeenCalled();
      expect(localChatConfig()).toBeNull();
      expect(capabilityStatus().find(c => c.capability === 'chat')?.availableProviders).toEqual([]);
    },
  );

  it('keeps course automatic decisions on the local host even when the specialist cloud key exists', async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(Response.json(ok('{"Bahn":{"understands":0.8,"effort":"light"}}')))
      .mockResolvedValueOnce(Response.json(ok('{"domains":["tech"],"syntaxDemand":0.7}')))
      .mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const input = { lang: 'de', known: ['Zug'], items: [{ key: 'bahn', surface: 'Bahn', tokens: ['bahn'], kind: 'word' as const, readerLevel: 2 }], noCache: true };
    const result = await judgeComprehension(input);
    expect(result.verdicts.bahn).toMatchObject({ source: 'local-chat', understands: 0.8 });
    const profile = await analyzeTextDemand({ lang: 'de', id: '', sentences: [{ text: 'Beispiel.' }], noCache: true });
    expect(profile).toMatchObject({ source: 'local-chat', domains: ['tech'], syntaxDemand: 0.7 });
    expect((await judgeComprehension(input)).verdicts.bahn.source).toBe('heuristic');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(3).fill('http://127.0.0.1:8080/v1/chat/completions'));
  });

  it('uses local chat for the course gist quiz and the deterministic quiz when the model is unavailable', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(Response.json(ok(JSON.stringify({
      question: '文章主要谈什么？', options: ['通勤', '饮食', '阅读', '假期'], answerIndex: 0, explanation: '描写通勤。',
    })))).mockResolvedValueOnce(new Response(null, { status: 503 }));
    vi.stubGlobal('fetch', fetch);
    const input = { lang: 'de', id: '', sentences: [{ text: 'Ich fahre mit dem Zug zur Arbeit.' }], noCache: true };
    expect((await getOrCreateGistQuiz(input)).source).toBe('llm');
    expect((await getOrCreateGistQuiz(input)).source).toBe('heuristic');
    expect(fetch.mock.calls.map(([url]) => url)).toEqual(Array(2).fill('http://127.0.0.1:8080/v1/chat/completions'));
  });

  it('retains normal cloud routing when local selection is absent', async () => {
    vi.stubEnv('LANGROCK_CHAT_MODE', '');
    const fetch = vi.fn().mockResolvedValue(Response.json(ok(JSON.stringify({ sentences: [sentence] }))));
    vi.stubGlobal('fetch', fetch);
    const result = await expandContexts({ lang: 'de', surface: 'fahren', noCache: true });
    expect(result).toMatchObject({ available: true, provider: 'DeepSeek', sentences: [sentence] });
    expect(fetch.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions');
  });
});
