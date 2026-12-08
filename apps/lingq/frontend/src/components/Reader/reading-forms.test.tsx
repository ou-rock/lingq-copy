// @vitest-environment jsdom
import { vi } from 'vitest';

vi.hoisted(() => {
  window.matchMedia = vi.fn().mockReturnValue({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  });
});

import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import ArticleArea, { type TokenData } from './ArticleArea';
import { setMinimalist } from '../../utils/minimalist-mode';

function lessonTokens(): TokenData[] {
  const sentences = [
    ['今日', 'は', '晴れ'],
    ['明日', 'は', '雨'],
  ];
  const all: TokenData[] = [];
  let position = 0;
  sentences.forEach((words, sentenceIndex) => {
    for (const text of words) all.push({ text, position: position++, sentenceIndex });
  });
  return all;
}

describe('reading forms', () => {
  let root: Root;
  let host: HTMLDivElement;

  beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    setMinimalist(false);
    window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    host = document.createElement('div');
    document.body.append(host);
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    setMinimalist(false);
    vi.unstubAllGlobals();
  });

  async function render() {
    const clicked: string[] = [];
    await act(async () => {
      root.render(
        <ArticleArea
          tokens={lessonTokens()}
          wordLevels={new Map([['今日', 1], ['明日', 1]])}
          onWordClick={(word) => { clicked.push(word); }}
          selectedWord={null}
          language="japanese"
        />,
      );
    });
    return clicked;
  }

  function press(label: string) {
    const button = [...host.querySelectorAll('button')].find(el => el.textContent === label);
    if (!button) throw new Error(`missing button: ${label}`);
    return act(async () => { button.click(); });
  }

  it('defaults to prose and switches among the four forms', async () => {
    await render();
    expect(host.querySelector('[data-reading-form]')?.getAttribute('data-reading-form')).toBe('page');
    expect(host.querySelector('.reader-prose')).toBeTruthy();
    expect(host.querySelector('.reader-sentence.is-current')).toBeNull();

    await press('分栏');
    expect(host.querySelector('[data-reading-form]')?.getAttribute('data-reading-form')).toBe('split');
    expect(host.querySelector('.reader-study-pane')?.textContent).toContain('今日は晴れ');
    expect(host.querySelector('.reader-sentence.is-current')?.textContent).toContain('今日');

    await press('听读');
    expect(host.querySelector('.reader-listen-strip')?.textContent).toContain('今日は晴れ');

    await press('句子');
    const focus = host.querySelector('.reader-sentence-view');
    expect(focus?.textContent).toContain('一句焦点');
    expect(focus?.querySelector('[aria-expanded="false"]')?.textContent).toContain('翻译');
    expect(focus?.querySelector('.reader-focus-translation')).toBeNull();
    expect(host.querySelector('.reader-focus-text')?.textContent).toContain('今日は晴れ');
    expect(host.querySelector('[aria-label="上一句"]')).toBeTruthy();
    expect(host.querySelector('[aria-label="下一句"]')).toBeTruthy();
  });

  it('keeps tokens clickable and moves the study column to that sentence', async () => {
    const clicked = await render();
    await press('分栏');
    const tomorrow = [...host.querySelectorAll<HTMLElement>('.reader-prose .reader-token')]
      .find(el => el.textContent === '明日');
    await act(async () => { tomorrow!.click(); });
    expect(clicked).toEqual(['明日']);
    expect(host.querySelector('.reader-study-pane')?.textContent).toContain('明日は雨');
    expect(host.querySelector('.reader-sentence.is-current')?.textContent).toContain('明日');
    expect(host.querySelector('.reader-sentence.is-current')?.textContent).not.toContain('今日');
  });

  it('moves the listen strip when another sentence is selected', async () => {
    await render();
    await press('听读');
    const tomorrow = [...host.querySelectorAll<HTMLElement>('.reader-prose .reader-token')]
      .find(el => el.textContent === '明日');
    await act(async () => { tomorrow!.click(); });
    expect(host.querySelector('.reader-listen-strip')?.textContent).toContain('明日は雨');
    expect(host.querySelector('.reader-sentence.is-current')?.textContent).toContain('明日');
  });

  it('opens on 精读分栏 at the desktop breakpoint', async () => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: String(query).includes('768'),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }));
    await render();
    expect(host.querySelector('[data-reading-form]')?.getAttribute('data-reading-form')).toBe('split');
    expect(host.querySelector('.reader-study-pane')).toBeTruthy();
    expect(host.querySelector('.reader-prose')).toBeTruthy();
  });

  it('hides the extra forms while 极简模式 is on', async () => {
    setMinimalist(true);
    await render();
    const labels = [...host.querySelectorAll('button')].map(el => el.textContent);
    expect(labels).toContain('通栏');
    expect(labels).toContain('沉浸');
    expect(labels).not.toContain('句子');
    expect(labels).not.toContain('分栏');
    expect(labels).not.toContain('听读');
  });
});
