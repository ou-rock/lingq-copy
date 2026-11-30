// 播放按钮（扬声器）：从 public/js/components.js 的 speakerButton() 移植。
// tone 穿传是 F-03 回归点（与 voice/speed 同源，勿遗漏）。
import { useState } from 'react';
import { speak, ttsVoiceFor } from '../speech/speech';
import type { Settings } from '../types';

export function SpeakerButton({
  text,
  lang,
  settings,
  label = '🔊',
}: {
  text: string;
  lang: string;
  settings?: Settings;
  label?: string;
}) {
  const [playing, setPlaying] = useState(false);
  return (
    <button
      className={`speaker-btn${playing ? ' playing' : ''}`}
      title="播放发音"
      aria-label="播放发音"
      onClick={async () => {
        setPlaying(true);
        try {
          await speak(text, {
            lang,
            speed: settings?.speechRate ?? 1,
            voiceURI: settings?.voiceURI ?? null,
            voice: ttsVoiceFor(lang, settings),
            tone: settings?.tone ?? 'neutral',
          });
        } finally {
          setPlaying(false);
        }
      }}
    >
      {label}
    </button>
  );
}

export default SpeakerButton;
