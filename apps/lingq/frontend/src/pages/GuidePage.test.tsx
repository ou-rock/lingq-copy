import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import GuidePage from './GuidePage';
import {
  FEATURE_GROUPS,
  LANGUAGE_AIDS,
  NEW_FEATURES,
  QUICK_START_STEPS,
  WORD_LEVELS,
} from './guide-content';

function renderGuide() {
  const originalError = console.error;
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((message, ...args) => {
    if (typeof message === 'string' && message.includes('useLayoutEffect does nothing on the server')) return;
    originalError.call(console, message, ...args);
  });
  try {
    return renderToStaticMarkup(
      <MemoryRouter initialEntries={['/guide']}>
        <GuidePage />
      </MemoryRouter>,
    );
  } finally {
    errorSpy.mockRestore();
  }
}

describe('GuidePage', () => {
  it('renders one primary heading and all core guide chapters', () => {
    const html = renderGuide();

    expect((html.match(/<h1/g) || []).length).toBe(1);
    expect(html).toContain('开始 10 分钟体验');
    expect(html).toContain('创建你的第一个词汇');
    expect(html).toContain('完整功能地图');
    expect(html).toContain('这些新功能');
    expect(html).toContain('词汇等级速查');
  });

  it('links calls to action only to real routes or in-page anchors', () => {
    const html = renderGuide();

    expect(html).toContain('href="/lessons"');
    expect(html).toContain('href="/lessons?import=1"');
    expect(html).toContain('href="/vocabulary"');
    expect(html).toContain('href="/stats"');
    expect(html).toContain('href="/settings"');
    expect(html).toContain('href="#first-word-lab"');
  });

  it('keeps the onboarding and feature inventory complete', () => {
    expect(QUICK_START_STEPS.map((step) => step.id)).toEqual([
      'import',
      'read',
      'word',
      'finish-page',
      'review',
    ]);
    expect(FEATURE_GROUPS.map((group) => group.id)).toEqual([
      'courses',
      'reader',
      'vocabulary',
      'phrases',
      'review-stats',
      'personalize',
    ]);
    expect(NEW_FEATURES).toHaveLength(6);
    expect(LANGUAGE_AIDS.map((item) => item.language)).toEqual([
      '粤语',
      '日语',
      '德语',
      '意大利语',
      '韩语',
    ]);
    expect(WORD_LEVELS.map((item) => item.level)).toEqual([1, 2, 3, 4, 5]);
  });

  it('explains that a newly saved Level 2 word is not immediately due', () => {
    const reviewStep = QUICK_START_STEPS.find((step) => step.id === 'review');
    expect(reviewStep?.actions.join(' ')).toContain('3 天后首次到期');
    expect(reviewStep?.actions.join(' ')).toContain('暂无内容是正常现象');
  });
});
