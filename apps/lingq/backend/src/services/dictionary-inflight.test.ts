import fs from 'node:fs';
import os from 'node:os';
import { join } from 'node:path';
import express from 'express';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import vocabulary from '../routes/vocabulary';
import { lookupWord } from './dictionary-service';
import { flushTranslationCache, getCachedWordDefinitions, setCachedWordDefinitions } from './translation-cache';
import { closeDatabase, getDatabase } from '../db/database';
import { attachUserContext, SESSION_COOKIE_NAME } from '../middleware/auth';
import { createSession, createUser } from './auth-service';

let tmpDataDir = '';

function gate() {
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; });
  return { pending, release };
}

const isJisho = (url: string) => url.startsWith('https://jisho.org/');
function success(url: string, meaning = 'fixture definition') {
  return Response.json(isJisho(url)
    ? { data: [{ senses: [{ english_definitions: [meaning] }] }] }
    : { choices: [{ message: { content: meaning } }] });
}

beforeEach(() => {
  tmpDataDir = fs.mkdtempSync(join(os.tmpdir(), 'lingq-dict-inflight-'));
  vi.stubEnv('LINGQ_DATA_DIR', tmpDataDir);
  vi.stubEnv('DEEPSEEK_API_KEY', 'dictionary-test-fixture');
  vi.stubEnv('ARK_API_KEY', '');
  vi.stubEnv('STEPFUN_API_KEY', '');
  vi.stubEnv('STEPFUN_CONFIG_PATH', join(__dirname, 'fixtures', 'absent-dictionary-config.json'));
});

afterEach(() => {
  flushTranslationCache();
  closeDatabase();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  if (tmpDataDir) {
    fs.rmSync(tmpDataDir, { recursive: true, force: true });
    tmpDataDir = '';
  }
});

describe('concurrent dictionary lookups', () => {
  it('shares every source for one lookup, including retries during a cold request', async () => {
    const hold = gate();
    const fetch = vi.fn(async (url: string) => {
      await hold.pending;
      return success(url);
    });
    vi.stubGlobal('fetch', fetch);
    const cold = lookupWord('same-pending', 'japanese');
    const copies = Array.from({ length: 19 }, (_, i) => lookupWord('same-pending', 'japanese', i % 2 === 0));
    expect(fetch.mock.calls.filter(([url]) => isJisho(url))).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => !isJisho(url))).toHaveLength(1);
    hold.release();
    const [first, ...rest] = await Promise.all([cold, ...copies]);
    expect(first.map(row => row.definitions)).toEqual([['fixture definition'], ['fixture definition'], []]);
    expect(rest).toEqual(Array(copies.length).fill(first));
    expect(await lookupWord('same-pending', 'japanese', true)).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('starts other words and languages immediately and keeps their results independent', async () => {
    const hold = gate();
    vi.stubGlobal('fetch', vi.fn(async (url: string, options: RequestInit) => {
      const term = isJisho(url) ? new URL(url).searchParams.get('keyword') : String(options.body);
      if (term?.includes('slow-fixture') && !term.includes('德语')) {
        await hold.pending;
        return success(url, 'slow Japanese');
      }
      return success(url, 'independent');
    }));
    const slow = lookupWord('slow-fixture', 'japanese');
    const others = await Promise.all([
      lookupWord('fast-fixture', 'japanese'), lookupWord('slow-fixture', 'german'),
    ]);
    expect(others.map(result => result[0].definitions)).toEqual([['independent'], ['independent']]);
    hold.release();
    expect((await slow)[0].definitions).toEqual(['slow Japanese']);
    expect(await lookupWord('slow-fixture', 'german')).toEqual(others[1]);
    expect(await lookupWord('fast-fixture', 'japanese')).toEqual(others[0]);
    expect(globalThis.fetch).toHaveBeenCalledTimes(5);
  });

  it('coalesces retries, can retry another failure and keeps the last successful result', async () => {
    const hold = gate();
    let healthy = false;
    const fetch = vi.fn(async (url: string) => {
      if (isJisho(url) && !healthy) return new Response(null, { status: 503 });
      if (healthy) await hold.pending;
      return success(url, 'recovered');
    });
    vi.stubGlobal('fetch', fetch);
    const word = 'retry-failure';
    const error = await lookupWord(word, 'japanese');
    expect(error[0].error).toContain('503');
    const failedAgain = await Promise.all([lookupWord(word, 'japanese', true), lookupWord(word, 'japanese', true)]);
    expect(failedAgain).toEqual([error, error]);
    expect(fetch).toHaveBeenCalledTimes(4);
    healthy = true;
    const retry = lookupWord(word, 'japanese', true);
    const secondRetry = lookupWord(word, 'japanese', true);
    expect(await lookupWord(word, 'japanese')).toEqual(error);
    expect(fetch).toHaveBeenCalledTimes(6);
    hold.release();
    const [recovered, duplicate] = await Promise.all([retry, secondRetry]);
    expect(recovered[0].definitions).toEqual(['recovered']);
    expect(duplicate).toEqual(recovered);
    expect(await lookupWord(word, 'japanese')).toEqual(recovered);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('can recover from an unconfigured provider as soon as it is enabled and retried', async () => {
    vi.stubEnv('DEEPSEEK_API_KEY', '');
    const fetch = vi.fn(async (url: string) => success(url));
    vi.stubGlobal('fetch', fetch);
    const word = 'no-provider';
    const previous = await lookupWord(word, 'german');
    expect(previous[0].error).toContain('未配置');
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv('DEEPSEEK_API_KEY', 'now-configured-fixture');
    const [first, second] = await Promise.all([lookupWord(word, 'german', true), lookupWord(word, 'german', true)]);
    expect(first[0].definitions).toEqual(['fixture definition']);
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('keeps provider bodies, headers and network messages out of shared HTTP error responses and cached results', async () => {
    vi.stubEnv('ARK_API_KEY', 'dictionary-test-fixture');
    vi.stubEnv('STEPFUN_API_KEY', 'dictionary-test-fixture');
    const hold = gate();
    const bothArrived = gate();
    let arrivals = 0;
    let healthy = false;
    getDatabase(':memory:');
    const sessions = ['first', 'second', 'third'].map(name => {
      const user = createUser('fixture-private-' + name, 'dictionary-fixture-password');
      return SESSION_COOKIE_NAME + '=' + createSession(user.id);
    });
    const app = express();
    app.use(attachUserContext);
    app.use('/api', (_req, _res, next) => {
      if (++arrivals === 2) bothArrived.release();
      next();
    }, vocabulary);
    const fetch = vi.fn(async (url: string) => {
      await hold.pending;
      if (healthy) return success(url);
      if (isJisho(url)) throw new Error('fixture-private-network-message');
      return new Response('fixture-private-key fixture-private-prompt', {
        status: 429, headers: { 'x-debug': 'fixture-private-header' },
      });
    });
    vi.stubGlobal('fetch', fetch);
    const endpoint = '/api/dictionary/japanese/http-shared-error';
    const ask = (cookie: string) => request(app).get(endpoint).set('Cookie', cookie).expect(200);
    const batch = Promise.all([ask(sessions[0]), ask(sessions[1])]);
    await bothArrived.pending;
    hold.release();
    const [first, second] = await batch;
    const cached = await ask(sessions[2]);
    expect(first.body[0]).toMatchObject({ definitions: [], error: '(查询失败：无法连接 Jisho，请重试)' });
    expect(first.body[1]).toMatchObject({ definitions: [], error: '(查询失败：AI 翻译服务返回 HTTP 429，请重试)' });
    for (const response of [first, second, cached]) {
      expect(response.body).toEqual(first.body);
      expect(response.text).not.toContain('fixture-private');
      for (const cookie of sessions) expect(response.text).not.toContain(cookie.split('=')[1]);
    }
    expect(fetch).toHaveBeenCalledTimes(4);
    healthy = true;
    const fresh = await request(app).get(endpoint).set('Cookie', sessions[0]).query({ retry: 1 }).expect(200);
    expect(fresh.body[1].definitions).toEqual(['fixture definition']);
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it('treats a response without a usable definition as retryable', async () => {
    const fetch = vi.fn().mockResolvedValueOnce(success('model', 'x'.repeat(100)))
      .mockResolvedValueOnce(success('model', 'usable'));
    vi.stubGlobal('fetch', fetch);
    const word = 'invalid-gloss';
    const first = await lookupWord(word, 'german');
    expect(first[0].error).toContain('请重试');
    expect(await lookupWord(word, 'german')).toEqual(first);
    expect((await lookupWord(word, 'german', true))[0].definitions).toEqual(['usable']);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('releases the shared lookup when either response body stalls and allows recovery', async () => {
    vi.useFakeTimers();
    const fetch = vi.fn(async (_url: string, { signal }: RequestInit) => ({
      ok: true, status: 200,
      json: () => new Promise((_resolve, reject) => {
        signal!.addEventListener('abort', () => reject(signal!.reason), { once: true });
      }),
    }));
    vi.stubGlobal('fetch', fetch);
    const word = 'stalled-body';
    const requests = Promise.all([lookupWord(word, 'japanese'), lookupWord(word, 'japanese')]);
    await vi.advanceTimersByTimeAsync(20_000);
    const [first, second] = await requests;
    expect(first[0].error).toContain('超时');
    expect(first[1].error).toContain('20000ms');
    expect(second).toEqual(first);
    expect(fetch).toHaveBeenCalledTimes(2);
    vi.stubGlobal('fetch', vi.fn(async (url: string) => success(url)));
    expect((await lookupWord(word, 'japanese', true))[0].definitions).toEqual(['fixture definition']);
    expect(globalThis.fetch).toHaveBeenCalledTimes(2);
  });

  it('clears the in-flight entry after an unexpected lookup exception', async () => {
    const invalid = String.fromCharCode(0xd800);
    const [first, duplicate] = await Promise.allSettled([lookupWord(invalid, 'japanese'), lookupWord(invalid, 'japanese')]);
    const [retry] = await Promise.allSettled([lookupWord(invalid, 'japanese')]);
    if (first.status !== 'rejected' || duplicate.status !== 'rejected' || retry.status !== 'rejected') {
      throw new Error('Expected malformed words to reject');
    }
    expect(first.reason).toBeInstanceOf(URIError);
    expect(duplicate.reason).toBe(first.reason);
    expect(retry.reason).not.toBe(first.reason);
  });

  it('does not read or write repo var/reader/translation-cache.json under Vitest when LINGQ_DATA_DIR is unset', () => {
    vi.stubEnv('LINGQ_DATA_DIR', '');
    const repoCachePath = join(__dirname, '..', '..', '..', '..', 'var', 'reader', 'translation-cache.json');
    const before = fs.existsSync(repoCachePath) ? fs.readFileSync(repoCachePath, 'utf-8') : null;
    const probeKey = 'vitest-isolation-probe-' + Date.now();
    expect(getCachedWordDefinitions('japanese', '重ね')).toBeNull();
    setCachedWordDefinitions('japanese', probeKey, ['probe-def']);
    flushTranslationCache();
    expect(getCachedWordDefinitions('japanese', probeKey)).toEqual(['probe-def']);
    const after = fs.existsSync(repoCachePath) ? fs.readFileSync(repoCachePath, 'utf-8') : null;
    expect(after).toBe(before);
  });
});
