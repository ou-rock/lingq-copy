// 录音链路回归测试（Round 3 · BUG-R3-01）：
// record() 的 stop() 必须 resolve 出 { blob, url, mime }。
// 三个调用方都写着 `const { blob, url } = await recording.stop()`：
//   课程跟读页 public/js/views/lesson.js
//   情景对话   public/js/views/roleplay.js
//   视频影子跟读 public/js/views/video.js
// 一旦 stop() 返回 undefined，解构立即 TypeError，「录音回放自评」整条降级链路不可用。
// （该链路只在浏览器不支持 SpeechRecognition 时走到，jsdom/Chrome 冒烟都覆盖不到。）
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;

class FakeMediaRecorder {
  constructor(stream, options) {
    this.stream = stream;
    this.options = options;
    this.state = 'inactive';
  }
  start() { this.state = 'recording'; }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio-bytes'], { type: 'audio/webm' }) });
    setTimeout(() => this.onstop?.(), 0);
  }
  static isTypeSupported() { return true; }
}

before(async () => {
  dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost:3210/',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
  for (const k of ['HTMLElement', 'Node', 'FormData', 'Blob', 'FileReader', 'Audio', 'Event', 'CustomEvent']) {
    if (!(k in global)) global[k] = dom.window[k];
  }
  global.MediaRecorder = FakeMediaRecorder;
  dom.window.MediaRecorder = FakeMediaRecorder;
  Object.defineProperty(dom.window.navigator, 'mediaDevices', {
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    configurable: true,
  });
  global.URL.createObjectURL = () => 'blob:fake-recording';
});

after(() => {
  delete global.window;
  delete global.document;
});

test('record() 的 stop() resolve 出 { blob, url, mime }', async () => {
  const { record, mediaRecorderAvailable } = await import('../public/js/speech.js');
  assert.equal(mediaRecorderAvailable(), true, '测试桩应让录音链路可用');

  const recording = await record();
  assert.equal(typeof recording.stop, 'function', 'record() 应返回带 stop() 的对象');

  const out = await recording.stop();
  assert.ok(out, 'stop() 必须 resolve 出结果对象（当前实现返回 undefined）');
  assert.ok(out.blob instanceof Blob, 'blob 应为 Blob');
  assert.equal(typeof out.url, 'string', 'url 应为字符串');
  assert.equal(typeof out.mime, 'string', 'mime 应为字符串');
  assert.ok(out.blob.size > 0, 'blob 不应为空');
});

test('record() 对重复 stop() 仍返回同一份结果（不重复建 blob）', async () => {
  const { record } = await import('../public/js/speech.js');
  const recording = await record();
  const first = await recording.stop();
  const second = await recording.stop();
  assert.equal(first.url, second.url, '重复 stop() 不应重复创建 blob URL');
});

// BUG-R18-01：录音进行中离开当前步骤，必须释放麦克风（否则浏览器录音指示灯常亮、轨道泄漏）。
// 三个调用方（课程跟读页 / 情景对话 / 视频影子跟读）都必须在切屏/切阶段/下一轮时停止录音。
test('离开录音步骤时释放麦克风（BUG-R18-01）', async () => {
  const stopped = [];
  const tracks = [{ stop: () => stopped.push('track') }];
  Object.defineProperty(dom.window.navigator, 'mediaDevices', {
    value: { getUserMedia: async () => ({ getTracks: () => tracks }) },
    configurable: true,
  });
  class TrackedRecorder extends FakeMediaRecorder {
    start() { this.state = 'recording'; }
    stop() { stopped.push('recorder'); super.stop(); }
  }
  global.MediaRecorder = TrackedRecorder;
  dom.window.MediaRecorder = TrackedRecorder;

  const { record, mediaRecorderAvailable } = await import('../public/js/speech.js');
  assert.equal(mediaRecorderAvailable(), true, '测试前置：录音链路应可用');

  // 1) 视频闭环：影子跟读录音中切换到下一阶段必须释放
  const PLAN = {
    video: { videoId: 'dQw4w9WgXcQ', title: 'T' },
    analysis: {
      coverageBefore: 10, coverageAfter: 80,
      sentences: [{ text: 'こんにちは', start: 0, end: 1 }],
      keyWords: [
        { key: '友達', surface: '友達', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] },
        { key: '映画', surface: '映画', count: 1, clips: [{ start: 0, end: 1, sentenceIndex: 0 }] },
      ],
    },
    session: null,
  };
  const prevFetch = global.fetch;
  global.fetch = async (url) => {
    const u = String(url);
    if (u.includes('/api/library/plan')) {
      return new Response(JSON.stringify(PLAN), { status: 200, headers: { 'content-type': 'application/json' } });
    }
    return new Response(JSON.stringify({ progress: { lessons: {}, phrases: [], review: {}, videoSessions: [], stats: { streak: 1, xp: 0, dailyGoal: 1, todayCount: 0 } } }), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  const { renderVideoLearn } = await import('../public/js/views/video.js');
  const vroot = await renderVideoLearn('dQw4w9WgXcQ', 'ja');
  await new Promise((r) => setTimeout(r, 30));

  // 走到影子跟读阶段
  [...vroot.querySelectorAll('button')].find((b) => b.textContent.includes('开始四步预习微课')).click();
  for (const card of vroot.querySelectorAll('.word-card')) {
    [...card.querySelectorAll('button')].find((b) => b.textContent === '认识').click();
  }
  [...vroot.querySelectorAll('button')].find((b) => b.textContent.includes('切片听辨')).click();
  for (let i = 0; i < 2; i++) {
    vroot.querySelector('input[type="text"]').value = 'x';
    [...vroot.querySelectorAll('button')].find((b) => b.textContent === '检查' && !b.disabled).click();
    [...vroot.querySelectorAll('button')].find((b) => /下一个词|影子跟读/.test(b.textContent)).click();
  }
  assert.ok(vroot.textContent.includes('跟读 1 / 2'), '应进入影子跟读阶段');

  // 在录音进行中点击「下一个词」：必须释放录音（修复前泄漏麦克风轨道）
  const mic = vroot.querySelector('.mic-btn');
  assert.ok(mic, '应有麦克风按钮');
  stopped.length = 0;
  mic.click(); // 开始录音（MediaRecorder 可用、VAD 不可用 → 走录音分支）
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(stopped.filter((x) => x === 'recorder').length, 0, '刚开始录音时不应已停止');

  const nextBtn = [...vroot.querySelectorAll('button')].find((b) => /下一个词/.test(b.textContent));
  assert.ok(nextBtn, '应有「下一个词」按钮');
  nextBtn.click();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(stopped.includes('recorder'), '录音中推进到下一个词必须停止录音（修复前不停止 → 麦克风泄漏）');
  assert.ok(vroot.textContent.includes('跟读 2 / 2'), '应推进到第二个词');

  global.fetch = prevFetch;
  // 还原媒体桩
  global.MediaRecorder = FakeMediaRecorder;
  dom.window.MediaRecorder = FakeMediaRecorder;
});
