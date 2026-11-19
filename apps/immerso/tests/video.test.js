// 视频学习闭环（设计文档 2.4）前端测试：jsdom 中走查
// 理解度分析 → 图音初识 → 切片听辨 → 影子跟读 → 复测 → 二刷 → 写入 SRS。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const courses = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'shared', 'courses.json'), 'utf8')).courses;

let dom;
let realFetch;
let postedSessions = [];

const PLAN = {
  video: { videoId: 'dQw4w9WgXcQ', title: '日本語レッスン', author: 'テスト' },
  captionWarning: null,
  analysis: {
    lang: 'ja',
    coverageBefore: 40,
    coverageAfter: 88,
    sentences: [
      { text: 'こんにちは', start: 0, end: 1.2 },
      { text: '毎日日本語を勉強します', start: 5.4, end: 8 },
      { text: '友達と映画を見ます', start: 15, end: 17.2 },
      { text: '電車で会社に行きます', start: 17.2, end: 19.8 },
    ],
    keyWords: [
      { key: '友達', surface: '友達', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 2 }] },
      { key: '映画', surface: '映画', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 2 }] },
      { key: '電車', surface: '電車', count: 1, clips: [{ start: 17.2, end: 19.8, sentenceIndex: 3 }] },
    ],
  },
  session: null,
};

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><html><body><div id="app"></div><div id="toast-host"></div></body></html>', {
    url: 'http://localhost:3210/#/library/learn/dQw4w9WgXcQ/ja',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  // 仅补全 Node 没有的全局，避免覆盖内置 Event/CustomEvent 等破坏 node:test 事件机制
  for (const k of ['HTMLElement', 'Node', 'FormData', 'Blob', 'FileReader', 'Audio', 'Event', 'CustomEvent']) {
    if (!(k in global)) global[k] = dom.window[k];
  }
  realFetch = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/library/plan')) return json(PLAN);
    if (u.includes('/api/progress/video-session') && opts.method === 'POST') {
      postedSessions.push(JSON.parse(opts.body));
      return json({ progress: { videoSessions: postedSessions, review: {}, stats: { xp: 6 } } });
    }
    if (u.includes('/api/progress')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
    }
    if (u.includes('/api/asr')) return json({ error: 'unsupported' }, 501);
    return json({});
  };
});

after(() => { global.fetch = realFetch; });

test('理解度缺口：渲染前后覆盖率与关键生词', async () => {
  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const root = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));

  assert.ok(root.textContent.includes('日本語レッスン'));
  assert.ok(root.textContent.includes('40%'), '应展示当前理解度');
  assert.ok(root.textContent.includes('88%'), '应展示目标理解度');
  assert.ok(root.querySelector('.gap-bar'), '应有理解度进度条');
  assert.equal(root.querySelectorAll('.word-chip').length, 3, '应列出全部关键生词');
  const startBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('开始四步预习微课'));
  assert.ok(startBtn, '应有开始预习按钮');
});

test('四步微课全流程：初识 → 听辨 → 跟读 → 复测 → 二刷写入 SRS', async () => {
  const { renderVideoLearn } = await import('../public/js/views/video.js');
  postedSessions = [];
  const root = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));

  // ① 图音初识：标记全部单词后进入下一步
  const startBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('开始四步预习微课'));
  startBtn.click();
  let knownBtns = [...root.querySelectorAll('.word-card')].flatMap((card) =>
    [...card.querySelectorAll('button')].filter((b) => b.textContent === '认识'));
  assert.equal(knownBtns.length, 3);
  for (const b of knownBtns) b.click();
  let next = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('切片听辨'));
  assert.ok(next, '标记完成后应出现下一步');
  next.click();

  // ② 切片听辨：逐词输入答案
  for (let i = 0; i < 3; i++) {
    const input = root.querySelector('.cloze-layout input[type="text"]');
    assert.ok(input, `第 ${i + 1} 个听辨应有输入框`);
    const expected = ['友達', '映画', '電車'][i];
    input.value = expected;
    const check = [...root.querySelectorAll('.cloze-layout button')].find((b) => b.textContent === '检查');
    check.click();
    const nextBtn = [...root.querySelectorAll('button')].find((b) => /下一个词|影子跟读/.test(b.textContent));
    assert.ok(nextBtn, '提交后应出现下一个按钮');
    nextBtn.click();
  }

  // ③ 影子跟读：无识别/录音能力时提供自评，可跳过
  assert.ok(root.textContent.includes('跟读 1 / 3'), '应进入影子跟读阶段');
  for (let i = 0; i < 3; i++) {
    const skip = [...root.querySelectorAll('button')].find((b) => /下一个词|快速复测/.test(b.textContent));
    assert.ok(skip, `跟读第 ${i + 1} 词应可跳过`);
    skip.click();
  }

  // ④ 快速复测：全部答对
  for (let i = 0; i < 3; i++) {
    const options = [...root.querySelectorAll('.option')];
    assert.ok(options.length >= 2, `第 ${i + 1} 题应有选项`);
    options[0].click(); // 选项已打乱，答对答错都允许继续
    const nextBtn = [...root.querySelectorAll('button')].find((b) => /下一个|查看结果/.test(b.textContent) && !b.disabled);
    assert.ok(nextBtn, '作答后应可继续');
    nextBtn.click();
  }
  assert.ok(root.querySelector('.summary'), '应展示复测结果');

  // ⑤ 二刷：模式切换 + 完成写入 SRS
  const rewatchBtn = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('二刷'));
  assert.ok(rewatchBtn);
  rewatchBtn.click();
  assert.ok(root.querySelector('iframe'), '二刷阶段应嵌入原视频');
  const modeBtns = [...root.querySelectorAll('.mode-bar button')];
  assert.equal(modeBtns.length, 3, '应有三档字幕模式');
  modeBtns[0].click(); // 无字幕盲听
  assert.ok(root.textContent.includes('无字幕'));
  modeBtns[1].click(); // 外语字幕
  assert.ok(root.querySelectorAll('.story-line').length >= 4, '字幕模式应列出字幕句');
  modeBtns[2].click(); // 点击查词
  assert.ok(root.querySelectorAll('.token-btn').length > 0, '查词模式应把句子拆成可点词');

  const finish = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('我完成了二刷'));
  finish.click();
  await new Promise((r) => setTimeout(r, 30));

  assert.equal(postedSessions.length, 1, '完成二刷应提交一次会话');
  const session = postedSessions[0];
  assert.equal(session.rewatchCompleted, true);
  assert.equal(session.videoId, 'dQw4w9WgXcQ');
  assert.equal(session.words.length, 3, '攻克的三个词应写入会话');
  assert.equal(session.initialCoverage, 40);
  assert.equal(session.targetCoverage, 88);
  assert.ok(root.textContent.includes('学习完成'), '完成后应展示总结');
});

test('无关键生词时直接引导去看原片', async () => {
  const emptyPlan = { ...PLAN, analysis: { ...PLAN.analysis, keyWords: [] } };
  const original = global.fetch;
  global.fetch = async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/api/library/plan')) {
      return new Response(JSON.stringify(emptyPlan), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return original(url, opts);
  };
  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const root = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));
  assert.ok(root.textContent.includes('这个视频里的词你都掌握了'));
  global.fetch = original;
});

test('视频闭环：全部标记已掌握时出现直达复测捷径', async () => {
  const PLAN = {
    video: { videoId: 'dQw4w9WgXcQ', title: '日本語レッスン' },
    captionWarning: null,
    analysis: {
      coverageBefore: 40, coverageAfter: 88,
      sentences: [{ text: 'こんにちは', start: 0, end: 1.2 }],
      keyWords: [
        { key: '友達', surface: '友達', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 0 }] },
        { key: '映画', surface: '映画', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 0 }] },
      ],
    },
    session: null,
  };
  const original = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/library/plan')) {
      return new Response(JSON.stringify(PLAN), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };

  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const root = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes('开始四步预习微课')).click();

  // 默认隐藏捷径
  let skip = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('直接复测'));
  assert.ok(skip.hidden, '未全部标记前应隐藏捷径');

  // 全部标记「认识」后出现
  for (const card of root.querySelectorAll('.word-card')) {
    [...card.querySelectorAll('button')].find((b) => b.textContent === '认识').click();
  }
  skip = [...root.querySelectorAll('button')].find((b) => b.textContent.includes('直接复测'));
  assert.ok(!skip.hidden, '全部已掌握时应显示捷径');
  assert.ok(root.textContent.includes('全部已掌握'));

  skip.click();
  assert.ok(root.textContent.includes('复测 1 / 2'), '点击捷径应直达复测');
  global.fetch = original;
});
