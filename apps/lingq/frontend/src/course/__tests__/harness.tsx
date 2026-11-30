// views-smoke harness（design W13）：jsdom 里真实渲染每个视图。
//
// 与旧 apps/immerso/tests/views-smoke.test.js 的对应关系：
//   · fetch 桩按 /api/courses、/api/progress、/api/speech/*、/data/* 分流
//     （新增 /api/library/plan 与 /api/library/transcript，视频闭环两视图需要）
//   · jsdom 未实现的媒体/滚动 API 一并桩掉（play→onended、scrollTo）
//   · console.error 捕获作为质量门槛（与旧 harness 一致）
//   · React 渲染统一走 act()，异步数据加载用 flush() 推进微任务+定时器
import fs from 'node:fs';
import { signedCatalog } from './catalog-fixture';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// __dirname = apps/lingq/frontend/src/course/__tests__ → 上溯五级到 apps/，再进 immerso
const IMMERSO = path.resolve(__dirname, '..', '..', '..', '..', '..', 'immerso');

export const courses = JSON.parse(fs.readFileSync(path.join(IMMERSO, 'content', 'courses.json'), 'utf8')).courses;
const directory = signedCatalog(courses);
export const dialogues = JSON.parse(fs.readFileSync(path.join(IMMERSO, 'content', 'dialogues.json'), 'utf8'));
export const vocabBank = JSON.parse(fs.readFileSync(path.join(IMMERSO, 'content', 'vocab-bank.json'), 'utf8'));

export const PROGRESS = {
  lessons: { 'ja-u1-l1': { score: 88 }, 'ja-u1-l2': { score: 72 } },
  phrases: [
    { id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP', addedAt: '2026-01-01T00:00:00Z' },
    { id: 'de:Hallo', courseId: 'de', text: 'Hallo', scene: '👋', lang: 'de-DE', addedAt: '2026-01-01T00:00:00Z' },
  ],
  review: { 'ja:こんにちは': { box: 2, due: 0, seen: 3, lapsed: 1 } },
  videoSessions: [],
  stats: { streak: 3, lastActive: '2026-01-01', xp: 120, dailyGoal: 2, today: '2026-01-01', todayCount: 1 },
  settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} },
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });

/** 安装浏览器环境桩 + fetch 分流桩；返回 { restore, errors, setFetch }。 */
export function installDom() {
  const errors: string[] = [];
  const origError = console.error;
  console.error = (...args: unknown[]) => { errors.push(args.map(String).join(' ')); origError(...args); };

  // React 18 要求显式声明 act 环境，否则每次 act 都告警（会被上面的 console.error
  // 捕获成质量门槛误报）。
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  // jsdom 未实现媒体播放：play 后触发 onended，让 speak() 正常 settle
  window.HTMLMediaElement.prototype.play = function play(this: HTMLMediaElement) {
    setTimeout(() => { this.onended?.(new Event('ended')); }, 0);
    return Promise.resolve();
  };
  window.HTMLMediaElement.prototype.pause = () => undefined;
  window.scrollTo = () => {};
  // jsdom 未实现 URL.createObjectURL（blob 音频播放要拿对象 URL）
  (globalThis.URL as unknown as { createObjectURL: unknown }).createObjectURL = () => 'blob:mock';
  (globalThis.URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = () => {};
  // reader 的 ProgressRing（GoalRing 复用）启动即查询 matchMedia
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;

  const defaultFetch = async (url: string) => {
    const u = String(url);
    if (u.includes('/api/catalog/manifest.json')) {
      return json(directory);
    }
    if (u.includes('/api/review/due')) {
      return json({ items: [{ id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP', review: { box: 2, due: 0 } }] });
    }
    if (u.includes('/api/progress')) return json({ progress: PROGRESS });
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, masked: '', models: { tts: 'stepaudio-3-tts', voice: 'v', asr: 'stepaudio-2.5-asr' }, transcript: { configured: false } } });
    }
    if (u.includes('/api/speech/status')) return json({ stepfun: { keyPresent: false, models: {} } });
    if (u.includes('/api/library/plan')) {
      return json({
        video: { videoId: 'dQw4w9WgXcQ', title: 'テスト', author: 'Chan' },
        captionWarning: null,
        analysis: {
          coverageBefore: 20, coverageAfter: 80,
          sentences: [{ text: 'こんにちは', start: 0, duration: 1 }, { text: 'ありがとう', start: 1, duration: 1 }],
          keyWords: [
            { key: '友達', surface: '友達', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] },
            { key: '映画', surface: '映画', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] },
          ],
        },
        session: null,
      });
    }
    if (u.includes('/api/library/transcript')) {
      return json({
        videoId: 'dQw4w9WgXcQ', title: '测试视频', author: 'Chan', lang: 'ja',
        sentences: [{ text: 'こんにちは', start: 0, duration: 1 }, { text: 'ありがとう', start: 1, duration: 1 }],
      });
    }
    if (u.includes('/api/tts')) return new Response('audio-bytes', { status: 200 });
    if (u.includes('/api/asr')) return json({ text: 'こんにちは' });
    if (u.includes('/data/catalog/manifest.json')) return json(directory);
    if (u.includes('/data/dialogues.json')) return json(dialogues);
    if (u.includes('/data/vocab-bank.json')) return json(vocabBank);
    return json({});
  };

  const realFetch = globalThis.fetch;
  let fetchImpl: typeof fetch = defaultFetch as unknown as typeof fetch;
  globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    fetchImpl(input, init)) as typeof fetch;

  return {
    errors,
    /** 临时替换 fetch 实现（返回恢复函数由调用方负责 nested 恢复）。 */
    setFetch(impl: (url: string, opts?: RequestInit) => Promise<Response>) {
      fetchImpl = impl as unknown as typeof fetch;
    },
    resetFetch() {
      fetchImpl = defaultFetch as unknown as typeof fetch;
    },
    restore() {
      globalThis.fetch = realFetch;
      (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
      console.error = origError;
    },
  };
}

let root: Root | null = null;

/** 在 act 里渲染组件，返回容器。内置短暂等待：异步数据加载的 setState 也落在 act 内。 */
export async function render(ui: React.ReactNode): Promise<HTMLDivElement> {
  const container = document.createElement('div');
  document.body.append(container);
  await act(async () => {
    root = createRoot(container);
    root.render(ui);
    await new Promise((r) => { setTimeout(r, 20); });
  });
  return container;
}

/** 推进微任务 + 宏任务（异步数据加载 / speak 的 setTimeout 桩）。 */
export async function flush(ms = 30): Promise<void> {
  await act(async () => {
    await new Promise((r) => { setTimeout(r, ms); });
  });
}

export function cleanup() {
  if (root) {
    act(() => { root?.unmount(); });
    root = null;
  }
  document.body.innerHTML = '';
}

export const noErrors = (label: string, errors: string[]) => {
  if (errors.length) {
    throw new Error(`${label} 渲染期间有 console.error：\n${errors.join('\n')}`);
  }
};
