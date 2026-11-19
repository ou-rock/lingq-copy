// 前端组件与语音评分测试（jsdom 模拟浏览器环境）。
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

let dom;

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  if (!('HTMLElement' in global)) global.HTMLElement = dom.window.HTMLElement;
  if (!('Node' in global)) global.Node = dom.window.Node;
  if (!('FormData' in global)) global.FormData = dom.window.FormData;
  if (!('Blob' in global)) global.Blob = dom.window.Blob;
  if (!('FileReader' in global)) global.FileReader = dom.window.FileReader;
  if (!('Audio' in global)) global.Audio = dom.window.Audio;
  if (!('Event' in global)) global.Event = dom.window.Event;
  if (!('CustomEvent' in global)) global.CustomEvent = dom.window.CustomEvent;
  if (!('MutationObserver' in global)) global.MutationObserver = dom.window.MutationObserver;
});
test('el() 创建带属性的事件节点', async () => {
  const { el } = await import('../public/js/components.js');
  let clicked = 0;
  const btn = el('button', { class: 'x', onclick: () => { clicked += 1; } }, '点我');
  assert.equal(btn.className, 'x');
  assert.equal(btn.textContent, '点我');
  btn.click();
  assert.equal(clicked, 1);
});

test('sceneNode 渲染单 emoji 与组合场景', async () => {
  const { sceneNode } = await import('../public/js/components.js');
  const single = sceneNode('👋');
  assert.equal(single.className, 'scene');
  assert.equal(single.textContent, '👋');

  const combo = sceneNode('🙋📕');
  assert.equal(combo.querySelectorAll('span').length, 2);
  assert.ok(combo.style.fontSize.includes('calc'), '组合场景应缩小字号');
});

test('dots() 进度点数量与当前态', async () => {
  const { dots } = await import('../public/js/components.js');
  const d = dots(9, 3, [true, false]);
  assert.equal(d.querySelectorAll('i').length, 9);
  assert.ok(d.querySelectorAll('i')[3].classList.contains('cur'));
  assert.ok(d.querySelectorAll('i')[0].classList.contains('ok'));
  assert.equal(d.getAttribute('aria-valuemax'), '9');
});

test('goalRing() 每日目标环', async () => {
  const { goalRing } = await import('../public/js/components.js');
  const ring = goalRing(2, 4);
  assert.ok(ring.classList.contains('ring'));
  assert.ok(ring.querySelector('svg'));
  assert.equal(ring.textContent.includes('2'), true);
  assert.equal(ring.textContent.includes('4'), true);
});

test('toast() 弹出且自动消失', async () => {
  const { toast } = await import('../public/js/components.js');
  toast('测试提示', 'ok');
  const host = document.getElementById('toast-host');
  assert.equal(host.children.length, 1);
  assert.ok(host.firstChild.className.includes('ok'));
});

test('发音评分：完全匹配/部分匹配/空结果', async () => {
  const { scorePronunciation, verdictOf } = await import('../public/js/speech.js');
  assert.equal(scorePronunciation('こんにちは', 'こんにちは'), 100);
  assert.equal(scorePronunciation('Hallo', 'Halo'), 80);
  assert.equal(scorePronunciation('Hallo', ''), 0);
  assert.ok(scorePronunciation('Guten Morgen', 'Guten Tag') < 80);
  assert.equal(verdictOf(90).cls, 'good');
  assert.equal(verdictOf(60).cls, 'mid');
  assert.equal(verdictOf(20).cls, 'low');
});

test('jsdom 环境下语音能力探测不崩溃', async () => {
  const speech = await import('../public/js/speech.js');
  // jsdom 没有 speechSynthesis，应如实报告不可用而不抛错
  assert.equal(speech.recognitionAvailable(), false);
  assert.equal(speech.mediaRecorderAvailable(), false);
  const r = await speech.speak('こんにちは', { lang: 'ja-JP' });
  assert.equal(r.ok, false);
});

test('store 初始状态与课程进度计算', async () => {  const store = await import('../public/js/store.js');
  await store.initState([
    { id: 'ja', units: [{ id: 'u1', lessons: [{ id: 'l1' }, { id: 'l2' }] }] },
  ]);
  const p = store.courseProgress('ja');
  assert.deepEqual(p, { done: 0, total: 2, pct: 0 });
  store.setProgress({ lessons: { l1: { score: 90 } }, stats: { streak: 3, xp: 9, dailyGoal: 1, todayCount: 0 } });
  assert.equal(store.lessonDone('l1'), true);
  assert.equal(store.courseProgress('ja').pct, 50);
  assert.equal(store.stats().streak, 3);
});

test('设置页：API Key 卡片渲染、保存与连接测试', async () => {
  const saved = {};
  const originalFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/speech/config') && opts.method === 'POST') {
      Object.assign(saved, JSON.parse(opts.body));
      return json({ config: { configured: true, fromEnv: false, masked: 'sk-****1234', models: { tts: 'stepaudio-3-tts', voice: 'linjiajiejie', asr: 'stepaudio-2.5-asr' } } });
    }
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, fromEnv: false, masked: '', models: { tts: 'stepaudio-3-tts', voice: 'linjiajiejie', asr: 'stepaudio-2.5-asr' } } });
    }
    if (u.includes('/api/speech/test')) {
      return json({ ok: true, engine: 'stepfun', bytes: 2048, message: '连接成功，已合成 2048 字节音频' });
    }
    if (u.includes('/api/speech/status')) {
      return json({ stepfun: { keyPresent: false, models: { tts: 'stepaudio-3-tts', asr: 'stepaudio-2.5-asr', voice: 'linjiajiejie' } } });
    }
    return json({});
  };

  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();

  // 卡片与密码输入框
  assert.ok(page.textContent.includes('阶跃星辰 StepFun API'));
  const keyInput = page.querySelector('input[type="password"]');
  assert.ok(keyInput, '应有 API Key 密码输入框');
  assert.ok([...page.querySelectorAll('button')].some((b) => b.textContent.includes('保存 Key')));
  assert.ok([...page.querySelectorAll('button')].some((b) => b.textContent.includes('测试连接')));
  assert.ok(page.textContent.includes('未配置'), '初始应显示未配置');

  // 保存 Key
  keyInput.value = 'sk-my-secret-key-1234';
  const saveBtn = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('保存 Key'));
  saveBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(saved.apiKey, 'sk-my-secret-key-1234', 'Key 应提交到服务端');
  assert.equal(keyInput.value, '', '保存后输入框应清空');
  assert.ok(document.getElementById('toast-host').textContent.includes('已保存'));

  // 测试连接
  const testBtn = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('测试连接'));
  testBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  const notes = [...page.querySelectorAll('.speech-note')].map((n) => n.textContent).join(' ');
  assert.ok(notes.includes('连接成功'), '测试结果应展示连接成功');

  // 高级模型覆写区
  assert.ok(page.querySelector('details'), '应有高级设置区');
  global.fetch = originalFetch;
});

test('语料库视图：搜索表单与结果卡片', async () => {
  const originalFetch = global.fetch;
  let searched = '';
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/library/search')) {
      searched = u;
      return new Response(JSON.stringify({
        videos: [
          { videoId: 'abcdefghijk', title: '日本語講座 #1', author: 'ChanA', duration: '10:00', views: 1234, thumbnail: 'https://img/y.jpg' },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const { renderLibrary } = await import('../public/js/views/library.js');
  const page = await renderLibrary();
  assert.ok(page.textContent.includes('真实语料库'));
  const input = page.querySelector('input[type="text"]');
  const btn = [...page.querySelectorAll('button')].find((b) => b.textContent === '搜索');
  assert.ok(input && btn);

  input.value = '日本語';
  btn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(searched.includes('q='), '应带关键词请求搜索接口');
  const cards = page.querySelectorAll('.story-card');
  assert.equal(cards.length, 1);
  assert.ok(cards[0].textContent.includes('日本語講座 #1'));
  assert.equal(cards[0].getAttribute('href'), '#/library/video/abcdefghijk');
  assert.ok(cards[0].querySelector('img'), '应有视频缩略图');
  global.fetch = originalFetch;
});

test('语料库视频页：播放器 + 可点击字幕句', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/library/transcript')) {
      return new Response(JSON.stringify({
        videoId: 'abcdefghijk', title: '日本語講座 #1', author: 'ChanA', lang: 'ja',
        sentences: [
          { text: 'こんにちは', start: 0, duration: 2 },
          { text: 'ありがとう', start: 2, duration: 2 },
        ],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: null }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const { renderLibraryVideo } = await import('../public/js/views/library.js');
  const page = await renderLibraryVideo('abcdefghijk');
  assert.ok(page.textContent.includes('日本語講座 #1'));

  const frame = page.querySelector('iframe');
  assert.ok(frame, '应嵌入 YouTube 播放器');
  assert.ok(frame.src.includes('youtube.com/embed/abcdefghijk'));

  const lines = page.querySelectorAll('.story-line');
  assert.equal(lines.length, 2);
  assert.ok(lines[0].textContent.includes('こんにちは'));
  assert.ok(lines[0].textContent.includes('00:00'), '应显示时间戳');

  // 点击句子 → 跳转视频时刻
  lines[1].click();
  assert.ok(frame.src.includes('start=2'), `点击句子应带 start 参数: ${frame.src}`);
  assert.ok(frame.src.includes('autoplay=1'));
  assert.ok(lines[1].classList.contains('speaking'), '当前句应高亮');
  global.fetch = originalFetch;
});
test('语料库视频页：理解度缺口与学习闭环', async () => {
  const originalFetch = global.fetch;
  let sessionBody = null;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/library/plan')) {
      return json({
        video: { videoId: 'abcdefghijk', title: '日本語レッスン', languages: [{ code: 'ja', asr: false }] },
        captionWarning: null,
        analysis: {
          sentences: [],
          coverageBefore: 42,
          coverageAfter: 88,
          keyWords: [
            { surface: '映画', key: '映画', count: 2, clips: [{ start: 15, end: 17.2, sentenceIndex: 7 }] },
            { surface: '友達', key: '友達', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 7 }] },
          ],
        },
      });
    }
    if (u.includes('/api/library/transcript')) {
      return json({
        videoId: 'abcdefghijk', title: '日本語レッスン', lang: 'ja',
        sentences: [{ text: '友達と映画を見ます', start: 15, duration: 2.2 }],
      });
    }
    if (u.includes('/api/progress/video-session')) {
      sessionBody = JSON.parse(opts.body);
      return json({ progress: { review: {}, videoSessions: [] } });
    }
    return json({ progress: null });
  };

  const { renderLibraryVideo } = await import('../public/js/views/library.js');
  const page = await renderLibraryVideo('abcdefghijk');
  await new Promise((r) => setTimeout(r, 50)); // 等待 plan 分析渲染

  assert.ok(page.textContent.includes('理解度缺口'));
  assert.ok(page.textContent.includes('当前理解度 42%'));
  assert.ok(page.textContent.includes('攻克后 88%'));
  assert.ok(page.textContent.includes('关键生词 2'));

  const chips = [...page.querySelectorAll('.settings-card .tile')];
  assert.equal(chips.length, 2);
  assert.ok(chips[0].textContent.includes('映画 ×2'));
  const doneBtn = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('完成学习'));
  assert.ok(doneBtn, '应有完成学习按钮');
  assert.equal(doneBtn.disabled, true, '未勾选掌握时禁用');

  const boxes = [...page.querySelectorAll('.settings-card input[type="checkbox"]')];
  assert.equal(boxes.length, 2);
  for (const b of boxes) {
    b.checked = true;
    b.dispatchEvent(new dom.window.Event('change'));
  }
  assert.equal(doneBtn.disabled, false);
  assert.ok(doneBtn.textContent.includes('2/2'));

  doneBtn.click();
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(sessionBody, '应提交视频会话');
  assert.equal(sessionBody.rewatchCompleted, true);
  assert.equal(sessionBody.initialCoverage, 42);
  assert.equal(sessionBody.words.length, 2);
  assert.ok(page.textContent.includes('已写入间隔复习队列'), '完成后应显示结果');
  global.fetch = originalFetch;
});

test('设置页：三档难度梯度卡片', async () => {
  const originalFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, masked: '', models: {}, transcript: { configured: false } } });
    }
    if (u.includes('/api/progress/settings') && opts.method === 'POST') {
      const patch = JSON.parse(opts.body);
      const preset = { easy: { speed: 0.75, hints: true }, medium: { speed: 1, hints: false }, hard: { speed: 1.2, hints: false } }[patch.difficulty];
      return json({ progress: { settings: { ...patch, ...preset }, stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
    }
    return json({ progress: { lessons: {}, phrases: [], review: {}, stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy' } } });
  };

  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();
  assert.ok(page.textContent.includes('难度梯度'), '应有难度梯度卡片');
  const diffBtns = [...page.querySelectorAll('button')].filter((b) => /简单|中等|困难/.test(b.textContent));
  assert.equal(diffBtns.length, 3, '应有简单/中等/困难三档');
  assert.ok(diffBtns[0].classList.contains('picked'), '默认应选中简单');

  diffBtns[2].click(); // 切到困难
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(document.getElementById('toast-host').textContent.includes('困难'), '切换后应提示');
  assert.ok(diffBtns[2].classList.contains('picked'), '困难应变为选中态');
  global.fetch = originalFetch;
});

test('情景对话：渲染首轮、选对应答后进入跟读阶段', async () => {
  const originalFetch = global.fetch;
  const dialogues = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'dialogues.json'), 'utf8'));  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/data/dialogues.json')) return json(dialogues);
    if (u.includes('/api/progress/review') && opts.method === 'POST') {
      return json({ progress: { review: {}, stats: { xp: 2 } } });
    }
    return json({ progress: { lessons: {}, phrases: [], review: {}, stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
  };

  const { renderRolePlay } = await import('../public/js/views/roleplay.js');
  const root = await renderRolePlay('ja');
  await new Promise((r) => setTimeout(r, 40));

  assert.ok(root.textContent.includes('情景对话'), '应有标题');
  assert.ok(root.querySelector('.role-partner'), '应有母语者区块');
  const options = [...root.querySelectorAll('.role-option')];
  assert.equal(options.length, 3, '应有三个应答选项');

  // 选对应答（第 1 轮正确答案是 index 0）
  options[0].click();
  const check = [...root.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled);
  assert.ok(check, '选择后检查按钮应可用');
  check.click();
  assert.ok(options[0].classList.contains('right'), '正确答案应高亮');
  assert.ok(root.querySelector('.mic-btn'), '选完应答应进入开口跟读阶段');
  assert.ok(root.querySelector('.cloze-sentence'), '应展示要跟读的句子');
  global.fetch = originalFetch;
});

test('音频离线包：收集全部可发音文本并逐条请求 TTS', async () => {
  const courses = JSON.parse(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'shared', 'courses.json'), 'utf8')).courses;
  const { collectSpeakableTexts } = await import('../public/js/audio-pack.js');

  const texts = collectSpeakableTexts(courses[0]); // 日语
  assert.ok(texts.length > 30, `可发音文本过少: ${texts.length}`);
  assert.equal(new Set(texts).size, texts.length, '应去重');
  for (const t of ['こんにちは', 'わたしは アナ です', 'いち に さん']) {
    assert.ok(texts.includes(t), `应包含 ${t}`);
  }
  // 故事句子也要能发音
  assert.ok(texts.includes('おはよう！'), '故事句子应可发音');

  const originalFetch = global.fetch;
  const calls = [];
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/courses')) {
      return new Response(JSON.stringify({ courses }), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    if (u.includes('/api/tts')) {
      calls.push(JSON.parse(opts.body).text);
      // 德语 501 场景：奇数条返回 501
      return new Response('{}', { status: calls.length % 2 ? 501 : 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  };

  // 计数/进度语义用有界输入驱动（NB-01：不再串行打完全部 ~240 条）
  const { synthesizeAll } = await import('../public/js/audio-pack.js');
  const sample = ['こんにちは', 'ありがとう', 'さようなら', 'おはよう', 'こんばんは', 'いただきます'];
  const progress = [];
  const result = await synthesizeAll(sample, { lang: 'ja-JP', onProgress: (p) => progress.push(p) });
  assert.equal(result.total, sample.length, '应请求每一条文本');
  assert.equal(calls.length, sample.length, '每条文本一次 TTS 请求');
  assert.equal(result.failed, 0, '501（语言不支持）不计失败');
  assert.equal(result.ok, sample.length / 2, '非 501 的响应计为成功');
  assert.equal(result.ok + result.failed < sample.length, true, '501 的条目被跳过而非计失败');
  assert.equal(progress.length, sample.length, '应逐条上报进度');
  assert.equal(progress.at(-1).total, sample.length);

  // 网络中断：失败计数 + 不中断流程
  global.fetch = async () => { throw new Error('offline'); };
  const offline = await synthesizeAll(sample, { lang: 'ja-JP' });
  assert.equal(offline.failed, sample.length, '离线时全部计为失败但不抛错');
  assert.equal(offline.ok, 0);
  global.fetch = originalFetch;
});

test('跟读纠音：字符级差异对齐与摘要', async () => {
  const { diffText, diffSummary } = await import('../public/js/speech.js');

  // 完全一致
  const perfect = diffText('こんにちは', 'こんにちは');
  assert.deepEqual(perfect, [{ type: 'ok', expected: 'こんにちは', actual: 'こんにちは' }]);
  assert.equal(diffSummary(perfect), null, '全对时无摘要');

  // 错读（わ 替代 は）
  const sub = diffText('こんにちは', 'こんにちわ');
  assert.ok(sub.some((s) => s.type === 'sub' && s.expected === 'は' && s.actual === 'わ'));
  assert.equal(diffSummary(sub), '错读 1 音');

  // 漏读（少读一个音）
  const miss = diffText('Hallo', 'Hal');
  const missed = miss.filter((s) => s.type === 'miss').reduce((n, s) => n + s.expected.length, 0);
  assert.equal(missed, 2, '应标出 2 个漏读音');
  const okCount = miss.filter((s) => s.type === 'ok').reduce((n, s) => n + s.expected.length, 0);
  assert.equal(okCount, 3, '读对的 3 个音应标记为 ok');  assert.equal(diffSummary(miss), '漏读 2 音');

  // 多读
  const extra = diffText('Hallo', 'Hallo Welt');
  assert.ok(extra.some((s) => s.type === 'extra' && s.actual === 'welt'));
  assert.equal(diffSummary(extra), '多读 4 音');

  // 混合：漏读 + 错读
  const mixed = diffText('Ich heiße Ana', 'ich hese');
  assert.ok(diffSummary(mixed).includes('漏读'));
  assert.ok(diffSummary(mixed).includes('错读'));

  // 空值不崩溃
  assert.deepEqual(diffText('', ''), []);
  assert.deepEqual(diffText('Hallo', ''), [{ type: 'miss', expected: 'hallo', actual: '' }]);
  assert.deepEqual(diffText('', 'Hallo'), [{ type: 'extra', expected: '', actual: 'hallo' }]);

  // 标点与大小写不参与对齐
  const punct = diffText('Guten Morgen!', 'guten morgen');
  assert.equal(punct.length, 1);
  assert.equal(punct[0].type, 'ok');
});

test('跟读纠音：diffNode 渲染分类高亮节点', async () => {
  const { diffText, diffNode } = await import('../public/js/speech.js');
  const node = diffNode(diffText('こんにちは', 'こんにちわ'));
  assert.ok(node.classList.contains('diff-line'));
  const spans = [...node.querySelectorAll('span')];
  assert.equal(spans.length, 2, '应合并为「对/错」两段');
  assert.ok(spans[0].classList.contains('ok'));
  assert.ok(spans[1].classList.contains('sub'));
  assert.equal(spans[1].title, '读成了「わ」', '错读处应提示实际读成的音');
});

test('设置页：多设备同步卡片（导出 + 导入预览与合并）', async () => {
  const originalFetch = global.fetch;
  const snapshot = {
    app: 'immerso-rosetta-clone',
    kind: 'progress-snapshot',
    progress: {
      lessons: { 'ja-u1-l1': { score: 80 }, 'de-u1-l1': { score: 60 } },
      review: { 'ja:本': { box: 2, due: 1 } },
      phrases: [{ id: 'ja:こんにちは' }],
      stats: { xp: 20, streak: 3 },
    },
  };
  let importedBody = null;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, masked: '', models: {}, transcript: { configured: false } } });
    }
    if (u.includes('/api/progress/import') && opts.method === 'POST') {
      importedBody = JSON.parse(opts.body);
      return json({ progress: { ...snapshot.progress, settings: {} }, imported: { lessons: 2, reviewItems: 1, phrases: 1 }, strategy: 'merge' });
    }
    return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy' } } });
  };

  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();
  assert.ok(page.textContent.includes('多设备同步'), '应有多设备同步卡片');
  const exportLink = [...page.querySelectorAll('a')].find((a) => (a.getAttribute('href') || '').includes('/api/progress/export'));
  assert.ok(exportLink, '应有导出链接');
  assert.equal(exportLink.getAttribute('download'), 'immerso-progress.json');

  // 选择导入文件 → 出现预览与两种策略
  const fileInput = page.querySelector('input[type="file"]');
  assert.ok(fileInput, '应有文件选择器');
  const file = new File([JSON.stringify(snapshot)], 'immerso-progress.json', { type: 'application/json' });
  Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
  fileInput.dispatchEvent(new dom.window.Event('change'));  await new Promise((r) => setTimeout(r, 40));

  const status = [...page.querySelectorAll('.speech-note')].map((n) => n.textContent).join(' ');
  assert.ok(status.includes('2 条课程记录'), '应预览课程记录数');
  const mergeBtn = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('合并导入'));
  assert.ok(mergeBtn, '应有合并导入按钮');
  const replaceBtn = [...page.querySelectorAll('button')].find((b) => b.textContent.includes('整体替换'));
  assert.ok(replaceBtn, '应有整体替换按钮');

  mergeBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.ok(importedBody, '应提交导入请求');
  assert.equal(importedBody.strategy, 'merge');
  assert.equal(importedBody.progress.lessons['ja-u1-l1'].score, 80);
  assert.ok(document.getElementById('toast-host').textContent.includes('进度已同步'));
  global.fetch = originalFetch;
});

test('ttsVoiceFor：按语种取配置音色，未配置返回 null', async () => {
  const { ttsVoiceFor } = await import('../public/js/speech.js');
  assert.equal(ttsVoiceFor('ja-JP', { ttsVoices: { ja: 'voice-ja' } }), 'voice-ja');
  assert.equal(ttsVoiceFor('de-DE', { ttsVoices: { ja: 'voice-ja' } }), null);
  assert.equal(ttsVoiceFor('ja-JP', { ttsVoices: { ja: '   ' } }), null, '空白值视为未配置');
  assert.equal(ttsVoiceFor('ja-JP', {}), null);
  assert.equal(ttsVoiceFor('ja-JP', undefined), null);
});

test('设置页：分语种音色卡片可保存', async () => {
  const originalFetch = global.fetch;
  const saved = [];
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/speech/config')) {
      return json({ config: { configured: false, masked: '', models: {}, transcript: { configured: false } } });
    }
    if (u.includes('/api/progress/settings') && opts.method === 'POST') {
      saved.push(JSON.parse(opts.body));
      return json({ progress: { settings: { ...JSON.parse(opts.body) }, stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
    }
    if (u.includes('/api/progress')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 }, settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} } } });
    }
    return json({});
  };

  const { renderSettings } = await import('../public/js/views/settings.js');
  const page = await renderSettings();
  assert.ok(page.textContent.includes('日语音色 ID'), '应有日语音色配置');
  assert.ok(page.textContent.includes('德语音色 ID'), '应有德语音色配置');
  assert.ok(page.textContent.includes('音色复刻'), '应说明音色复刻用法');

  const jaInput = [...page.querySelectorAll('input[type="text"]')].find((i) => (i.placeholder || '').includes('默认音色'));
  assert.ok(jaInput, '应有音色输入框');
  jaInput.value = 'cloned-ja-001';
  const row = jaInput.closest('.setting-row');
  const saveBtn = [...row.querySelectorAll('button')].find((b) => b.textContent === '保存');
  assert.ok(saveBtn, '音色行应有保存按钮');
  saveBtn.click();
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(saved.at(-1).ttsVoices.ja, 'cloned-ja-001', '音色 ID 应提交到服务端');  global.fetch = originalFetch;
});

test('音频引用隔离：旧播放迟到的 settle 不清掉新播放（BUG-R15-01）', async () => {
  // 自给自足的 fetch 桩（不依赖前面用例的环境状态）
  const prevFetch = global.fetch;
  global.fetch = async () => new Response(JSON.stringify({}), { status: 200, headers: { 'content-type': 'application/json' } });

  // 场景：A 正在播放（被 B 顶掉后悬挂）→ B 开始播放 → A 的 Promise 迟到 settle。
  // 修复前 finish() 无条件把 currentAudio 置空，导致 stopSpeaking() 停不掉 B
  // （用户切页面后新屏幕的发音继续播放）。
  const elements = [];
  let nextId = 1;
  const pauses = [];
  const RealAudio = dom.window.Audio;
  dom.window.HTMLMediaElement.prototype.pause = function () { pauses.push(this.__id); };
  class TrackedAudio extends RealAudio {
    constructor(url) { super(url); this.__id = nextId++; elements.push(this); }
  }
  const prevAudio = global.Audio;
  global.Audio = TrackedAudio;
  const prevCreate = URL.createObjectURL;
  URL.createObjectURL = () => `blob:test-${nextId}`;
  const prevPlay = dom.window.HTMLMediaElement.prototype.play;
  // 两个播放都不自动触发事件（保持"播放中"）
  dom.window.HTMLMediaElement.prototype.play = function () { return Promise.resolve(); };

  try {
    const { speak, stopSpeaking } = await import('../public/js/speech.js');
    speak('A', { lang: 'ja-JP' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 5));
    speak('B', { lang: 'ja-JP' }).catch(() => {});
    await new Promise((r) => setTimeout(r, 5));
    assert.equal(elements.length, 2, '应创建两个播放（测试前置条件）');

    elements[0].onerror(); // 旧播放迟到 settle
    await new Promise((r) => setTimeout(r, 5));

    pauses.length = 0;
    stopSpeaking();
    assert.ok(pauses.includes(2), '旧播放迟到 settle 后，新播放必须仍可被 stopSpeaking 停止');
  } finally {
    global.fetch = prevFetch;
    global.Audio = prevAudio;
    URL.createObjectURL = prevCreate;
    dom.window.HTMLMediaElement.prototype.play = prevPlay;
  }
});
