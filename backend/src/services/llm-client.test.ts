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
function targetOf(call: any): 'ling' | 'deepseek' | 'ark' {
  const url = String(call[0]);
  if (url.includes('ling-1t.ai')) return 'ling';
  if (url.includes('ark.cn-beijing')) return 'ark';
  return 'deepseek';
}

describe('llm-client failover', () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = 'sk-test';
    process.env.ARK_API_KEY = 'ark-test';
    process.env.LING1T_API_KEY = 'ling1t-test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  it('uses Ling-1T first among OpenAI providers when all are configured', async () => {
    const f = vi.fn().mockResolvedValue(ok('早上好'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('早上好');
    expect(r.provider).toBe('Ling-1T');
    expect(f).toHaveBeenCalledTimes(1);
    expect(targetOf(f.mock.calls[0])).toBe('ling');
  });

  it('falls over to DeepSeek when Ling-1T fails', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(fail(503))
      .mockResolvedValueOnce(ok('早上好'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('早上好');
    expect(r.provider).toBe('DeepSeek');
    expect(f).toHaveBeenCalledTimes(2);
    expect(targetOf(f.mock.calls[1])).toBe('deepseek');
  });

  it('falls over through all three OpenAI providers in order', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(fail(503))
      .mockResolvedValueOnce(fail(500))
      .mockResolvedValueOnce(ok('ark fallback'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.content).toBe('ark fallback');
    expect(r.provider).toBe('火山方舟');
    expect(f).toHaveBeenCalledTimes(3);
    expect(targetOf(f.mock.calls[0])).toBe('ling');
    expect(targetOf(f.mock.calls[1])).toBe('deepseek');
    expect(targetOf(f.mock.calls[2])).toBe('ark');
  });

  it('falls over when Ling-1T throws a network error', async () => {
    const f = vi.fn()
      .mockRejectedValueOnce(new Error('ECONNRESET'))
      .mockResolvedValueOnce(ok('ok'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('DeepSeek');
  });

  it('falls over when Ling-1T returns empty content', async () => {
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
    expect(f).toHaveBeenCalledTimes(3);
  });

  it('skips providers with no credentials', async () => {
    delete process.env.LING1T_API_KEY;
    delete process.env.DEEPSEEK_API_KEY;
    const f = vi.fn().mockResolvedValue(ok('ark only'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('火山方舟');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('maps model tiers to each provider naming scheme', async () => {
    // Ling-1T and Ark model IDs differ from DeepSeek's.
    const f = vi.fn()
      .mockResolvedValueOnce(fail())
      .mockResolvedValueOnce(fail())
      .mockResolvedValueOnce(ok('x'));
    vi.stubGlobal('fetch', f);

    await chat({ system: 's', user: 'u', tier: 'pro' });

    expect(JSON.parse(f.mock.calls[0][1].body).model).toBe('Ling-2.6-1T');
    expect(JSON.parse(f.mock.calls[1][1].body).model).toBe('deepseek-v4-pro');
    expect(JSON.parse(f.mock.calls[2][1].body).model).toBe('deepseek-v4-pro-260425');
  });

  it('always disables the chain of thought', async () => {
    // Measured: 88 of 90 completion tokens were reasoning for a 3-character
    // answer. All providers accept this flag.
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
    delete process.env.LING1T_API_KEY;
    await expect(chat({ system: 's', user: 'u' })).rejects.toThrow(/未配置/);
  });
});

describe('Anthropic-protocol provider', () => {
  beforeEach(() => {
    process.env.ANTHROPIC_AUTH_TOKEN = 'sk-anthropic-test';
    process.env.ANTHROPIC_BASE_URL = 'https://gateway.test/anthropic';
    // DeepSeek/Ark are also configured (placeholders from setup) so we can
    // assert Anthropic is preferred first and that failover reaches them.
  });

  /** Anthropic Messages API success body: content blocks of mixed type. */
  function okAnthropic(text: string) {
    return {
      ok: true,
      status: 200,
      json: async () => ({
        content: [
          { type: 'thinking', thinking: 'internal reasoning' },
          { type: 'text', text },
        ],
        stop_reason: 'end_turn',
        usage: {
          input_tokens: 12,
          output_tokens: 3,
          cache_read_input_tokens: 0,
        },
      }),
    };
  }

  it('is preferred over the OpenAI providers when configured', async () => {
    const f = vi.fn().mockResolvedValue(okAnthropic('收到'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('Anthropic');
    expect(r.content).toBe('收到');
    expect(f).toHaveBeenCalledTimes(1);
    expect(String(f.mock.calls[0][0]).endsWith('/v1/messages')).toBe(true);
  });

  it('authenticates with Bearer + anthropic-version, sends system as top-level', async () => {
    const f = vi.fn().mockResolvedValue(okAnthropic('ok'));
    vi.stubGlobal('fetch', f);

    await chat({ system: 'SYS', user: 'USR' });
    const [url, opts] = f.mock.calls[0];
    expect(opts.headers['Authorization']).toBe('Bearer sk-anthropic-test');
    expect(opts.headers['anthropic-version']).toBe('2023-06-01');
    const body = JSON.parse(opts.body);
    expect(body.system).toBe('SYS');
    expect(body.messages).toEqual([{ role: 'user', content: 'USR' }]);
    expect(body.thinking).toEqual({ type: 'disabled' });
  });

  it('parses text blocks and maps Anthropic usage/stop_reason', async () => {
    const f = vi.fn().mockResolvedValue(okAnthropic('hello'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.usage).toMatchObject({
      promptTokens: 12,
      completionTokens: 3,
      totalTokens: 15,
      cachedTokens: 0,
    });
    expect(r.finishReason).toBe('end_turn');
  });

  it('falls over to Ling-1T when the Anthropic gateway fails', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce({ ok: false, status: 502, text: async () => 'bad gateway' })
      .mockResolvedValueOnce(ok('recovered'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u' });
    expect(r.provider).toBe('Ling-1T');
    expect(r.content).toBe('recovered');
  });
});

describe('preferredProvider routing', () => {
  beforeEach(() => {
    process.env.DEEPSEEK_API_KEY = 'sk-test';
    process.env.ARK_API_KEY = 'ark-test';
    process.env.LING1T_API_KEY = 'ling1t-test';
  });

  afterEach(() => {
    process.env = { ...ORIGINAL_ENV };
    vi.unstubAllGlobals();
  });

  it('moves the preferred provider to the front', async () => {
    const f = vi.fn().mockResolvedValue(ok('ark reply'));
    vi.stubGlobal('fetch', f);

    // 默认序: Ling-1T → DeepSeek → Ark。指定 Ark 为首选后应首先调用 Ark。
    const r = await chat({ system: 's', user: 'u', preferredProvider: '火山方舟' });
    expect(r.provider).toBe('火山方舟');
    expect(targetOf(f.mock.calls[0])).toBe('ark');
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('falls over to next provider when preferred fails', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(fail(500))
      .mockResolvedValueOnce(ok('fallback'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u', preferredProvider: '火山方舟' });
    expect(r.provider).toBe('Ling-1T');
    expect(r.content).toBe('fallback');
    expect(targetOf(f.mock.calls[0])).toBe('ark');
    expect(targetOf(f.mock.calls[1])).toBe('ling');
  });

  it('silently ignores an unknown provider name', async () => {
    const f = vi.fn().mockResolvedValue(ok('default'));
    vi.stubGlobal('fetch', f);

    const r = await chat({ system: 's', user: 'u', preferredProvider: '不存在的服务' });
    // 不匹配的 preferredProvider 不影响默认序（Ling-1T 仍然在前）
    expect(r.provider).toBe('Ling-1T');
    expect(f).toHaveBeenCalledTimes(1);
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
    delete process.env.LING1T_API_KEY;
    expect(describeProviders()).toContain('未配置备用');
  });
});
