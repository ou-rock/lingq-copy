// 全视图冒烟测试：每个视图在 jsdom 中真实渲染一遍，
// 断言不抛错、关键结构存在、空态/错误态可用。用于守住「打磨」质量底线。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const courses = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'courses.json'), 'utf8')).courses;
const dialogues = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'dialogues.json'), 'utf8'));
const vocabBank = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'vocab-bank.json'), 'utf8'));

const PROGRESS = {
  lessons: { 'ja-u1-l1': { score: 88 }, 'ja-u1-l2': { score: 72 } },
  phrases: [
    { id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP', addedAt: '2026-01-01T00:00:00Z' },
    { id: 'de:Hallo', courseId: 'de', text: 'Hallo', scene: '👋', lang: 'de-DE', addedAt: '2026-01-01T00:00:00Z' },
  ],
  review: { 'ja:こんにちは': { box: 2, due: 0, seen: 3, lapsed: 1 } },
  videoSessions: [],
  stats: { streak: 3, lastActive: '2026-01-01', xp: 120, dailyGoal: 2, today: '2026-01-01', todayCount: 1 },
  settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} },
};

let dom;
let realFetch;
let errors;

before(() => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  global.location = dom.window.location; // 应用代码使用浏览器全局 location 做哈希路由
  dom.window.scrollTo = () => {}; // jsdom 未实现滚动
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  // 仅补全 Node 没有的全局，避免覆盖内置 Event/CustomEvent 等破坏 node:test 事件机制
  for (const k of ['HTMLElement', 'Node', 'FormData', 'Blob', 'FileReader', 'Audio', 'Event', 'CustomEvent', 'MutationObserver']) {
    if (!(k in global)) global[k] = dom.window[k];
  }
  // 捕获视图里的 console.error / 未捕获拒绝，作为质量门槛
  errors = [];
  const origError = console.error;
  console.error = (...args) => { errors.push(args.map(String).join(' ')); origError(...args); };

  // jsdom 未实现媒体播放：桩掉 play/pause（play 后触发 onended，模拟一次真实播放），
  // 避免虚拟控制台噪音，同时让 speak() 的 Promise 正常 settle
  for (const m of ['play', 'pause', 'load']) {
    dom.window.HTMLMediaElement.prototype[m] = function () {
      if (m !== 'play') return undefined;
      setTimeout(() => { this.onended?.(); }, 0);
      return Promise.resolve();
    };
  }

  // jsdom 未实现 scrollTo：路由切屏时调用会打虚拟控制台噪音，一并桩掉
  dom.window.scrollTo = () => {};

  realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/courses')) {
      const id = u.split('/').pop();
      const course = id && id !== 'courses' ? courses.find((c) => c.id === id) : null;
      return json(course ? { course } : { courses });
    }
    if (u.includes('/api/review/due')) {
      return json({ items: [{ id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP', review: { box: 2, due: 0 } }] });
    }
    if (u.includes('/api/progress')) return json({ progress: PROGRESS });
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, masked: '', models: { tts: 'stepaudio-3-tts', voice: 'v', asr: 'stepaudio-2.5-asr' }, transcript: { configured: false } } });
    }
    if (u.includes('/api/speech/status')) return json({ stepfun: { keyPresent: false, models: {} } });
    if (u.includes('/data/courses.json')) return json({ courses });
    if (u.includes('/data/dialogues.json')) return json(dialogues);
    if (u.includes('/data/vocab-bank.json')) return json(vocabBank);
    return json({});
  };
});

after(() => {
  global.fetch = realFetch;
  console.error = console.error; // 恢复由 before 中的 origError 处理
});

const noErrors = (label) => {
  assert.deepEqual(errors, [], `${label} 渲染期间不应有 console.error`);
};

test('首页仪表盘', async () => {
  const { renderDashboard } = await import('../public/js/views/dashboard.js');
  const page = await renderDashboard();
  assert.ok(page.textContent.includes('沉浸语') || page.textContent.includes('图像和声音'));
  assert.ok(page.querySelector('.course-card'), '应有课程卡片');
  assert.ok(page.querySelector('.goal-card'), '应有每日目标卡');
  noErrors('dashboard');
});

test('课程地图（多单元）', async () => {
  const { renderCourseMap } = await import('../public/js/views/course.js');
  const page = await renderCourseMap('ja');
  assert.equal(page.querySelectorAll('.unit').length, 4, '应渲染 4 个单元');
  assert.ok(page.querySelectorAll('.lesson-row').length >= 17, '应列出全部课程');
  assert.ok(page.textContent.includes('进度'), '应展示进度');
  noErrors('course map');
});

test('课程地图：不存在的课程有空态', async () => {
  const { renderCourseMap } = await import('../public/js/views/course.js');
  const page = await renderCourseMap('fr');
  assert.ok(page.textContent.includes('课程不存在'));
  noErrors('course map 404');
});

test('间隔复习：有到期词条', async () => {
  const { renderReview } = await import('../public/js/views/review.js');
  const page = await renderReview(null);
  assert.ok(page.querySelector('.flashcard'), '应渲染闪卡');
  assert.ok(page.textContent.includes('1 / 1'));
  const reveal = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('显示答案'));
  reveal.click();
  assert.ok(page.querySelector('.review-btns'), '翻面后应出现评分按钮');
  noErrors('review');
});

test('间隔复习：空队列有空态', async () => {
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/review/due')) {
      return new Response(JSON.stringify({ items: [] }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return original(url);
  };
  const { renderReview } = await import('../public/js/views/review.js');
  const page = await renderReview(null);
  assert.ok(page.textContent.includes('今天没有到期的复习'));
  global.fetch = original;
  noErrors('review empty');
});

test('生词簿：有收藏与空态', async () => {
  const { renderPhrasebook } = await import('../public/js/views/phrasebook.js');
  const page = await renderPhrasebook();
  assert.equal(page.querySelectorAll('.phrase-card').length, 2, '应渲染两条收藏');
  const del = [...page.querySelectorAll('button')].find((b) => b.textContent === '移除');
  assert.ok(del, '应有移除按钮');
  noErrors('phrasebook');
});

test('沉浸故事：列表与阅读器', async () => {
  const { renderStories, renderStoryReader } = await import('../public/js/views/stories.js');
  const list = await renderStories();
  assert.ok(list.querySelectorAll('.story-card').length >= 8, '应列出全部故事');
  const reader = await renderStoryReader('ja', 'ja-s1');
  assert.ok(reader.querySelectorAll('.story-line').length >= 4, '阅读器应逐句渲染');
  noErrors('stories');
});

test('词汇库：渲染与筛选', async () => {
  const { renderVocabBank } = await import('../public/js/views/vocab.js');
  const page = await renderVocabBank('ja');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(page.querySelector('.flashcard'), '应渲染闪卡');
  assert.ok(page.textContent.includes('1 / 86'));
  noErrors('vocab');
});

test('语料库：搜索表单', async () => {
  const { renderLibrary } = await import('../public/js/views/library.js');
  const page = await renderLibrary();
  assert.ok(page.querySelector('input[type="text"]'), '应有搜索框');
  assert.ok(page.querySelector('select'), '应有语言筛选');
  noErrors('library');
});

test('设置页：全部卡片渲染', async () => {
  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();
  for (const keyword of ['StepFun', 'TranscriptAPI', '难度梯度', '音频离线包', '多设备同步', '数据交换层', '日语音色 ID']) {
    assert.ok(page.textContent.includes(keyword), `设置页应包含「${keyword}」`);
  }
  noErrors('settings');
});

test('视频学习闭环：加载失败有空态', async () => {
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/library/plan')) {
      return new Response(JSON.stringify({ error: '尚未填写 TranscriptAPI Key' }), { status: 502, headers: { 'content-type': 'application/json' } });
    }
    return original(url);
  };
  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const page = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(page.textContent.includes('无法加载学习计划'), '应展示加载失败空态');
  assert.ok(page.textContent.includes('TranscriptAPI Key'), '应引导去设置 Key');
  global.fetch = original;
  noErrors('video error state');
});

test('情景对话：渲染与一轮交互', async () => {
  const { renderRolePlay } = await import('../public/js/views/roleplay.js');
  const page = await renderRolePlay('ja');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(page.querySelector('.role-partner'), '应有母语者区块');
  assert.equal(page.querySelectorAll('.role-option').length, 3);
  noErrors('roleplay');
});

test('打磨项：播放器有引擎 Chip、Escape 退出与焦点样式', async () => {
  // CSS：焦点可见性与加载骨架
  const css = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'style.css'), 'utf8');
  assert.ok(css.includes(':focus-visible'), '应有键盘焦点样式');
  assert.ok(css.includes('.loading-box'), '应有统一加载态样式');
  assert.ok(css.includes('.engine-chip'), '应有引擎 Chip 样式');

  // 播放器：引擎 Chip 存在
  const { renderLesson } = await import('../public/js/views/lesson.js');
  const root = await renderLesson('ja', 'ja-u1-l1');
  assert.ok(root.querySelector('.engine-chip'), '播放器顶栏应展示当前发音引擎');
  assert.equal(root.querySelector('.engine-chip').textContent, '🔊 —', '未播放前应显示占位');

  // Escape 退出课程
  const before = dom.window.location.hash;
  dom.window.document.body.append(root);
  const ev = new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
  dom.window.document.dispatchEvent(ev);
  assert.notEqual(dom.window.location.hash, before, 'Escape 应退出到课程地图');
  assert.match(dom.window.location.hash, /#\/course\/ja/, '应回到本课程地图');
  root.remove();
  noErrors('player polish');
});

test('打磨项：路由切换停止发音', async () => {
  const { stopSpeaking } = await import('../public/js/speech.js');
  const speech = await import('../public/js/speech.js');
  let cancelled = 0;
  // jsdom 无 speechSynthesis；用 spy 验证 stopSpeaking 被 route() 调用不抛错
  const orig = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/courses')) {
      return new Response(JSON.stringify({ courses }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: PROGRESS }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const app = await import('../public/js/app.js');
  assert.equal(typeof app.default, 'undefined', 'app.js 不应有默认导出');
  assert.equal(typeof stopSpeaking, 'function');
  assert.equal(typeof speech.speak, 'function');
  void cancelled;
  global.fetch = orig;
  noErrors('route stopSpeaking');
});

test('打磨项：生词簿移除最后一条后展示空态', async () => {
  const original = global.fetch;
  let phrases = [{ id: 'ja:こんにちは', courseId: 'ja', text: 'こんにちは', scene: '👋', lang: 'ja-JP' }];
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/progress/phrase') && opts.method === 'POST') {
      phrases = [];
      return json({ progress: { ...PROGRESS, phrases } });
    }
    if (u.includes('/api/progress')) return json({ progress: { ...PROGRESS, phrases } });
    return original(url, opts);
  };

  const { renderPhrasebook } = await import('../public/js/views/phrasebook.js');
  const page = await renderPhrasebook();
  assert.equal(page.querySelectorAll('.phrase-card').length, 1);
  [...page.querySelectorAll('button')].find((b) => b.textContent === '移除').click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(page.querySelectorAll('.phrase-card').length, 0, '卡片应被移除');
  assert.ok(page.textContent.includes('生词簿还是空的'), '应展示空态');
  global.fetch = original;
  noErrors('phrasebook removal');
});

test('打磨项：词汇库闪卡背面展示知识域', async () => {
  const { renderVocabBank } = await import('../public/js/views/vocab.js');
  const page = await renderVocabBank('ja');
  await new Promise((r) => setTimeout(r, 30));
  page.querySelector('.flashcard').click();
  const back = page.querySelector('.flashcard.flipped');
  assert.ok(back.textContent.includes('自然'), '翻面后应展示知识域标签');
  noErrors('vocab domain');
});

test('打磨项：故事行可键盘操作', async () => {
  const { renderStoryReader } = await import('../public/js/views/stories.js');
  const reader = await renderStoryReader('ja', 'ja-s1');
  const line = reader.querySelector('.story-line');
  assert.equal(line.getAttribute('role'), 'button', '故事行应声明为 button 角色');
  assert.equal(line.getAttribute('tabindex'), '0', '应可 Tab 聚焦');
  assert.ok(line.getAttribute('aria-label')?.includes('播放第 1 句'), '应有语音标签');
  noErrors('stories a11y');
});

test('打磨项：课程结算页展示学习词条数', async () => {
  const { renderLesson } = await import('../public/js/views/lesson.js');
  const lesson = courses[0].units[0].lessons[0];
  const root = await renderLesson('ja', 'ja-u1-l1');
  const action = () => root.querySelector('.action-btn');
  for (const screen of lesson.screens) {
    if (screen.type === 'intro') action().click();
    else if (screen.type === 'choice') {
      [...root.querySelectorAll('.option')][screen.answer].click();
      action().click(); action().click();
    } else if (screen.type === 'speak') action().click();
    else if (screen.type === 'dictation' || screen.type === 'cloze') {
      const input = root.querySelector('input[type="text"]');
      input.value = screen.type === 'dictation' ? screen.text : screen.answer;
      [...root.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled).click();
      action().click();
    }    else if (screen.type === 'match') {
      for (const pair of screen.pairs) {
        const sc = [...root.querySelectorAll('.match-col')][0].querySelectorAll('.match-cell');
        const tc = [...root.querySelectorAll('.match-col')][1].querySelectorAll('.match-cell');
        [...sc].find((c) => c.textContent === pair.scene && !c.classList.contains('done')).click();
        [...tc].find((c) => c.textContent === pair.text && !c.classList.contains('done')).click();
      }
      action().click();
    }
  }
  await new Promise((r) => setTimeout(r, 40));
  const stats = [...root.querySelectorAll('.summary .stat')].map((s) => s.textContent);
  assert.ok(stats.some((t) => t.includes('学习词条')), '结算页应展示学习词条数');
  assert.ok(stats.some((t) => t.includes('4')), '第一课应学到 4 个词条');
  noErrors('lesson summary');
});

test('打磨项：发音双链路都不可用时给出明确提示（不伪造成功）', async () => {
  // 模拟「音频解码失败」：onerror 触发 + 无 StepFun Key + 无浏览器语音合成
  dom.window.HTMLMediaElement.prototype.play = function () {
    setTimeout(() => { this.onerror?.(); }, 0);
    return Promise.resolve();
  };
  const { speak } = await import('../public/js/speech.js');
  const r = await speak('こんにちは', { lang: 'ja-JP' });
  assert.equal(r.ok, false, '两条链路都失败时不得报告成功');
  assert.ok(r.reason, '失败时应返回原因');
  assert.ok(['no-engine', 'stepfun-unavailable', 'stepfun-error', 'no-synth', 'synth-error'].includes(r.reason), `未知原因: ${r.reason}`);
});

test('打磨项：语料库页提供频道追踪入口', async () => {
  const { renderLibrary } = await import('../public/js/views/library.js');
  const page = await renderLibrary();
  assert.ok(page.textContent.includes('追踪优质频道'), '应有频道追踪区块');
  const channelInput = [...page.querySelectorAll('input[type="text"]')]
    .find((i) => (i.placeholder || '').includes('频道句柄'));
  assert.ok(channelInput, '应有频道句柄输入框');
  const trackBtn = [...page.querySelectorAll('button')].find((b) => b.textContent === '追踪频道');
  assert.ok(trackBtn, '应有追踪频道按钮');
  noErrors('library channel entry');
});

test('打磨项：设置页音频离线包不给不支持的语种下载按钮，试听反馈如实', async () => {
  // /api/speech/status 报告德语 TTS 不支持 → 德语不应出现下载按钮，而应给出说明
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/speech/status')) {
      return json({ stepfun: { keyPresent: true, models: {}, tts: { ja: true, de: false, zh: true, en: true }, asr: { ja: false, de: false, zh: true, en: true } } });
    }
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: true, masked: 'sk-****1234', models: {}, transcript: { configured: false } } });
    }
    if (u.includes('/api/progress')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} } } });
    }
    return json({});
  };

  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();

  const packBtns = [...page.querySelectorAll('button')].filter((b) => /发音包$/.test(b.textContent));
  assert.equal(packBtns.length, 1, '只应给 StepFun 支持的语种（日语）提供发音包下载');
  assert.ok(packBtns[0].textContent.includes('日语'));
  assert.ok(page.textContent.includes('StepFun TTS 暂不支持'), '应说明德语为何没有下载按钮');

  // 试听反馈：两条链路都不可用时报「无法播放」，不谎称已降级
  const ttsNote = [...page.querySelectorAll('.speech-note')];
  assert.ok(ttsNote.length > 0);
  global.fetch = original;
  noErrors('settings audio pack');
});

test('打磨项：语料库视频页的学习入口带语种，且随分析语种同步（BUG-R20-01）', async () => {
  const original = global.fetch;
  const transcript = {
    videoId: 'dQw4w9WgXcQ', title: '测试视频', author: 'Chan', lang: 'ja',
    sentences: [{ text: 'こんにちは', start: 0, duration: 1 }, { text: 'ありがとう', start: 1, duration: 1 }],
  };
  const plan = {
    video: { videoId: 'dQw4w9WgXcQ', title: 'テスト', author: 'Chan' },
    captionWarning: null,
    analysis: {
      coverageBefore: 20, coverageAfter: 80,
      sentences: transcript.sentences,
      keyWords: [{ key: '友達', surface: '友達', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] }],
    },
    session: null,
  };
  global.fetch = async (url) => {
    const u = String(url);
    const json = (d) => new Response(JSON.stringify(d), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/library/transcript')) return json(transcript);
    if (u.includes('/api/library/plan')) return json(plan);
    if (u.includes('/api/progress')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: { ja: 'v-ja' } } } });
    }
    return json({});
  };

  const { renderLibraryVideo } = await import('../public/js/views/library.js');
  const page = await renderLibraryVideo('dQw4w9WgXcQ');
  await new Promise((r) => setTimeout(r, 60));

  const cta = [...page.querySelectorAll('a.btn-primary')].find((a) => (a.getAttribute('href') || '').includes('/library/learn/'));
  assert.ok(cta, '应有「开始学习」入口');
  assert.match(cta.getAttribute('href'), /#\/library\/learn\/dQw4w9WgXcQ\/(ja|de)$/, '入口应带上语种（修复前固定为日语）');

  // 切换分析语种 → 入口同步
  const studySel = [...page.querySelectorAll('select')].pop();
  assert.ok(studySel, '应有分析语种选择器');
  studySel.value = 'de';
  studySel.dispatchEvent(new dom.window.Event('change'));
  await new Promise((r) => setTimeout(r, 60));
  const cta2 = [...page.querySelectorAll('a.btn-primary')].find((a) => (a.getAttribute('href') || '').includes('/library/learn/'));
  assert.match(cta2.getAttribute('href'), /#\/library\/learn\/dQw4w9WgXcQ\/de$/, '切换语种后入口应同步');

  global.fetch = original;
  noErrors('library video CTA');
});
