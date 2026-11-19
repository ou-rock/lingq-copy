import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import AppShell from './AppShell';

function renderRoute(route: string) {
  const originalError = console.error;
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((message, ...args) => {
    if (typeof message === 'string' && message.includes('useLayoutEffect does nothing on the server')) return;
    originalError.call(console, message, ...args);
  });

  try {
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={[route]}>
        <Routes>
          <Route element={<AppShell />}>
            <Route path="/lessons" element={<main>课程内容</main>} />
            <Route path="/review/:language" element={<main>复习内容</main>} />
          </Route>
        </Routes>
      </MemoryRouter>,
    );
  } finally {
    errorSpy.mockRestore();
  }
}

describe('responsive application shell', () => {
  it('renders the phone header and five-item bottom navigation on regular pages', () => {
    const html = renderRoute('/lessons');

    expect(html).toContain('class="mobile-topbar"');
    expect(html).toContain('class="mobile-bottom-nav"');
    expect(html).toContain('aria-label="手机主导航"');
    expect(html.match(/mobile-bottom-nav__item/g)).toHaveLength(5);
    expect(html).toContain('aria-current="page"');
    expect(html).toContain('课程内容');
  });

  it('removes global navigation from focused review routes', () => {
    const html = renderRoute('/review/japanese');

    expect(html).toContain('class="app-focus-route"');
    expect(html).toContain('复习内容');
    expect(html).not.toContain('class="mobile-topbar"');
    expect(html).not.toContain('class="mobile-bottom-nav"');
    expect(html).not.toContain('class="app-sidebar"');
  });
});
