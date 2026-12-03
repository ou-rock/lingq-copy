import { describe, it, expect } from 'vitest';
import {
  youtubeEmbedSrc,
  isYouTubeMessageOrigin,
  parseYouTubePlayerMessage,
  isYouTubePlayerError,
  isYouTubePlayerReady,
} from '../shared/youtube-embed';

describe('youtubeEmbedSrc', () => {
  it('用 videoId 拼 embed 地址，带 JS API 与 origin，不含观看链接形态', () => {
    const src = youtubeEmbedSrc('SmxSCZzV7j0', { origin: 'http://127.0.0.1:4310' });
    expect(src.startsWith('https://www.youtube.com/embed/SmxSCZzV7j0?')).toBe(true);
    expect(src).toContain('enablejsapi=1');
    expect(src).toContain('origin=http%3A%2F%2F127.0.0.1%3A4310');
    expect(src).toContain('rel=0');
    expect(src).not.toContain('watch?v=');
    expect(src).not.toContain('youtu.be');
  });

  it('保证 end 大于 start，并用 ts 强制重载同一片段', () => {
    const clipped = youtubeEmbedSrc('ebshL-ngwzM', { start: 12.8, end: 12.2, autoplay: true });
    expect(clipped).toContain('start=12');
    expect(clipped).toContain('end=13');
    expect(clipped).toContain('autoplay=1');

    const first = youtubeEmbedSrc('ebshL-ngwzM', { start: 5, end: 10, playKey: 1 });
    const again = youtubeEmbedSrc('ebshL-ngwzM', { start: 5, end: 10, playKey: 2 });
    expect(first).toContain('ts=1');
    expect(again).toContain('ts=2');
    expect(first).not.toBe(again);
  });
});

describe('YouTube postMessage 解析', () => {
  it('只接受 YouTube 源，并能识别 ready 与 error', () => {
    expect(isYouTubeMessageOrigin('https://www.youtube.com')).toBe(true);
    expect(isYouTubeMessageOrigin('https://evil.example')).toBe(false);
    expect(isYouTubePlayerReady(parseYouTubePlayerMessage('{"event":"onReady"}'))).toBe(true);
    expect(isYouTubePlayerError(parseYouTubePlayerMessage('{"event":"onError","info":153}'))).toBe(true);
    expect(parseYouTubePlayerMessage('not-json')).toBeNull();
  });
});
