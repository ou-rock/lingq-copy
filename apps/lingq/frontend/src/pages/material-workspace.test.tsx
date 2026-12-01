// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ImportModal from '../components/ImportModal';
import ReaderTopBar from '../components/Reader/ReaderTopBar';
import LessonListPage from './LessonListPage';
import DiscoveryPage from './DiscoveryPage';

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
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function find<T extends HTMLElement>(selector: string): T {
  const node = host.querySelector<T>(selector);
  if (!node) throw new Error(`Missing element ${selector}`);
  return node;
}

function mode(label: RegExp): HTMLButtonElement {
  const node = [...host.querySelectorAll<HTMLButtonElement>('[role=dialog] button')]
    .find(button => label.test(button.textContent?.trim() ?? ''));
  if (!node) throw new Error(`Missing input source ${label}`);
  return node;
}

async function setValue(node: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string) {
  const prototype = node instanceof HTMLSelectElement ? HTMLSelectElement.prototype
    : node instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, 'value')!.set!.call(node, value);
    node.dispatchEvent(new Event(node instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
  });
}

function selectWith(optionValue: string): HTMLSelectElement {
  const control = [...host.querySelectorAll<HTMLSelectElement>('select')]
    .find(node => [...node.options].some(option => option.value === optionValue));
  if (!control) throw new Error(`No selector provides ${optionValue}`);
  return control;
}

// LessonListPage also loads the recently-read row and the folder list on mount.
// Answer those side requests with empty lists so each test only observes the
// lesson-list requests it is asserting on.
function sideRequest(url: string): Response | null {
  const { pathname } = new URL(url, 'http://test');
  if (pathname.endsWith('/lessons/recent') || pathname.endsWith('/folders')) return Response.json({ items: [] });
  return null;
}

function requestBody(body: BodyInit | undefined | null): Record<string, unknown> {
  if (body instanceof FormData) return Object.fromEntries(body.entries());
  if (typeof body !== 'string') throw new Error('Expected JSON or multipart acquisition payload');
  return JSON.parse(body);
}

describe('Reader material workspace', () => {
  const variants = [
    { name: 'manual', toggle: /手动|粘贴文本/, value: 'Ich lese ein Buch.', field: 'text', route: '/lessons', format: 'txt' },
    { name: 'TXT', toggle: /文件/, value: 'beispiel.txt', field: 'file', route: '/lessons', format: 'txt' },
    { name: 'EPUB', toggle: /文件/, value: 'beispiel.epub', field: 'file', route: '/lessons', format: 'epub' },
    { name: 'web', toggle: /网页|URL/, value: 'https://example.com/text', field: 'url', route: '/lessons/import-url' },
    { name: 'HTML', toggle: /HTML/i, value: '<article><p>Ich lese.</p></article>', field: 'text', route: '/lessons', format: 'html' },
    { name: 'AI', toggle: /AI.*生成|生成.*AI/i, value: 'Ein Besuch in der Bibliothek', field: 'prompt', route: '/lessons/generate' },
  ] as const;

  it.each(variants)('submits title, language and level with $name', async (variant) => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => Response.json({
      id: 'material-id', partCount: 1,
    }, { status: 201 }));
    vi.stubGlobal('fetch', fetchMock);
    const succeeded = vi.fn();
    await act(async () => root.render(<ImportModal onClose={vi.fn()} onSuccess={succeeded} />));
    await act(async () => mode(variant.toggle).click());
    await setValue(selectWith('german'), 'german');
    await setValue(selectWith('A2'), 'A2');
    const title = host.querySelector<HTMLInputElement>('#import-title')
      ?? [...host.querySelectorAll<HTMLInputElement>('input[type=text]')].find(input =>
        [...(input.labels ?? [])].some(label => label.textContent?.includes('标题')));
    if (!title) throw new Error('Missing common title field');
    await setValue(title, 'Lesestoff');

    if (variant.field === 'file') {
      const input = find<HTMLInputElement>('[role=dialog] input[type=file]');
      const file = new File(['fixture'], variant.value, {
        type: variant.name === 'EPUB' ? 'application/epub+zip' : 'text/plain',
      });
      await act(async () => {
        Object.defineProperty(input, 'files', { configurable: true, value: [file] });
        input.dispatchEvent(new Event('change', { bubbles: true }));
      });
    } else {
      const input = variant.field === 'url'
        ? find<HTMLInputElement>('[role=dialog] input[type=url]')
        : find<HTMLTextAreaElement>('[role=dialog] textarea');
      await setValue(input, variant.value);
    }

    await act(async () => find<HTMLButtonElement>('[role=dialog] .import-modal__submit').click());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(new URL(url, 'http://localhost').pathname).toBe(`/reader/api${variant.route}`);
    expect(init?.method).toBe('POST');
    const body = requestBody(init?.body);
    expect(body).toMatchObject({ language: 'german', level: 'A2', title: 'Lesestoff' });
    if ('format' in variant) expect(body.format).toBe(variant.format);
    if (variant.field === 'file') expect((body.file as File).name).toBe(variant.value);
    else expect(body[variant.field]).toBe(variant.value);
    expect(succeeded).toHaveBeenCalledOnce();
  });

  it('sends compound saved-material filters and retains the stable Reader link', async () => {
    const material = { id: 'saved-a', title: 'Lesestoff', language: 'german', source: 'html',
      level: 'A2', importedAt: '2026-10-01T10:00:00Z', progress: 23.75 };
    const fetchMock = vi.fn(async (_url: string) => Response.json({ items: [material], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => root.render(<MemoryRouter basename="/reader" initialEntries={['/reader/lessons']}>
      <LessonListPage />
    </MemoryRouter>));
    const language = [...host.querySelectorAll<HTMLButtonElement>('button')].find(node => node.textContent?.trim() === '德语');
    const card = find<HTMLElement>('.lesson-card');
    expect(card.querySelector('time')?.dateTime).toBe(material.importedAt);
    expect(card.textContent).toContain('HTML');
    expect(card.textContent).toContain('A2');
    expect(card.textContent).toContain('24% 已掌握');
    expect(card.querySelector<HTMLElement>('.lesson-card__ring')?.style.getPropertyValue('--progress')).toBe('23.75%');
    expect(card.querySelector('button[aria-label="删除课程"]')).not.toBeNull();
    if (language) await act(async () => language.click());
    else await setValue(selectWith('german'), 'german');
    await setValue(selectWith('html'), 'html');
    await setValue(selectWith('A2'), 'A2');
    const search = host.querySelector<HTMLInputElement>('input[type=search]')
      ?? [...host.querySelectorAll<HTMLInputElement>('input')].find(input =>
        /搜索|关键字|关键词/.test(`${input.getAttribute('aria-label') ?? ''} ${input.placeholder}`));
    if (!search) throw new Error('Missing material search control');
    await setValue(search, 'Lesestoff');
    await act(async () => vi.waitFor(() => {
      const latest = new URL(fetchMock.mock.calls.at(-1)![0], 'http://localhost');
      expect(Object.fromEntries(latest.searchParams)).toMatchObject({
        language: 'german', source: 'html', level: 'A2', q: 'Lesestoff',
      });
    }));
    const link = [...host.querySelectorAll('a')].find(node => node.textContent?.trim() === 'Lesestoff');
    expect(link?.getAttribute('href')).toBe('/reader/lessons/saved-a');
  });
  it('rehydrates search and unknown legacy choices from a shared catalog URL', async () => {
    const saved = { id: 'legacy-1', title: '古い記録', language: 'japanese', importedAt: '2026-10-01' };
    const fetchMock = vi.fn(async (_url: string) => Response.json({ items: [saved], nextCursor: null }));
    vi.stubGlobal('fetch', fetchMock);
    await act(async () => root.render(<MemoryRouter basename="/reader" initialEntries={[
      '/reader/lessons?language=japanese&source=unknown&level=unknown&q=%E5%8F%A4%E3%81%84',
    ]}>
      <LessonListPage />
    </MemoryRouter>));
    const outgoing = new URL(fetchMock.mock.calls[0][0], 'http://localhost');
    expect(Object.fromEntries(outgoing.searchParams)).toMatchObject({
      language: 'japanese', source: 'unknown', level: 'unknown', q: '古い',
    });
    expect(find<HTMLInputElement>('input[type=search]').value).toBe('古い');
    expect(host.textContent).toContain('来源未记录');
    expect(host.textContent).toContain('未分级');
    const link = [...host.querySelectorAll('a')].find(node => node.textContent?.trim() === '古い記録');
    expect(link?.getAttribute('href')).toBe('/reader/lessons/legacy-1');
  });

  it('restarts at page one after a stale cursor and replaces mounted cards when paging', async () => {
    let stale = false;
    const seen: Array<string | null> = [];
    vi.stubGlobal('fetch', async (url: string) => {
      const side = sideRequest(url);
      if (side) return side;
      const cursor = new URL(url,'http://test').searchParams.get('cursor');
      seen.push(cursor);
      if (stale && cursor) return Response.json({error:'changed'},{status:409});
      return Response.json({items:[{id:cursor || 'first',title:cursor || 'first',importedAt:'2026-01-01',language:'german'}],
        nextCursor:cursor ? null : 'next'});
    });
    await act(async () => root.render(<MemoryRouter initialEntries={['/lessons']}><LessonListPage /></MemoryRouter>));
    const pageButton = (text:string) => [...host.querySelectorAll<HTMLButtonElement>('nav button')].find(el=>el.textContent===text)!;
    await act(async()=>pageButton('下一页').click());
    expect([...host.querySelectorAll('.lesson-card__title')].map(a=>a.textContent)).toEqual(['next']);
    expect(document.activeElement?.textContent).toBe('next');
    await act(async()=>pageButton('上一页').click());
    stale = true;
    await act(async()=>pageButton('下一页').click());
    expect(seen).toEqual([null,'next',null,'next',null]);
    expect(find('.lesson-card__title').textContent).toBe('first');
  });

  it('debounces typed queries, aborts an old request and keeps late results out of the list', async () => {
    const calls: Array<{q:string|null; signal:AbortSignal}> = [];
    let release: (()=>void) | undefined;
    vi.stubGlobal('fetch', async (url:string, init:RequestInit) => {
      const side = sideRequest(url);
      if (side) return side;
      const q = new URL(url,'http://test').searchParams.get('q');
      calls.push({q,signal:init.signal!});
      if (q === 'ABC') await new Promise<void>(resolve=>{release=resolve;});
      return Response.json({items:[{id:q ?? 'all',title:q ?? 'all',language:'german',importedAt:'2026-01-01'}],nextCursor:null});
    });
    await act(async()=>root.render(<MemoryRouter><LessonListPage /></MemoryRouter>));
    const input = find<HTMLInputElement>('input[type=search]');
    vi.useFakeTimers();
    try {
      for (const text of ['A','AB','ABC']) await setValue(input,text);
      expect(calls.map(r=>r.q)).toEqual([null]);
      await act(async()=>{vi.advanceTimersByTime(200);});
      await setValue(input,'ABCD');
      expect(calls[1].signal.aborted).toBe(true);
      await act(async()=>{vi.advanceTimersByTime(200);});
      await act(async()=>release!());
      expect(calls.map(r=>r.q)).toEqual([null,'ABC','ABCD']);
      expect(find('.lesson-card__title').textContent).toBe('ABCD');
    } finally { vi.useRealTimers(); }
  });

  it('can switch a browser back to the legacy array API', async () => {
    localStorage.setItem('reader.lessonSummary','0');
    try {
      const fetchMock = vi.fn(async (url:string)=>sideRequest(url) ?? Response.json([]));
      vi.stubGlobal('fetch',fetchMock);
      await act(async()=>root.render(<MemoryRouter><LessonListPage /></MemoryRouter>));
      const listCalls = fetchMock.mock.calls.map(call => call[0]).filter(url => sideRequest(url) === null);
      expect(listCalls[0]).toMatch(/^\/reader\/api\/lessons\?/);
    } finally { localStorage.removeItem('reader.lessonSummary'); }
  });

  it('returns from the Reader to the selected page, focused link and scroll position', async () => {
    const scroll = vi.spyOn(window,'scrollTo').mockImplementation(()=>{});
    vi.stubGlobal('scrollY',280);
    vi.stubGlobal('fetch',async(url:string)=>{
      const next = new URL(url,'http://test').searchParams.has('cursor');
      const id = next ? 'second' : 'first';
      return Response.json({items:[{id,title:id,language:'german',importedAt:'2026-01-01'}],nextCursor:next?null:'next'});
    });
    try {
      await act(async()=>root.render(<MemoryRouter initialEntries={['/lessons?language=german']}>
        <Routes><Route path="/lessons" element={<LessonListPage />} />
          <Route path="/lessons/:id" element={<ReaderTopBar title="second" language="german" lessonId="second" progress={0}
            stats={{newWords:0,learning:0,known:0}} reviewCount={0} panelOpen={false} onTogglePanel={()=>{}} />} />
        </Routes>
      </MemoryRouter>));
      await act(async()=>find<HTMLButtonElement>('nav[aria-label="课程分页"] button').click());
      await act(async()=>find<HTMLAnchorElement>('#lesson-link-second').click());
      await act(async()=>find<HTMLAnchorElement>('.reader-topbar-back').click());
      expect(document.activeElement?.id).toBe('lesson-link-second');
      expect(scroll).toHaveBeenCalledWith(0,280);
    } finally { scroll.mockRestore(); }
  });
});

it('opens the private catalog or Add from the posted Discovery links under the Reader mount', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => sideRequest(url)
    ?? Response.json(url.includes('/lessons/summary') ? { items: [], nextCursor: null } : [])));
  await act(async () => root.render(<MemoryRouter basename="/reader" initialEntries={['/reader/discovery']}>
    <Routes>
      <Route path="/discovery" element={<DiscoveryPage />} />
      <Route path="/lessons" element={<LessonListPage />} />
    </Routes>
  </MemoryRouter>));
  const links = [...host.querySelectorAll('nav[aria-label="个人素材"] a')];
  expect(links.map(link => [link.textContent, link.getAttribute('href')])).toEqual([
    ['我的素材', '/reader/lessons'],
    ['新增素材', '/reader/lessons?import=1'],
  ]);
  await act(async () => (links[1] as HTMLAnchorElement).click());
  expect(find('[role=dialog]').textContent).toContain('导入课程');
  expect(find<HTMLInputElement>('input[type=search]').value).toBe('');
  const discovery = [...host.querySelectorAll('a')].find(link => link.textContent === '发现内容');
  expect(discovery?.getAttribute('href')).toBe('/reader/discovery');
});
