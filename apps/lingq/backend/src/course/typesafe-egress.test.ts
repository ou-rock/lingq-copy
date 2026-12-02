// 第二批出站收敛：course/typesafe.ts（Jev/System One）接入 egressFetch 的回归。
// 网络全部 stub，不依赖外网/真实代理；key 一律用假 fixture，不读真实配置。
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { EnvHttpProxyAgent } from 'undici';
import { judge, noul } from './typesafe';
import { getLastEgress } from '../ai/egress';

const ENV_KEYS = [
  'LANGROCK_EGRESS', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
  'TYPESAFE_API_KEY', 'TYPESAFE_CONFIG_PATH', 'TYPESAFE_TIMEOUT_MS', 'TYPESAFE_BASE_URL',
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

// 模拟 undici 的网络层失败：TypeError('fetch failed') + cause.code（真实形状）。
function networkFailure(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`simulated ${code}`), { code }),
  });
}

function stubFetch(handler: (url: string, init: any) => Response | Error | Promise<Response>) {
  const fn = vi.fn(async (url: any, init: any) => {
    const r = await handler(String(url), init);
    if (r instanceof Error) throw r;
    return r;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const noulResponse = (value: number) => Response.json({
  model: 'jev-latest',
  answers: { q: { type: 'noul', noul: value } },
  usage: { input_tokens: 10, output_tokens: 5 },
});

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  // 假 key + 不存在的配置文件：绝不读真实 var/course/typesafe.json。
  process.env.TYPESAFE_API_KEY = 'fixture-typesafe-key';
  process.env.TYPESAFE_CONFIG_PATH = '/tmp/lingq-typesafe-egress-absent.json';
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

describe('typesafe × egress', () => {
  it('默认 direct：不附加 dispatcher，判定契约不变（noul 概率原样返回）', async () => {
    const fn = stubFetch(() => noulResponse(0.7));
    const r = await noul('Bahn 是德语常用词', '判断理解概率');
    expect(r.noul).toBe(0.7);
    expect(fn).toHaveBeenCalledTimes(1);
    const [url, init] = fn.mock.calls[0];
    expect(String(url)).toBe('https://api.typesafe.ai/v1/systemone');
    expect(init.dispatcher).toBeUndefined();
    expect(init.headers.Authorization).toBe('Bearer fixture-typesafe-key');
    // 调用方自带 signal（TYPESAFE_TIMEOUT_MS 口径）原样尊重。
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(getLastEgress()).toMatchObject({ mode: 'direct', route: 'direct', host: 'api.typesafe.ai', ok: true });
  });

  it('proxy：附加 EnvHttpProxyAgent 作为 per-request dispatcher', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    const fn = stubFetch(() => noulResponse(0.4));
    await noul('proxy 模式判定', '判断理解概率');
    expect(fn.mock.calls[0][1].dispatcher).toBeInstanceOf(EnvHttpProxyAgent);
    expect(getLastEgress()).toMatchObject({ mode: 'proxy', route: 'proxy', ok: true });
  });

  it('网络层失败：对外仍是既有笼统 TypeError，cause 链保留真实错误码', async () => {
    stubFetch(() => networkFailure('ECONNRESET'));
    const err: any = await judge('网络失败判定', { q: { type: 'noul', instructions: 'x' } }).catch((e) => e);
    expect(err).toBeInstanceOf(TypeError);
    expect(err.message).toBe('无法连接到 TypeSafe 服务');
    // 对外文案不带网络细节；诊断在 cause 链（TypeError → egress 归一 NETWORK →
    // 原始 cause.code）与 getLastEgress()。
    expect(err.message).not.toContain('ECONNRESET');
    expect(err.cause?.code).toBe('NETWORK');
    expect(err.cause?.cause?.code).toBe('ECONNRESET');
    expect(getLastEgress()).toMatchObject({ route: 'direct', ok: false, causeCode: 'ECONNRESET' });
  });

  it('超时：仍走既有 TimeoutError 分支（文案不变），不被归一成 NETWORK', async () => {
    process.env.TYPESAFE_TIMEOUT_MS = '30';
    stubFetch((_url, init) => new Promise<Response>((_resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(init.signal.reason));
    }));
    const err: any = await judge('超时判定', { q: { type: 'noul', instructions: 'x' } }).catch((e) => e);
    expect(err).toBeInstanceOf(DOMException);
    expect(err.name).toBe('TimeoutError');
    expect(err.message).toBe('TypeSafe 请求超时');
  });

  it('HTTP 错误不是出口问题：既有 HTTP_<status> 契约不变', async () => {
    stubFetch(() => new Response('upstream', { status: 503 }));
    await expect(judge('http 错误判定', { q: { type: 'noul', instructions: 'x' } }))
      .rejects.toMatchObject({ code: 'HTTP_503' });
    expect(getLastEgress()).toMatchObject({ ok: true });
  });
});