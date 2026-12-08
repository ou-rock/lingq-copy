// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReaderPage from './ReaderPage';
import ReviewPage from './ReviewPage';

vi.hoisted(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  });
});

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  localStorage.clear();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

async function open(path: string) {
  await act(async () => {
    root.render(<MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/review/:language" element={<ReviewPage />} />
        <Route path="/lessons/:id" element={<ReaderPage />} />
      </Routes>
    </MemoryRouter>);
  });
}

function button(label: string) {
  const match = [...host.querySelectorAll('button')].find(el => el.textContent?.includes(label));
  if (!match) throw new Error('Missing button: ' + label);
  return match;
}

it('reaches full mastery when every learnable word is known and handles punctuation-only lessons', async () => {
  let words = ['Haus', 'Tor', '.', '5kg', 'Haus'];
  vi.stubGlobal('fetch', async (url: string) => Response.json(
    url.endsWith('/lessons/a') ? { id: 'a', title: 'Test', language: 'german',
      tokens: words.map((text, position) => ({ text, position, sentenceIndex: 0 })) }
      : url.endsWith('/words/german?lessonId=a') ? ['Haus', 'Tor'].map(text => ({ text, level: 4 }))
      : url.includes('/phrases/') ? [] : {},
  ));
  await open('/lessons/a');
  expect(host.querySelector('.reader-topbar-progress')!.textContent).toBe('100%');
  await act(async () => root.render(null));
  words = ['…', '!'];
  await open('/lessons/a');
  expect(host.querySelector('.reader-topbar-progress')!.textContent).toBe('0%');
});

it('keeps rapid page turns in range, uses the last slider destination, and cancels a turn on exit', async () => {
  // Prose pages hold 24 sentences, so three pages needs 49 sentences.
  const tokens = Array.from({ length: 49 }, (_, position) => ({
    text: 'Wort', position, sentenceIndex: position,
  }));
  vi.stubGlobal('fetch', async (url: string) => Response.json(
    url.endsWith('/lessons/a') ? { id: 'a', title: 'Test', language: 'german', tokens }
      : url.includes('/words/') || url.includes('/phrases/') ? [] : {},
  ));
  await open('/lessons/a');
  vi.useFakeTimers();
  try {
    const next = host.querySelector<HTMLButtonElement>('.reader-desktop-next')!;
    await act(async () => { next.click(); vi.advanceTimersByTime(150); });
    expect(host.textContent).toContain('第 2 页');
    const prev = button('上一页');
    await act(async () => { prev.click(); prev.click(); vi.advanceTimersByTime(150); });
    expect(host.textContent).toContain('第 1 页');
    expect(prev.disabled).toBe(true);

    const slider = host.querySelector<HTMLInputElement>('[aria-label="页面滑块"]')!;
    function slide(to: string) {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, to);
      slider.dispatchEvent(new Event('input', { bubbles: true }));
    }
    await act(async () => { slide('3'); slide('2'); vi.advanceTimersByTime(150); });
    expect(host.textContent).toContain('第 2 页');
    await act(async () => { next.click(); next.click(); vi.advanceTimersByTime(150); });
    expect(host.textContent).toContain('第 3 页');
    expect(next.disabled).toBe(true);
    await act(async () => { prev.click(); });
    await act(async () => root.render(null));
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }
}, 30_000);

it('retains a failed grade, and advances once only after a successful retry', async () => {
  const cards = ['Haus', 'Buch'].map(word => ({
    word, definition: '释义', contextSentence: '', level: 2, nextReviewDate: '2000-01-01',
  }));
  const replies: Array<(response: Response) => void> = [];
  vi.stubGlobal('fetch', (url: string, options?: RequestInit) => {
    if (!url.endsWith('/result')) return Promise.resolve(Response.json(cards));
    expect(JSON.parse(options!.body as string).dueAt).toBe('2000-01-01');
    return new Promise<Response>(resolve => replies.push(resolve));
  });
  await open('/review/german');
  await act(async () => host.querySelector<HTMLElement>('.review-card')!.click());
  const grade = button('记住了');
  await act(async () => { grade.click(); grade.click(); });
  expect(replies).toHaveLength(1);
  await act(async () => replies[0](Response.json({ error: 'offline' }, { status: 503 })));
  expect(host.querySelector('[role=alert]')?.textContent).toContain('重试');
  expect(host.textContent).toContain('1 / 2');
  await act(async () => button('记住了').click());
  await act(async () => replies[1](Response.json({ success: true })));
  expect(host.textContent).toContain('Buch');
  expect(host.textContent).toContain('2 / 2');
  await act(async () => host.querySelector<HTMLElement>('.review-card')!.click());
  await act(async () => button('忘记了').click());
  await act(async () => replies[2](Response.json({ error: 'offline' }, { status: 503 })));
  expect(host.textContent).not.toContain('暂无待复习词汇');
  await act(async () => button('忘记了').click());
  await act(async () => replies[3](Response.json({ success: true })));
  expect(host.textContent).toContain('暂无待复习词汇');
}, 30_000);

it('reloads the due queue when another session has already changed this card', async () => {
  let fetched = 0;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/result')) return Response.json({ error: 'changed' }, { status: 409 });
    return Response.json(fetched++ === 0 ? [{
      word: 'Haus', level: 2, definition: '房子', contextSentence: '', nextReviewDate: '2000-01-01',
    }] : []);
  });
  await open('/review/german');
  await act(async () => host.querySelector<HTMLElement>('.review-card')!.click());
  await act(async () => button('记住了').click());
  expect(host.textContent).not.toContain('暂无待复习词汇');
  await act(async () => button('重新加载卡片').click());
  expect(fetched).toBe(2);
  expect(host.textContent).toContain('暂无待复习词汇');
}, 30_000);

it('navigates without marking words and retries only unsaved explicit selections', async () => {
  // Page 2 starts after 24 sentences; Ende stays off the first page.
  const tokens = Array.from({ length: 25 }, (_, position) => ({
    text: position === 24 ? 'Ende' : position === 0 ? 'Tag' : 'Haus',
    position, sentenceIndex: position,
  }));
  const saved: string[] = [];
  const attempts: string[] = [];
  let failHouse = true;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/lessons/a')) return Response.json({ id: 'a', title: 'Test', language: 'german', tokens });
    if (url.endsWith('/words/german?lessonId=a')) return Response.json(saved.map(text => ({ text, level: 4 })));
    if (url.endsWith('/known')) {
      const word = url.split('/').slice(-2)[0];
      attempts.push(word);
      if (word === 'Haus' && failHouse) return Response.json({ error: 'offline' }, { status: 503 });
      saved.push(word);
    }
    return Response.json(url.includes('/phrases/') ? [] : {});
  });
  await open('/lessons/a');
  await act(async () => {
    host.querySelector<HTMLButtonElement>('.reader-desktop-next')!.click();
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  expect(host.textContent).toContain('第 2 页');
  expect(attempts).toEqual([]);
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  expect(host.textContent).toContain('第 1 页');
  await act(async () => {
    const slider = host.querySelector<HTMLInputElement>('[aria-label="页面滑块"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '2');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  expect(host.textContent).toContain('第 2 页');
  await act(async () => {
    button('上一页').click();
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  await act(async () => {
    host.querySelector<HTMLButtonElement>('.reader-mobile-next')!.click();
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  expect(host.textContent).toContain('第 2 页');
  expect(attempts).toEqual([]);
  await act(async () => {
    button('上一页').click();
    await new Promise(resolve => setTimeout(resolve, 180));
  });
  await act(async () => button('标为已知').click());
  expect(saved).toEqual(['Tag']);
  expect(host.querySelector('[role=alert]')?.textContent).toContain('重试');
  failHouse = false;
  await act(async () => button('标为已知').click());
  expect(attempts).toEqual(['Tag', 'Haus', 'Haus']);
  expect(host.textContent).toContain('本页已完成');
  await act(async () => root.unmount());
  root = createRoot(host);
  await open('/lessons/a');
  expect(host.textContent).toContain('本页已完成');
}, 30_000);
