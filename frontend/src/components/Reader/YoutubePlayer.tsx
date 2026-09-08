/**
 * YoutubePlayer — wrapper around the official YouTube IFrame Player API.
 *
 * We use the real `YT.Player` (not a bare iframe + postMessage) because the
 * postMessage-only path for `getCurrentTime` is unreliable across browsers —
 * the `infoDelivery` responses don't always fire, so subtitle tracking breaks.
 * `YT.Player` exposes a stable `getCurrentTime()` we can poll, plus `seekTo`.
 *
 * The iframe origin is the regular youtube.com (not nocookie): nocookie does
 * not inherit a youtube.com login session, so a logged-in user still hits the
 * bot gate. youtube.com embeds inherit the session cookie and play.
 */

import { forwardRef, useEffect, useImperativeHandle, useRef } from 'react';

interface YoutubePlayerProps {
  videoId: string;
  /** Polled player position in milliseconds while playing. */
  onTimeUpdate?: (ms: number) => void;
}

export interface YoutubePlayerHandle {
  seekTo: (seconds: number) => void;
  play: () => void;
  pause: () => void;
}

interface YTPlayerLike {
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  getCurrentTime: () => number;
  playVideo: () => void;
  pauseVideo: () => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: { Player: new (el: HTMLElement, opts: any) => YTPlayerLike };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<NonNullable<Window['YT']>> | null = null;

/** Loads the YouTube IFrame Player API exactly once per page lifetime. */
function loadYoutubeApi(): Promise<NonNullable<Window['YT']>> {
  if (apiPromise) return apiPromise;
  apiPromise = new Promise((resolve) => {
    if (window.YT?.Player) {
      resolve(window.YT);
      return;
    }
    const existing = document.querySelector('script[data-yt-iframe-api]');
    if (!existing) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      tag.dataset.ytIframeApi = '1';
      document.head.appendChild(tag);
    }
    const previous = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      previous?.();
      if (window.YT?.Player) resolve(window.YT);
    };
  });
  return apiPromise;
}

const YoutubePlayer = forwardRef<YoutubePlayerHandle, YoutubePlayerProps>(
  ({ videoId, onTimeUpdate }, ref) => {
    const hostRef = useRef<HTMLDivElement>(null);
    const playerRef = useRef<YTPlayerLike | null>(null);
    const pollRef = useRef<number | null>(null);

    useImperativeHandle(ref, () => ({
      seekTo: (seconds: number) => {
        playerRef.current?.seekTo(seconds, true);
      },
      play: () => {
        playerRef.current?.playVideo();
      },
      pause: () => {
        playerRef.current?.pauseVideo();
      },
    }));

    useEffect(() => {
      let cancelled = false;
      loadYoutubeApi().then((YT) => {
        if (cancelled || !hostRef.current) return;
        const player = new YT.Player(hostRef.current, {
          videoId,
          playerVars: { rel: 0, playsinline: 1, origin: window.location.origin },
          events: {
            onReady: () => {
              playerRef.current = player;
              // Poll currentTime ~4x/sec so the subtitle rail can track. The
              // API has no onTimeUpdate event, so polling is the only way.
              if (pollRef.current) window.clearInterval(pollRef.current);
              pollRef.current = window.setInterval(() => {
                if (!onTimeUpdate) return;
                try {
                  const sec = player.getCurrentTime();
                  if (typeof sec === 'number' && !Number.isNaN(sec)) {
                    onTimeUpdate(Math.round(sec * 1000));
                  }
                } catch {
                  /* player not ready yet — ignore */
                }
              }, 250);
            },
          },
        });
        playerRef.current = player;
      });
      return () => {
        cancelled = true;
        if (pollRef.current) window.clearInterval(pollRef.current);
        pollRef.current = null;
        try {
          playerRef.current?.destroy();
        } catch {
          /* iframe may already be torn down */
        }
        playerRef.current = null;
      };
    }, [videoId, onTimeUpdate]);

    return (
      <div style={{ display: 'flex', justifyContent: 'center' }}>
        <div
          ref={hostRef}
          style={{
            width: '100%',
            maxWidth: '640px',
            aspectRatio: '16 / 9',
            borderRadius: '8px',
            overflow: 'hidden',
            background: '#000',
          }}
        />
      </div>
    );
  }
);

YoutubePlayer.displayName = 'YoutubePlayer';

export default YoutubePlayer;
