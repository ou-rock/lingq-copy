// 跟读纠音集成测试（TruAccent 轻量版）：
// 在独立进程中预设「浏览器语音识别」桩，验证视频闭环的影子跟读在评分后
// 渲染字符级差异（漏读/错读/多读高亮）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;
let realFetch;

const PLAN = {
  video: { videoId: 'dQw4w9WgXcQ', title: '日本語レッスン' },
  analysis: {
    coverageBefore: 40,
    coverageAfter: 88,
    sentences: [{ text: 'こんにちは', start: 0, end: 1.2 }],
    keyWords: [
      { key: '友達', surface: '友達', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 0 }] },
      { key: '映画', surface: '映画', count: 1, clips: [{ start: 15, end: 17.2, sentenceIndex: 0 }] },
      { key: '電車', surface: '電車', count: 1, clips: [{ start: 17.2, end: 19.8, sentenceIndex: 0 }] },
    ],
  },
  session: null,
};

// 伪造 SpeechRecognition：start 后立即返回「漏读了一个音」的识别结果
class FakeRecognition {
  constructor() { this.lang = ''; }
  start() {
    setTimeout(() => {
      this.onresult({ results: [[{ transcript: '友' }]] });
    }, 0);
  }
  stop() {}
}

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
  // 必须在 speech.js 首次加载前注入
  dom.window.SpeechRecognition = FakeRecognition;
  global.window.SpeechRecognition = FakeRecognition;

  realFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    const json = (data) => new Response(JSON.stringify(data), { status: 200, headers: { 'content-type': 'application/json' } });
    if (u.includes('/api/library/plan')) return json(PLAN);
    if (u.includes('/api/progress')) {
      return json({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } });
    }
    return json({});
  };
});

after(() => { global.fetch = realFetch; });

test('影子跟读：识别结果与示范文本对齐，错读音高亮并给出摘要', async () => {
  const { recognitionAvailable } = await import('../public/js/speech.js');
  assert.equal(recognitionAvailable(), true, '测试桩应让浏览器识别可用');

  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const root = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));

  // ① 图音初识
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes('开始四步预习微课')).click();
  for (const card of root.querySelectorAll('.word-card')) {
    [...card.querySelectorAll('button')].find((b) => b.textContent === '认识').click();
  }
  [...root.querySelectorAll('button')].find((b) => b.textContent.includes('切片听辨')).click();

  // ② 切片听辨（三词）
  for (let i = 0; i < 3; i++) {
    root.querySelector('input[type="text"]').value = 'x';
    [...root.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled).click();
    [...root.querySelectorAll('button')].find((b) => /下一个词|影子跟读/.test(b.textContent)).click();
  }
  assert.ok(root.textContent.includes('跟读 1 / 3'), '应进入影子跟读阶段');

  // ③ 点击麦克风 → 走浏览器识别 → 评分 + 纠音
  root.querySelector('.mic-btn').click();
  await new Promise((r) => setTimeout(r, 50));

  const diff = root.querySelector('.diff-line');
  assert.ok(diff, '应渲染字符级差异行');
  assert.ok(diff.textContent.includes('友達'), '差异行应以示范文本为基线');
  const missSpans = [...diff.querySelectorAll('.miss')];
  assert.equal(missSpans.length, 1, '漏读音应高亮为一段');
  assert.equal(missSpans[0].textContent, '達', '高亮的应是漏读的字');
  assert.ok(root.textContent.includes('纠音：'), '应展示纠音摘要');
  assert.ok(root.textContent.includes('漏读 1 音'), '摘要应指出漏读数量');
});
