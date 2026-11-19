// 间隔复习（SRS 闪卡）。
import { fetchDueItems, postReview } from '../api.js';
import { getState, setProgress } from '../store.js';
import { el, clear, sceneNode, speakerButton, toast } from '../components.js';
import { speak, ttsVoiceFor } from '../speech.js';

export async function renderReview(courseId) {
  const items = await fetchDueItems(courseId);
  const state = getState();

  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
    ),
    el('div', { class: 'eyebrow' }, 'SPACED REPETITION · 间隔重复'),
    el('h1', { class: 'page-title' }, courseId ? '课程复习' : '今日复习'),
    el('p', { class: 'page-sub' }, '按遗忘曲线安排的口语复习。先看图标回忆，再翻转验证——答对的词条会间隔越来越久再次出现。'),
  );

  if (!items.length) {
    page.append(el('div', { class: 'empty' },
      el('div', { class: 'big' }, '🎯'),
      el('b', {}, '今天没有到期的复习'),
      el('p', {}, '完成课程后会在这里生成复习队列。'),
      el('p', { style: 'margin-top:14px' }, el('a', { class: 'btn btn-primary', href: '#/' }, '去学习一课')),
    ));
    return page;
  }

  let idx = 0;
  let revealed = false;
  let correctCount = 0;
  let xpEarned = 0;

  const counter = el('div', { class: 'eyebrow', style: 'margin:0' }, `1 / ${items.length}`);
  const card = el('div', { class: 'flashcard' });
  const stage = el('div', { class: 'review-stage' });

  const settings = state.settings;
  const langOf = (item) => item.lang || state.courses.find((c) => c.id === item.courseId)?.speechLang || 'ja-JP';

  const showCard = async () => {
    revealed = false;
    counter.textContent = `${idx + 1} / ${items.length}`;
    clear(card);
    const item = items[idx];
    card.append(sceneNode(item.scene, { small: true }));
    const word = el('div', { class: 'word', style: 'visibility:hidden' }, item.text);
    card.append(word);
    const revealBtn = el('button', { class: 'btn btn-ghost' }, '显示答案');
    revealBtn.addEventListener('click', async () => {
      word.style.visibility = 'visible';
      revealBtn.remove();
      await speak(item.text, { lang: langOf(item), speed: settings.speechRate, voiceURI: settings.voiceURI, voice: ttsVoiceFor(langOf(item), settings) });
      showGradeButtons(item);
    });
    card.append(revealBtn);
    await speak(item.text, { lang: langOf(item), speed: settings.speechRate, voiceURI: settings.voiceURI, voice: ttsVoiceFor(langOf(item), settings) });
  };

  const showGradeButtons = (item) => {
    if (revealed) return;
    revealed = true;
    const row = el('div', { class: 'review-btns' });
    const grades = [
      { label: '😖 忘记了', ok: false, cls: 'btn-forget' },
      { label: '🤔 有点模糊', ok: false, cls: 'btn-mid' },
      { label: '😃 记住了', ok: true, cls: 'btn-good' },
    ];
    for (const g of grades) {
      const btn = el('button', { class: `btn ${g.cls}` }, g.label);
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const p = await postReview(item, g.ok);
        if (p) setProgress(p);
        if (g.ok) {
          correctCount += 1;
          xpEarned += 2;
          toast('+2 经验值', 'ok');
        }
        idx += 1;
        if (idx < items.length) showCard();
        else finish();
      });
      row.append(btn);
    }
    clear(stage);
    stage.append(row);
  };

  const finish = () => {
    clear(stage);
    clear(card);
    counter.textContent = '完成';
    stage.append(el('div', { class: 'empty' },
      el('div', { class: 'big' }, '🎉'),
      el('b', {}, `复习完成：${correctCount} / ${items.length}`),
      el('p', {}, `记住的词条已进入更长的间隔，忘记的很快会再次出现。本轮获得 ${xpEarned} 经验值 ✦`),
      el('p', { style: 'margin-top:14px' },
        el('a', { class: 'btn btn-primary', href: '#/' }, '回首页'),
        ' ',
        el('a', { class: 'btn btn-ghost', href: '#/review' }, '再看一轮'),
      ),
    ));
  };

  stage.append(counter, card, el('div', { class: 'review-btns' }));
  page.append(stage);
  showCard();
  return page;
}
