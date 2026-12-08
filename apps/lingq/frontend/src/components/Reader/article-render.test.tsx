/**
 * Renders the real ArticleArea and asserts on the produced markup.
 *
 * This is the check that matters for the spacing fix: it proves what the
 * browser actually receives, rather than re-stating the component's logic.
 * Uses react-dom/server so no DOM test harness is required.
 */

import { describe, it, expect, beforeAll, afterEach, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import ArticleArea, { TokenData } from './ArticleArea';
import { setMinimalist } from '../../utils/minimalist-mode';

// jsdom-free: the component touches localStorage on mount for appearance
// settings, so provide a minimal stub before importing anything that reads it.
beforeAll(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
    removeItem: (k: string) => void store.delete(k),
    clear: () => store.clear(),
    key: () => null,
    length: 0,
  });
  vi.stubGlobal('window', {
    addEventListener: () => {},
    removeEventListener: () => {},
    localStorage: globalThis.localStorage,
  });
});

function tokens(words: string[], sentenceIndex = 0): TokenData[] {
  return words.map((text, i) => ({ text, position: i, sentenceIndex }));
}

function render(words: string[], levels: Record<string, number>, language = 'japanese') {
  const wordLevels = new Map(Object.entries(levels));
  return renderToStaticMarkup(
    <ArticleArea
      tokens={tokens(words)}
      wordLevels={wordLevels}
      onWordClick={() => {}}
      selectedWord={null}
      language={language}
    />
  );
}

/** Render with multiple sentences, so paragraph grouping is observable. */
function renderSentences(
  sentences: string[][],
  levels: Record<string, number>,
  language = 'japanese'
) {
  const all: TokenData[] = [];
  let pos = 0;
  sentences.forEach((words, si) => {
    for (const text of words) {
      all.push({ text, position: pos++, sentenceIndex: si });
    }
  });
  return renderToStaticMarkup(
    <ArticleArea
      tokens={all}
      wordLevels={new Map(Object.entries(levels))}
      onWordClick={() => {}}
      selectedWord={null}
      language={language}
    />
  );
}

/** Text content of the article, with tags stripped. */
function visibleText(html: string): string {
  const body = html.replace(/<[^>]+>/g, '');
  return body;
}

/**
 * The style attribute of the span wrapping `word`.
 *
 * Spacing here is produced by CSS, not by characters, so asserting on text
 * alone cannot detect a spacing regression — the box model has to be inspected.
 */
function styleOf(html: string, word: string): string {
  // Spans are self-contained: style="..." then >word<
  const re = new RegExp(`style="([^"]*)"[^>]*>${word}<`);
  const m = html.match(re);
  if (!m) throw new Error(`token not found in markup: ${word}`);
  return m[1];
}

/** True when this token occupies a layout box that pushes its neighbours. */
function occupiesBox(html: string, word: string): boolean {
  const style = styleOf(html, word);
  const isInlineBlock = /display:inline-block/.test(style);
  const hasSidePadding = /padding:0(?:px)? [1-9]/.test(style) || /padding-(?:left|right):[1-9]/.test(style);
  const hasSideMargin = /margin:0(?:px)? [1-9]/.test(style);
  return isInlineBlock || hasSidePadding || hasSideMargin;
}

describe('极简模式 reading layout', () => {
  afterEach(() => {
    setMinimalist(false);
  });

  const sentences = [
    ['一', '文', '目', '。'],
    ['二', '文', '目', '。'],
    ['三', '文', '目', '。'],
    ['四', '文', '目', '。'],
    ['五', '文', '目', '。'],
  ];
  const allKnown = { 一: 4, 二: 4, 三: 4, 四: 4, 五: 4, 文: 4, 目: 4 };

  it('通栏 flows sentences into paragraphs on a 34em measure', () => {
    setMinimalist(false);
    const html = renderSentences(sentences, allKnown);
    expect(html).toContain('reader-prose');
    expect(html).toMatch(/max-width:34em/);
    expect(html).toMatch(/margin:0 auto/);
    expect(html).not.toContain('–');
    // 5 sentences at 4 per paragraph => 2 paragraphs
    expect(html.match(/<p style/g) ?? []).toHaveLength(2);
    expect(html).toContain('通栏');
    expect(html).toContain('句子');
    expect(html).toContain('分栏');
    expect(html).toContain('听读');
    expect(html).toContain('沉浸');
  });

  it('极简模式 drops the per-sentence dash markers', () => {
    setMinimalist(true);
    const html = renderSentences(sentences, allKnown);
    expect(html).not.toContain('–');
  });

  it('极简模式 flows sentences into paragraph blocks', () => {
    setMinimalist(true);
    const html = renderSentences(sentences, allKnown);
    // 5 sentences at 4 per paragraph => 2 paragraphs
    expect(html.match(/<p style/g) ?? []).toHaveLength(2);
  });

  it('极简模式 centres the reading canvas on a constrained measure', () => {
    setMinimalist(true);
    const html = renderSentences(sentences, allKnown);
    expect(html).toMatch(/max-width:34em/);
    expect(html).toMatch(/margin:0 auto/);
  });

  it('极简模式 scales the type up', () => {
    setMinimalist(true);
    const min = renderSentences(sentences, allKnown);
    setMinimalist(false);
    const std = renderSentences(sentences, allKnown);

    // Read the font-size of the scrolling text container specifically —
    // a bare /font-size:(\d+)px/ matches the toolbar first and always ties.
    const size = (h: string) => {
      const m = h.match(/overflow-y:auto[^"]*font-size:(\d+)px/);
      if (!m) throw new Error('text area font-size not found');
      return Number(m[1]);
    };
    expect(size(min)).toBeGreaterThan(size(std));
  });

  it('极简模式 removes the page slider and the progress band', () => {
    setMinimalist(true);
    const html = renderSentences(sentences, allKnown);
    expect(html).not.toContain('页面滑块');
    expect(html).not.toContain('本页已完成');
  });

  it('极简模式 keeps 朗读 and page navigation reachable', () => {
    setMinimalist(true);
    const html = renderSentences(sentences, allKnown);
    // Reading aids that matter must survive the subtraction.
    expect(html).toContain('朗读');
    expect(html).toContain('下一页');
  });

  it('a prose page holds more than a screen of single-sentence rows', () => {
    const many = Array.from({ length: 20 }, () => ['文', '章', '。']);
    const levels = { 文: 4, 章: 4 };
    setMinimalist(false);
    const html = renderSentences(many, levels);
    expect(Number(html.match(/共 (\d+) 页/)?.[1] ?? 0)).toBe(1);
  });
});

describe('ArticleArea token rendering', () => {
  it('ships mobile phrase selection and page navigation controls', () => {
    const html = render(['eins', 'zwei'], { eins: 1, zwei: 1 }, 'german');
    expect(html).toContain('reader-mobile-phrase-toggle');
    expect(html).toContain('reader-mobile-next');
    expect(html).toContain('选择词组');
  });

  it('renders a fully known Japanese sentence with no character-level gaps', () => {
    const words = ['今日', '風見', 'さん', 'ち', 'で', '大根', 'と', '牛肉'];
    // level 4 = known, so nothing should be highlighted or spaced
    const levels = Object.fromEntries(words.map((w) => [w, 4]));
    const html = render(words, levels);

    expect(visibleText(html)).toContain('今日風見さんちで大根と牛肉');
  });

  it('gives every known token a zero-space box', () => {
    // The actual regression: gaps come from CSS, so each token's box model
    // must be checked individually.
    const words = ['今日', '風見', 'さん', 'ち', 'で'];
    const levels = Object.fromEntries(words.map((w) => [w, 4]));
    const html = render(words, levels);

    for (const w of words) {
      expect(occupiesBox(html, w), `known token "${w}" should add no space`).toBe(false);
    }
  });

  it('gives a new word a padded swatch', () => {
    const html = render(['今日', '禁じ手'], { 今日: 4, 禁じ手: 1 });
    expect(occupiesBox(html, '禁じ手')).toBe(true);
    // …while its known neighbour stays flush
    expect(occupiesBox(html, '今日')).toBe(false);
  });

  it('highlights every learnable level but leaves known words flush', () => {
    const html = render(['新', '学', '近', '既'], { 新: 1, 学: 2, 近: 3, 既: 4 });
    expect(occupiesBox(html, '新')).toBe(true);
    expect(occupiesBox(html, '学')).toBe(true);
    expect(occupiesBox(html, '近')).toBe(true);
    expect(occupiesBox(html, '既')).toBe(false);
  });

  it('keeps surrounding text tight even when one word is highlighted', () => {
    const words = ['何', 'でも', 'カレー', '味', 'に', 'すれ', 'ば'];
    const html = render(words, {
      何: 4, でも: 3, カレー: 4, 味: 4, に: 4, すれ: 4, ば: 4,
    });

    // Only でも carries a swatch; the rest must not be pulled apart.
    expect(occupiesBox(html, 'でも')).toBe(true);
    for (const w of ['何', 'カレー', '味', 'に', 'すれ', 'ば']) {
      expect(occupiesBox(html, w), `"${w}" should stay flush`).toBe(false);
    }
    expect(visibleText(html)).toContain('カレー味にすれば');
  });

  it('keeps ignored words flush so names do not fragment the line', () => {
    // level 5 = ignored: a faint trace, but no box.
    const html = render(['風見', 'さん'], { 風見: 5, さん: 4 });
    expect(occupiesBox(html, '風見')).toBe(false);
  });

  it('inserts real spaces between German words', () => {
    const words = ['Guten', 'Morgen', 'Herr', 'Schmidt'];
    const levels = Object.fromEntries(words.map((w) => [w, 4]));
    const html = render(words, levels, 'german');
    expect(visibleText(html)).toContain('Guten Morgen Herr Schmidt');
  });

  it('does not put a space before German punctuation', () => {
    const words = ['Guten', 'Morgen', ',', 'Herr'];
    const levels = { Guten: 4, Morgen: 4, Herr: 4 };
    const html = render(words, levels, 'german');
    const text = visibleText(html);
    expect(text).toContain('Morgen,');
    expect(text).not.toContain('Morgen ,');
  });

  it('does not start a German line with a leading space', () => {
    const html = render(['Guten', 'Morgen'], { Guten: 4, Morgen: 4 }, 'german');
    // The sentence marker precedes the text, so check the first word directly.
    expect(visibleText(html)).not.toMatch(/–\s\s+Guten/);
  });

  it('renders every token exactly once', () => {
    const words = ['今日', '風見', 'さん'];
    const html = render(words, { 今日: 1, 風見: 4, さん: 2 });
    const text = visibleText(html);
    for (const w of words) {
      expect(text.split(w).length - 1).toBe(1);
    }
  });
});
