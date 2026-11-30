// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import catalog from '../../../../../immerso/content/word-image-pilot.json';
import { LessonView } from '../views/LessonView';
import { VocabBankView } from '../views/VocabBankView';
import { ReviewView } from '../views/ReviewView';
import { choiceSenses, senseOf } from '../shared/word-images';
import { signedCatalog } from './catalog-fixture';
import type { Course, Screen } from '../types';
import { cleanup, courses, flush, installDom, render, vocabBank } from './harness';

function photo(id: string, slot = 0) {
  return { id: `${id}-${slot}`, src: `assets/${id}-${slot}.webp`, alt: `描述：${id}`,
    title: `原作 ${id}`, creator: '创作者', source: 'Wikimedia Commons',
    sourcePage: 'https://commons.wikimedia.org/', license: 'CC BY', licenseVersion: '4.0',
    licenseUrl: 'https://creativecommons.org/licenses/by/4.0/' };
}

const lesson = courses[0].units[0].lessons[3] as { id: string; title: string; screens: Screen[] };
const lessonSenses = ['apple', 'drinking-water', 'bread', 'book'];
let dom: ReturnType<typeof installDom>;
beforeEach(() => { dom = installDom(); });
afterEach(() => { cleanup(); dom.restore(); });

function serve(senses: Record<string, ReturnType<typeof photo>[]>) {
  dom.setFetch(async url => {
    if (url.endsWith('word-images/manifest.json')) return Response.json({ version: 1, senses });
    if (url.includes('/api/catalog/manifest.json')) {
      const withMatch = (courses as Course[]).map(course => course.id === 'ja' ? {
        ...course, units: [...course.units!, { title: '', lessons: [
          { ...lesson, id: 'match-only', screens: lesson.screens.filter(s => s.type === 'match') },
        ] }],
      } : course);
      return Response.json(signedCatalog(withMatch));
    }
    if (url.includes('/api/review/due')) return Response.json({ items: [
      { id: 'de:Hund', text: 'Hund', courseId: 'de', scene: '🐶', lang: 'de-DE' },
    ] });
    if (url.includes('/data/vocab-bank.json')) return Response.json(vocabBank);
    return Response.json({});
  });
}

async function click(element: Element) {
  await act(async () => { (element as HTMLElement).click(); });
}

describe('词义照片', () => {
  it('首批 20 个词义及候选均对应真实双语数据，词形按语种精确匹配', () => {
    expect(catalog.pilotSize).toBe(20);
    expect(catalog.senses.length).toBeGreaterThan(catalog.pilotSize);
    for (const sense of catalog.senses) {
      expect(new Set([sense.gloss, ...sense.distractors]).size).toBe(4);
    }
    expect(catalog.senses.find(s => s.id === 'drinking-water')?.distractors).toContain('水杯');
    for (const course of courses as Course[]) {
      const intros = course.units!.flatMap(unit => unit.lessons.flatMap(l => l.screens || []))
        .filter(s => s.type === 'intro').map(s => s.text);
      const bank = vocabBank.languages[course.id].words.map((w: { text: string }) => w.text);
      const vocabulary = new Set([...intros, ...bank]);
      for (const sense of catalog.senses) {
        for (const term of sense.terms[course.id as 'de' | 'ja']) {
          expect(vocabulary.has(term), term).toBe(true);
          expect(senseOf(course.id, term)).toBe(sense.id);
        }
      }
    }
    expect(senseOf('ja', '赤いりんご')).toBeUndefined();
    expect(senseOf('de', 'りんご')).toBeUndefined();
    const sentences = lesson.screens.filter(s => s.prompt?.text === '本があります');
    expect(sentences).toHaveLength(1);
    expect(choiceSenses('ja', lesson.screens, sentences[0])).toEqual([]);
  });

  it('教学页显示署名，听音四选一不显示词形或署名，单图损坏则整组使用原场景', async () => {
    serve(Object.fromEntries(lessonSenses.map(id => [id, [photo(id)]])));
    const page = await render(<LessonView courseId="ja" lessonId={lesson.id} />);
    await flush();
    expect(page.querySelector('img')?.getAttribute('src')).toBe('word-images/assets/apple-0.webp');
    expect(page.querySelector('.photo-credits')?.textContent).toContain('创作者');
    const action = () => click(page.querySelector('.action-btn')!);
    const audio = lesson.screens.find(s => s.prompt?.kind === 'audio')!;
    for (const s of lesson.screens) {
      if (s === audio) break;
      if (s.type === 'choice') {
        await click(page.querySelectorAll('.option')[Number(s.answer)]);
        await action();
      }
      await action();
    }
    const images = [...page.querySelectorAll<HTMLImageElement>('.option img')];
    const optionButtons = [...page.querySelectorAll('.option')];
    expect(images.map(i => i.alt)).toEqual(['场景 1', '场景 2', '场景 3', '场景 4']);
    expect(page.querySelector('.photo-credits')).toBeNull();
    expect(page.querySelector('.stage')?.textContent).not.toContain(audio.prompt!.text);
    await act(async () => { images[0].dispatchEvent(new Event('error')); });
    expect(page.querySelectorAll('.option img')).toHaveLength(0);
    expect([...page.querySelectorAll('.option')]).toEqual(optionButtons);
    expect(optionButtons.map(b => b.textContent).sort()).toEqual(audio.options!.map(o => o.scene).sort());
  }, 30_000);

  it('词库闪卡显示第一图，翻面后可查看原作和许可证', async () => {
    serve({ dog: [photo('dog'), photo('dog', 1)] });
    const page = await render(<VocabBankView lang="de" />);
    await flush();
    await click([...page.querySelectorAll('.word-chip')].find(b => b.textContent === 'Hund')!);
    expect(page.querySelector('.flashcard img')?.getAttribute('src')).toContain('dog-0.webp');
    expect(page.querySelector('.flashcard')?.textContent).not.toContain('Hund');
    expect(page.querySelector('.photo-credits')).toBeNull();
    await click(page.querySelector('.flashcard')!);
    expect(page.querySelector('.flashcard .word')?.textContent).toBe('Hund');
    expect([...page.querySelectorAll('.photo-credits a')].map(a => a.getAttribute('href')))
      .toEqual([photo('dog').sourcePage, photo('dog').licenseUrl]);
    expect(page.querySelector('.photo-credits a:last-of-type')?.textContent).toBe('CC BY 4.0');
  });

  it('配对使用实际照片，文字顺序打散，完成匹配后才显示署名', async () => {
    serve(Object.fromEntries(lessonSenses.map(id => [id, [photo(id)]])));
    const page = await render(<LessonView courseId="ja" lessonId="match-only" />);
    await flush();
    const cards = [...page.querySelectorAll('.match-col:first-child button')];
    const words = [...page.querySelectorAll('.match-col:last-child button')];
    const pairs = lesson.screens.find(s => s.type === 'match')!.pairs!;
    expect(words.map(b => b.textContent)).not.toEqual(pairs.map(p => p.text));
    expect(cards.map(b => b.querySelector('img')?.alt)).toEqual(cards.map((_, i) => `场景 ${i + 1}`));
    for (let i = 0; i < cards.length; i++) {
      expect(page.querySelector('.photo-credits')).toBeNull();
      await click(cards[i]);
      await click(words.find(b => b.textContent === pairs[i].text)!);
    }
    expect(page.querySelector('.photo-credits')?.querySelectorAll('li')).toHaveLength(4);
  });

  it('复习卡优先显示第二图，揭晓后展示署名，图片失效时保留 emoji', async () => {
    serve({ dog: [photo('dog'), photo('dog', 1)] });
    const page = await render(<ReviewView courseId="de" />);
    await flush();
    const img = page.querySelector('img')!;
    expect(img.getAttribute('src')).toContain('dog-1.webp');
    expect(img.alt).toBe('词卡图片');
    expect(page.querySelector('.flashcard')?.textContent).not.toContain('Hund');
    await click(page.querySelector('.flashcard button')!);
    expect(page.querySelector('.photo-credits')?.textContent).toContain('原作 dog');
    await act(async () => { img.dispatchEvent(new Event('error')); });
    expect(page.querySelector('.flashcard .scene')?.textContent).toBe('🐶');
    expect(page.querySelector('.photo-credits')).toBeNull();
  });

  it('同课相同 emoji 指向多个试点义项时保留原选项', () => {
    const ambiguous: Screen[] = ['りんご', 'パン'].map(text => ({ type: 'intro', text, scene: '🍎' }));
    expect(choiceSenses('ja', ambiguous, {
      type: 'choice', prompt: { text: 'りんご' }, options: [{ scene: '🍎' }], answer: 0,
    })).toEqual([]);
  });
});
