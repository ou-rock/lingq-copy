// VAD 测试：jsdom 下不可用时如实降级；用假 AudioContext 驱动脚本化音量序列，
// 验证「说话开始 / 停顿判停」回调与资源释放。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';

let dom;

before(() => {
  dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'http://localhost:3210/',
    pretendToBeVisual: true,
  });
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });
});

test('jsdom 无 Web Audio / 麦克风时 VAD 不可用（如实降级）', async () => {
  const { vadAvailable } = await import('../public/js/vad.js');
  assert.equal(vadAvailable(), false);
});

// 构造可控的假音频栈：按脚本序列返回 RMS，并用假时钟推进 performance.now / rAF。
function installFakeAudio(rmsScript) {
  const frames = [];
  let now = 0;
  let frameCb = null;
  let idx = 0;
  const stopped = { tracks: 0, ctx: 0 };

  class FakeTrack { stop() { stopped.tracks += 1; } }
  class FakeStream { getTracks() { return [new FakeTrack()]; } }
  class FakeAnalyser {
    fftSize = 1024;
    getFloatTimeDomainData(buf) {
      const rms = rmsScript[Math.min(idx, rmsScript.length - 1)];
      idx += 1;
      const amp = rms === 0 ? 0 : Math.sqrt(rms);
      for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 ? 1 : -1) * amp;
    }
  }
  class FakeCtx {
    constructor() { this.closed = false; }
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return new FakeAnalyser(); }
    close() { stopped.ctx += 1; this.closed = true; return Promise.resolve(); }
  }

  dom.window.AudioContext = FakeCtx;
  global.window.AudioContext = FakeCtx;
  dom.window.navigator.mediaDevices = { getUserMedia: async () => new FakeStream() };
  Object.defineProperty(global, 'navigator', { value: dom.window.navigator, configurable: true });

  const realRaf = dom.window.requestAnimationFrame;
  const realCancel = dom.window.cancelAnimationFrame;
  const realPerf = global.performance;
  dom.window.requestAnimationFrame = (cb) => { frameCb = cb; return frames.push(cb); };
  dom.window.cancelAnimationFrame = () => { frameCb = null; };
  global.requestAnimationFrame = dom.window.requestAnimationFrame;
  global.cancelAnimationFrame = dom.window.cancelAnimationFrame;
  global.performance = { now: () => now };

  const step = (ms) => {
    now += ms;
    const cb = frameCb;
    frameCb = null;
    if (cb) cb(now);
  };

  return {
    step,
    stopped,
    restore() {
      dom.window.requestAnimationFrame = realRaf;
      dom.window.cancelAnimationFrame = realCancel;
      global.requestAnimationFrame = realRaf;
      global.cancelAnimationFrame = realCancel;
      global.performance = realPerf;
      delete dom.window.AudioContext;
      delete global.window.AudioContext;
    },
  };
}

test('VAD：静音不触发，说话后连续静音自动判停', async () => {
  // 前两帧静音 → 三帧说话 → 之后静音
  const script = [0, 0, 0.05, 0.06, 0.05, 0, 0, 0, 0];
  const fake = installFakeAudio(script);

  const { vadAvailable, createVad } = await import('../public/js/vad.js');
  assert.equal(vadAvailable(), true, '假音频栈应让 VAD 可用');

  const events = [];
  const levels = [];
  const vad = await createVad({
    threshold: 0.012,
    silenceMs: 1200,
    onLevel: (rms) => levels.push(rms),
    onSpeechStart: () => events.push('start'),
    onSpeechEnd: () => events.push('end'),
  });

  // 静音阶段：不说话
  fake.step(16); fake.step(16);
  assert.deepEqual(events, [], '环境静音不应判为说话');
  assert.equal(vad.speaking, false);

  // 开始说话
  fake.step(16); fake.step(16); fake.step(16);
  assert.deepEqual(events, ['start'], '应触发一次说话开始');
  assert.equal(vad.speaking, true);
  assert.ok(levels.some((l) => l > 0.05), '应上报实时音量');

  // 停顿但不足 1200ms：不判停
  fake.step(500);
  assert.deepEqual(events, ['start'], '短停顿不应判停');

  // 停顿超过 1200ms：判停
  fake.step(800);
  assert.deepEqual(events, ['start', 'end'], '长停顿应触发自动判停');
  assert.equal(vad.speaking, false);

  vad.stop();
  assert.equal(fake.stopped.tracks, 1, '应释放麦克风轨道');
  assert.equal(fake.stopped.ctx, 1, '应关闭 AudioContext');

  fake.restore();
});

test('VAD：stop() 之后不再回调', async () => {
  const fake = installFakeAudio([0.05, 0.05, 0.05]);
  const { createVad } = await import('../public/js/vad.js');
  const events = [];
  const vad = await createVad({
    silenceMs: 100,
    onSpeechStart: () => events.push('start'),
    onSpeechEnd: () => events.push('end'),
  });
  fake.step(16);
  assert.deepEqual(events, ['start']);
  vad.stop();
  fake.step(1000);
  assert.deepEqual(events, ['start'], '停止后不应再触发判停');
  fake.restore();
});

// BUG-R13-01：拿不到麦克风时，已创建的 AudioContext 必须关闭，
// 否则浏览器里会占住音频设备引用，反复授权失败会累积泄漏。
test('VAD：getUserMedia 失败时关闭 AudioContext 并原样抛出', async () => {
  const fake = installFakeAudio([0.05]);
  const closed = [];
  class TrackingCtx {
    constructor() { this.closed = false; }
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData() {} }; }
    close() { this.closed = true; closed.push(this); return Promise.resolve(); }
  }
  dom.window.AudioContext = TrackingCtx;
  global.window.AudioContext = TrackingCtx;
  const realGetUserMedia = dom.window.navigator.mediaDevices.getUserMedia;
  dom.window.navigator.mediaDevices = {
    getUserMedia: async () => { throw new Error('PermissionDeniedError'); },
  };

  const { createVad } = await import('../public/js/vad.js');
  await assert.rejects(() => createVad({}), /PermissionDeniedError/, '应原样抛出麦克风错误');
  assert.equal(closed.length, 1, '失败路径必须关闭 AudioContext（修复前为 0）');
  assert.equal(closed[0].closed, true);

  dom.window.navigator.mediaDevices = { getUserMedia: realGetUserMedia };
  fake.restore();
});

after(() => {
  delete global.requestAnimationFrame;
  delete global.cancelAnimationFrame;
});
