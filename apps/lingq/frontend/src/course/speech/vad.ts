// 端侧人声检测（VAD，设计文档 3.1 SpeechCapturePanel / 3.3 语音流水线）：
// 从 apps/immerso/public/js/vad.js 移植。
// 基于 Web Audio API 的实时能量（RMS）检测，零外部依赖（设计文档建议 Silero VAD WASM，
// 这里用同口径的轻量实现，能力边界如实降级）。
// 用途：跟读录音时检测「开始说话」与「说完停顿」，实现自动判停 + 音量可视化。
//
// 判停规则：音量超过阈值视为说话；连续 silenceMs 毫秒低于阈值视为说完（仅在检测到说话后才判停，
// 避免把环境静音当成一句话）。

const DEFAULTS = {
  threshold: 0.012,   // RMS 阈值（安静房间约 0.002–0.008，正常说话 0.05+）
  silenceMs: 1200,    // 停顿多久算说完
  onLevel: null,      // (rms) => void 实时音量
  onSpeechStart: null,
  onSpeechEnd: null,
};

export function vadAvailable(): boolean {
  const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
  return !!((window.AudioContext || w.webkitAudioContext) && navigator.mediaDevices?.getUserMedia);
}

export interface VadHandle {
  readonly speaking: boolean;
  readonly level: number;
  stop(): void;
}

export interface VadOptions {
  threshold?: number;
  silenceMs?: number;
  onLevel?: (rms: number) => void;
  onSpeechStart?: () => void;
  onSpeechEnd?: () => void;
}

// 启动 VAD。返回 { speaking, level, stop() }；speaking/level 为 getter（实时值）。
export async function createVad(options: VadOptions = {}): Promise<VadHandle> {
  const opts = { ...DEFAULTS, ...options };
  const w = window as unknown as { webkitAudioContext?: typeof AudioContext };
  const Ctx = window.AudioContext || w.webkitAudioContext;
  const ctx = new Ctx();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    // 麦克风不可用（用户拒绝授权 / 设备占用）时，别忘了关掉已经建好的 AudioContext——
    // 浏览器里它会占住音频设备引用，反复授权失败会累积泄漏（BUG-R13-01）。
    try { ctx.close(); } catch { /* 已关闭 */ }
    throw err;
  }

  const source = ctx.createMediaStreamSource(stream);
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 1024;
  source.connect(analyser);

  const buffer = new Float32Array(analyser.fftSize);
  const state: { speaking: boolean; level: number; lastLoudAt: number; raf: number | null; stopped: boolean } =
    { speaking: false, level: 0, lastLoudAt: 0, raf: null, stopped: false };

  const tick = () => {
    if (state.stopped) return;
    analyser.getFloatTimeDomainData(buffer);
    let sum = 0;
    for (let i = 0; i < buffer.length; i++) sum += buffer[i] * buffer[i];
    const rms = Math.sqrt(sum / buffer.length);
    state.level = rms;
    opts.onLevel?.(rms);

    const now = performance.now();
    if (rms >= opts.threshold) {
      state.lastLoudAt = now;
      if (!state.speaking) {
        state.speaking = true;
        opts.onSpeechStart?.();
      }
    } else if (state.speaking && now - state.lastLoudAt >= opts.silenceMs) {
      state.speaking = false;
      opts.onSpeechEnd?.();
    }
    state.raf = requestAnimationFrame(tick);
  };
  state.raf = requestAnimationFrame(tick);

  return {
    get speaking() { return state.speaking; },
    get level() { return state.level; },
    stop() {
      state.stopped = true;
      if (state.raf) cancelAnimationFrame(state.raf);
      stream.getTracks().forEach((t) => t.stop());
      try { ctx.close(); } catch { /* 已关闭 */ }
    },
  };
}
