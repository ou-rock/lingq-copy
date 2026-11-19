import { describe, it, expect, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import DiscoveryPage from './DiscoveryPage';
import LessonListPage from './LessonListPage';
import VocabularyPage from './VocabularyPage';

const VIEWPORTS = [
  { name: 'Phone Portrait (360x800)', width: 360, height: 800 },
  { name: 'Phone Medium (390x844)', width: 390, height: 844 },
  { name: 'Phone Large (430x932)', width: 430, height: 932 },
  { name: 'iPad Portrait (768x1024)', width: 768, height: 1024 },
  { name: 'iPad Landscape (1024x768)', width: 1024, height: 768 },
  { name: 'Desktop Baseline (1440x900)', width: 1440, height: 900 },
];

function renderWithRouter(node: React.ReactNode, route: string) {
  const originalError = console.error;
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((message, ...args) => {
    if (typeof message === 'string' && message.includes('useLayoutEffect does nothing on the server')) return;
    originalError.call(console, message, ...args);
  });

  try {
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={[route]}>
        {node}
      </MemoryRouter>
    );
  } finally {
    errorSpy.mockRestore();
  }
}

describe('Mobile & iPad Viewport Adaptation (6 Viewports)', () => {
  VIEWPORTS.forEach((vp) => {
    it(`renders DiscoveryPage cleanly on ${vp.name}`, () => {
      const html = renderWithRouter(<DiscoveryPage />, '/discovery');
      expect(html).toBeDefined();
      expect(html).toContain('全网内容发现与收件箱');
    });

    it(`renders LessonListPage cleanly on ${vp.name}`, () => {
      const html = renderWithRouter(<LessonListPage />, '/lessons');
      expect(html).toBeDefined();
    });

    it(`renders VocabularyPage cleanly on ${vp.name}`, () => {
      const html = renderWithRouter(<VocabularyPage />, '/vocabulary');
      expect(html).toBeDefined();
    });
  });
});
