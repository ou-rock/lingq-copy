// 生词簿。
import { getState } from '../store.js';
import { postPhrase, fetchProgress } from '../api.js';
import { setProgress } from '../store.js';
import { el, clear, sceneNode, speakerButton, toast } from '../components.js';
import { speak } from '../speech.js';

export async function renderPhrasebook() {
  const { progress } = await fetchProgress();
  if (progress) setProgress(progress);
  const state = getState();
  const phrases = state.progress?.phrases || [];

  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
    ),
    el('div', { class: 'eyebrow' }, 'PHRASEBOOK · 生词簿'),
    el('h1', { class: 'page-title' }, '我的收藏'),
    el('p', { class: 'page-sub' }, '在课程中点击「＋ 收藏」即可把词条加到这里，随时点读。'),
  );

  if (!phrases.length) {
    page.append(el('div', { class: 'empty' },
      el('div', { class: 'big' }, '❐'),
      el('b', {}, '生词簿还是空的'),
      el('p', {}, '进入一课，在图文页面点击「＋ 收藏」。'),
      el('p', { style: 'margin-top:14px' }, el('a', { class: 'btn btn-primary', href: '#/' }, '去学习')),
    ));
    return page;
  }

  const grid = el('div', { class: 'phrase-grid' });
  for (const phrase of phrases) {
    const course = state.courses.find((c) => c.id === phrase.courseId);
    const lang = course?.speechLang || 'ja-JP';
    const card = el('div', { class: 'phrase-card' },
      el('div', { class: 'img' }, phrase.scene),
      el('b', {}, phrase.text),
      el('small', {}, `${course?.flag || ''} ${course?.name || phrase.courseId}`),
      el('div', { class: 'row' },
        speakerButton(phrase.text, lang, { settings: state.settings }),
        (() => {
          const del = el('button', { class: 'mini-btn danger' }, '移除');
          del.addEventListener('click', async () => {
            const p = await postPhrase('remove', phrase);
            if (p) {
              setProgress(p);
              card.remove();
              toast('已移除', 'ok');
              // 移除最后一条时展示空态，避免留下空白网格
              if (!grid.children.length) {
                grid.replaceWith(el('div', { class: 'empty' },
                  el('div', { class: 'big' }, '❐'),
                  el('b', {}, '生词簿还是空的'),
                  el('p', {}, '进入一课，在图文页面点击「＋ 收藏」。'),
                  el('p', { style: 'margin-top:14px' }, el('a', { class: 'btn btn-primary', href: '#/' }, '去学习')),
                ));
              }
            }
          });
          return del;
        })(),
      ),
    );
    grid.append(card);
  }
  page.append(grid);
  return page;
}
