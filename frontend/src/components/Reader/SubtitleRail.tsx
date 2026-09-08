/**
 * SubtitleRail — a fixed bottom bar that lists every caption cue of a
 * YouTube lesson, highlights the one currently playing, and seeks the player
 * when a line is clicked.
 *
 * The component is player-agnostic: the parent feeds it `currentTimeMs`
 * (polled from whatever player is mounted) and an `onSeekTo(seconds)` callback.
 * This keeps the rail reusable across the YouTube iframe and a future
 * server-side audio element.
 *
 * Visibility is the parent's call — typically shown only for videoId lessons
 * outside zen/minimalist mode, mirroring the 对照译文 panel's rules.
 */

import { useEffect, useMemo, useRef } from 'react';

export interface SubtitleCue {
  /** Original-language line. */
  source: string;
  /** Chinese translation, empty string when the video has no Chinese track. */
  target: string;
  /** Start of the cue in milliseconds from video start. */
  startMs: number;
  /** End of the cue in milliseconds from video start. */
  endMs: number;
}

interface SubtitleRailProps {
  subtitles: SubtitleCue[];
  /** Current player position in milliseconds, updated by the parent. */
  currentTimeMs: number;
  /** Seek the player to the given second. */
  onSeekTo: (seconds: number) => void;
  /** Optional: read a cue aloud (TTS). Lets the rail be useful even when the
   *  video embed is blocked by YouTube's bot gate. */
  onSpeakLine?: (cue: SubtitleCue) => void;
}

/** Find the index of the cue covering `timeMs` (last cue with startMs <= t).
 *  Returns -1 before the first cue starts. Binary search, cues are sorted. */
function findActiveCue(cues: SubtitleCue[], timeMs: number): number {
  let lo = 0;
  let hi = cues.length - 1;
  let result = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].startMs <= timeMs) {
      result = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  // If we're inside the cue's [startMs, endMs) it's the one; if we're in a gap
  // between cues, highlight the previous one (less jarring than jumping back).
  return result;
}

export default function SubtitleRail({ subtitles, currentTimeMs, onSeekTo, onSpeakLine }: SubtitleRailProps) {
  const activeIndex = useMemo(
    () => findActiveCue(subtitles, currentTimeMs),
    [subtitles, currentTimeMs]
  );

  // Keep the active row in view without stealing focus from the article.
  const listRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }, [activeIndex]);

  if (subtitles.length === 0) return null;

  return (
    <div
      ref={listRef}
      style={{
        height: '100%',
        overflowY: 'auto',
        borderTop: '1px solid #fecaca',
        borderLeft: '1px solid #fee2e2',
        backgroundColor: '#fff5f5',
        padding: '6px 10px',
      }}
    >
      {subtitles.map((cue, i) => {
        const active = i === activeIndex;
        return (
          <div
            key={i}
            ref={active ? activeRef : undefined}
            onClick={() => onSeekTo(cue.startMs / 1000)}
            style={{
              display: 'flex',
              gap: '12px',
              padding: '4px 8px',
              cursor: 'pointer',
              borderRadius: '4px',
              backgroundColor: active ? '#fee2e2' : 'transparent',
              transition: 'background-color 0.15s',
            }}
          >
            <span style={{ flex: '0 0 52px', color: '#9ca3af', fontSize: '11px', fontVariantNumeric: 'tabular-nums' }}>
              {formatClock(cue.startMs)}
            </span>
            <span style={{ flex: '1 1 50%', color: active ? '#7f1d1d' : '#1f2937', fontWeight: active ? 600 : 400 }}>
              {cue.source}
            </span>
            {cue.target && (
              <span style={{ flex: '1 1 50%', color: active ? '#9a3412' : '#6b7280' }}>
                {cue.target}
              </span>
            )}
            {onSpeakLine && (
              <button
                onClick={(e) => { e.stopPropagation(); onSpeakLine(cue); }}
                title={cue.target ? '朗读中文' : '朗读原文'}
                aria-label={cue.target ? '朗读中文' : '朗读原文'}
                style={{
                  flex: '0 0 auto',
                  background: 'transparent',
                  border: '1px solid #e5e7eb',
                  borderRadius: '5px',
                  padding: '0 7px',
                  fontSize: '13px',
                  cursor: 'pointer',
                  color: active ? '#7f1d1d' : '#9ca3af',
                }}
              >
                🔊
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

/** mm:ss or h:mm:ss for the timestamp gutter. */
function formatClock(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  const mm = h > 0 ? String(m).padStart(2, '0') : String(m);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
