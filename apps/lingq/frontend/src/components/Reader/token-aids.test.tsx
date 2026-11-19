/**
 * Reading-aid rendering (furigana / jyutping / romanization).
 *
 * The bug these lock down: `display: inline` was being applied to the <ruby>
 * element. Overriding display on a ruby collapses ruby layout — the <rt> stops
 * floating above its base and becomes a normal inline box, which both widened
 * the level-colour background and knocked the annotation out of alignment with
 * the characters it annotates.
 */

import { describe, it, expect } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import TokenWithAids from './TokenWithAids';

function render(text: string, aids: Record<string, any>) {
  return renderToStaticMarkup(
    <TokenWithAids text={text} aidMeta={{ position: 0, text, level: 1, aids }} />
  );
}

describe('furigana', () => {
  const aids = { furigana: { reading: 'かのじょ', opacity: 0.7 } };

  it('renders a ruby element with the reading in rt', () => {
    const html = render('彼女', aids);
    expect(html).toContain('<ruby');
    expect(html).toContain('<rt');
    expect(html).toContain('かのじょ');
    expect(html).toContain('彼女');
  });

  it('never forces display on the ruby element', () => {
    // This is the actual regression: any display override breaks ruby layout.
    const html = render('彼女', aids);
    const ruby = html.match(/<ruby[^>]*>/)![0];
    expect(ruby).not.toMatch(/display:/);
  });

  it('applies no horizontal padding, which would offset the annotation', () => {
    const html = render('彼女', aids);
    const ruby = html.match(/<ruby[^>]*>/)![0];
    expect(ruby).not.toMatch(/padding:\s*\d+px\s+[1-9]/);
    expect(ruby).not.toMatch(/padding-(left|right)/);
  });

  it('centres the reading over its base', () => {
    const html = render('彼女', aids);
    expect(html).toMatch(/<rt[^>]*text-align:center/);
  });

  it('still carries the level colour background', () => {
    const html = render('彼女', { ...aids, levelColor: { color: '#D6E8FF' } });
    expect(html).toMatch(/background-color:#D6E8FF/i);
  });
});

describe('jyutping', () => {
  const aids = {
    jyutping: {
      opacity: 0.8,
      syllables: [
        { text: 'ngo5', tone: 5, color: '' },
        { text: 'dei6', tone: 6, color: '' },
      ],
    },
  };

  it('renders tone-coloured syllables inside rt', () => {
    const html = render('我哋', aids);
    expect(html).toContain('<ruby');
    expect(html).toContain('ngo5');
    expect(html).toContain('dei6');
  });

  it('does not force display on the ruby element', () => {
    const html = render('我哋', aids);
    const ruby = html.match(/<ruby[^>]*>/)![0];
    expect(ruby).not.toMatch(/display:/);
  });
});

describe('romanization', () => {
  const aids = { romanization: { text: 'annyeonghaseyo', opacity: 0.8 } };

  it('renders below the text using ruby-position under', () => {
    const html = render('안녕하세요', aids);
    expect(html).toContain('<ruby');
    expect(html).toMatch(/ruby-position:under/);
  });

  it('avoids inline-flex, which broke the text baseline', () => {
    // A flex box takes its baseline from the flex line, so tokens sat off the
    // surrounding line's baseline and rows looked ragged.
    const html = render('안녕하세요', aids);
    expect(html).not.toMatch(/inline-flex/);
  });
});

describe('tokens without aids', () => {
  it('renders a plain inline span', () => {
    const html = render('今日', {});
    expect(html).toContain('今日');
    expect(html).not.toContain('<ruby');
  });

  it('renders bionic bold without a ruby wrapper', () => {
    const html = render('今日は', { bionic: { boldCount: 2 } });
    expect(html).toMatch(/font-weight:700/);
    expect(html).not.toContain('<ruby');
  });

  it('keeps morpheme separators when the segments reconstruct the word', () => {
    const html = render('食べる', { morpheme: { morphemes: ['食べ', 'る'], opacity: 0.6 } });
    expect(html).toMatch(/border-right/);
  });

  it('skips morpheme separators when the segments do not reconstruct the word', () => {
    // The lookup may match a base form whose letters differ from the surface
    // form; drawing boundaries then would silently rewrite the word.
    const html = render('食べた', { morpheme: { morphemes: ['違う', 'の'], opacity: 0.6 } });
    expect(html).toContain('食べた');
    expect(html).not.toMatch(/border-right/);
  });
});
