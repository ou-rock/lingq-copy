import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

function read(relativePath: string) {
  return readFileSync(fileURLToPath(new URL(relativePath, import.meta.url)), 'utf8');
}

describe('mobile performance safeguards', () => {
  it('avoids scroll-time blur and skips offscreen mobile content', () => {
    const shellCss = read('./components/Layout/mobile-shell.css');
    const guideCss = read('./pages/GuidePage.css');
    const pageCss = read('./pages/mobile-pages.css');
    const readerCss = read('./components/Reader/reader-mobile.css');

    expect(shellCss).not.toContain('blur(18px)');
    expect(shellCss).toContain('transform: translateZ(0)');
    expect(guideCss).toContain('backdrop-filter: none');
    expect(guideCss).toContain('contain-intrinsic-size: auto 900px');
    expect(pageCss).toContain('contain-intrinsic-size: auto 176px');
    expect(readerCss).toContain('.reader-word-list-row');
    expect(readerCss).toContain('contain: layout paint');
  });

  it('keeps read-along work independent of the screen refresh rate', () => {
    const ttsSource = read('./utils/tts.ts');
    const articleSource = read('./components/Reader/ArticleArea.tsx');

    expect(ttsSource).toContain('setTimeout(tick, 30)');
    expect(ttsSource).not.toContain('requestAnimationFrame(tick)');
    expect(articleSource).not.toContain('tokens.indexOf(token)');
    expect(articleSource).not.toContain('visibleTokens.indexOf(token)');
  });

  it('starts LAN use from optimized frontend assets', () => {
    const pkg = JSON.parse(read('../package.json')) as {
      scripts: Record<string, string>;
    };
    const viteConfig = read('../vite.config.ts');

    expect(pkg.scripts['start:lan']).toContain('npm run build');
    expect(pkg.scripts['start:lan']).toContain('vite preview');
    expect(viteConfig).toContain('preview:');
    expect(viteConfig).toContain("target: 'http://127.0.0.1:3001'");
  });
});
