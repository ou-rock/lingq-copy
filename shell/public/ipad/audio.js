// iPadOS Safari / WebKit 专属音频与逐词连读引擎
// 核心机制：复用单一 HTMLAudioElement 并在首次触控手势内同步解锁，
// 避免 await fetch('/reader/api/tts') 异步返回后被 WebKit 拦截报 NotAllowedError。

import { synthesizeSpeech } from './api.js';

const SILENT_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

const LANG_SPEECH_CODES = {
  japanese: 'ja-JP',
  cantonese: 'zh-HK',
  german: 'de-DE',
  italian: 'it-IT',
  korean: 'ko-KR',
};

/** @type {HTMLAudioElement | null} */
let sharedAudio = null;
let unlocked = false;
let activeSessionId = 0;
/** @type {ReturnType<typeof setTimeout> | null} */
let activeTimer = null;

// 客户端会话内缓存：同一词/句第二次点击 0ms 瞬时发声
const ttsMemoryCache = new Map();

function getAudio() {
  if (!sharedAudio) {
    sharedAudio = new Audio();
    sharedAudio.preload = 'auto';
    sharedAudio.setAttribute('playsinline', '');
    sharedAudio.setAttribute('webkit-playsinline', '');
  }
  return sharedAudio;
}

/**
 * 在用户 pointerdown / click 同步栈中调用，永久解锁单例 Audio 元素。
 */
export function unlockAudioGesture() {
  const audio = getAudio();
  if (unlocked) return;
  try {
    audio.muted = true;
    audio.src = SILENT_WAV;
    const p = audio.play();
    if (p && typeof p.then === 'function') {
      p.then(() => {
        audio.pause();
        audio.muted = false;
        unlocked = true;
      }).catch(() => {
        audio.muted = false;
      });
    } else {
      audio.muted = false;
      unlocked = true;
    }
  } catch {
    audio.muted = false;
  }
}

function resolveAudioUrl(audioUrl) {
  if (!audioUrl) return '';
  if (audioUrl.startsWith('/api/tts/')) {
    return `/reader${audioUrl}`;
  }
  return audioUrl;
}

async function fetchTtsCached(text, language, rate) {
  const clean = String(text || '').trim();
  const roundedRate = Math.round(rate * 100) / 100;
  const key = `${language}|${roundedRate}|${clean}`;
  if (ttsMemoryCache.has(key)) {
    return ttsMemoryCache.get(key);
  }
  const promise = synthesizeSpeech(clean, language, roundedRate).catch((err) => {
    ttsMemoryCache.delete(key);
    throw err;
  });
  ttsMemoryCache.set(key, promise);
  return promise;
}

/**
 * 将后端批量预加载返回的 TTS 元数据直接注入客户端内存缓存，点词/连读 0ms 命中。
 */
export function primeTtsCache(language, rate, ttsMap) {
  if (!ttsMap || typeof ttsMap !== 'object') return;
  const roundedRate = Math.round(rate * 100) / 100;
  for (const [text, result] of Object.entries(ttsMap)) {
    const clean = String(text || '').trim();
    if (!clean || !result?.audioUrl) continue;
    const key = `${language}|${roundedRate}|${clean}`;
    ttsMemoryCache.set(key, Promise.resolve(result));
  }
}

function fallbackBrowserSpeak(text, language, rate) {
  if (typeof window === 'undefined' || !window.speechSynthesis) return;
  try {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = LANG_SPEECH_CODES[language] || 'ja-JP';
    u.rate = rate;
    window.speechSynthesis.speak(u);
  } catch {
    // 忽略降级异常
  }
}

export function stopAudio() {
  activeSessionId += 1;
  if (activeTimer) {
    clearTimeout(activeTimer);
    activeTimer = null;
  }
  if (sharedAudio) {
    try {
      sharedAudio.onended = null;
      sharedAudio.onerror = null;
      sharedAudio.pause();
    } catch {
      // ignore
    }
  }
  if (typeof window !== 'undefined' && window.speechSynthesis) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
}

/**
 * 朗读单词或单句（优先走本地电脑后端合成，失败降级系统语音）。
 */
export async function speakText(text, language, rate = 0.92) {
  const clean = String(text || '').trim();
  if (!clean) return;
  unlockAudioGesture();
  stopAudio();
  const sessionId = activeSessionId;
  const audio = getAudio();

  try {
    const res = await fetchTtsCached(clean, language, rate);
    if (sessionId !== activeSessionId) return;
    audio.muted = false;
    audio.src = resolveAudioUrl(res.audioUrl);
    await audio.play();
    unlocked = true;
  } catch {
    if (sessionId !== activeSessionId) return;
    fallbackBrowserSpeak(clean, language, rate);
  }
}

/**
 * 将后端合成器返回的词级时间轴对齐到阅读器分词 token。
 * @param {string[]} tokenTexts
 * @param {{ text: string, startMs: number, durationMs: number }[]} timings
 */
export function alignTimingsToTokens(tokenTexts, timings) {
  const starts = new Array(tokenTexts.length).fill(null);
  if (!Array.isArray(timings) || timings.length === 0) return starts;

  const charTimes = [];
  const charOf = [];
  for (const t of timings) {
    const chars = [...(t.text || '')];
    for (let i = 0; i < chars.length; i += 1) {
      charTimes.push(t.startMs + Math.round(((t.durationMs || 0) * i) / Math.max(1, chars.length)));
      charOf.push(chars[i]);
    }
  }

  let cursor = 0;
  for (let ti = 0; ti < tokenTexts.length; ti += 1) {
    const tokenChars = [...tokenTexts[ti]].filter((c) => c.trim() !== '');
    if (tokenChars.length === 0) continue;

    let found = -1;
    for (let k = cursor; k < Math.min(cursor + 14, charTimes.length); k += 1) {
      if (charOf[k] === tokenChars[0]) {
        found = k;
        break;
      }
    }
    if (found === -1) continue;
    starts[ti] = charTimes[found];
    cursor = found + tokenChars.length;
  }
  return starts;
}

/**
 * 连续朗读当前页句子队列，边播当前句边在电脑后端预合成下一句，实现零卡顿连读与逐词高亮。
 * @param {{ sentenceIndex: number, tokens: { text: string, position: number }[], text: string }[]} sentences
 * @param {string} language
 * @param {number} rate
 * @param {{
 *   onSentenceStart?: (sentenceIndex: number) => void,
 *   onTokenHighlight?: (position: number | null) => void,
 *   onStateChange?: (playing: boolean) => void,
 *   onError?: (msg: string) => void
 * }} hooks
 */
export function startContinuousReadAlong(sentences, language, rate, hooks = {}) {
  unlockAudioGesture();
  stopAudio();
  if (!sentences || sentences.length === 0) {
    hooks.onStateChange?.(false);
    return () => stopAudio();
  }

  const sessionId = activeSessionId;
  const audio = getAudio();
  hooks.onStateChange?.(true);

  const playSentenceAt = async (idx) => {
    if (sessionId !== activeSessionId) return;
    if (idx >= sentences.length) {
      hooks.onTokenHighlight?.(null);
      hooks.onStateChange?.(false);
      return;
    }

    const current = sentences[idx];
    if (!current.text.trim()) {
      await playSentenceAt(idx + 1);
      return;
    }

    // 后台提前预热下一句，切换句子零等待
    if (idx + 1 < sentences.length && sentences[idx + 1].text.trim()) {
      fetchTtsCached(sentences[idx + 1].text, language, rate).catch(() => {});
    }

    hooks.onSentenceStart?.(current.sentenceIndex);

    try {
      const result = await fetchTtsCached(current.text, language, rate);
      if (sessionId !== activeSessionId) return;

      const tokenTexts = current.tokens.map((t) => t.text);
      const rawStarts = alignTimingsToTokens(tokenTexts, result.timings || []);
      let lastMs = 0;
      let resolvedStarts = rawStarts.map((ms) => {
        if (ms === null) return lastMs;
        lastMs = ms;
        return ms;
      });
      const hasRealTimings = Array.isArray(result.timings) && result.timings.length > 0;

      audio.muted = false;
      audio.src = resolveAudioUrl(result.audioUrl);

      if (!hasRealTimings) {
        audio.onloadedmetadata = () => {
          if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;
          const weights = tokenTexts.map((t) => Math.max(0.2, [...t.trim()].length));
          const total = weights.reduce((a, b) => a + b, 0) || 1;
          const totalMs = audio.duration * 1000;
          let acc = 0;
          resolvedStarts = weights.map((w) => {
            const ms = Math.round((acc / total) * totalMs);
            acc += w;
            return ms;
          });
        };
      } else {
        audio.onloadedmetadata = null;
      }

      let cursor = 0;
      let lastPos = null;
      const tick = () => {
        if (sessionId !== activeSessionId) return;
        const nowMs = audio.currentTime * 1000;
        if (nowMs < resolvedStarts[cursor]) cursor = 0;
        while (cursor + 1 < resolvedStarts.length && resolvedStarts[cursor + 1] <= nowMs) {
          cursor += 1;
        }
        const token = resolvedStarts[0] <= nowMs ? current.tokens[cursor] : null;
        const pos = token ? token.position : null;
        if (pos !== lastPos) {
          lastPos = pos;
          hooks.onTokenHighlight?.(pos);
        }
        activeTimer = setTimeout(tick, 35);
      };

      await new Promise((resolve, reject) => {
        audio.onended = () => {
          if (activeTimer) clearTimeout(activeTimer);
          activeTimer = null;
          resolve();
        };
        audio.onerror = () => {
          if (activeTimer) clearTimeout(activeTimer);
          activeTimer = null;
          reject(new Error('音频播放失败'));
        };
        if (current.tokens[0]) {
          hooks.onTokenHighlight?.(current.tokens[0].position);
        }
        audio.play().then(() => {
          unlocked = true;
          activeTimer = setTimeout(tick, 35);
        }).catch(reject);
      });

      if (sessionId !== activeSessionId) return;
      await playSentenceAt(idx + 1);
    } catch (err) {
      if (sessionId !== activeSessionId) return;
      hooks.onTokenHighlight?.(null);
      hooks.onStateChange?.(false);
      hooks.onError?.(err?.message || '语音播放受阻，请轻触屏幕重试');
    }
  };

  void playSentenceAt(0);

  return () => {
    stopAudio();
    hooks.onTokenHighlight?.(null);
    hooks.onStateChange?.(false);
  };
}
