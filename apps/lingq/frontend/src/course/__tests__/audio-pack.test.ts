// @vitest-environment jsdom
// audio-pack.ts 移植单测：可发音文本收集（去重保序）+ synthesizeAll 计数语义
// （501 不算失败、网络异常计入失败、进度回调逐条上报）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { signedCatalog } from './catalog-fixture';

const COURSE = {
  id: 'ja', name: '日语', speechLang: 'ja-JP',
  units: [{
    title: 'U1',
    lessons: [{
      id: 'l1', title: 'L1',
      screens: [
        { type: 'intro', scene: '👋', text: 'こんにちは' },
        { type: 'choice', prompt: { kind: 'audio', text: 'こんにちは' }, answer: 'はい', options: [{ scene: '👋' }] },
        { type: 'match', pairs: [{ text: 'ねこ', scene: '🐱' }, { text: 'いぬ', scene: '🐶' }] },
        { type: 'build', words: ['ねこ', 'です'] },
      ],
    }],
  }],
  stories: [{ id: 's1', title: '故事', sentences: [{ text: 'こんにちは' }, { text: 'またね' }] }],
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn());
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('collectSpeakableTexts', () => {
  it('覆盖全部屏幕字段与故事句，去重且保序', async () => {
    const { collectSpeakableTexts } = await import('../speech/audio-pack');
    const texts = collectSpeakableTexts(COURSE);
    expect(texts).toEqual(['こんにちは', 'はい', 'ねこ', 'いぬ', 'です', 'またね']);
    // 重复文本只出现一次
    expect(texts.filter((t) => t === 'こんにちは')).toHaveLength(1);
  });

  it('空/坏数据不炸', async () => {
    const { collectSpeakableTexts } = await import('../speech/audio-pack');
    expect(collectSpeakableTexts({} as never)).toEqual([]);
  });
});

describe('synthesizeAll', () => {
  it('逐条请求 TTS：成功计数、501 不计失败、异常计失败、进度逐条上报', async () => {
    const statuses = [200, 200, 501, 0]; // 0 = 抛错
    let i = 0;
    vi.stubGlobal('fetch', vi.fn(async () => {
      const s = statuses[Math.min(i, statuses.length - 1)];
      i += 1;
      if (s === 0) throw new Error('offline');
      return new Response('', { status: s, headers: { 'X-Course-Offline-Audio':'stored' } });
    }));
    const { synthesizeAll } = await import('../speech/audio-pack');
    const progress: { done: number; total: number }[] = [];
    const result = await synthesizeAll(['a', 'b', 'c', 'd'], {
      lang: 'ja-JP',
      onProgress: (p) => progress.push({ done: p.done, total: p.total }),
    });
    expect(result).toEqual({ total: 4, ok: 2, failed: 1 }); // 501 不算失败
    expect(progress.map((p) => p.done)).toEqual([1, 2, 3, 4]);
    expect(progress.every((p) => p.total === 4)).toBe(true);
  });

  it('请求体带 lang 与 speed', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, opts: RequestInit) => {
      bodies.push(String(opts.body));
      return new Response('', { status: 200 });
    }));
    const { synthesizeAll } = await import('../speech/audio-pack');
    await synthesizeAll(['あ'], { lang: 'de-DE', speed: 0.75 });
    expect(JSON.parse(bodies[0])).toEqual({ text: 'あ', lang: 'de-DE', speed: 0.75 });
  });

  it('空列表直接返回零计数', async () => {
    const { synthesizeAll } = await import('../speech/audio-pack');
    expect(await synthesizeAll([])).toEqual({ total: 0, ok: 0, failed: 0 });
  });
});

describe('downloadCourseAudio / swReady', () => {
  it('按 course.speechLang 合成，课程不存在时报错', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const u = String(url);
      if (u === '/api/catalog/manifest.json') return json(signedCatalog([COURSE]));
      if (u === '/api/tts') return new Response('', { status: 200, headers: { 'X-Course-Offline-Audio':'stored' } });
      throw new Error(`unexpected ${u}`);
    }));
    const { downloadCourseAudio } = await import('../speech/audio-pack');
    const result = await downloadCourseAudio('ja');
    expect(result.total).toBe(6); // 与 collectSpeakableTexts 一致
    expect(result.ok).toBe(6);
    await expect(downloadCourseAudio('fr')).rejects.toThrow('课程不存在: fr');
  });

  it('无 serviceWorker 时 swReady=false', async () => {
    const { swReady } = await import('../speech/audio-pack');
    expect(await swReady()).toBe(false);
  });
});
