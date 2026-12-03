// YouTube 嵌入地址：只用 videoId 拼 embed URL，不把观看链接写进课程包。
// 用 enablejsapi + origin 做播放器握手；ts 参数只为强制重载相同片段。

export const YOUTUBE_EMBED_ORIGIN = 'https://www.youtube.com';

export interface YouTubeEmbedOptions {
  start?: number | null;
  end?: number | null;
  autoplay?: boolean;
  origin?: string;
  playKey?: number | string;
}

export function youtubeEmbedSrc(videoId: string, opts: YouTubeEmbedOptions = {}): string {
  const id = String(videoId || '').trim();
  const params = new URLSearchParams({
    rel: '0',
    modestbranding: '1',
    enablejsapi: '1',
    playsinline: '1',
  });
  if (opts.origin) params.set('origin', opts.origin);
  if (opts.autoplay) params.set('autoplay', '1');

  const start = opts.start == null || !Number.isFinite(Number(opts.start))
    ? null
    : Math.max(0, Math.floor(Number(opts.start)));
  if (start != null) params.set('start', String(start));

  if (opts.end != null && Number.isFinite(Number(opts.end))) {
    let end = Math.ceil(Number(opts.end));
    if (start != null && end <= start) end = start + 1;
    if (start == null && end <= 0) end = 1;
    params.set('end', String(end));
  }

  // 相同 start/end 再播时，浏览器不会重载同一 src；加 ts 强制重新请求。
  if (opts.playKey != null && String(opts.playKey) !== '') {
    params.set('ts', String(opts.playKey));
  }
  return `${YOUTUBE_EMBED_ORIGIN}/embed/${id}?${params.toString()}`;
}

export function isYouTubeMessageOrigin(origin: string): boolean {
  return origin === 'https://www.youtube.com' || origin === 'https://www.youtube-nocookie.com';
}

export function parseYouTubePlayerMessage(data: unknown): { event?: string; info?: unknown } | null {
  let value = data;
  if (typeof data === 'string') {
    const trimmed = data.trim();
    if (!trimmed.startsWith('{') && !trimmed.startsWith('[')) return null;
    try { value = JSON.parse(trimmed); } catch { return null; }
  }
  if (!value || typeof value !== 'object') return null;
  return value as { event?: string; info?: unknown };
}

export function isYouTubePlayerError(message: { event?: string; info?: unknown } | null): boolean {
  if (!message) return false;
  if (message.event === 'onError' || message.event === 'error') return true;
  const info = message.info;
  if (info && typeof info === 'object' && (info as { error?: unknown }).error != null) return true;
  return false;
}

export function isYouTubePlayerReady(message: { event?: string } | null): boolean {
  if (!message?.event) return false;
  return message.event === 'onReady'
    || message.event === 'initialDelivery'
    || message.event === 'onStateChange'
    || message.event === 'infoDelivery'
    || message.event === 'apiInfoDelivery';
}

export function youtubeHandshakePayloads(): string[] {
  return [
    JSON.stringify({ event: 'listening', id: 1 }),
    JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onReady'] }),
    JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onError'] }),
    JSON.stringify({ event: 'command', func: 'addEventListener', args: ['onStateChange'] }),
  ];
}
