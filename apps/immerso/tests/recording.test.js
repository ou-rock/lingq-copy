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
