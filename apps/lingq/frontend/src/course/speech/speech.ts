// 语音模块：从 apps/immerso/public/js/speech.js 移植。
// 目标语言发音 + 跟读评分。
// 引擎优先级（如实向用户展示当前引擎）：
//   TTS: StepFun 阶跃星辰 (stepaudio-3-tts) → 浏览器 SpeechSynthesis
//   ASR: StepFun (仅中英) → 浏览器 SpeechRecognition → 录音回放自评（不伪造分数）
//
// 浏览器全局（speechSynthesis / SpeechRecognition / MediaRecorder / Audio）在
// 模块加载期捕获，与旧版一致：测试可在动态 import 前桩掉 window.SpeechRecognition。

const synth = window.speechSynthesis || null;
let voices: SpeechSynthesisVoice[] = [];

export function refreshVoices(): void {
  if (!synth) return;
  voices = synth.getVoices();
}

if (synth) {
  refreshVoices();
  synth.addEventListener?.('voiceschanged', refreshVoices);
}

export function listVoices(): SpeechSynthesisVoice[] {
  return voices;
}

function pickVoice(lang: string): SpeechSynthesisVoice | null {
  if (!voices.length) refreshVoices();
  const prefix = (lang || '').split('-')[0].toLowerCase();
  return (
    voices.find((v) => v.lang?.toLowerCase() === (lang || '').toLowerCase()) ||
    voices.find((v) => v.lang?.toLowerCase().startsWith(prefix)) ||
    null
  );
}

/* ---------------- 发音播放 ---------------- */

// 音频缓存键：语种|语速|音色|语调|文本。
// tone 必须入键：否则切换语调会命中旧音频缓存、重播上一个语调（F-03，与 voice 同理）。
export function ttsCacheKey({ lang, speed, voice, tone, text }: {
  lang: string; speed: number; voice: string | null; tone: string; text: string;
}): string {
  return `${lang}|${speed}|${voice || ''}|${tone || 'neutral'}|${text}`;
}

const audioCache = new Map<string, string>(); // key -> url

let currentAudio: HTMLAudioElement | null = null;
let cancelPendingAudioPlay: (() => void) | null = null;
// 持有当前朗读中的 SpeechSynthesisUtterance 引用，防止 Chromium/Electron GC 回收导致 onend/onerror 永久丢失
let currentUtterance: SpeechSynthesisUtterance | null = null;
let cancelPendingBrowserSpeak: (() => void) | null = null;
// 单调递增的朗读代际号：新一次 speak() 或 stopSpeaking() 会使旧请求失效，
// 防止被新播音打断/切屏取消的旧 StepFun 播放误判为失败并降级到浏览器语音。
let speakGen = 0;

// Node 测试环境与浏览器双态：setTimeout 的返回值一边是 number、一边是 Timeout。
function unrefSafe(timer: unknown): void {
  (timer as { unref?: () => void }).unref?.();
}

function sleepUnref(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    unrefSafe(t);
  });
}

export function fetchWithTimeout(input: string, init: RequestInit = {}, timeoutMs = 15_000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  unrefSafe(timer);
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function stopActivePlayback(): void {
  // 先结算等待中的音频与浏览器语音 Promise，避免 pause()/synth.cancel() 不派发事件时调用方永久等待
  cancelPendingAudioPlay?.();
  cancelPendingBrowserSpeak?.();
  try { synth?.cancel(); } catch { /* noop */ }
  if (currentAudio) {
    try { currentAudio.pause(); } catch { /* noop */ }
    currentAudio = null;
  }
}

function playBlobUrl(url: string, gen: number): Promise<{ ok: boolean; cancelled: boolean }> {
  if (gen !== speakGen) return Promise.resolve({ ok: false, cancelled: true });
  return new Promise((resolve) => {
    stopActivePlayback();
    if (gen !== speakGen) {
      resolve({ ok: false, cancelled: true });
      return;
    }
    const audio = new Audio(url);
    currentAudio = audio;
    let settled = false;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
    const finish = (result: { ok: boolean; cancelled: boolean }) => {
      if (settled) return;
      settled = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      // 只清理自己的引用：若这期间又开始了新的播放，currentAudio 已指向新音频，
      // 无条件置空会让后续 stopSpeaking() 停不掉正在播放的新音频（切页面后声音继续）。
      if (currentAudio === audio) currentAudio = null;
      if (cancelPendingAudioPlay === onCancel) cancelPendingAudioPlay = null;
      resolve(result);
    };
    const onCancel = () => {
      try { audio.pause(); } catch { /* noop */ }
      finish({ ok: false, cancelled: true });
    };
    cancelPendingAudioPlay = onCancel;

    const armFallback = (ms: number) => {
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
      fallbackTimer = setTimeout(() => {
        try { audio.pause(); } catch { /* noop */ }
        finish({ ok: false, cancelled: gen !== speakGen });
      }, ms);
      unrefSafe(fallbackTimer);
    };

    audio.onended = () => finish({ ok: true, cancelled: false });
    audio.onerror = () => finish({ ok: false, cancelled: gen !== speakGen });
    // 长句（尤其 0.75× 慢速）可能超过 8 秒：拿到真实时长后顺延兜底超时，避免中途掐断并降级到浏览器语音
    audio.onloadedmetadata = () => {
      if (settled) return;
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        armFallback(Math.max(8000, Math.ceil(audio.duration * 1000) + 3000));
      }
    };
    // 兜底：个别环境（自动播放被拦截、事件不触发）里 Promise 可能永不 settle，
    // 8 秒后按失败收尾，避免调用方（播放按钮/跟读流程）一直等待。
    // 同时把音频停掉：否则兜底触发后音频可能还在播，调用方降级到浏览器语音时两道声音重叠。
    // unref：Node 测试环境下不拖住事件循环（浏览器中为 no-op）
    armFallback(8000);
    try {
      const played = audio.play?.();
      if (played && typeof played.catch === 'function') {
        played.catch(() => finish({ ok: false, cancelled: gen !== speakGen }));
      } else if (!played) {
        finish({ ok: false, cancelled: false }); // 环境不支持播放（如测试桩）
      }
    } catch {
      finish({ ok: false, cancelled: gen !== speakGen });
    }
  });
}

async function speakViaStepFun(text: string, { lang, speed, voice, tone }: {
  lang: string; speed: number; voice: string | null; tone: string;
}, gen: number): Promise<{ ok: boolean; cancelled?: boolean; engine?: 'stepfun'; reason?: string }> {
  let res: Response | null = null;
  let lastErr: unknown;
  // 重试机制：仅对网络抛错或 502/503/504 瞬时上游抖动重试 1 次；501（不支持）与 4xx 直接返回
  for (let attempt = 0; attempt < 2; attempt++) {
    if (gen !== speakGen) return { ok: false, cancelled: true, reason: 'cancelled' };
    try {
      res = await fetchWithTimeout('/api/tts', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, lang, speed, voice, tone }),
      }, 15_000);
      if (gen !== speakGen) return { ok: false, cancelled: true, reason: 'cancelled' };
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        if (attempt === 0) {
          await sleepUnref(150);
          continue;
        }
      }
      break;
    } catch (err) {
      if (gen !== speakGen) return { ok: false, cancelled: true, reason: 'cancelled' };
      lastErr = err;
      if (attempt === 0) {
        await sleepUnref(150);
        continue;
      }
      throw lastErr;
    }
  }
  if (gen !== speakGen) return { ok: false, cancelled: true, reason: 'cancelled' };
  if (!res || !res.ok) return { ok: false, reason: res?.status === 501 ? 'unsupported' : 'error' };
  const blob = await res.blob();
  if (gen !== speakGen) return { ok: false, cancelled: true, reason: 'cancelled' };
  if (!blob.size) return { ok: false, reason: 'empty' };
  const url = URL.createObjectURL(blob);
  const cacheKey = ttsCacheKey({ lang, speed, voice, tone, text });
  audioCache.set(cacheKey, url);
  // 60 秒后回收 blob URL，并同步清理缓存条目，避免 Map 无限增长（BUG-02）
  // unref：Node 测试环境下该定时器不拖住事件循环（浏览器中为 no-op）
  const timer = setTimeout(() => {
    URL.revokeObjectURL(url);
    if (audioCache.get(cacheKey) === url) audioCache.delete(cacheKey);
  }, 60_000);
  unrefSafe(timer);
  const played = await playBlobUrl(url, gen);
  return {
    ok: played.ok,
    cancelled: played.cancelled,
    engine: 'stepfun',
    reason: played.cancelled ? 'cancelled' : undefined,
  };
}

function speakBrowserOnce(text: string, {
  lang, speed, voiceURI, timeoutMs,
}: {
  lang: string; speed: number; voiceURI: string | null; timeoutMs: number;
}): Promise<{ ok: boolean; cancelled: boolean; reason?: string }> {
  if (!synth) return Promise.resolve({ ok: false, cancelled: false, reason: 'no-synth' });
  // 先结束上一段未完成的浏览器朗读等待，避免旧 Promise 悬挂
  cancelPendingBrowserSpeak?.();

  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: { ok: boolean; cancelled: boolean; reason?: string }) => {
      if (settled) return;
      settled = true;
      clearTimeout(fallbackTimer);
      if (currentUtterance === u) currentUtterance = null;
      if (cancelPendingBrowserSpeak === onCancel) cancelPendingBrowserSpeak = null;
      resolve(result);
    };

    const onCancel = () => {
      finish({ ok: false, cancelled: true, reason: 'synth-error' });
    };

    // 退出兜底：缺系统语音包、部分 WebKit/Linux 环境或 GC 异常时 onend/onerror 可能永不触发，
    // 超时后主动 cancel 并收尾，绝不阻塞情景对话台词展示与跟读流程。
    const fallbackTimer = setTimeout(() => {
      try { synth.cancel(); } catch { /* noop */ }
      finish({ ok: false, cancelled: false, reason: 'synth-error' });
    }, timeoutMs);
    unrefSafe(fallbackTimer);

    let u: SpeechSynthesisUtterance | null = null;
    try {
      synth.cancel();
      u = new SpeechSynthesisUtterance(text);
      currentUtterance = u;
      cancelPendingBrowserSpeak = onCancel;
      const v = voiceURI ? voices.find((x) => x.voiceURI === voiceURI) : pickVoice(lang);
      if (v) u.voice = v;
      u.lang = v?.lang || lang;
      u.rate = Math.min(2, Math.max(0.5, speed || 1));
      u.onend = () => finish({ ok: true, cancelled: false });
      u.onerror = (ev?: { error?: string }) => {
        const errCode = String(ev?.error || '');
        const wasCanceled = errCode === 'canceled' || errCode === 'cancelled';
        finish({ ok: false, cancelled: wasCanceled, reason: 'synth-error' });
      };
      synth.speak(u);
    } catch {
      finish({ ok: false, cancelled: false, reason: 'synth-throw' });
    }
  });
}

async function speakViaBrowser(text: string, {
  lang, speed, voiceURI, timeoutMs = 8000, maxRetries = 1,
}: {
  lang: string; speed: number; voiceURI: string | null; timeoutMs?: number; maxRetries?: number;
}): Promise<SpeakResult> {
  if (!synth) return { ok: false, engine: null, reason: 'no-synth' };
  let lastReason = 'synth-error';
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const r = await speakBrowserOnce(text, { lang, speed, voiceURI, timeoutMs });
    if (r.ok) return { ok: true, engine: 'browser' };
    lastReason = r.reason || 'synth-error';
    // 主动调用 stopSpeaking() 取消时立即退出，不再重试
    if (r.cancelled || r.reason === 'no-synth') break;
    if (attempt < maxRetries) {
      await sleepUnref(50);
    }
  }
  return { ok: false, engine: null, reason: lastReason };
}

export interface SpeakResult {
  ok: boolean;
  engine: 'stepfun' | 'browser' | null;
  reason?: string;
}

// 朗读文本。返回 { ok, engine }，engine ∈ 'stepfun' | 'browser'。
// voice：StepFun 音色 ID（含音色复刻得到的 ID），按语种在设置里配置。
// tone：语调变体（F-03，neutral/polite）；浏览器语音合成无此参数，降级时按自然语调播放。
export function speak(text: string, {
  lang = 'ja-JP',
  speed = 1,
  voiceURI = null,
  voice = null,
  tone = 'neutral',
  browserTimeoutMs = 8000,
  browserRetries = 1,
}: {
  lang?: string;
  speed?: number;
  voiceURI?: string | null;
  voice?: string | null;
  tone?: string;
  browserTimeoutMs?: number;
  browserRetries?: number;
} = {}): Promise<SpeakResult> {
  return (async () => {
    stopSpeaking();
    const gen = speakGen;
    const cached = audioCache.get(ttsCacheKey({ lang, speed, voice, tone, text }));
    if (cached) {
      const played = await playBlobUrl(cached, gen);
      if (played.ok) return { ok: true, engine: 'stepfun' };
      if (played.cancelled || gen !== speakGen) {
        return { ok: false, engine: null, reason: 'cancelled' };
      }
    }
    let sf: { ok: boolean; cancelled?: boolean; reason?: string } = { ok: false, reason: 'stepfun-unavailable' };
    try {
      sf = await speakViaStepFun(text, { lang, speed, voice, tone }, gen);
    } catch {
      if (gen !== speakGen) return { ok: false, engine: null, reason: 'cancelled' };
      sf = { ok: false, reason: 'stepfun-error' }; // 网络异常等原因，降级到浏览器语音
    }
    if (sf.ok) return { ok: true, engine: 'stepfun' };
    if (sf.cancelled || gen !== speakGen) {
      return { ok: false, engine: null, reason: 'cancelled' };
    }
    const browser = await speakViaBrowser(text, {
      lang, speed, voiceURI, timeoutMs: browserTimeoutMs, maxRetries: browserRetries,
    });
    if (browser.ok) return browser;
    if (gen !== speakGen) return { ok: false, engine: null, reason: 'cancelled' };
    // 两条链路都不可用：如实返回原因，调用方应提示用户（不伪造“已播放”）
    return { ok: false, engine: null, reason: browser.reason || sf.reason || 'no-engine' };
  })();
}

// 取某个语种配置的 StepFun 音色 ID（设置页按日语/德语分别配置；
// 支持填入 StepFun 音色复刻得到的音色 ID）。未配置时返回 null（用服务端默认音色）。
export function ttsVoiceFor(lang: string, settings?: { ttsVoices?: Record<string, string> }): string | null {
  const prefix = String(lang || '').split('-')[0].toLowerCase();
  const configured = settings?.ttsVoices?.[prefix];
  return configured && String(configured).trim() ? String(configured).trim() : null;
}

export function stopSpeaking(): void {
  speakGen += 1;
  stopActivePlayback();
}

/* ---------------- 跟读录音 ---------------- */

export function mediaRecorderAvailable(): boolean {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

export interface RecordingResult {
  blob: Blob;
  url: string;
  mime: string;
}

export interface RecordingHandle {
  stop: () => Promise<RecordingResult>;
}

// 录音，返回 { stop }；stop() 结束并 resolve 出 { blob, url, mime }。
// 三个调用方（课程跟读页 / 情景对话 / 视频影子跟读）都写
// `const { blob, url } = await recording.stop()`，因此 stop() 必须 resolve 出结果对象——
// 早先实现让 stop() 返回 undefined，解构直接 TypeError，整条降级链路不可用（BUG-R3-01）。
export function record(): Promise<RecordingHandle> {
  return new Promise((resolve, reject) => {
    if (!mediaRecorderAvailable()) {
      reject(new Error('media-unsupported'));
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks: Blob[] = [];
      let pending: { resolve: (r: RecordingResult) => void; reject: (e: unknown) => void } | null = null;
      let result: RecordingResult | null = null;

      const buildResult = (): RecordingResult => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunks, { type: mime || 'audio/webm' });
        return { blob, url: URL.createObjectURL(blob), mime: blob.type };
      };

      rec.ondataavailable = (e) => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        result = result || buildResult();
        if (pending) { pending.resolve(result); pending = null; }
      };
      rec.onerror = (e) => {
        const err = e?.error || new Error('rec-error');
        stream.getTracks().forEach((t) => t.stop());
        if (pending) { pending.reject(err); pending = null; }
        reject(err);
      };
      rec.start();
      resolve({
        stop: () => new Promise((res, rej) => {
          if (result) { res(result); return; }        // 已经停过：直接复用同一份结果
          pending = { resolve: res, reject: rej };
          try {
            if (rec.state === 'inactive') {          // 已停但 onstop 未触发：就地取材
              result = buildResult();
              pending.resolve(result);
              pending = null;
            } else {
              rec.stop();
            }
          } catch (err) { rej(err); }
        }),
      });
    }).catch(reject);
  });
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

// 服务端语音识别（带超时与 1 次瞬时重试；501 不支持或 4xx 不重试，交由调用方降级自评）
export async function transcribeAudio(blob: Blob, lang: string, timeoutMs = 15_000): Promise<{ ok: boolean; text: string }> {
  const base64 = await blobToBase64(blob);
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchWithTimeout('/api/asr', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ audio: base64, mime: blob.type, lang }),
      }, timeoutMs);
      if (res.ok) {
        const data = await res.json();
        return { ok: true, text: String(data?.text || '') };
      }
      if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt === 0) {
        await sleepUnref(150);
        continue;
      }
      return { ok: false, text: '' };
    } catch {
      if (attempt === 0) {
        await sleepUnref(150);
        continue;
      }
      return { ok: false, text: '' };
    }
  }
  return { ok: false, text: '' };
}

/* ---------------- 浏览器语音识别 ---------------- */

interface RecognitionResultAlt {
  transcript?: string;
  confidence?: number;
}

interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort?(): void;
  onresult: ((e: { results: RecognitionResultAlt[][] }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
}

type RecognitionCtor = new () => RecognitionLike;

const Rec: RecognitionCtor | null =
  (window as unknown as { SpeechRecognition?: RecognitionCtor }).SpeechRecognition ||
  (window as unknown as { webkitSpeechRecognition?: RecognitionCtor }).webkitSpeechRecognition ||
  null;

let cancelPendingListen: (() => void) | null = null;
// 浏览器内置识别服务不可达（如无代理直连 Google 超时 / Electron 缺 Speech API Key）时自动置位，
// 后续跟读自动降级到 MediaRecorder（StepFun ASR / 录音自评），避免每次点击都卡死。
let browserRecognitionDegraded = false;

export function recognitionAvailable(): boolean {
  return !!Rec && !browserRecognitionDegraded;
}

export function isListening(): boolean {
  return cancelPendingListen !== null;
}

export function stopListening(): void {
  cancelPendingListen?.();
}

export function resetRecognitionState(): void {
  stopListening();
  browserRecognitionDegraded = false;
}

export interface ListenResult {
  transcript: string;
  confidence: number | null;
}

const TRANSIENT_RECOGNITION_ERRORS = new Set(['network', 'audio-capture', 'aborted']);
const SERVICE_BROKEN_ERRORS = new Set(['recognition-timeout', 'network', 'service-not-allowed', 'language-not-supported']);

function listenOnce({
  lang, timeoutMs,
}: {
  lang: string; timeoutMs: number;
}): Promise<ListenResult> {
  if (!Rec) return Promise.reject(new Error('unsupported'));
  // 若上一次识别仍挂着，先主动收尾
  cancelPendingListen?.();

  return new Promise((resolve, reject) => {
    let rec: RecognitionLike;
    try {
      rec = new Rec();
    } catch {
      reject(new Error('unsupported'));
      return;
    }
    rec.lang = lang;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    let settled = false;

    const cleanup = () => {
      clearTimeout(timer);
      if (cancelPendingListen === onCancel) cancelPendingListen = null;
    };

    const done = <T,>(fn: (arg: T) => void, arg: T) => {
      if (settled) return;
      settled = true;
      cleanup();
      try { rec.stop(); } catch { /* noop */ }
      fn(arg);
    };

    const onCancel = () => {
      if (settled) return;
      settled = true;
      cleanup();
      try { rec.abort ? rec.abort() : rec.stop(); } catch { /* noop */ }
      reject(Object.assign(new Error('recognition-cancelled'), { cancelled: true }));
    };

    // 退出兜底：云端语音识别网络挂起或麦克风流未触发 onend 时，到时强制终止并报错
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      try { rec.abort ? rec.abort() : rec.stop(); } catch { /* noop */ }
      reject(new Error('recognition-timeout'));
    }, timeoutMs);
    unrefSafe(timer);

    cancelPendingListen = onCancel;
    rec.onresult = (e) => {
      const alt = e.results?.[0]?.[0];
      done(resolve, { transcript: alt?.transcript || '', confidence: alt?.confidence ?? null });
    };
    rec.onerror = (e) => done(reject, new Error(e.error || 'recognition-error'));
    rec.onend = () => done(reject, new Error('no-speech'));
    try {
      rec.start();
    } catch {
      done(reject, new Error('start-failed'));
    }
  });
}

export async function listen({
  lang = 'ja-JP',
  timeoutMs = 10_000,
  maxRetries = 1,
}: {
  lang?: string;
  timeoutMs?: number;
  maxRetries?: number;
} = {}): Promise<ListenResult> {
  if (!Rec || browserRecognitionDegraded) throw new Error('unsupported');
  let lastErr: Error = new Error('recognition-error');
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await listenOnce({ lang, timeoutMs });
    } catch (err) {
      lastErr = err instanceof Error ? err : new Error(String(err));
      const cancelled = (err as { cancelled?: boolean } | null)?.cancelled === true || lastErr.message === 'recognition-cancelled';
      if (cancelled) throw lastErr;
      if (attempt < maxRetries && TRANSIENT_RECOGNITION_ERRORS.has(lastErr.message)) {
        await sleepUnref(120);
        continue;
      }
      break;
    }
  }
  if (SERVICE_BROKEN_ERRORS.has(lastErr.message)) {
    browserRecognitionDegraded = true;
  }
  throw lastErr;
}

/* ---------------- 发音评分 ---------------- */

// 德语转写等价折叠（F-45 德语发音专项）：
// 变音符号与标准转写在发音评分/纠音/听写判分中视为等价——
// 语音识别常把 ä 识别成 ae，德语键盘输入规范也用 ae 代 ä；
// 但 ä 与 a 是不同音，不折叠（Bär ≠ Bar）。
// 日/中文本不含这些字符，全局折叠无副作用。
function foldGerman(s: string): string {
  return String(s || '')
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/Ä/g, 'Ae').replace(/Ö/g, 'Oe').replace(/Ü/g, 'Ue');
}

function normalize(s: string): string {
  return foldGerman(s)
    .toLowerCase()
    .replace(/[.,!?;:¿¡'"""''`、。！？「」]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  const prev = new Array(n + 1);
  const cur = new Array(n + 1);
  for (let j = 0; j <= n; j++) prev[j] = j;
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    for (let j = 0; j <= n; j++) prev[j] = cur[j];
  }
  return prev[n];
}

export function scorePronunciation(expected: string, transcript: string): number {
  const a = normalize(expected);
  const b = normalize(transcript);
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  const ratio = 1 - dist / Math.max(a.length, b.length);
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}

export function verdictOf(score: number): { cls: 'good' | 'mid' | 'low'; label: string } {
  if (score >= 80) return { cls: 'good', label: '很棒！发音很接近' };
  if (score >= 55) return { cls: 'mid', label: '不错，再练一次会更棒' };
  return { cls: 'low', label: '再试一次，注意听示范' };
}

/* ---------------- 跟读纠音（TruAccent 轻量版） ---------------- */

// 与评分一致的归一化：小写、去标点去空白（比较粒度是「音」而不是排版）。
function normChars(s: string): string {
  return foldGerman(s)
    .toLowerCase()
    .replace(/[.,!?;:'"“”‘’、。！？「」『』（）()［\]\[\]\s]/g, '');
}

export type DiffSegmentType = 'ok' | 'miss' | 'sub' | 'extra';

export interface DiffSegment {
  type: DiffSegmentType;
  expected: string;
  actual: string;
}

// 字符级对齐（编辑距离回溯）：把示范文本与识别结果对齐成片段序列。
// 片段类型：ok（读对）/ miss（漏读）/ sub（错读，expected→actual）/ extra（多读）。
export function diffText(expected: string, actual: string): DiffSegment[] {
  const a = normChars(expected);
  const b = normChars(actual);
  if (!a && !b) return [];
  if (!a) return [{ type: 'extra', expected: '', actual: b }];
  if (!b) return [{ type: 'miss', expected: a, actual: '' }];

  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = 0; i <= n; i++) dp[i][0] = i;
  for (let j = 0; j <= m; j++) dp[0][j] = j;
  for (let i = 1; i <= n; i++) {
    for (let j = 1; j <= m; j++) {
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,                                  // 漏读
        dp[i][j - 1] + 1,                                  // 多读
        dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1), // 读对/读错
      );
    }
  }

  const raw: DiffSegment[] = [];
  let i = n;
  let j = m;
  while (i > 0 || j > 0) {
    // 回溯优先级：漏读 > 对齐 > 多读。
    // 代价相同时优先按「漏读」收尾，保证「读对」的字符在片段中连续，
    // 避免 Hallo→Hal 被切成 ok(ha)+miss(l)+ok(l)+miss(o) 这种碎对齐。
    if (i > 0 && dp[i][j] === dp[i - 1][j] + 1) {
      raw.push({ type: 'miss', expected: a[i - 1], actual: '' });
      i -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)) {
      raw.push(a[i - 1] === b[j - 1]
        ? { type: 'ok', expected: a[i - 1], actual: b[j - 1] }
        : { type: 'sub', expected: a[i - 1], actual: b[j - 1] });
      i -= 1;
      j -= 1;
    } else {
      raw.push({ type: 'extra', expected: '', actual: b[j - 1] });
      j -= 1;
    }
  }
  raw.reverse();

  // 合并相邻同类型片段，减少 DOM 节点
  const merged: DiffSegment[] = [];
  for (const seg of raw) {
    const last = merged[merged.length - 1];
    if (last && last.type === seg.type) {
      last.expected += seg.expected;
      last.actual += seg.actual;
    } else {
      merged.push({ ...seg });
    }
  }
  return merged;
}

// 纠音摘要：「漏读 X 音 · 错读 Y 音 · 多读 Z 音」；全对时返回 null。
export function diffSummary(segments: DiffSegment[]): string | null {
  const count = (type: DiffSegmentType) => segments
    .filter((s) => s.type === type)
    .reduce((n, s) => n + (s.expected || s.actual).length, 0);
  const miss = count('miss');
  const sub = count('sub');
  const extra = count('extra');
  if (!miss && !sub && !extra) return null;
  const parts = [];
  if (miss) parts.push(`漏读 ${miss} 音`);
  if (sub) parts.push(`错读 ${sub} 音`);
  if (extra) parts.push(`多读 ${extra} 音`);
  return parts.join(' · ');
}

// 听写/完形填空判分：忽略大小写、标点与空白；alt 为可接受的等价写法
// （如日语汉字答案对应的假名读音）。
export function sameText(typed: string, target: string, alt: string | null = null): boolean {
  const norm = (s: string) => foldGerman(s).toLowerCase()
    .replace(/[.,!?;:'"“”‘’、。！？「」『』（）()［\]\[\]\s]/g, '')
    .trim();
  const a = norm(typed);
  if (!a) return false;
  if (a === norm(target)) return true;
  if (alt && a === norm(alt)) return true;
  return false;
}

// 查询服务端 StepFun 能力（用于设置页展示当前引擎）。
export interface SpeechStatus {
  stepfun?: {
    keyPresent?: boolean;
    models?: Record<string, string>;
    tts?: Record<string, boolean>;
    asr?: Record<string, boolean>;
  };
}

export async function fetchSpeechStatus(): Promise<SpeechStatus | null> {
  try {
    const res = await fetch('/api/speech/status');
    if (!res.ok) return null;
    return (await res.json()) as SpeechStatus;
  } catch {
    return null;
  }
}
