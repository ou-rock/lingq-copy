// @vitest-environment jsdom
// components 基建层移植单测（design W8）：SceneNode/Dots/LoadingBox/GoalRing/
// ToastHost+toast()/SpeakerButton（F-03 tone 穿传）/DiffLine。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

let root: Root;
let container: HTMLDivElement;

beforeEach(() => {
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  // jsdom 未实现 matchMedia：reader 的 useDarkMode（ProgressRing 依赖）启动即查询
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  // jsdom 未实现 URL.createObjectURL（SpeakerButton → speak → blob 播放）
  (globalThis.URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:mock');
  (globalThis.URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
  window.HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    setTimeout(() => { this.onended?.(new Event('ended')); }, 0);
    return Promise.resolve();
  };
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const render = (ui: React.ReactNode) => act(async () => { root.render(ui); });

describe('SceneNode', () => {
  it('单 emoji 与组合场景（组合缩小字号 + 逐字 span）', async () => {
    const { SceneNode } = await import('../components/SceneNode');
    await render(<SceneNode scene="👋" />);
    let scene = container.querySelector('.scene')! as HTMLElement;
    expect(scene).not.toBeNull();
    expect(scene.textContent).toBe('👋');
    expect(scene.querySelectorAll('span')).toHaveLength(1);
    expect(scene.style.fontSize).toBe('');

    await render(<SceneNode scene="🙋📕" />);
    scene = container.querySelector('.scene')!;
    expect(scene.querySelectorAll('span')).toHaveLength(2);
    expect(scene.style.fontSize).toContain('calc');
    expect(scene.style.gap).toBe('0.08em');

    await render(<SceneNode scene="🙋📕📘" small />);
    scene = container.querySelector('.scene.small')! as HTMLElement;
    expect(scene.style.fontSize).toContain('1.1'); // count > 2 的行高除数
  });

  it('空 scene 不炸', async () => {
    const { SceneNode } = await import('../components/SceneNode');
    await render(<SceneNode scene={undefined} />);
    expect(container.querySelector('.scene')?.textContent).toBe('');
  });

  it('展示有描述的课程插图，加载失败后回到图示', async () => {
    const { SceneNode } = await import('../components/SceneNode');
    await render(<SceneNode scene="☔" sceneImage="/course/images/curriculum/rain.webp" sceneAlt="站台上的旅客举起雨伞" />);
    const image = container.querySelector('img')!;
    expect(image?.getAttribute('src')).toBe('/course/images/curriculum/rain.webp');
    expect(image?.getAttribute('alt')).toBe('站台上的旅客举起雨伞');

    await act(async () => { image.dispatchEvent(new Event('error')); });
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.scene')?.textContent).toBe('☔');

    await render(<SceneNode scene="🚉" sceneImage="/course/images/curriculum/station.webp" sceneAlt="车站入口" />);
    expect(container.querySelector('img')?.getAttribute('alt')).toBe('车站入口');
  });

  it('只使用课程目录中的本地插图', async () => {
    const { SceneNode } = await import('../components/SceneNode');
    await render(<SceneNode scene="☔" sceneImage="/course/images/curriculum/../rain.webp" />);
    expect(container.querySelector('img')).toBeNull();
    expect(container.querySelector('.scene')?.textContent).toBe('☔');
  });
});

describe('Dots', () => {
  it('数量、当前态、已答态与 aria', async () => {
    const { Dots } = await import('../components/Dots');
    await render(<Dots total={9} current={3} results={[true, false]} />);
    const dots = container.querySelector('.dots')!;
    const items = dots.querySelectorAll('i');
    expect(items).toHaveLength(9);
    expect(items[3].classList.contains('cur')).toBe(true);
    expect(items[0].classList.contains('ok')).toBe(true); // results[0] 真值
    expect(items[1].classList.contains('ok')).toBe(false);
    expect(dots.getAttribute('aria-valuemax')).toBe('9');
    expect(dots.getAttribute('aria-valuenow')).toBe('4');
    expect(dots.getAttribute('role')).toBe('progressbar');
  });

  it('Player 的 {correct, attempts} 结果按真值判 ok（与旧口径一致）', async () => {
    const { Dots } = await import('../components/Dots');
    await render(<Dots total={2} current={1} results={[{ correct: false, attempts: 1 }, undefined]} />);
    const items = container.querySelectorAll('.dots i');
    expect(items[0].classList.contains('ok')).toBe(true); // 答过即 ok，不判对错
    expect(items[1].classList.contains('ok')).toBe(false);
  });
});

describe('LoadingBox', () => {
  it('统一加载态结构与默认文案', async () => {
    const { LoadingBox } = await import('../components/LoadingBox');
    await render(<LoadingBox />);
    const box = container.querySelector('.loading-box')! as HTMLElement;
    expect(box.getAttribute('role')).toBe('status');
    expect(box.getAttribute('aria-live')).toBe('polite');
    expect(box.querySelector('.spinner')).not.toBeNull();
    expect(box.textContent).toBe('正在加载…');

    await render(<LoadingBox text="正在加载词汇库…" />);
    expect(container.querySelector('.loading-box')!.textContent).toBe('正在加载词汇库…');
  });
});

describe('GoalRing', () => {
  it('复用 reader ProgressRing 渲染圆环 + 旧式「done / goal 课」标签', async () => {
    const { GoalRing } = await import('../components/GoalRing');
    await render(<GoalRing done={2} goal={4} />);
    const ring = container.querySelector('.ring')! as HTMLElement;
    expect(ring.querySelector('svg')).not.toBeNull(); // ProgressRing 的 SVG
    const label = ring.querySelector('.ring-label')!;
    expect(label.querySelector('b')?.textContent).toBe('2');
    expect(label.querySelector('small')?.textContent).toBe('/ 4 课');
  });

  it('goal=0 不除零', async () => {
    const { GoalRing } = await import('../components/GoalRing');
    await render(<GoalRing done={0} goal={0} />);
    expect(container.querySelector('.ring-label b')?.textContent).toBe('0');
  });
});

describe('ToastHost + toast()', () => {
  it('toast() 入队渲染，2400ms 后淡出、再 320ms 移除（时序复刻旧版）', async () => {
    vi.useFakeTimers();
    try {
      const { ToastHost, toast } = await import('../components/ToastHost');
      await render(<ToastHost />);
      const host = container.querySelector('#toast-host')! as HTMLElement;
      expect(host.getAttribute('aria-live')).toBe('assertive');
      expect(host.children).toHaveLength(0);

      // 两条同时入队都在位
      await act(async () => { toast('已加入生词簿', 'ok'); });
      await act(async () => { toast('警告一下', 'warn'); });
      expect(host.children).toHaveLength(2);
      expect(host.children[0].className).toBe('toast ok');
      expect(host.children[0].textContent).toBe('已加入生词簿');

      // 2400ms 后进入淡出（opacity 0 + transition）
      await act(async () => { vi.advanceTimersByTime(2400); });
      expect(host.children[0].getAttribute('style')).toContain('opacity: 0');

      // 再 320ms 全部移除
      await act(async () => { vi.advanceTimersByTime(320); });
      expect(host.children).toHaveLength(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('ToastHost 未挂载时 toast() 不炸（队列化，不渲染）', async () => {
    const { toast } = await import('../components/ToastHost');
    expect(() => toast('x', 'warn')).not.toThrow();
  });
});

describe('SpeakerButton', () => {
  it('点击播放：playing 态 + 请求带 tone（F-03 回归）', async () => {
    const bodies: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (_u: string, opts: RequestInit) => {
      bodies.push(String(opts.body));
      return new Response('audio-bytes', { status: 200 });
    }));
    const { SpeakerButton } = await import('../components/SpeakerButton');
    const settings = { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', kanaMode: 'standard', tone: 'polite', ttsVoices: { ja: 'v-ja' } };
    await render(<SpeakerButton text="こんにちは" lang="ja-JP" settings={settings} />);
    const btn = container.querySelector('.speaker-btn')! as HTMLButtonElement;
    expect(btn.getAttribute('aria-label')).toBe('播放发音');
    await act(async () => { btn.click(); });
    // play 桩经 setTimeout(0) 触发 onended——要一个真实 macrotask 才 settle
    await act(async () => { await new Promise((r) => { setTimeout(r, 10); }); });
    expect(btn.classList.contains('playing')).toBe(false); // 播放结束后复位
    const body = JSON.parse(bodies[0]);
    expect(body).toMatchObject({ text: 'こんにちは', lang: 'ja-JP', speed: 0.75, voice: 'v-ja', tone: 'polite' });
  });

  it('自定义 label', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 501 })));
    const { SpeakerButton } = await import('../components/SpeakerButton');
    await render(<SpeakerButton text="x" lang="ja-JP" label="▶" />);
    expect(container.querySelector('.speaker-btn')!.textContent).toBe('▶');
  });
});

describe('DiffLine', () => {
  it('按片段类型渲染分类高亮，错读带 title', async () => {
    const { DiffLine } = await import('../components/DiffLine');
    const { diffText } = await import('../speech/speech');
    // 'ねこ'→'いぬ' 两字全错且相邻 → 合并为一个 sub 片段（diffText 的合并语义）
    const segments = diffText('ねこ', 'いぬ');
    expect(segments).toHaveLength(1);
    await render(<DiffLine segments={segments} />);
    const line = container.querySelector('.diff-line')! as HTMLElement;
    expect(line.querySelectorAll('.diff.sub')).toHaveLength(1);
    expect(line.querySelector('.diff.sub')!.getAttribute('title')).toContain('读成了');
    expect(line.querySelector('.diff.sub')!.textContent).toBe('ねこ');

    await render(<DiffLine segments={[{ type: 'extra', expected: '', actual: 'です' }, { type: 'miss', expected: 'ねこ', actual: '' }]} />);
    expect(container.querySelector('.diff.extra')!.textContent).toBe('です');
    expect(container.querySelector('.diff.extra')!.getAttribute('title')).toBe('多读');
    expect(container.querySelector('.diff.miss')!.textContent).toBe('ねこ');
  });
});
