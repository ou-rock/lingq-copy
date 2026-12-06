import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import HomePage from './HomePage';
import PlaylistPage from './PlaylistPage';
import LingqSidebar from '../components/Layout/LingqSidebar';

function render(node: React.ReactNode) {
  return renderToStaticMarkup(<MemoryRouter>{node}</MemoryRouter>);
}

describe('LingQ iPad recreation surfaces', () => {
  it('home renders langRock hero, today activity and continue-learning tabs', () => {
    const html = render(<HomePage />);
    expect(html).not.toContain('CYBER');
    expect(html).not.toContain('金币');
    expect(html).toContain('今日活动');
    expect(html).toContain('已掌握词汇');
    expect(html).toContain('继续学习');
    expect(html).toContain('已导入的课程');
    expect(html).toContain('今日复习');
    expect(html).toContain('互动课程');
  });

  it('sidebar renders the four nav items plus activity under the langRock brand', () => {
    const html = render(<LingqSidebar />);
    expect(html).toContain('langRock');
    expect(html).toContain('主页');
    expect(html).toContain('探索');
    expect(html).toContain('词汇');
    expect(html).toContain('播放列表');
    expect(html).toContain('活动');
    expect(html).toContain('互动课程');
    expect(html).toContain('AI 写作');
  });

  it('playlist renders Active Playlist chrome wired to the library', () => {
    const html = render(<PlaylistPage />);
    expect(html).toContain('Active Playlist');
    expect(html).toContain('小课');
  });

  it('routes and reader hooks are wired', () => {
    const app = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8');
    expect(app).toContain('<Route path="/" element={<HomePage />} />');
    expect(app).toContain('path="/playlist"');

    const reader = readFileSync(fileURLToPath(new URL('./ReaderPage.tsx', import.meta.url)), 'utf8');
    expect(reader).toContain('lq-reader');
    expect(reader).toContain('lq-word-chip');
    expect(reader).toContain('lq-reader-bottom');

    const card = readFileSync(fileURLToPath(new URL('../components/Reader/CardArea.tsx', import.meta.url)), 'utf8');
    expect(card).toContain('lq-sheet-meaning');
    expect(card).toContain('lq-stepper');
    expect(card).toContain('contextTranslation');
  });
});
