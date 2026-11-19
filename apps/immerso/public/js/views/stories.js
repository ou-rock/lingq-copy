// 沉浸故事：列表 + 逐句点读阅读器。
import { getState } from '../store.js';
import { fetchCourses } from '../api.js';
import { el, clear, sceneNode, speakerButton } from '../components.js';
import { speak, stopSpeaking, ttsVoiceFor } from '../speech.js';

export async function renderStories() {
  const courses = await fetchCourses();
  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px' },
      el('a', { class: 'mini-btn', href: '#/' }, '← 返回首页'),
    ),
    el('div', { class: 'eyebrow' }, 'STORIES · 沉浸故事'),
    el('h1', { class: 'page-title' }, '用学过的词，读第一个故事'),
    el('p', { class: 'page-sub' }, '故事里的每个词都来自你学过的课程。点击句子即可听读音。'),
  );

  const grid = el('div', { class: 'story-grid' });
  for (const course of courses) {
    for (const story of course.stories || []) {
      grid.append(el('a', {
        class: 'story-card', href: `#/story/${course.id}/${story.id}`,
      },
        el('div', { class: 'cover' }, story.scene),
        el('h3', {}, story.title),
        el('small', {}, `${course.flag} ${course.name} · ${story.sentences.length} 句`),
      ));
    }
  }
  page.append(grid);
  return page;
}

export async function renderStoryReader(courseId, storyId) {
  const courses = await fetchCourses();
  const course = courses.find((c) => c.id === courseId);
  const story = course?.stories?.find((s) => s.id === storyId);
  if (!course || !story) {
    return el('div', { class: 'page' },
      el('div', { class: 'empty' }, el('div', { class: 'big' }, '🔍'), el('b', {}, '故事不存在')));
  }

  const state = getState();
  const lang = course.speechLang;
  let playing = false;

  const page = el('div', { class: 'page' },
    el('div', { style: 'margin-bottom:18px;display:flex;gap:10px;align-items:center' },
      el('a', { class: 'mini-btn', href: '#/stories' }, '← 全部故事'),
      el('span', { class: 'eyebrow', style: 'margin:0' }, `${course.flag} ${course.name}`),
    ),
    el('h1', { class: 'page-title' }, story.title),
  );

  const reader = el('div', { class: 'story-reader' });
  const lineNodes = [];

  const speakLine = async (i) => {
    lineNodes.forEach((n, j) => n.classList.toggle('speaking', j === i));
    await speak(story.sentences[i].text, { lang, speed: state.settings.speechRate, voiceURI: state.settings.voiceURI, voice: ttsVoiceFor(lang, state.settings) });
    lineNodes[i]?.classList.remove('speaking');
  };

  story.sentences.forEach((sentence, i) => {
    // 键盘可达：role=button + tabindex，Enter/Space 均可点读
    const line = el('div', {
      class: 'story-line', role: 'button', tabindex: '0',
      'aria-label': `播放第 ${i + 1} 句：${sentence.text}`,
    },
      el('div', { class: 'img' }, sentence.scene),
      el('div', { style: 'flex:1' },
        el('div', { class: 'text' }, sentence.text),
      ),
      speakerButton(sentence.text, lang, { settings: state.settings }),
    );
    const activate = (e) => {
      if (e.target.closest('.speaker-btn')) return;
      speakLine(i);
    };
    line.addEventListener('click', activate);
    line.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); activate(e); }
    });
    lineNodes.push(line);
    reader.append(line);
  });

  const playAll = el('button', { class: 'btn btn-primary' }, '▶ 连续播放');
  playAll.addEventListener('click', async () => {
    if (playing) { stopSpeaking(); playing = false; playAll.textContent = '▶ 连续播放'; return; }
    playing = true;
    playAll.textContent = '■ 停止';
    for (let i = 0; i < story.sentences.length && playing; i++) {
      await speakLine(i);
    }
    playing = false;
    playAll.textContent = '▶ 连续播放';
    lineNodes.forEach((n) => n.classList.remove('speaking'));
  });

  page.append(reader, el('div', { style: 'margin-top:20px;display:flex;gap:12px' },
    playAll,
    el('a', { class: 'btn btn-ghost', href: `#/course/${course.id}` }, '回到课程'),
  ));
  return page;
}
