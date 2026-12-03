import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import {
  isYouTubeMessageOrigin,
  isYouTubePlayerError,
  isYouTubePlayerReady,
  parseYouTubePlayerMessage,
  youtubeEmbedSrc,
  youtubeHandshakePayloads,
  YOUTUBE_EMBED_ORIGIN,
} from '../shared/youtube-embed';

export interface YouTubeEmbedHandle {
  replay: (opts?: { start?: number | null; end?: number | null; autoplay?: boolean }) => void;
  seek: (start: number, end?: number | null) => void;
}

export interface YouTubeEmbedProps {
  videoId: string;
  start?: number | null;
  end?: number | null;
  autoplay?: boolean;
  title?: string;
  allow?: string;
  allowFullScreen?: boolean;
  style?: React.CSSProperties;
  readyTimeoutMs?: number;
  packed?: boolean;
}

const DEFAULT_ALLOW = 'accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture';
const DEFAULT_TIMEOUT = 12_000;

export const YouTubeEmbed = forwardRef<YouTubeEmbedHandle, YouTubeEmbedProps>(function YouTubeEmbed({
  videoId,
  start = null,
  end = null,
  autoplay = false,
  title = 'YouTube video',
  allow = DEFAULT_ALLOW,
  allowFullScreen = true,
  style,
  readyTimeoutMs = DEFAULT_TIMEOUT,
  packed = false,
}, ref) {
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [playKey, setPlayKey] = useState(0);
  const [clip, setClip] = useState<{ start: number | null; end: number | null; autoplay: boolean } | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');

  const resolved = clip ?? { start, end, autoplay };
  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const src = useMemo(
    () => youtubeEmbedSrc(videoId, {
      start: resolved.start,
      end: resolved.end,
      autoplay: resolved.autoplay,
      origin,
      playKey,
    }),
    [videoId, resolved.start, resolved.end, resolved.autoplay, origin, playKey],
  );

  useEffect(() => {
    setClip(null);
  }, [videoId, start, end, autoplay]);

  useImperativeHandle(ref, () => ({
    replay(opts) {
      setClip({
        start: opts?.start !== undefined ? opts.start : start,
        end: opts?.end !== undefined ? opts.end : end,
        autoplay: opts?.autoplay ?? true,
      });
      setPlayKey((key) => key + 1);
    },
    seek(nextStart, nextEnd = null) {
      setClip({ start: nextStart, end: nextEnd, autoplay: true });
      setPlayKey((key) => key + 1);
    },
  }), [start, end]);

  useEffect(() => {
    setStatus('loading');
    const timeout = window.setTimeout(() => {
      setStatus((current) => (current === 'ready' ? current : 'error'));
    }, readyTimeoutMs);

    const onMessage = (event: MessageEvent) => {
      if (!isYouTubeMessageOrigin(event.origin)) return;
      const frame = iframeRef.current;
      if (frame?.contentWindow && event.source && event.source !== frame.contentWindow) return;
      const message = parseYouTubePlayerMessage(event.data);
      if (!message) return;
      if (isYouTubePlayerError(message)) {
        setStatus('error');
        return;
      }
      if (isYouTubePlayerReady(message)) setStatus('ready');
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.clearTimeout(timeout);
      window.removeEventListener('message', onMessage);
    };
  }, [src, readyTimeoutMs]);

  const handshake = () => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    for (const payload of youtubeHandshakePayloads()) {
      try { win.postMessage(payload, YOUTUBE_EMBED_ORIGIN); } catch { /* 跨域尚未就绪 */ }
    }
  };

  const retry = () => {
    setStatus('loading');
    setPlayKey((key) => key + 1);
  };

  return (
    <div className="yt-embed" data-status={status} style={{ position: 'relative', width: '100%', ...style }}>
      {status !== 'error' && (
        <iframe
          ref={iframeRef}
          src={src}
          title={title}
          referrerPolicy="strict-origin-when-cross-origin"
          allow={allow}
          allowFullScreen={allowFullScreen}
          onLoad={handshake}
          style={{ width: '100%', aspectRatio: '16/9', border: 'none', borderRadius: 'inherit', background: '#000', display: 'block' }}
        />
      )}
      {status === 'loading' && (
        <div className="speech-note" style={{ marginTop: '8px' }}>正在加载视频…</div>
      )}
      {status === 'error' && (
        <div role="alert" className="yt-embed-error" style={{
          aspectRatio: '16/9',
          borderRadius: '14px',
          background: 'var(--bg-3, #111)',
          color: 'var(--ink, #eee)',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          gap: '8px',
          padding: '16px 18px',
        }}
        >
          <b>视频暂时无法嵌入播放</b>
          <p style={{ margin: 0 }}>
            可能是网络不通、该视频限制嵌入，或播放器加载失败。
            {packed ? ' 这门课的字幕和学习计划已在课程包里，可以先继续学习。' : ' 你可以重试，或先用字幕继续。'}
          </p>
          <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginTop: '4px' }}>
            <button className="btn btn-primary" type="button" onClick={retry}>重试播放</button>
          </div>
        </div>
      )}
    </div>
  );
});

export default YouTubeEmbed;
