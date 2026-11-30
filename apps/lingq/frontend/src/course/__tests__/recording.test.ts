// @vitest-environment jsdom
// record() 回归（BUG-R3-01）：stop() 必须 resolve 出 { blob, url, mime }。
// 三个调用方（课程跟读 / 情景对话 / 视频影子跟读）都写
// `const { blob, url } = await recording.stop()`——stop() 返回 undefined 时
// 解构立即 TypeError，「录音回放自评」整条降级链路不可用。
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

class FakeMediaRecorder {
  state = 'inactive';
  ondataavailable: ((e: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: ((e: { error?: unknown }) => void) | null = null;
  constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {}
  start() { this.state = 'recording'; }
  stop() {
    if (this.state === 'inactive') throw new Error('InvalidStateError');
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['audio-bytes'], { type: 'audio/webm' }) });
    setTimeout(() => this.onstop?.(), 0);
  }
  static isTypeSupported() { return true; }
}

beforeEach(() => {
  (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeMediaRecorder;
  // jsdom 未实现 URL.createObjectURL（音频回放自评要拿 blob URL）
  (globalThis.URL as unknown as { createObjectURL: unknown }).createObjectURL = vi.fn(() => 'blob:mock');
  (globalThis.URL as unknown as { revokeObjectURL: unknown }).revokeObjectURL = vi.fn();
  Object.defineProperty(navigator, 'mediaDevices', {
    value: { getUserMedia: async () => ({ getTracks: () => [{ stop() {} }] }) },
    configurable: true,
  });
});
afterEach(() => {
  delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
  vi.restoreAllMocks();
});

describe('record() / stop()', () => {
  it('stop() resolve 出 { blob, url, mime }（BUG-R3-01 回归）', async () => {
    const { record, mediaRecorderAvailable } = await import('../speech/speech');
    expect(mediaRecorderAvailable()).toBe(true);
    const recording = await record();
    const result = await recording.stop();
    expect(result).toBeTruthy();
    expect(result.blob).toBeInstanceOf(Blob);
    expect(typeof result.url).toBe('string');
    expect(result.mime).toBe('audio/webm');
  });

  it('重复 stop() 复用同一份结果', async () => {
    const { record } = await import('../speech/speech');
    const recording = await record();
    const first = await recording.stop();
    const second = await recording.stop();
    expect(second).toEqual(first);
  });

  it('环境不支持 MediaRecorder 时 reject media-unsupported', async () => {
    delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    const { record } = await import('../speech/speech');
    await expect(record()).rejects.toThrow('media-unsupported');
  });

  it('getUserMedia 被拒时原样 reject', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      value: { getUserMedia: async () => { throw new Error('NotAllowedError'); } },
      configurable: true,
    });
    const { record } = await import('../speech/speech');
    await expect(record()).rejects.toThrow('NotAllowedError');
  });
});
