// Jev 理解度判定服务测试：全部用 fetch 桩替身，不打真实 TypeSafe 接口、不花额度。
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'comprehension-'));
process.env.TYPESAFE_CONFIG_PATH = path.join(tmpDir, 'typesafe.json');
process.env.JEV_CACHE_DIR = path.join(tmpDir, 'jev-cache');
delete process.env.TYPESAFE_API_KEY;

type ComprehensionModule = typeof import('./comprehension');
type TypeSafeModule = typeof import('./typesafe');

let comp: ComprehensionModule;
let ts: TypeSafeModule;

const ITEMS = [
  { key: 'する', surface: 'する', kind: 'word' as const, tokens: ['する'], readerLevel: 1 },
  { key: '諦める', surface: '諦める', kind: 'word' as const, tokens: ['諦める'], readerLevel: 0 },
  { key: '君を決して', surface: '君を決して', kind: 'chunk' as const, tokens: ['君', '決して'], readerLevel: 0 },
];

beforeAll(async () => {
  comp = await import('./comprehension');
  ts = await import('./typesafe');
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.TYPESAFE_CONFIG_PATH;
  delete process.env.JEV_CACHE_DIR;
});

beforeEach(() => {
  comp.resetCooldown();
  fs.rmSync(path.join(tmpDir, 'jev-cache'), { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/** 造一个 key 就位的配置文件（值是测试桩，不是真 key）。 */
function withKey() {
  fs.writeFileSync(path.join(tmpDir, 'typesafe.json'), JSON.stringify({
    apiKey: 'test-key-not-real', baseUrl: 'https://typesafe.test', model: 'jev-latest',
  }));
}

describe('comprehension：Jev 理解度判定', () => {
  it('key 缺失时降级到启发式，不抛错、不打网络', async () => {
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    const r = await comp.judgeComprehension({
      lang: 'ja', known: ['こんにちは'], items: ITEMS,
    });
    expect(spy).not.toHaveBeenCalled();
    expect(r.available).toBe(false);
    expect(r.error).toContain('API Key');
    for (const it of ITEMS) {
      const v = r.verdicts[it.key];
      expect(v.source).toBe('heuristic');
      expect(v.understands).toBeGreaterThanOrEqual(0);
      expect(v.understands).toBeLessThanOrEqual(1);
      expect(v.effort).toBe(v.understands >= 0.9 ? 'skip' : v.understands >= 0.65 ? 'light' : v.understands >= 0.35 ? 'normal' : 'intensive');
    }
    // 启发式口径：readerLevel 越高越可能已理解
    expect(r.verdicts['する'].understands).toBeGreaterThan(r.verdicts['諦める'].understands);
  });

  it('一次批量请求问完所有条目：词库只传一次，noul + choice 各一问', async () => {
    withKey();
    let body: any = null;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      body = JSON.parse(init.body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        if (k.startsWith('effort:')) {
          answers[k] = { type: 'choice', choice: 'normal', confidence: 0.6, probabilities: { skip: 0.05, light: 0.15, normal: 0.6, intensive: 0.2 } };
        } else {
          answers[k] = { type: 'noul', noul: k === 'する' ? 0.82 : 0.11 };
        }
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers, usage: { input_tokens: 900, output_tokens: 120 } }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }));

    const r = await comp.judgeComprehension({
      lang: 'ja', known: ['こんにちは', '私', '水'], items: ITEMS,
    });

    expect(r.available).toBe(true);
    expect(r.error).toBe(null);
    expect(r.usage).toEqual({ input_tokens: 900, output_tokens: 120 });
    // 只发一次请求
    expect(body).toBeTruthy();
    // 每个条目两个问题（noul + effort choice）
    expect(Object.keys(body.questions)).toHaveLength(ITEMS.length * 2);
    // state 里词库只出现一次，且带截断标记。
    // 词库排序后传入——同一份词库必须产生同一份 state，缓存才命中得了。
    expect(body.state.learner_known_words).toEqual(['こんにちは', '水', '私']);
    expect(body.state.learner_known_words_truncated).toBe(false);
    expect(Object.keys(body.state.phrases)).toEqual(ITEMS.map((i) => i.key));
    expect(body.state.phrases['君を決して'].kind).toBe('chunk');
    // Level 0/1 ("untracked/new") must NOT attach learner_status so Jev doesn't penalize basic words.
    expect(body.state.phrases['する'].learner_status).toBeUndefined();
    expect(body.state.phrases['諦める'].learner_status).toBeUndefined();

    expect(r.verdicts['する'].source).toBe('jev');
    expect(r.verdicts['する'].understands).toBe(0.82);
    expect(r.verdicts['する'].effort).toBe('normal');
    expect(r.verdicts['する'].effortConfidence).toBe(0.6);
    expect(r.verdicts['諦める'].understands).toBe(0.11);
  });

  it('词库超过上限时截断并如实标记（漏掉的已掌握词会让概率偏低，方向安全）', async () => {
    withKey();
    let body: any = null;
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      body = JSON.parse(init.body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'light', confidence: 0.5, probabilities: {} }
          : { type: 'noul', noul: 0.5 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }));

    const many = Array.from({ length: 40 }, (_, i) => `w${String(i).padStart(3, '0')}`);
    // knownLimit 有 20 的防呆下限：低于它模型拿不到足够的水平参照，判定会失真
    const r = await comp.judgeComprehension({
      lang: 'ja', known: many, items: [ITEMS[0]], knownLimit: 10,
    });
    expect(r.knownTruncated).toBe(true);
    expect(r.knownSent).toBe(20);
    expect(body.state.learner_known_words).toHaveLength(20);
    expect(body.state.learner_known_words_truncated).toBe(true);
  });

  it('Jev 与 StepFun 都故障时才降级到启发式，并进入冷却', async () => {
    withKey();
    // Jev（typesafe.fetch）与 StepFun（llm-client 内的 fetch）都打不通
    const spy = vi.fn(async () => new Response('boom', { status: 500 }));
    vi.stubGlobal('fetch', spy);

    const first = await comp.judgeComprehension({ lang: 'ja', known: [], items: ITEMS });
    expect(first.available).toBe(false);
    expect(first.error).toContain('500');           // Jev 的失败原因被保留
    // 至少打过 Jev 一次；StepFun 兜底也试过（次数不锁定，provider 探测会多打）
    expect(spy.mock.calls.length).toBeGreaterThanOrEqual(1);
    for (const it of ITEMS) expect(first.verdicts[it.key].source).toBe('heuristic');

    // 冷却期内：整条链都不再打（Jev 与 StepFun 兜底都跳过），直接给启发式
    const before = spy.mock.calls.length;
    const second = await comp.judgeComprehension({ lang: 'ja', known: [], items: ITEMS });
    expect(second.error).toContain('冷却');
    expect(second.verdicts['する'].source).toBe('heuristic');
    expect(spy.mock.calls.length).toBe(before);
  });

  it('Jev 失败后首次成功调用触发一次恢复通知（冷却期内不触发）', async () => {
    withKey();
    const listener = vi.fn();
    const off = comp.onJevRecovered(listener);
    try {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('boom', { status: 500 })));
      await comp.judgeComprehension({ lang: 'ja', known: [], items: ITEMS });
      expect(comp.inCooldown()).toBe(true);
      expect(listener).not.toHaveBeenCalled();

      // 冷却过期后 Jev 恢复
      const realNow = Date.now();
      const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(realNow + 61_000);
      vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
        const body = JSON.parse(init.body);
        const answers: Record<string, unknown> = {};
        for (const k of Object.keys(body.questions)) {
          answers[k] = k.startsWith('effort:')
            ? { type: 'choice', choice: 'light', confidence: 0.5, probabilities: {} }
            : { type: 'noul', noul: 0.5 };
        }
        return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
          status: 200, headers: { 'content-type': 'application/json' },
        });
      }));
      try {
        const r = await comp.judgeComprehension({ lang: 'ja', known: ['x'], items: ITEMS });
        expect(r.available).toBe(true);
        expect(listener).toHaveBeenCalledTimes(1);
        // 已恢复状态下再次成功不重复通知
        await comp.judgeComprehension({ lang: 'ja', known: ['y'], items: ITEMS });
        expect(listener).toHaveBeenCalledTimes(1);
      } finally {
        nowSpy.mockRestore();
      }
    } finally {
      off();
    }
  });

  it('缓存命中不重复计费：同一词库 + 同一词组第二次不发请求', async () => {
    withKey();
    const spy = vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'intensive', confidence: 0.7, probabilities: {} }
          : { type: 'noul', noul: 0.2 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', spy);

    const known = ['こんにちは'];
    const a = await comp.judgeComprehension({ lang: 'ja', known, items: ITEMS });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(a.verdicts['する'].source).toBe('jev');

    const b = await comp.judgeComprehension({ lang: 'ja', known, items: ITEMS });
    expect(spy).toHaveBeenCalledTimes(1);           // 没再打网络
    expect(b.verdicts['する'].source).toBe('cache'); // 但标注来源是缓存
    expect(b.verdicts['する'].understands).toBe(a.verdicts['する'].understands);
    expect(b.verdicts['する'].effort).toBe(a.verdicts['する'].effort);
  });

  it('词库变化会让缓存失效（学了新词必须重判）', async () => {
    withKey();
    const spy = vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'normal', confidence: 0.5, probabilities: {} }
          : { type: 'noul', noul: 0.3 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', spy);

    await comp.judgeComprehension({ lang: 'ja', known: ['こんにちは'], items: ITEMS });
    expect(spy).toHaveBeenCalledTimes(1);
    await comp.judgeComprehension({ lang: 'ja', known: ['こんにちは', 'する'], items: ITEMS });
    expect(spy).toHaveBeenCalledTimes(2); // 词库变了 → 重判
  });

  it('精力档位与理解概率单调对应', () => {
    expect(comp.effortFromProbability(0.95)).toBe('skip');
    expect(comp.effortFromProbability(0.7)).toBe('light');
    expect(comp.effortFromProbability(0.4)).toBe('normal');
    expect(comp.effortFromProbability(0.1)).toBe('intensive');
  });

  it('词库超预算时按相关性优先选取，且同一输入选出同一批词（缓存稳定）', async () => {
    withKey();
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'normal', confidence: 0.5, probabilities: {} }
          : { type: 'noul', noul: 0.4 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }));

    // 词库 100 个词，其中只有 3 个与「食べる」相关（共享语素）
    const bank = Array.from({ length: 100 }, (_, i) => `無関係${i}`);
    bank.push('食べる', '食べ物', '食事');
    const items = [{ key: '食べた', surface: '食べた', kind: 'word' as const, tokens: ['食べる'], readerLevel: 0 }];

    const r = await comp.judgeComprehension({ lang: 'ja', known: bank, items, knownLimit: 20, noCache: true });
    expect(r.knownTruncated).toBe(true);
    expect(r.knownSent).toBeLessThanOrEqual(20);
    expect(r.knownRelevant).toBeGreaterThan(0);
    // 相关词必须被选中——否则判定「食べた」时看不到「食べる」
    const sent = bodies[0].state.learner_known_words;
    expect(sent).toContain('食べる');
    expect(sent).toContain('食べ物');
    // 同一输入再判一次，选出的词必须完全一致（否则缓存永远 miss）
    await comp.judgeComprehension({ lang: 'ja', known: bank, items, knownLimit: 20, noCache: true });
    expect(bodies[1].state.learner_known_words).toEqual(sent);
  });

  it('itemLimit 之外的候选走启发式，不进模型也不计费', async () => {
    withKey();
    const spy = vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'normal', confidence: 0.5, probabilities: {} }
          : { type: 'noul', noul: 0.3 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', spy);

    const many = Array.from({ length: 6 }, (_, i) => ({
      key: `k${i}`, surface: `語${i}`, kind: 'word' as const, tokens: [`語${i}`], readerLevel: 0,
    }));
    const r = await comp.judgeComprehension({ lang: 'ja', known: [], items: many, itemLimit: 2 });
    // 只问了 2 个
    const asked = JSON.parse(spy.mock.calls[0][1].body).questions;
    expect(Object.keys(asked).filter((k) => !k.startsWith('effort:'))).toHaveLength(2);
    expect(r.verdicts['k0'].source).toBe('jev');
    expect(r.verdicts['k1'].source).toBe('jev');
    // 超限的走启发式，且不缺席
    expect(r.verdicts['k2'].source).toBe('heuristic');
    expect(r.verdicts['k5'].source).toBe('heuristic');
    expect(Object.keys(r.verdicts)).toHaveLength(6);
  });

  it('空条目列表直接返回，不发请求', async () => {
    withKey();
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    const r = await comp.judgeComprehension({ lang: 'ja', known: ['x'], items: [] });
    expect(spy).not.toHaveBeenCalled();
    expect(r.verdicts).toEqual({});
  });

  it('colliding item keys in judgeComprehension and judgeArticleImpact do not overwrite questions or state', async () => {
    withKey();
    const bodies: any[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, init: any) => {
      const body = JSON.parse(init.body);
      bodies.push(body);
      const answers: Record<string, unknown> = {};
      for (const k of Object.keys(body.questions)) {
        answers[k] = k.startsWith('effort:')
          ? { type: 'choice', choice: 'normal', confidence: 0.6, probabilities: {} }
          : { type: 'noul', noul: 0.42 };
      }
      return new Response(JSON.stringify({ model: 'jev-1.14.0', answers }), {
        status: 200, headers: { 'content-type': 'application/json' },
      });
    }));

    await comp.judgeComprehension({
      lang: 'ja',
      known: ['食べる'],
      items: [
        { key: '食べる', surface: '食べた', kind: 'word', tokens: ['食べる'], readerLevel: 0 },
        { key: '食べる', surface: '食べます', kind: 'word', tokens: ['食べる'], readerLevel: 0 },
      ],
      noCache: true,
    });
    expect(Object.keys(bodies[0].state.phrases)).toHaveLength(2);
    expect(Object.keys(bodies[0].questions).filter(k => !k.startsWith('effort:'))).toHaveLength(2);
    expect(Object.values(bodies[0].state.phrases).map((p: any) => p.surface)).toEqual(['食べた', '食べます']);

    await comp.judgeArticleImpact({
      lang: 'ja',
      title: '食事',
      excerpt: '食べた。食べます。',
      items: [
        { key: '食べる', surface: '食べた', count: 2, inTitle: false },
        { key: '食べる', surface: '食べます', count: 3, inTitle: false },
      ],
      noCache: true,
    });
    expect(Object.keys(bodies[1].state.words)).toHaveLength(2);
    expect(Object.keys(bodies[1].questions)).toHaveLength(2);
    expect(Object.values(bodies[1].state.words).map((w: any) => w.surface)).toEqual(['食べた', '食べます']);
  });
});

describe('typesafe：System One 客户端', () => {
  it('questions 为空或缺 instructions 时本地就报错，不发请求', async () => {
    withKey();
    const spy = vi.fn();
    vi.stubGlobal('fetch', spy);
    await expect(ts.judge('state', {})).rejects.toThrow(/至少需要一个问题/);
    await expect(ts.judge('state', { a: { type: 'noul', instructions: '  ' } })).rejects.toThrow(/instructions/);
    expect(spy).not.toHaveBeenCalled();
  });

  it('noul 答案越界时被夹到 0-1', async () => {
    withKey();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({
      model: 'jev-1.14.0', answers: { q: { type: 'noul', noul: 7 } },
    }), { status: 200, headers: { 'content-type': 'application/json' } })));
    const r = await ts.noul('state', 'Is this true?');
    expect(r.noul).toBe(1);
  });

  it('非 2xx 时抛出带 HTTP 状态码的错误', async () => {
    withKey();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('nope', { status: 429 })));
    await expect(ts.judge('state', { q: { type: 'noul', instructions: 'ok?' } }))
      .rejects.toThrow(/HTTP 429/);
  });

  it('响应缺 answers 时报 BAD_RESPONSE', async () => {
    withKey();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ model: 'x' }), {
      status: 200, headers: { 'content-type': 'application/json' },
    })));
    await expect(ts.judge('state', { q: { type: 'noul', instructions: 'ok?' } }))
      .rejects.toThrow(/缺少 answers/);
  });
});
