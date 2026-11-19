// 语音模块：目标语言发音 + 跟读评分。
// 引擎优先级（如实向用户展示当前引擎）：
//   TTS: StepFun 阶跃星辰 (stepaudio-3-tts) → 浏览器 SpeechSynthesis
//   ASR: StepFun (仅中英) → 浏览器 SpeechRecognition → 录音回放自评（不伪造分数）

const synth = window.speechSynthesis || null;
let voices = [];

export function refreshVoices() {
  if (!synth) return;
  voices = synth.getVoices();
}

if (synth) {
  refreshVoices();
  synth.addEventListener?.('voiceschanged', refreshVoices);
}

export function listVoices() {
  return voices;
}

function pickVoice(lang) {
  if (!voices.length) refreshVoices();
  const prefix = (lang || '').split('-')[0].toLowerCase();
  return (
    voices.find((v) => v.lang?.toLowerCase() === (lang || '').toLowerCase()) ||
    voices.find((v) => v.lang?.toLowerCase().startsWith(prefix)) ||
    null
  );
}

/* ---------------- 发音播放 ---------------- */

const audioCache = new Map(); // key -> {url, engine}

let currentAudio = null;

function playBlobUrl(url) {
  return new Promise((resolve) => {
    stopSpeaking();
    const audio = new Audio(url);
    currentAudio = audio;
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      // 只清理自己的引用：若这期间又开始了新的播放，currentAudio 已指向新音频，
      // 无条件置空会让后续 stopSpeaking() 停不掉正在播放的新音频（切页面后声音继续）。
      if (currentAudio === audio) currentAudio = null;
      resolve(ok);
    };
    audio.onended = () => finish(true);
    audio.onerror = () => finish(false);
    // 兜底：个别环境（自动播放被拦截、事件不触发）里 Promise 可能永不 settle，
    // 8 秒后按失败收尾，避免调用方（播放按钮/跟读流程）一直等待。
    // 同时把音频停掉：否则兜底触发后音频可能还在播，调用方降级到浏览器语音时两道声音重叠。
    // unref：Node 测试环境下不拖住事件循环（浏览器中为 no-op）
    const fallbackTimer = setTimeout(() => {
      try { audio.pause(); } catch { /* noop */ }
      finish(false);
    }, 8000);
    fallbackTimer.unref?.();
    try {
      const played = audio.play?.();
      if (played && typeof played.catch === 'function') played.catch(() => finish(false));
      else if (!played) finish(false); // 环境不支持播放（如测试桩）
    } catch {
      finish(false);
    }
  });
}

async function speakViaStepFun(text, { lang, speed, voiceURI, voice }) {
  const res = await fetch('/api/tts', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ text, lang, speed, voice }),
  });
  if (!res.ok) return { ok: false, reason: res.status === 501 ? 'unsupported' : 'error' };
  const blob = await res.blob();
  if (!blob.size) return { ok: false, reason: 'empty' };
  const url = URL.createObjectURL(blob);
  const cacheKey = `${lang}|${speed}|${voice || ''}|${text}`;
  audioCache.set(cacheKey, url);
  const ok = await playBlobUrl(url);
  // 60 秒后回收 blob URL，并同步清理缓存条目，避免 Map 无限增长（BUG-02）
  // unref：Node 测试环境下该定时器不拖住事件循环（浏览器中为 no-op）
  const timer = setTimeout(() => {
    URL.revokeObjectURL(url);
    if (audioCache.get(cacheKey) === url) audioCache.delete(cacheKey);
  }, 60_000);
  timer.unref?.();
  return { ok, engine: 'stepfun' };
}

async function speakViaBrowser(text, { lang, speed, voiceURI }) {
  if (!synth) return { ok: false, reason: 'no-synth' };
  return new Promise((resolve) => {
    try {
      synth.cancel();
      const u = new SpeechSynthesisUtterance(text);
      const v = voiceURI ? voices.find((x) => x.voiceURI === voiceURI) : pickVoice(lang);
      if (v) u.voice = v;
      u.lang = v?.lang || lang;
      u.rate = Math.min(2, Math.max(0.5, speed || 1));
      u.onend = () => resolve({ ok: true, engine: 'browser' });
      u.onerror = () => resolve({ ok: false, reason: 'synth-error' });
      synth.speak(u);
    } catch {
      resolve({ ok: false, reason: 'synth-throw' });
    }
  });
}

// 朗读文本。返回 { ok, engine }，engine ∈ 'stepfun' | 'browser'。
// voice：StepFun 音色 ID（含音色复刻得到的 ID），按语种在设置里配置。
export async function speak(text, { lang = 'ja-JP', speed = 1, voiceURI = null, voice = null } = {}) {
  const cached = audioCache.get(`${lang}|${speed}|${voice || ''}|${text}`);
  if (cached) {
    const ok = await playBlobUrl(cached);
    if (ok) return { ok, engine: 'stepfun' };
  }
  let sf = { ok: false, reason: 'stepfun-unavailable' };
  try {
    sf = await speakViaStepFun(text, { lang, speed, voiceURI, voice });
  } catch {
    sf = { ok: false, reason: 'stepfun-error' }; // 网络异常等原因，降级到浏览器语音
  }
  if (sf.ok) return sf;
  const browser = await speakViaBrowser(text, { lang, speed, voiceURI });
  if (browser.ok) return browser;
  // 两条链路都不可用：如实返回原因，调用方应提示用户（不伪造“已播放”）
  return { ok: false, engine: null, reason: browser.reason || sf.reason || 'no-engine' };
}

// 取某个语种配置的 StepFun 音色 ID（设置页按日语/德语分别配置；
// 支持填入 StepFun 音色复刻得到的音色 ID）。未配置时返回 null（用服务端默认音色）。
export function ttsVoiceFor(lang, settings) {
  const prefix = String(lang || '').split('-')[0].toLowerCase();
  const configured = settings?.ttsVoices?.[prefix];
  return configured && String(configured).trim() ? String(configured).trim() : null;
}

export function stopSpeaking() {
  try { synth?.cancel(); } catch { /* noop */ }
  if (currentAudio) {
    try { currentAudio.pause(); } catch { /* noop */ }
    currentAudio = null;
  }
}

/* ---------------- 跟读录音 ---------------- */

export function mediaRecorderAvailable() {
  return typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia;
}

// 录音，返回 { stop }；stop() 结束并 resolve 出 { blob, url, mime }。
// 三个调用方（课程跟读页 / 情景对话 / 视频影子跟读）都写
// `const { blob, url } = await recording.stop()`，因此 stop() 必须 resolve 出结果对象——
// 早先实现让 stop() 返回 undefined，解构直接 TypeError，整条降级链路不可用（BUG-R3-01）。
export function record() {
  return new Promise((resolve, reject) => {
    if (!mediaRecorderAvailable()) {
      reject(new Error('media-unsupported'));
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio: true }).then((stream) => {
      const mime = MediaRecorder.isTypeSupported('audio/webm') ? 'audio/webm' : '';
      const rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
      const chunks = [];
      let pending = null;   // stop() 正在等待 onstop 产出结果
      let result = null;    // onstop 已产出的结果（重复 stop() 直接复用）

      const buildResult = () => {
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

export function blobToBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = reject;
    r.readAsDataURL(blob);
  });
}

/* ---------------- 浏览器语音识别 ---------------- */

const Rec = window.SpeechRecognition || window.webkitSpeechRecognition || null;

export function recognitionAvailable() {
  return !!Rec;
}

export function listen({ lang = 'ja-JP' } = {}) {
  return new Promise((resolve, reject) => {
    if (!Rec) { reject(new Error('unsupported')); return; }
    let rec;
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
    const done = (fn, arg) => { if (!settled) { settled = true; try { rec.stop(); } catch { /* noop */ } fn(arg); } };
    rec.onresult = (e) => {
      const alt = e.results?.[0]?.[0];
      done(resolve, { transcript: alt?.transcript || '', confidence: alt?.confidence ?? null });
    };
    rec.onerror = (e) => done(reject, new Error(e.error || 'recognition-error'));
    rec.onend = () => done(reject, new Error('no-speech'));
    try { rec.start(); } catch { reject(new Error('start-failed')); }
  });
}

/* ---------------- 发音评分 ---------------- */

function normalize(s) {
  return (s || '')
    .toLowerCase()
    .replace(/[.,!?;:¿¡'"""''`、。！？「」]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function levenshtein(a, b) {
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

export function scorePronunciation(expected, transcript) {
  const a = normalize(expected);
  const b = normalize(transcript);
  if (!a || !b) return 0;
  const dist = levenshtein(a, b);
  const ratio = 1 - dist / Math.max(a.length, b.length);
  return Math.round(Math.min(1, Math.max(0, ratio)) * 100);
}

export function verdictOf(score) {
  if (score >= 80) return { cls: 'good', label: '很棒！发音很接近' };
  if (score >= 55) return { cls: 'mid', label: '不错，再练一次会更棒' };
  return { cls: 'low', label: '再试一次，注意听示范' };
}

/* ---------------- 跟读纠音（TruAccent 轻量版） ---------------- */

// 与评分一致的归一化：小写、去标点去空白（比较粒度是「音」而不是排版）。
function normChars(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[.,!?;:'"“”‘’、。！？「」『』（）()［\]\[\]\s]/g, '');
}

// 字符级对齐（编辑距离回溯）：把示范文本与识别结果对齐成片段序列。
// 片段类型：ok（读对）/ miss（漏读）/ sub（错读，expected→actual）/ extra（多读）。
export function diffText(expected, actual) {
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

  const raw = [];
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
  const merged = [];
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
export function diffSummary(segments) {
  const count = (type) => segments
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

// 把差异片段渲染成带样式的节点（示范文本为基线，错读处显示识别到的音）。
export function diffNode(segments) {
  const wrap = document.createElement('div');
  wrap.className = 'diff-line';
  for (const seg of segments) {
    const span = document.createElement('span');
    span.className = `diff ${seg.type}`;
    if (seg.type === 'extra') {
      span.textContent = seg.actual;
      span.title = '多读';
    } else if (seg.type === 'sub') {
      span.textContent = seg.expected;
      span.title = `读成了「${seg.actual}」`;
    } else {
      span.textContent = seg.expected;
    }
    wrap.append(span);
  }
  return wrap;
}

// 听写/完形填空判分：忽略大小写、标点与空白；alt 为可接受的等价写法
// （如日语汉字答案对应的假名读音）。
export function sameText(typed, target, alt = null) {
  const norm = (s) => String(s || '').toLowerCase()
    .replace(/[.,!?;:'"“”‘’、。！？「」『』（）()［\]\[\]\s]/g, '')
    .trim();
  const a = norm(typed);
  if (!a) return false;
  if (a === norm(target)) return true;
  if (alt && a === norm(alt)) return true;
  return false;
}

// 查询服务端 StepFun 能力（用于设置页展示当前引擎）。
export async function fetchSpeechStatus() {
  try {
    const res = await fetch('/api/speech/status');
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}
