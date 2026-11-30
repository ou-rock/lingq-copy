import { clientDegraded } from './client-log';

/**
 * TTS with server-generated audio and word timings.
 *
 * The browser's SpeechSynthesis API fires `boundary` events inconsistently:
 * Edge emits one per word for CJK text, Chrome emits them sparsely or only at
 * sentence ends. Read-along therefore tracked well in Edge and poorly in
 * Chrome, because it fell back to estimating word durations from character
 * counts.
 *
 * Now the server synthesizes one MP3 plus an authoritative word timeline
 * (see backend/src/services/tts-service.ts). The client plays the file and
 * follows the timeline, so behaviour is identical in every browser. If the
 * request fails we fall back to SpeechSynthesis so audio still works offline.
 */

import { synthesizeSpeech, WordTiming } from '../api/client';

// Language code mapping for the SpeechSynthesis fallback
const LANG_CODES: Record<string, string> = {
  japanese: 'ja-JP',
  cantonese: 'zh-HK',
  german: 'de-DE',
  italian: 'it-IT',
  korean: 'ko-KR',
};

/** The single audio element in play, so a new request can stop the previous. */
let currentAudio: HTMLAudioElement | null = null;

function stopCurrentAudio(): void {
  if (currentAudio) {
    currentAudio.pause();
    currentAudio.src = '';
    currentAudio = null;
  }
}

function resolveAudioUrl(audioUrl: string): string {
  if (
    audioUrl.startsWith('/api/tts/') &&
    typeof window !== 'undefined' &&
    window.location?.pathname?.startsWith('/reader')
  ) {
    return `/reader${audioUrl}`;
  }
  return audioUrl;
}

/**
 * Speak text. Uses server audio, falling back to SpeechSynthesis on failure.
 */
export async function speak(text: string, language: string, rate: number = 0.9): Promise<void> {
  stopSpeaking();
  if (!text.trim()) return;

  try {
    const result = await synthesizeSpeech(text, language, rate);
    const audio = new Audio(resolveAudioUrl(result.audioUrl));
    currentAudio = audio;
    await audio.play();
  } catch (e) {
    clientDegraded('tts', 'speak', 'browser_speech_fallback', e);
    speakWithBrowser(text, language, rate);
  }
}

/** SpeechSynthesis fallback — used only when the server is unreachable. */
function speakWithBrowser(text: string, language: string, rate: number): void {
  if (!window.speechSynthesis) return;
  window.speechSynthesis.cancel();

  const utterance = new SpeechSynthesisUtterance(text);
  const langCode = LANG_CODES[language] || 'ja-JP';
  utterance.lang = langCode;
  utterance.rate = rate;
  utterance.pitch = 1;
  utterance.volume = 1;

  const voices = window.speechSynthesis.getVoices();
  const bestVoice =
    voices.find((v) => v.lang === langCode) ||
    voices.find((v) => v.lang.startsWith(langCode.split('-')[0]));
  if (bestVoice) utterance.voice = bestVoice;

  window.speechSynthesis.speak(utterance);
}

/**
 * Map the synthesizer's word timeline onto our tokens.
 *
 * The two segmentations differ: the synthesizer splits by its own rules while
 * our tokens come from MeCab/jieba. Matching is therefore done by walking both
 * sequences and consuming characters, rather than assuming a 1:1 correspondence.
 *
 * Returns, for each token index, the millisecond offset at which it starts.
 */
export function alignTimingsToTokens(
  tokens: string[],
  timings: WordTiming[]
): (number | null)[] {
  const starts: (number | null)[] = new Array(tokens.length).fill(null);
  if (timings.length === 0) return starts;

  // Flatten the timeline into a per-character time index. A character inside a
  // spoken word inherits that word's start time.
  const charTimes: number[] = [];
  const charOf: string[] = [];
  for (const t of timings) {
    const chars = [...t.text];
    for (let i = 0; i < chars.length; i++) {
      // Spread the word's duration across its characters so long words don't
      // make every token inside them light up at once.
      charTimes.push(t.startMs + Math.round((t.durationMs * i) / chars.length));
      charOf.push(chars[i]);
    }
  }

  let cursor = 0;
  for (let ti = 0; ti < tokens.length; ti++) {
    const tokenChars = [...tokens[ti]].filter((c) => c.trim() !== '');
    if (tokenChars.length === 0) continue; // whitespace token

    // Find where this token's first character appears from the cursor onward.
    // Punctuation is often absent from the timeline, so allow a small skip.
    let found = -1;
    for (let k = cursor; k < Math.min(cursor + 12, charTimes.length); k++) {
      if (charOf[k] === tokenChars[0]) {
        found = k;
        break;
      }
    }

    if (found === -1) {
      // Not in the timeline (typically punctuation): leave it untimed and keep
      // the cursor where it is so the next token can still match.
      continue;
    }

    starts[ti] = charTimes[found];
    cursor = found + tokenChars.length;
  }

  return starts;
}

/**
 * Read-along: plays server audio and highlights each token on schedule.
 *
 * @returns a cancel function.
 */
export function speakReadAlong(
  tokens: string[],
  language: string,
  onHighlight: (index: number) => void,
  onComplete: () => void,
  rate: number = 0.9
): () => void {
  stopSpeaking();

  if (tokens.length === 0) {
    onComplete();
    return () => {};
  }

  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let audio: HTMLAudioElement | null = null;

  const joinSep = ['german', 'italian', 'korean'].includes(language) ? ' ' : '';
  const text = tokens.join(joinSep);

  synthesizeSpeech(text, language, rate)
    .then((result) => {
      if (cancelled) return;

      const starts = alignTimingsToTokens(tokens, result.timings);
      // Tokens that got no timing inherit the previous one's, so highlighting
      // never stalls on punctuation.
      let last = 0;
      let resolved = starts.map((s) => {
        if (s === null) return last;
        last = s;
        return s;
      });
      const hasRealTimings = result.timings.length > 0;

      audio = new Audio(resolveAudioUrl(result.audioUrl));
      currentAudio = audio;

      if (!hasRealTimings) {
        const estimateByDuration = () => {
          if (!audio || !Number.isFinite(audio.duration) || audio.duration <= 0) return;
          const weights = tokens.map((t) => Math.max(0.2, [...t.trim()].length));
          const total = weights.reduce((a, b) => a + b, 0) || 1;
          const totalMs = audio.duration * 1000;
          let acc = 0;
          resolved = weights.map((w) => {
            const ms = Math.round((acc / total) * totalMs);
            acc += w;
            return ms;
          });
        };
        audio.onloadedmetadata = estimateByDuration;
      }

      let lastIndex = -1;
      let cursor = 0;
      const tick = () => {
        if (cancelled || !audio) return;
        const nowMs = audio.currentTime * 1000;

        // Audio time moves monotonically during normal playback, so keep a
        // cursor instead of rescanning the full timeline on every display
        // frame. A 30 ms sample is more precise than word boundaries need and
        // does not scale up to 120/144 callbacks per second on high-Hz phones.
        if (nowMs < resolved[cursor]) cursor = 0;
        while (cursor + 1 < resolved.length && resolved[cursor + 1] <= nowMs) {
          cursor += 1;
        }
        const idx = resolved[0] <= nowMs ? cursor : -1;
        if (idx !== lastIndex) {
          lastIndex = idx;
          onHighlight(idx);
        }
        timerId = setTimeout(tick, 30);
      };

      audio.onended = () => {
        if (cancelled) return;
        if (timerId) clearTimeout(timerId);
        onHighlight(-1);
        onComplete();
      };
      audio.onerror = () => {
        if (cancelled) return;
        if (timerId) clearTimeout(timerId);
        onHighlight(-1);
        onComplete();
      };

      onHighlight(0);
      lastIndex = 0;
      audio.play().then(() => {
        timerId = setTimeout(tick, 30);
      }).catch((e) => {
        clientDegraded('tts', 'read_along', 'playback_failed', e);
        onHighlight(-1);
        onComplete();
      });
    })
    .catch((e) => {
      if (cancelled) return;
      clientDegraded('tts', 'read_along', 'synthesis_failed', e);
      onHighlight(-1);
      onComplete();
    });

  return () => {
    cancelled = true;
    if (timerId) clearTimeout(timerId);
    stopCurrentAudio();
    onHighlight(-1);
  };
}

export function stopSpeaking(): void {
  stopCurrentAudio();
  if (window.speechSynthesis) {
    window.speechSynthesis.cancel();
  }
}

export function isTTSAvailable(): boolean {
  // Server-side synthesis is always available; the audio element is universal.
  return typeof Audio !== 'undefined';
}
