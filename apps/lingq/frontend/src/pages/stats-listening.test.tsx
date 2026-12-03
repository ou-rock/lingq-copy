// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import StatsPage from './StatsPage';

vi.hoisted(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

let root: Root;
let host: HTMLDivElement;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('matchMedia', vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('shows cumulative listening time for the selected language', async () => {
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    if (url.includes('/stats/')) {
      const language = url.split('/').pop();
      return Response.json({
        knownWordsCount: 0,
        distribution: { level1: 0, level2: 0, level3: 0, level4: 0, total: 0 },
        listenSeconds: language === 'japanese' ? 3725 : 0,
      });
    }
    if (url.includes('/lessons/counts')) return Response.json({});
    if (url.includes('/lessons/summary')) return Response.json({ items: [], nextCursor: null });
    return Response.json([]);
  }));

  await act(async () => root.render(
    <MemoryRouter><StatsPage /></MemoryRouter>,
  ));
  await act(async () => {});

  expect(host.textContent).toContain('累计收听');
  expect(host.textContent).toContain('1 小时 2 分 5 秒');
});
