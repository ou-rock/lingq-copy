// @vitest-environment jsdom
// speech.ts 移植单测（design W9）：评分/纠音/德语折叠/缓存键/双链路降级/tone 穿传。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  // jsdom 未实现媒体播放：play 后触发 onended，模拟一次真实播放，让 speak() 正常 settle
  window.HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    setTimeout(() => { this.onended?.(new Event('ended')); }, 0);
    return Promise.resolve();
  };
  // jsdom 未实现 URL.createObjectURL（blob 音频播放要拿对象 URL）
  (globalThis.URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:mock');
  (globalThis.URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('发音评分与判档', () => {
  it('完全匹配 100、部分匹配中间值、空输入 0', async () => {
    const { scorePronunciation, verdictOf } = await import('../speech/speech');
    expect(scorePronunciation('こんにちは', 'こんにちは')).toBe(100);
    expect(scorePronunciation('こんにちは', 'こんにち')).toBeLessThan(100);
    expect(scorePronunciation('こんにちは', '')).toBe(0);
    expect(scorePronunciation('', 'x')).toBe(0);
    expect(verdictOf(90).cls).toBe('good');
    expect(verdictOf(60).cls).toBe('mid');
    expect(verdictOf(10).cls).toBe('low');
  });
});

describe('跟读纠音：字符级差异对齐与摘要', () => {
  it('漏读/错读/多读分类正确，合并相邻片段', async () => {
    const { diffText, diffSummary } = await import('../speech/speech');
    // 漏读一个音
    const miss = diffText('こんにちは', 'こんにち');
    expect(miss.some((s) => s.type === 'miss')).toBe(true);
    expect(diffSummary(miss)).toMatch(/漏读 \d+ 音/);
    // 全对 → 无摘要
    expect(diffSummary(diffText('はい', 'はい'))).toBeNull();
    // 多读
    const extra = diffText('はい', 'はいです');
    expect(extra.some((s) => s.type === 'extra')).toBe(true);
    expect(diffSummary(extra)).toMatch(/多读 \d+ 音/);
    // 错读
    const sub = diffText('ねこ', 'いぬ');
    expect(sub.some((s) => s.type === 'sub')).toBe(true);
    expect(diffSummary(sub)).toMatch(/错读 \d+ 音/);
  });

  it('Hallo→Hal 对齐连续不碎裂（回溯优先级回归）', async () => {
    const { diffText } = await import('../speech/speech');
    const segs = diffText('Hallo', 'Hal');
    // 归一化后为小写：应是 ok(hal)+miss(lo) 两段，而不是 ok/miss 交替的碎对齐
    expect(segs.filter((s) => s.type === 'ok')).toHaveLength(1);
    expect(segs.find((s) => s.type === 'ok')?.expected).toBe('hal');
    expect(segs.find((s) => s.type === 'miss')?.expected).toBe('lo');
  });

  it('空 vs 空 → 空片段；空 vs 非空 → extra/miss', async () => {
    const { diffText } = await import('../speech/speech');
    expect(diffText('', '')).toEqual([]);
    expect(diffText('', 'あ')).toEqual([{ type: 'extra', expected: '', actual: 'あ' }]);
    expect(diffText('あ', '')).toEqual([{ type: 'miss', expected: 'あ', actual: '' }]);
  });
});

describe('F-45 德语发音专项：变音转写等价折叠', () => {
  it('ä=ae/ö=oe/ü=ue/ß=ss 在评分与判分中等价，但 ä≠a', async () => {
    const { scorePronunciation, sameText } = await import('../speech/speech');
    expect(scorePronunciation('Bär', 'Baer')).toBe(100);
    expect(scorePronunciation('schön', 'schoen')).toBe(100);
    expect(scorePronunciation('über', 'ueber')).toBe(100);
    expect(scorePronunciation('Straße', 'Strasse')).toBe(100);
    expect(scorePronunciation('Bär', 'Bar')).toBeLessThan(100);
    expect(sameText('Bär', 'Baer')).toBe(true);
    expect(sameText('Bär', 'Bar')).toBe(false);
    // 大写变音同样折叠
    expect(scorePronunciation('Ähnlich', 'Aehnlich')).toBe(100);
  });
});

describe('sameText：听写/完形判分', () => {
  it('忽略大小写标点空白，支持等价写法 alt', async () => {
    const { sameText } = await import('../speech/speech');
    expect(sameText('  Hallo, ', 'hallo')).toBe(true);
    expect(sameText('你好。', '你好')).toBe(true);
    expect(sameText('にほん', '日本', 'にほん')).toBe(true);
    expect(sameText('', 'x')).toBe(false);
    expect(sameText('x', 'y', 'z')).toBe(false);
  });
});

describe('ttsCacheKey：语调入键（F-03）', () => {
  it('切语调/音色/语速都换键，同参数同键', async () => {
    const { ttsCacheKey } = await import('../speech/speech');
    const base = { lang: 'ja-JP', speed: 1, voice: null, text: 'あ' };
    expect(ttsCacheKey({ ...base, tone: 'neutral' })).not.toBe(ttsCacheKey({ ...base, tone: 'polite' }));
    expect(ttsCacheKey({ ...base, tone: 'neutral' })).toBe(ttsCacheKey({ ...base, tone: 'neutral' }));
    expect(ttsCacheKey({ ...base, tone: 'neutral', voice: 'v1' })).not.toBe(ttsCacheKey({ ...base, tone: 'neutral' }));
    expect(ttsCacheKey({ ...base, tone: 'neutral', speed: 0.75 })).not.toBe(ttsCacheKey({ ...base, tone: 'neutral' }));
  });
});

describe('ttsVoiceFor：按语种取配置音色', () => {
  it('已配置用配置，未配置/空白回落 null', async () => {
    const { ttsVoiceFor } = await import('../speech/speech');
    expect(ttsVoiceFor('ja-JP', { ttsVoices: { ja: 'v-ja' } })).toBe('v-ja');
    expect(ttsVoiceFor('de-DE', { ttsVoices: { ja: 'v-ja' } })).toBeNull();
    expect(ttsVoiceFor('ja-JP', { ttsVoices: { ja: '  ' } })).toBeNull();
    expect(ttsVoiceFor('ja-JP', undefined)).toBeNull();
  });
});

describe('speak：双链路降级与 tone 穿传', () => {
  it('两条链路都不可用时如实报失败（不伪造成功）', async () => {
    // 无 speechSynthesis（jsdom 默认）+ /api/tts 501
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 501 })));
    const { speak } = await import('../speech/speech');
    const r = await speak('こんにちは', { lang: 'ja-JP' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBeTruthy();
    expect(['no-engine', 'stepfun-unavailable', 'stepfun-error', 'no-synth', 'synth-error', 'unsupported']).toContain(r.reason);
  });

  it('音频解码失败（onerror）时如实降级并报原因', async () => {
    window.HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      setTimeout(() => { this.onerror?.(new Event('error')); }, 0);
      return Promise.resolve();
    };
    vi.stubGlobal('fetch', vi.fn(async () => new Response('audio-bytes', { status: 200 })));
    const { speak } = await import('../speech/speech');
    const r = await speak('こんにちは', { lang: 'ja-JP' });
    expect(r.ok).toBe(false);
  });

  it('StepFun 成功时请求体带 tone（F-03 穿传）且返回 stepfun 引擎', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_url: string, opts: RequestInit) => {
      bodies.push(String(opts.body));
      return new Response('audio-bytes', { status: 200 });
    }));
    const { speak } = await import('../speech/speech');
    const r = await speak('こんにちは', { lang: 'ja-JP', speed: 0.75, voice: 'v-ja', tone: 'polite' });
    expect(r).toEqual({ ok: true, engine: 'stepfun' });
    const body = JSON.parse(bodies[0]);
    expect(body).toMatchObject({ text: 'こんにちは', lang: 'ja-JP', speed: 0.75, voice: 'v-ja', tone: 'polite' });
  });

  it('命中音频缓存后直接播放，不再请求 /api/tts（二次播放内容寻址）', async () => {
    const fetchMock = vi.fn(async () => new Response('audio-bytes', { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const { speak } = await import('../speech/speech');
    const opts = { lang: 'ja-JP', speed: 1, voice: null, tone: 'neutral' } as const;
    expect((await speak('同じ', opts)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect((await speak('同じ', opts)).ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledTimes(1); // 缓存命中，零新增请求
  });

  it('StepFun 501（语种不支持）时降级链路可用并如实报告', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 501 })));
    const { speak } = await import('../speech/speech');
    const r = await speak('Hallo', { lang: 'de-DE' });
    expect(r.ok).toBe(false);
    expect(r.reason).toBeTruthy();
  });

  it('新的 speak() 打断正在播放的 StepFun 音频时，旧调用直接取消且绝不降级到浏览器语音', async () => {
    let browserSpeakCalls = 0;
    class FakeUtterance {
      lang = '';
      rate = 1;
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: ((e?: { error?: string }) => void) | null = null;
      constructor(public text: string) {}
    }
    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = FakeUtterance;
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      getVoices: () => [],
      addEventListener: () => {},
      cancel: () => {},
      speak: () => { browserSpeakCalls += 1; },
    };

    // 模拟浏览器中 pause() 打断 play() 导致 AbortError reject 的常见时序
    let rejectFirstPlay: ((err: Error) => void) | null = null;
    let playCount = 0;
    window.HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
      playCount += 1;
      if (playCount === 1) {
        return new Promise<void>((_res, rej) => {
          rejectFirstPlay = rej;
        });
      }
      setTimeout(() => { this.onended?.(new Event('ended')); }, 0);
      return Promise.resolve();
    };
    window.HTMLMediaElement.prototype.pause = function pause() {
      rejectFirstPlay?.(new DOMException('interrupted by pause', 'AbortError'));
      rejectFirstPlay = null;
    };

    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('audio-bytes', { status: 200 })));
    const speech = await import('../speech/speech');

    const first = speech.speak('箱の中のセル', { lang: 'ja-JP', speed: 0.75 });
    await new Promise((res) => setTimeout(res, 10));
    const second = speech.speak('箱の中のセル', { lang: 'ja-JP', speed: 1 });

    const [r1, r2] = await Promise.all([first, second]);
    expect(r1).toEqual({ ok: false, engine: null, reason: 'cancelled' });
    expect(r2).toEqual({ ok: true, engine: 'stepfun' });
    expect(browserSpeakCalls).toBe(0);

    delete (globalThis as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = undefined;
  });
});

describe('voiceschanged 订阅与引擎状态查询', () => {
  it('有 speechSynthesis 时注册 voiceschanged 并可列出音色', async () => {
    const added: string[] = [];
    const fakeVoices = [{ lang: 'ja-JP', name: 'ja', voiceURI: 'ja', default: true, localService: true }];
    const fakeSynth = {
      getVoices: () => fakeVoices,
      addEventListener: (type: string) => { added.push(type); },
      cancel: () => {},
      speak: () => {},
    };
    // speechSynthesis 在 speech.ts 模块加载期捕获——必须先桩后 import（fresh module）
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = fakeSynth;
    vi.resetModules();
    const speech = await import('../speech/speech');
    expect(added).toContain('voiceschanged');
    expect(speech.listVoices()).toHaveLength(1);
    speech.refreshVoices();
    expect(speech.listVoices()).toHaveLength(1);
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = undefined;
  });

  it('fetchSpeechStatus：成功返回状态，失败/非 200 返回 null', async () => {
    const { fetchSpeechStatus } = await import('../speech/speech');
    vi.stubGlobal('fetch', vi.fn(async () => json({ stepfun: { keyPresent: true, tts: { ja: true, de: false } } })));
    expect((await fetchSpeechStatus())?.stepfun?.tts?.de).toBe(false);
    vi.stubGlobal('fetch', vi.fn(async () => json({}, 500)));
    expect(await fetchSpeechStatus()).toBeNull();
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('offline'); }));
    expect(await fetchSpeechStatus()).toBeNull();
  });
});

describe('语音重试机制与退出兜底（防卡死回归）', () => {
  it('StepFun /api/tts 首次 503 抖动时自动重试一次并成功', async () => {
    let calls = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      calls += 1;
      if (calls === 1) return new Response('busy', { status: 503 });
      return new Response('audio-bytes', { status: 200 });
    }));
    const { speak } = await import('../speech/speech');
    const r = await speak('重试成功文本', { lang: 'ja-JP' });
    expect(r).toEqual({ ok: true, engine: 'stepfun' });
    expect(calls).toBe(2);
  });

  it('浏览器语音合成挂起（onend/onerror 均不触发）时按超时重试并兜底收尾，永不挂死；stopSpeaking 立即结算', async () => {
    let speakCalls = 0;
    class FakeUtterance {
      lang = '';
      rate = 1;
      voice: unknown = null;
      onend: (() => void) | null = null;
      onerror: ((e?: { error?: string }) => void) | null = null;
      constructor(public text: string) {}
    }
    (globalThis as unknown as { SpeechSynthesisUtterance: unknown }).SpeechSynthesisUtterance = FakeUtterance;
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = {
      getVoices: () => [],
      addEventListener: () => {},
      cancel: () => {},
      speak: () => { speakCalls += 1; /* 故意不触发 onend/onerror */ },
    };
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 501 })));
    const speech = await import('../speech/speech');

    // 1) 超时 + 重试 1 次（共 2 次尝试）后兜底返回失败而非永久 pending
    const r = await speech.speak('Hallo Welt', {
      lang: 'de-DE',
      browserTimeoutMs: 25,
      browserRetries: 1,
    });
    expect(r).toEqual({ ok: false, engine: null, reason: 'synth-error' });
    expect(speakCalls).toBe(2);

    // 2) 朗读中途调用 stopSpeaking()：立即结算 Promise 且不再重试
    speakCalls = 0;
    const pending = speech.speak('Guten Tag', {
      lang: 'de-DE',
      browserTimeoutMs: 5000,
      browserRetries: 1,
    });
    await new Promise((res) => setTimeout(res, 10));
    speech.stopSpeaking();
    const cancelledRes = await pending;
    expect(cancelledRes.ok).toBe(false);
    expect(speakCalls).toBe(1);

    delete (globalThis as unknown as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    (window as unknown as { speechSynthesis: unknown }).speechSynthesis = undefined;
  });

  it('listen：瞬时 network 错误自动重试成功；持续超时则退出并自动降级 recognitionAvailable=false；stopListening 可立即取消', async () => {
    let mode: 'flaky' | 'hang' = 'flaky';
    let attempts = 0;
    class FakeRecognition {
      lang = '';
      interimResults = false;
      maxAlternatives = 1;
      onresult: ((e: { results: Array<Array<{ transcript: string; confidence: number }>> }) => void) | null = null;
      onerror: ((e: { error?: string }) => void) | null = null;
      onend: (() => void) | null = null;
      start() {
        attempts += 1;
        if (mode === 'flaky') {
          if (attempts === 1) {
            setTimeout(() => this.onerror?.({ error: 'network' }), 5);
          } else {
            setTimeout(() => this.onresult?.({ results: [[{ transcript: 'こんにちは', confidence: 0.95 }]] }), 5);
          }
        }
        // mode === 'hang': 故意不触发任何回调
      }
      stop() {}
      abort() {}
    }

    (window as unknown as { webkitSpeechRecognition: unknown }).webkitSpeechRecognition = FakeRecognition;
    vi.resetModules();
    const speech = await import('../speech/speech');
    speech.resetRecognitionState();

    // 1) 首次 network 失败，重试第 2 次成功
    const ok = await speech.listen({ lang: 'ja-JP', timeoutMs: 200, maxRetries: 1 });
    expect(ok.transcript).toBe('こんにちは');
    expect(attempts).toBe(2);
    expect(speech.recognitionAvailable()).toBe(true);

    // 2) 挂起时 stopListening() 立即退出
    mode = 'hang';
    const listening = speech.listen({ lang: 'ja-JP', timeoutMs: 5000, maxRetries: 1 });
    expect(speech.isListening()).toBe(true);
    speech.stopListening();
    await expect(listening).rejects.toThrow('recognition-cancelled');
    expect(speech.isListening()).toBe(false);
    expect(speech.recognitionAvailable()).toBe(true);

    // 3) 真实超时（如云端语音服务不可达）后自动退出并降级 recognitionAvailable=false
    await expect(speech.listen({ lang: 'ja-JP', timeoutMs: 25, maxRetries: 0 })).rejects.toThrow('recognition-timeout');
    expect(speech.recognitionAvailable()).toBe(false);

    delete (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition;
  });
});
