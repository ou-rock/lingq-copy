// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { act } from 'react';
import { cleanup, flush, installDom, noErrors, render } from './harness';
import { initState } from '../store/store';
import { courses } from './harness';
import { YouTubeEmbed } from '../components/YouTubeEmbed';
import { LibraryView } from '../views/LibraryView';
import { LibraryVideoView } from '../views/LibraryVideoView';
import { VideoLearnView } from '../views/VideoLearnView';

const PACK = {
  videoId: 'SmxSCZzV7j0',
  lang: 'ja',
  title: 'Bite Size Japanese',
  author: 'Bite Size Japanese',
  thumbnail: 'https://i.ytimg.com/vi/SmxSCZzV7j0/sddefault.jpg',
  sentenceCount: 367,
  learnPath: '#/library/learn/SmxSCZzV7j0/ja',
};

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json', ...headers } });

let dom: ReturnType<typeof installDom>;

beforeEach(async () => {
  dom = installDom();
  await initState(courses);
});
afterEach(() => {
  cleanup();
  dom.restore();
  vi.restoreAllMocks();
});

describe('课程库：导入 / 导出 / 删除', () => {
  it('列出已导入课程包，并能导出、在确认后删除', async () => {
    const deleted: string[] = [];
    const exported: string[] = [];
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      if (u.includes('/api/library/imported-packs')) return json({ packs: [PACK] });
      if (u.includes('/api/library/export-pack')) {
        exported.push(u);
        return new Response('{"kind":"langrock-course-pack"}', {
          status: 200,
          headers: {
            'content-type': 'application/json',
            'content-disposition': 'attachment; filename="langrock-ja-SmxSCZzV7j0-Bite-Size-Japanese.langrock-pack.json"',
          },
        });
      }
      if (u.includes('/api/library/imported-pack') && opts.method === 'DELETE') {
        deleted.push(u);
        return json({ ok: true, ...PACK });
      }
      return json({});
    });

    const page = await render(<LibraryView />);
    await flush();
    expect(page.textContent).toContain('Bite Size Japanese');
    expect(page.textContent).toContain('367 句');
    const exportBtn = [...page.querySelectorAll('button')].find((b) => b.textContent === '导出课程包');
    const deleteBtn = [...page.querySelectorAll('button')].find((b) => b.textContent === '删除');
    expect(exportBtn, '应有导出课程包按钮').not.toBeNull();
    expect(deleteBtn, '应有删除按钮').not.toBeNull();

    const anchorClick = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
    await act(async () => {
      exportBtn!.click();
      await new Promise((r) => { setTimeout(r, 20); });
    });
    expect(exported[0]).toContain('/api/library/export-pack?video=SmxSCZzV7j0&courseId=ja');
    expect(anchorClick).toHaveBeenCalled();
    anchorClick.mockRestore();

    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => {
      deleteBtn!.click();
      await new Promise((r) => { setTimeout(r, 20); });
    });
    expect(confirm).toHaveBeenCalled();
    expect(deleted[0]).toContain('/api/library/imported-pack?video=SmxSCZzV7j0&courseId=ja');
    noErrors('library pack actions', dom.errors);
  });

  it('重复导入会先确认再带 overwrite=1 提交', async () => {
    const posts: string[] = [];
    dom.setFetch(async (url: string, opts: RequestInit = {}) => {
      const u = String(url);
      if (u.includes('/api/library/imported-packs')) return json({ packs: [PACK] });
      if (u.includes('/api/library/import-pack') && opts.method === 'POST') {
        posts.push(u);
        if (!u.includes('overwrite=1')) {
          return json({ error: '该课程已导入。《Bite Size Japanese》。确认覆盖后再导入。', code: 'PACK_EXISTS', title: 'Bite Size Japanese', videoId: 'SmxSCZzV7j0', lang: 'ja' }, 409);
        }
        return json({ ok: true, overwritten: true, ...PACK });
      }
      return json({});
    });

    const page = await render(<LibraryView />);
    await flush();
    const input = page.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input, '应有课程包文件选择器').not.toBeNull();
    const file = new File([JSON.stringify({ kind: 'langrock-course-pack' })], 'demo.langrock-pack.json', { type: 'application/json' });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    await act(async () => {
      Object.defineProperty(input!, 'files', { configurable: true, value: [file] });
      input!.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise((r) => { setTimeout(r, 40); });
    });
    expect(confirm).toHaveBeenCalled();
    expect(posts[0]).toBe('/api/library/import-pack');
    expect(posts.some((u) => u.includes('overwrite=1'))).toBe(true);
    noErrors('library overwrite confirm', dom.errors);
  });
});

describe('学习页：导出与课程包快照重算入口', () => {
  it('学习页提供导出按钮，并在 pack 快照上提供按词库重算', async () => {
    const plans: string[] = [];
    dom.setFetch(async (url: string) => {
      const u = String(url);
      if (u.includes('/api/library/plan')) {
        plans.push(u);
        return json({
          video: { videoId: 'SmxSCZzV7j0', title: 'Bite Size Japanese' },
          pack: { source: 'pack', kind: 'langrock-course-pack', version: 1 },
          analysis: {
            coverageBefore: 10, coverageAfter: 40,
            sentences: [{ text: 'こんにちは', start: 0, duration: 1 }],
            keyWords: [{ key: '天気', surface: '天気', count: 1, clips: [{ start: 0, end: 2, sentenceIndex: 0 }] }],
          },
        });
      }
      if (u.includes('/api/library/export-pack')) {
        return new Response('{}', { status: 200, headers: { 'content-disposition': 'attachment; filename="x.langrock-pack.json"' } });
      }
      return json({});
    });
    const page = await render(<VideoLearnView videoId="SmxSCZzV7j0" lang="ja" />);
    await flush(60);
    expect(page.textContent).toContain('导出课程包');
    expect(page.textContent).toContain('当前学习计划来自课程包导出时的快照');
    const recompute = [...page.querySelectorAll('button')].find((b) => (b.textContent || '').includes('按我的词库重算'));
    expect(recompute).not.toBeNull();
    await act(async () => {
      recompute!.click();
      await new Promise((r) => { setTimeout(r, 30); });
    });
    expect(plans.some((u) => u.includes('recompute=1'))).toBe(true);
    noErrors('video learn pack snapshot', dom.errors);
  });
});

describe('YouTube 嵌入失败可恢复', () => {
  it('超时后展示失败提示，重试会再加载 iframe', async () => {
    const page = await render(<YouTubeEmbed videoId="SmxSCZzV7j0" readyTimeoutMs={30} packed />);
    await act(async () => {
      await new Promise((r) => { setTimeout(r, 50); });
    });
    expect(page.textContent).toContain('视频暂时无法嵌入播放');
    expect(page.textContent).toContain('可以先继续学习');
    const retry = [...page.querySelectorAll('button')].find((b) => b.textContent === '重试播放');
    expect(retry).not.toBeNull();
    await act(async () => {
      retry!.click();
      await new Promise((r) => { setTimeout(r, 10); });
    });
    expect(page.querySelector('iframe'), '重试后应重新挂上 iframe').not.toBeNull();
    expect((page.querySelector('iframe') as HTMLIFrameElement).getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    noErrors('youtube embed failure', dom.errors);
  });

  it('收到播放器 onError 消息时进入失败态', async () => {
    const page = await render(<YouTubeEmbed videoId="ebshL-ngwzM" readyTimeoutMs={5000} />);
    await act(async () => {
      window.dispatchEvent(new MessageEvent('message', {
        origin: 'https://www.youtube.com',
        data: JSON.stringify({ event: 'onError', info: 153 }),
      }));
      await new Promise((r) => { setTimeout(r, 10); });
    });
    expect(page.textContent).toContain('视频暂时无法嵌入播放');
    noErrors('youtube embed onError', dom.errors);
  });

  it('字幕浏览页使用同一嵌入组件，并提供导出按钮', async () => {
    const page = await render(<LibraryVideoView videoId="dQw4w9WgXcQ" />);
    await flush(60);
    const frame = page.querySelector('iframe') as HTMLIFrameElement | null;
    expect(frame, '应渲染嵌入播放器').not.toBeNull();
    expect(frame!.src).toContain('https://www.youtube.com/embed/dQw4w9WgXcQ');
    expect(frame!.src).toContain('enablejsapi=1');
    expect(frame!.getAttribute('referrerpolicy')).toBe('strict-origin-when-cross-origin');
    expect([...page.querySelectorAll('button')].some((b) => b.textContent === '导出课程包')).toBe(true);
    noErrors('library video embed', dom.errors);
  });
});
