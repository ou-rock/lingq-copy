// @vitest-environment jsdom
// VAD 移植单测（design W9）：阈值 0.012 / 静默 1200ms / 说话起停回调 /
// stop() 释放资源 / BUG-R13-01（拿不到麦克风必须关闭 AudioContext）。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

// 构造可控的假音频栈：按脚本序列返回 RMS，并用假时钟推进 performance.now / rAF。
function installFakeAudio(rmsScript: number[]) {
  const frames: FrameRequestCallback[] = [];
  let now = 0;
  let frameCb: FrameRequestCallback | null = null;
  let idx = 0;
  const stopped = { tracks: 0, ctx: 0 };

  class FakeTrack { stop() { stopped.tracks += 1; } }
  class FakeStream { getTracks() { return [new FakeTrack()]; } }
  class FakeAnalyser {
    fftSize = 1024;
    getFloatTimeDomainData(buf: Float32Array) {
      const rms = rmsScript[Math.min(idx, rmsScript.length - 1)];
      idx += 1;
      const amp = rms === 0 ? 0 : Math.sqrt(rms);
      for (let i = 0; i < buf.length; i++) buf[i] = (i % 2 ? 1 : -1) * amp;
    }
  }
  class FakeCtx {
    closed = false;
    createMediaStreamSource() { return { connect() {} }; }
    createAnalyser() { return new FakeAnalyser(); }
    close() { stopped.ctx += 1; this.closed = true; return Promise.resolve(); }
  }

  vi.stubGlobal('AudioContext', FakeCtx);
  vi.stubGlobal('navigator', {
    mediaDevices: { getUserMedia: async () => new FakeStream() },
  });
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
    frameCb = cb;
    frames.push(cb);
    return frames.length;
  });
  vi.stubGlobal('cancelAnimationFrame', () => { frameCb = null; });
  vi.stubGlobal('performance', { now: () => now });

  const step = (ms: number) => {
    now += ms;
    const cb = frameCb;
    frameCb = null;
    if (cb) cb(now);
  };

  return { step, stopped };
}

beforeEach(() => {
  vi.unstubAllGlobals();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('VAD', () => {
  it('jsdom 无 Web Audio / 麦克风时不可用（如实降级）', async () => {
    const { vadAvailable } = await import('../speech/vad');
    expect(vadAvailable()).toBe(false);
  });

  it('静音不触发，说话后连续静音自动判停；stop 释放轨道与 AudioContext', async () => {
    const fake = installFakeAudio([0, 0, 0.05, 0.06, 0.05, 0, 0, 0, 0]);
    const { vadAvailable, createVad } = await import('../speech/vad');
    expect(vadAvailable(), '假音频栈应让 VAD 可用').toBe(true);

    const events: string[] = [];
    const levels: number[] = [];
    const vad = await createVad({
      threshold: 0.012,
      silenceMs: 1200,
      onLevel: (rms) => levels.push(rms),
      onSpeechStart: () => events.push('start'),
      onSpeechEnd: () => events.push('end'),
    });

    // 静音阶段：不说话
    fake.step(16); fake.step(16);
    expect(events).toEqual([]);
    expect(vad.speaking).toBe(false);

    // 开始说话
    fake.step(16); fake.step(16); fake.step(16);
    expect(events).toEqual(['start']);
    expect(vad.speaking).toBe(true);
    expect(levels.some((l) => l > 0.05)).toBe(true);

    // 停顿但不足 1200ms：不判停
    fake.step(500);
    expect(events).toEqual(['start']);

    // 停顿超过 1200ms：判停
    fake.step(800);
    expect(events).toEqual(['start', 'end']);
    expect(vad.speaking).toBe(false);

    vad.stop();
    expect(fake.stopped.tracks).toBe(1);
    expect(fake.stopped.ctx).toBe(1);
  });

  it('stop() 之后不再回调', async () => {
    const fake = installFakeAudio([0.05, 0.05, 0.05]);
    const { createVad } = await import('../speech/vad');
    const events: string[] = [];
    const vad = await createVad({
      silenceMs: 100,
      onSpeechStart: () => events.push('start'),
      onSpeechEnd: () => events.push('end'),
    });
    fake.step(16);
    expect(events).toEqual(['start']);
    vad.stop();
    fake.step(1000);
    expect(events).toEqual(['start']);
  });

  it('getUserMedia 失败时关闭 AudioContext 并原样抛出（BUG-R13-01）', async () => {
    const closed: { closed: boolean }[] = [];
    class TrackingCtx {
      closed = false;
      createMediaStreamSource() { return { connect() {} }; }
      createAnalyser() { return { fftSize: 1024, getFloatTimeDomainData() {} }; }
      close() { this.closed = true; closed.push(this); return Promise.resolve(); }
    }
    vi.stubGlobal('AudioContext', TrackingCtx);
    vi.stubGlobal('navigator', {
      mediaDevices: { getUserMedia: async () => { throw new Error('PermissionDeniedError'); } },
    });
    const { createVad } = await import('../speech/vad');
    await expect(createVad({})).rejects.toThrow(/PermissionDeniedError/);
    expect(closed).toHaveLength(1);
    expect(closed[0].closed).toBe(true);
  });
});
