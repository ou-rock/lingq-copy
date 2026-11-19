/**
 * Shared LLM client failover.
 *
 * DeepSeek's endpoint needs a proxy from mainland China and has had outages, so
 * the same models hosted on Volcengine Ark act as a fallback. These tests pin
 * the ordering, the failover trigger, and the request shape both providers need.
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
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

  it('falls over when DeepSeek returns empty content', async () => {
    // An empty body is a failure as far as callers are concerned.
    const f = vi.fn()
      .mockResolvedValueOnce(ok(''))
      .mockResolvedValueOnce(ok('recovered'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('recovered');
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
