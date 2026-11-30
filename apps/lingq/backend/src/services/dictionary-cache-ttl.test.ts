import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { lookupWord } from './dictionary-service';

/**
 * 词典缓存 TTL：失败结果短缓存（避免「修好了也像没修」），成功结果长缓存。
 * 用假时钟推进，避免真实等待 30s / 5min。
 *
 * 注意 vitest.setup.ts 会注入占位 LLM key，因此每次 lookup 除了 jisho 还会打一次
 * LLM 端点——断言只数 jisho 的抓取次数（isJishoCall），与 LLM 是否配置解耦。
 */

const START = 1_700_000_000_000;

let now = START;
/** 每个用例用独立词条，避开模块级 cache 的跨用例污染。 */
let wordSeq = 0;

function freshWord(prefix: string): string {
  wordSeq += 1;
  return `${prefix}-${wordSeq}`;
}

const isJishoCall = (input: unknown) => String(input).includes('jisho.org');

function jishoCalls(fetchMock: ReturnType<typeof vi.fn>): number {
  return fetchMock.mock.calls.filter(([input]) => isJishoCall(input)).length;
}

function jishoResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      data: [{ senses: [{ english_definitions: ['hello', 'good day'] }] }],
    }),
  } as Response;
}

function deepseekResponse() {
  return {
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: '你好' } }] }),
  } as Response;
}

/** 按 URL 分派：jisho 走词典端点，其余走 LLM 端点。 */
function stubFetch(handler: (url: string) => Response) {
  const fetchMock = vi.fn(async (input: any) => handler(String(input)));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  now = START;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('dictionary cache TTL', () => {
  it('caches failure results only briefly so a retry re-fetches', async () => {
    const word = freshWord('fail');
    // jisho 403 → Jisho 组失败；LLM 也失败 → 整体为「失败」结果。
    const fetchMock = stubFetch(() => ({ ok: false, status: 403 } as Response));

    const first = await lookupWord(word, 'japanese');
    expect(first.some(r => r.error && !r.definitions.length)).toBe(true);
    expect(jishoCalls(fetchMock)).toBe(1);

    // 30s 内：命中短缓存，不再抓 jisho
    now += 20_000;
    await lookupWord(word, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(1);

    // 超过 30s：重新抓取（修复/网络恢复后用户能立刻看到新结果）
    now += 20_000;
    await lookupWord(word, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(2);
  });

  it('caches successful results for the full 5 minutes', async () => {
    const word = freshWord('ok');
    const fetchMock = stubFetch((url) =>
      isJishoCall(url) ? jishoResponse() : deepseekResponse()
    );

    const first = await lookupWord(word, 'japanese');
    expect(first[0].definitions).toEqual(['hello, good day']);
    const afterFirst = jishoCalls(fetchMock);
    expect(afterFirst).toBe(1);

    // 4 分钟后仍在 5 分钟窗口内：不重复抓 jisho
    now += 4 * 60 * 1000;
    await lookupWord(word, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(1);

    // 超过 5 分钟：重新抓取
    now += 2 * 60 * 1000;
    await lookupWord(word, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(2);
  });

  it('keeps each word on its own TTL clock', async () => {
    const a = freshWord('iso-a');
    const b = freshWord('iso-b');
    const fetchMock = stubFetch(() => ({ ok: false, status: 403 } as Response));

    await lookupWord(a, 'japanese');
    await lookupWord(b, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(2);

    // 两个词各自独立：都在 30s 窗口内，重复查询不再抓取
    await lookupWord(a, 'japanese');
    await lookupWord(b, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(2);

    // 越过 30s 后两者都该重新抓取
    now += 31_000;
    await lookupWord(a, 'japanese');
    await lookupWord(b, 'japanese');
    expect(jishoCalls(fetchMock)).toBe(4);
  });
});
