import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import Card from '../components/ui/Card';
import Button from '../components/ui/Button';
import SettingsPage from './SettingsPage';
import StatsPage from './StatsPage';
import VocabularyPage from './VocabularyPage';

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
      </MemoryRouter>,
    );
  } finally {
    errorSpy.mockRestore();
  }
}

describe('mobile page foundations', () => {
  it('marks core study pages with responsive hooks', () => {
    const vocabulary = renderWithRouter(<VocabularyPage />, '/vocabulary');
    const stats = renderWithRouter(<StatsPage />, '/stats');
    const settings = renderWithRouter(<SettingsPage />, '/settings');

    expect(vocabulary).toContain('class="mobile-page vocabulary-page"');
    expect(vocabulary).toContain('class="mobile-chip-row"');
    expect(stats).toContain('class="mobile-page stats-page"');
    expect(stats).toContain('class="mobile-chip-row"');
    expect(settings).toContain('class="mobile-page settings-page"');
    expect(settings).toContain('class="settings-toggle-target"');
  });

  it('keeps shared UI primitives classable for responsive composition', () => {
    const html = renderToStaticMarkup(
      <>
        <Card className="test-card">Card</Card>
        <Button className="test-button">Button</Button>
      </>,
    );

    expect(html).toContain('class="test-card"');
    expect(html).toContain('class="test-button"');
  });

  it('ships phone breakpoints, dynamic viewport height and safe-area rules', () => {
    const cssPath = fileURLToPath(new URL('./mobile-pages.css', import.meta.url));
    const css = readFileSync(cssPath, 'utf8');

    expect(css).toContain('@media (max-width: 767px)');
    expect(css).toContain('100dvh');
    expect(css).toContain('env(safe-area-inset-bottom)');
    expect(css).toContain('.vocabulary-levels');
    expect(css).toContain('.review-actions');
  });
});
