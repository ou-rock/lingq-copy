/**
 * Browser-native Chinese TTS via the Web Speech API.
 *
 * The backend TTS service only ships 5 voices (cantonese, japanese, german,
 * italian, korean). For Chinese read-aloud on YouTube translation lines we go
 * straight to the browser's SpeechSynthesis so we don't have to wire up a new
 * neural voice. The voice is whatever the user's OS provides (e.g. Microsoft
 * Yaoyao on Windows, Tingting on macOS) — the LingQ app deliberately does not
 * pin a brand so first-time users get something that already works.
 *
 * Falls back silently when Web Speech is unavailable (e.g. Electron without
 * speech-dispatcher, headless test runners).
 */

declare global {
  // No additional typings required — Window.speechSynthesis ships in lib.dom.
}

const ZH_VOICE_HINTS = [
  'zh-CN', 'zh-Hans-CN', 'cmn-Hans-CN',
  'zh-TW', 'zh-Hant-TW', 'cmn-Hant-TW',
  'zh-HK', 'zh-Hant-HK',
  'zh',
];

function pickChineseVoice(): SpeechSynthesisVoice | undefined {
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return undefined;
  for (const hint of ZH_VOICE_HINTS) {
    const match = voices.find((v) => v.lang.toLowerCase().startsWith(hint.toLowerCase()));
    if (match) return match;
  }
  return voices.find((v) => v.lang.toLowerCase().startsWith('zh'));
}

export function speakChinese(text: string): boolean {
  if (typeof window === 'undefined' || !window.speechSynthesis) return false;
  if (!text.trim()) return false;
  try {
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    const voice = pickChineseVoice();
    if (voice) utterance.voice = voice;
    utterance.rate = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}