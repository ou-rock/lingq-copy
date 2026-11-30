/**
 * Shared LLM client failover.
 *
 * DeepSeek's endpoint needs a proxy from mainland China and has had outages, so
 * the same models hosted on Volcengine Ark act as a fallback. These tests pin
 * the ordering, the failover trigger, and the request shape both providers need.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import express from 'express';
import request from 'supertest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { log, requestLogging } from '../logging';
import { chat, describeProviders } from './llm-client';

const ORIGINAL_ENV = { ...process.env };

function ok(content: string) {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      choices: [{ message: { content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
    }),
  };
}

function fail(status = 500) {
  return { ok: false, status, text: async () => 'upstream error' };
}

/** Which provider a fetch call was aimed at. */
function targetOf(call: any): 'deepseek' | 'ark' {
  return String(call[0]).includes('ark.cn-beijing') ? 'ark' : 'deepseek';
}

describe('llm-client failover', () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = 'sk-test';
    process.env.ARK_API_KEY = 'ark-test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  it('uses DeepSeek first when both are configured', async () => {
    const f = vi.fn().mockResolvedValue(ok('早上好'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('早上好');
    expect(r.provider).toBe('DeepSeek');
    expect(f).toHaveBeenCalledTimes(1);
    expect(targetOf(f.mock.calls[0])).toBe('deepseek');
  });

  it('falls over to Ark when DeepSeek fails', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(fail(503))
      .mockResolvedValueOnce(ok('早上好'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('早上好');
    expect(r.provider).toBe('火山方舟');
    expect(f).toHaveBeenCalledTimes(2);
    expect(targetOf(f.mock.calls[1])).toBe('ark');
  });

  it('falls over when DeepSeek throws a network error', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(ok('ok'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('火山方舟');
  });

  it('records the failed provider and status without exposing upstream or learner text', async () => {
    process.env.LOG_LEVEL = 'debug';
    vi.stubGlobal('fetch', vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 429, text: async () => 'private-marker upstream' })
      .mockResolvedValueOnce(ok('private-marker model-output')));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      await chat({ system: 'private-marker prompt', user: 'private-marker draft', label: 'private-marker' });
      const failure = JSON.parse(warn.mock.calls[0][0]);
      expect(failure).toMatchObject({
        code: 'OPERATION_DEGRADED', component: 'deepseek', operation: 'llm-chat', statusCode: 429, attempt: 1,
      });
      expect(JSON.parse(info.mock.calls[0][0])).toMatchObject({ component: 'ark', attempt: 2 });
      expect(JSON.stringify([warn.mock.calls, info.mock.calls])).not.toContain('private-marker');
    } finally {
      warn.mockRestore();
      info.mockRestore();
    }
  });

  it('falls over when DeepSeek returns empty content', async () => {
    // An empty body is a failure as far as callers are concerned.
    const f = vi.fn()
      .mockResolvedValueOnce(ok(''))
      .mockResolvedValueOnce(ok('recovered'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('recovered');
  });

  it('counts both provider attempts under one HTTP request and keeps the request ID local', async () => {
    process.env.LOG_LEVEL = 'debug';
    process.env.LOG_SLOW_EXTERNAL_MS = '60000';
    const f = vi.fn().mockResolvedValueOnce(fail(503)).mockResolvedValueOnce(ok('private-marker'));
    vi.stubGlobal('fetch', f);
    const rows: Record<string, any>[] = [];
    const spies = (['error', 'debug', 'info', 'warn'] as const).map(method =>
      vi.spyOn(console, method).mockImplementation(line => rows.push(JSON.parse(line)))
    );
    try {
      const app = express();
      app.use(requestLogging(log, { mounts: [], quietRoutes: [] }));
      app.get('/chat', async (_req, res) => {
        const result = await chat({ system: 'private-marker', user: 'private-marker' });
        res.json(result.content);
      });
      const res = await request(app).get('/chat').expect(200);
      const dependencies = rows.filter(row => row.code.startsWith('EXTERNAL_'));
      expect(dependencies).toMatchObject([
        { code: 'EXTERNAL_FAILED', component: 'deepseek', operation: 'llm-chat', statusCode: 503 },
        { code: 'EXTERNAL_COMPLETED', component: 'ark', operation: 'llm-chat', statusCode: 200 },
      ]);
      expect(rows.find(row => row.code === 'HTTP_COMPLETED')).toMatchObject({ externalCount: 2 });
      expect(rows.find(row => row.code === 'OPERATION_COMPLETED')).not.toHaveProperty('durationMs');
      expect(rows.every(row => row.requestId === res.headers['x-request-id'])).toBe(true);
      for (const [, options] of f.mock.calls) {
        expect(new Headers(options.headers).has('x-request-id')).toBe(false);
      }
      expect(JSON.stringify(rows)).not.toContain('private-marker');
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('throws only after every provider fails', async () => {
    const f = vi.fn().mockResolvedValue(fail(500));
    vi.stubGlobal('fetch', f);

    await expect(chat({ system: 's', user: 'u' })).rejects.toMatchObject({ status: 502 });
    expect(f).toHaveBeenCalledTimes(2);
  });

  it('skips providers with no credentials', async () => {
    delete process.env.DEEPSEEK_API_KEY;
    const f = vi.fn().mockResolvedValue(ok('ark only'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('火山方舟');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('uses the configured StepFun key and preferred model for a new Reader material', async () => {
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.ARK_API_KEY;
    delete process.env.STEPFUN_API_KEY;
    delete process.env.STEPFUN_CHAT_MODEL;
    delete process.env.STEPFUN_BASE_URL;
    const directory = mkdtempSync(path.join(os.tmpdir(), 'langrock-provider-'));
    process.env.STEPFUN_CONFIG_PATH = path.join(directory, 'stepfun.json');
    writeFileSync(process.env.STEPFUN_CONFIG_PATH, JSON.stringify({ apiKey: 'fixture-local-provider-key' }));
    const f = vi.fn().mockResolvedValue(ok('Ein kurzer Text.'));
    vi.stubGlobal('fetch', f);
    try {
      const r = await chat({ system: 's', user: 'u', stepfunModel: 'step-1o-turbo-vision' });
      expect(r).toMatchObject({ provider: 'StepFun', model: 'step-1o-turbo-vision' });
      expect(f).toHaveBeenCalledTimes(1);
      expect(f.mock.calls[0][0]).toBe('https://api.stepfun.com/v1/chat/completions');
      expect(JSON.parse(f.mock.calls[0][1].body)).toMatchObject({ stream: false });
      expect(new Headers(f.mock.calls[0][1].headers).get('authorization')).toBe('Bearer fixture-local-provider-key');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('maps model tiers to each provider naming scheme', async () => {
    // Ark model IDs carry a date suffix; DeepSeek's do not.
    const f = vi.fn()
      .mockResolvedValueOnce(fail())
      .mockResolvedValueOnce(ok('x'));
    vi.stubGlobal('fetch', f);

    await chat({ system: 's', user: 'u', tier: 'pro' });

    expect(JSON.parse(f.mock.calls[0][1].body).model).toBe('deepseek-v4-pro');
    expect(JSON.parse(f.mock.calls[1][1].body).model).toBe('deepseek-v4-pro-260425');
  });

  it('always disables the chain of thought', async () => {
    // Measured: 88 of 90 completion tokens were reasoning for a 3-character
    // answer. Both providers accept this flag.
    const f = vi.fn().mockResolvedValue(ok('x'));
    vi.stubGlobal('fetch', f);

    await chat({ system: 's', user: 'u' });
    expect(JSON.parse(f.mock.calls[0][1].body).thinking).toEqual({ type: 'disabled' });
  });

  it('passes the system and user messages through unchanged', async () => {
    const f = vi.fn().mockResolvedValue(ok('x'));
    vi.stubGlobal('fetch', f);

    await chat({ system: 'SYS', user: 'USR' });
    const body = JSON.parse(f.mock.calls[0][1].body);
    expect(body.messages).toEqual([
      { role: 'system', content: 'SYS' },
      { role: 'user', content: 'USR' },
    ]);
  });

  it('reports a timeout rather than hanging', async () => {
    vi.stubGlobal('fetch', vi.fn().mockImplementation((_u: string, opts: any) =>
      new Promise((_res, rej) => {
        opts.signal?.addEventListener('abort', () =>
          rej(Object.assign(new Error('aborted'), { name: 'AbortError' }))
        );
      })
    ));

    await expect(chat({ system: 's', user: 'u', timeoutMs: 20 })).rejects.toThrow(/超时|失败/);
  });

  it('errors clearly when nothing is configured', async () => {
    delete process.env.DEEPSEEK_API_KEY;
    delete process.env.ARK_API_KEY;
    await expect(chat({ system: 's', user: 'u' })).rejects.toThrow(/未配置/);
  });
});

describe('describeProviders', () => {
  afterEach(() => { process.env = { ...ORIGINAL_ENV }; });

  it('names the primary and the fallback', () => {
    process.env.DEEPSEEK_API_KEY = 'a';
    process.env.ARK_API_KEY = 'b';
    expect(describeProviders()).toContain('备用');
  });

  it('flags when there is no fallback', () => {
    process.env.DEEPSEEK_API_KEY = 'a';
    delete process.env.ARK_API_KEY;
    expect(describeProviders()).toContain('未配置备用');
  });
});
