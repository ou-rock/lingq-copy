// 统一出站层（ai/egress.ts）测试：三种模式、错误归一文案、超时兜底、NO_PROXY。
// 网络全部 stub 或只打本机临时端口回环服务器，不依赖外网/真实代理。
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import http from 'node:http';
import { EnvHttpProxyAgent } from 'undici';
import { egressFetch, egressMode, getLastEgress } from './egress';

// 代理 env 与模式 env 的隔离：beforeEach 清空，afterAll 还原，避免污染其他测试文件。
const ENV_KEYS = [
  'LANGROCK_EGRESS', 'LANGROCK_EGRESS_TIMEOUT_MS',
  'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

// 模拟 undici 的网络层失败：TypeError('fetch failed') + cause.code（真实形状）。
function networkFailure(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`simulated ${code}`), { code }),
  });
}

function stubFetch(handler: (url: string, init: any) => Response | Error) {
  const fn = vi.fn(async (url: any, init: any) => {
    const r = handler(String(url), init);
    if (r instanceof Error) throw r;
    return r;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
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

describe('模式选择', () => {
  it('默认 direct：不附加 per-request dispatcher（跟随全局，不覆盖 preload 注入）', async () => {
    const fn = stubFetch(() => new Response('ok'));
    expect(egressMode()).toBe('direct');
    await egressFetch('https://example.com/x');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1].dispatcher).toBeUndefined();
    expect(getLastEgress()).toMatchObject({ mode: 'direct', route: 'direct', ok: true });
  });

  it('未知模式值按 direct 兜底（稳定性第一，不玩隐式魔法）', async () => {
    process.env.LANGROCK_EGRESS = 'magic';
    const fn = stubFetch(() => new Response('ok'));
    expect(egressMode()).toBe('direct');
    await egressFetch('https://example.com/x');
    expect(fn.mock.calls[0][1].dispatcher).toBeUndefined();
  });

  it('proxy：附加 EnvHttpProxyAgent 作为 per-request dispatcher', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    const fn = stubFetch(() => new Response('ok'));
    await egressFetch('https://example.com/x');
    expect(fn.mock.calls[0][1].dispatcher).toBeInstanceOf(EnvHttpProxyAgent);
    expect(getLastEgress()).toMatchObject({ mode: 'proxy', route: 'proxy', ok: true });
  });

  it('auto 未配代理 env：等价 direct，失败也不重试', async () => {
    process.env.LANGROCK_EGRESS = 'auto';
    const fn = stubFetch(() => networkFailure('ECONNRESET'));
    await expect(egressFetch('https://example.com/x')).rejects.toMatchObject({ code: 'NETWORK' });
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn.mock.calls[0][1].dispatcher).toBeUndefined();
  });
});

describe('auto 回退', () => {
  beforeEach(() => {
    process.env.LANGROCK_EGRESS = 'auto';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
  });

  it('直连网络层失败 → 改走代理重试一次，并记录实际出口', async () => {
    const fn = stubFetch((_url, init) =>
      init.dispatcher ? new Response('via-proxy') : networkFailure('ECONNRESET'));
    const res = await egressFetch('https://example.com/x');
    expect(await res.text()).toBe('via-proxy');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn.mock.calls[0][1].dispatcher).toBeUndefined();
    expect(fn.mock.calls[1][1].dispatcher).toBeInstanceOf(EnvHttpProxyAgent);
    expect(getLastEgress()).toMatchObject({ mode: 'auto', route: 'proxy', ok: true });
  });

  it('直连成功 → 不重试，出口记录 direct', async () => {
    const fn = stubFetch(() => new Response('ok'));
    await egressFetch('https://example.com/x');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getLastEgress()).toMatchObject({ mode: 'auto', route: 'direct', ok: true });
  });

  it('超时/中止不触发代理重试，原样上抛（保留 adapter 的超时文案分支）', async () => {
    const abort = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    const fn = stubFetch(() => abort);
    await expect(egressFetch('https://example.com/x')).rejects.toBe(abort);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('HTTP 错误响应不是网络层失败：原样返回，不重试', async () => {
    const fn = stubFetch(() => new Response('upstream error', { status: 500 }));
    const res = await egressFetch('https://example.com/x');
    expect(res.status).toBe(500);
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('错误归一', () => {
  it('网络错误文案带 cause.code 与实际出口，code=NETWORK，cause 链保留', async () => {
    const fn = stubFetch(() => networkFailure('ECONNRESET'));
    const err: any = await egressFetch('https://api.stepfun.com/v1/audio/speech').catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('NETWORK');
    expect(err.message).toContain('ECONNRESET');
    expect(err.message).toContain('出口=direct');
    expect(err.message).toContain('api.stepfun.com');
    // 下游 transcriptapi 的 err?.cause?.code 读法必须继续可用。
    expect(err.cause?.code).toBe('ECONNRESET');
    expect(fn).toHaveBeenCalledTimes(1);
    expect(getLastEgress()).toMatchObject({ route: 'direct', ok: false, causeCode: 'ECONNRESET' });
  });

  it('ENOTFOUND 同样归一（DNS 劫持/断网场景）', async () => {
    stubFetch(() => networkFailure('ENOTFOUND'));
    const err: any = await egressFetch('https://transcriptapi.com/api/v2/youtube/search').catch((e) => e);
    expect(err.code).toBe('NETWORK');
    expect(err.message).toContain('ENOTFOUND');
    expect(err.message).toContain('出口=direct');
  });

  it('proxy 模式失败时文案标注 出口=proxy', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    stubFetch(() => networkFailure('ETIMEDOUT'));
    const err: any = await egressFetch('https://example.com/x').catch((e) => e);
    expect(err.message).toContain('ETIMEDOUT');
    expect(err.message).toContain('出口=proxy');
    expect(err.egress).toBe('proxy');
  });
});

describe('超时兜底', () => {
  it('调用方没带 signal 时补统一超时（AbortSignal）', async () => {
    const fn = stubFetch(() => new Response('ok'));
    await egressFetch('https://example.com/x');
    expect(fn.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('调用方自带 signal 时原样尊重（各 adapter 超时口径不变）', async () => {
    const controller = new AbortController();
    const fn = stubFetch(() => new Response('ok'));
    await egressFetch('https://example.com/x', { signal: controller.signal });
    expect(fn.mock.calls[0][1].signal).toBe(controller.signal);
  });
});

// NO_PROXY 语义用真实 undici 派发验证：本机回环服务器 + 不可达代理地址。
// 若 NO_PROXY 生效，请求绕过代理直连回环成功；不生效则会被绕进不可达代理而失败。
describe('NO_PROXY 放行回环（真实本机服务器，不出网）', () => {
  let server: http.Server;
  let port = 0;

  beforeAll(async () => {
    server = http.createServer((_req, res) => { res.writeHead(200); res.end('pong'); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    port = (server.address() as any).port;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('proxy 模式 + NO_PROXY=127.0.0.1：回环自调用不被绕进代理', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTP_PROXY = 'http://127.0.0.1:1'; // 不可达代理：绕进去必失败
    process.env.HTTPS_PROXY = 'http://127.0.0.1:1';
    process.env.NO_PROXY = '127.0.0.1,localhost';
    const res = await egressFetch(`http://127.0.0.1:${port}/ping`);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('pong');
  });

  it('对照组：不设 NO_PROXY 时同一请求被绕进不可达代理 → 归一为 NETWORK', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTP_PROXY = 'http://127.0.0.1:1';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:1';
    const err: any = await egressFetch(`http://127.0.0.1:${port}/ping`).catch((e) => e);
    expect(err).toBeInstanceOf(Error);
    expect(err.code).toBe('NETWORK');
    expect(err.message).toContain('出口=proxy');
    expect(err.causeCode).toBe('ECONNREFUSED');
  });
});