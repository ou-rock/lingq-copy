// 第二批出站收敛：dictionary-service（Jisho 抓取）接入 egressFetch 的回归。
// 网络全部 stub；对外文案必须保持笼统（词典结果跨读者缓存，只露 HTTP 状态码）。
// 注意 vitest.setup.ts 注入占位 LLM key：每次 lookup 除 jisho 外还会打 LLM 端点，
// 断言只挑 jisho 的调用（与 dictionary-cache-ttl.test.ts 同口径）。
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import { EnvHttpProxyAgent } from 'undici';
import { lookupWord } from './dictionary-service';
import { getLastEgress } from '../ai/egress';

const ENV_KEYS = [
  'LANGROCK_EGRESS', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

let wordSeq = 0;
/** 每个用例用独立词条，避开模块级 cache 的跨用例污染。 */
function freshWord(): string {
  wordSeq += 1;
  return `egress-dict-${wordSeq}`;
}

const isJishoCall = (input: unknown) => String(input).includes('jisho.org');

function jishoResponse() {
  return Response.json({ data: [{ senses: [{ english_definitions: ['hello'] }] }] });
}

function chatResponse() {
  return Response.json({ choices: [{ message: { content: '你好' }, finish_reason: 'stop' }] });
}

function networkFailure(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`simulated ${code}`), { code }),
  });
}

/** jisho 走指定结果，LLM 端点一律成功（隔离 AI 路径，聚焦词典抓取出口）。 */
function stubFetch(jisho: () => Response | Error) {
  const fn = vi.fn(async (url: any, init: any) => {
    if (!isJishoCall(url)) return chatResponse();
    const r = jisho();
    if (r instanceof Error) throw r;
    return r;
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

const jishoInit = (fn: ReturnType<typeof vi.fn>) =>
  fn.mock.calls.find(([url]) => isJishoCall(url))?.[1];

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  // 不读真实 var/ai.json / var/course/stepfun.json（凭据纪律）。
  vi.stubEnv('AI_CONFIG_PATH', '/tmp/lingq-dict-egress-absent-ai.json');
  vi.stubEnv('STEPFUN_CONFIG_PATH', '/tmp/lingq-dict-egress-absent-stepfun.json');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

describe('dictionary × egress', () => {
  it('默认 direct：jisho 抓取不附加 dispatcher，释义契约不变', async () => {
    const fn = stubFetch(jishoResponse);
    const results = await lookupWord(freshWord(), 'japanese');
    const jisho = results.find((r) => r.source === 'Jisho');
    expect(jisho?.definitions).toEqual(['hello']);
    expect(jishoInit(fn).dispatcher).toBeUndefined();
    expect(jishoInit(fn).signal).toBeInstanceOf(AbortSignal);
  });

  it('proxy：jisho 抓取附加 EnvHttpProxyAgent', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    const fn = stubFetch(jishoResponse);
    await lookupWord(freshWord(), 'japanese');
    expect(jishoInit(fn).dispatcher).toBeInstanceOf(EnvHttpProxyAgent);
    expect(getLastEgress()).toMatchObject({ mode: 'proxy', route: 'proxy' });
  });

  it('网络层失败：对外仍是笼统文案，不泄漏真实错误码', async () => {
    stubFetch(() => networkFailure('ECONNRESET'));
    const results = await lookupWord(freshWord(), 'japanese');
    const jisho = results.find((r) => r.source === 'Jisho');
    expect(jisho?.error).toBe('(查询失败：无法连接 Jisho，请重试)');
    expect(jisho?.error).not.toContain('ECONNRESET');
    // getLastEgress 的逐字段断言放在 typesafe/settings 测试里：这里并行的 LLM
    // 调用也走 egress，「最近一次」记录可能被它覆盖，不适合按 host 断言。
  });

  it('超时：仍走既有「响应超时」分支，不被归一成 NETWORK 文案', async () => {
    const abort = Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
    stubFetch(() => abort);
    const results = await lookupWord(freshWord(), 'japanese');
    const jisho = results.find((r) => r.source === 'Jisho');
    expect(jisho?.error).toBe('(查询失败：Jisho 响应超时)');
  });

  it('HTTP 403 仍按站点拒绝报（与网络错误分开），不被归一成 NETWORK 文案', async () => {
    stubFetch(() => new Response('forbidden', { status: 403 }));
    const results = await lookupWord(freshWord(), 'japanese');
    const jisho = results.find((r) => r.source === 'Jisho');
    expect(jisho?.error).toBe('(查询失败：Jisho 拒绝了请求，HTTP 403)');
  });
});