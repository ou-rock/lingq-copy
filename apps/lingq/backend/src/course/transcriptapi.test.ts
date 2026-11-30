// TranscriptAPI 接入层测试（mock fetch；沙箱无法直达该域名）。
import { describe, it, expect, beforeEach, afterEach, beforeAll, afterAll, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

type TranscriptApi = typeof import('../../src/course/transcriptapi');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-lib-'));
const configPath = path.join(tmpDir, 'stepfun.json');
const cacheDir = path.join(tmpDir, 'cache');
process.env.STEPFUN_CONFIG_PATH = configPath;
process.env.LIBRARY_CACHE_DIR = cacheDir;
delete process.env.TRANSCRIPT_API_KEY;

// 原 ESM 版在 before() 里动态 import（先设 env 再加载模块）；此处保持同样顺序，
// 即使 config.ts 将来退回 import 期路径快照，测试用的 key 也不会写进真实 var/course。
let ta: TranscriptApi;

interface MockResponse {
  body?: unknown;
  status?: number;
}

function writeKey(key: string) {
  fs.writeFileSync(configPath, JSON.stringify({ transcriptApiKey: key || '' }));
}

// 返回 Error 即模拟网络层失败（源码会包成 code: 'NETWORK'）。
function mockFetch(handler: (url: string, opts: RequestInit) => MockResponse | Error) {
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const r = handler(String(input), {});
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  }));
}

beforeAll(async () => {
  ta = await import('./transcriptapi');
  writeKey('');
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
  delete process.env.LIBRARY_CACHE_DIR;
  delete process.env.TRANSCRIPT_API_KEY;
});

beforeEach(() => {
  process.env.STEPFUN_CONFIG_PATH = configPath;
  process.env.LIBRARY_CACHE_DIR = cacheDir;
  delete process.env.TRANSCRIPT_API_KEY;
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('transcriptapi', () => {
  it('parseVideoId 支持各种 YouTube 链接形式', () => {
    expect(ta.parseVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ta.parseVideoId('https://youtu.be/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ta.parseVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ta.parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ta.parseVideoId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(ta.parseVideoId('https://example.com/video/abc')).toBe(null);
    expect(ta.parseVideoId('')).toBe(null);
  });

  it('normalizeTranscript 兼容多种字幕结构', () => {
    // {text,start,duration}
    const a = ta.normalizeTranscript({
      video_id: 'vid1', title: 'T', author: 'ch', thumbnail: 'th',
      transcript: [{ text: 'こんにちは', start: 0.5, duration: 2.1 }, { text: 'さようなら', start: 3, duration: 1.5 }],
    });
    expect(a.videoId).toBe('vid1');
    expect(a.sentences.length).toBe(2);
    expect(a.sentences[0].start).toBe(0.5);

    // {text,offset,duration}（offset 命名）
    const b = ta.normalizeTranscript({ transcript: [{ text: 'Hallo', offset: 1.2, duration: 0.8 }] });
    expect(b.sentences[0].start).toBe(1.2);
    expect(b.sentences[0].text).toBe('Hallo');

    // 纯字符串数组
    const c = ta.normalizeTranscript({ transcript: ['Guten Tag.', '', 'Auf Wiedersehen.'] });
    expect(c.sentences.length).toBe(2);
    expect(c.sentences[1].text).toBe('Auf Wiedersehen.');
    expect(c.sentences[0].start).toBe(null);

    // 空/异常结构不崩溃
    const d = ta.normalizeTranscript({});
    expect(d.sentences).toEqual([]);
    const e = ta.normalizeTranscript({ transcript: [null, 42, { noText: 1 }] });
    expect(e.sentences).toEqual([]);
  });

  it('normalizeTranscript：{text,start,end} 的 end 是绝对时间戳，须换算为 duration（BUG-R25-01）', () => {
    // end 是绝对结束时间：duration 必须是 end - start，而不是 end 本身。
    // 旧实现 `Number(item.duration ?? item.dur ?? item.end)` 会把 end 当时长，
    // 下游 end = start + duration 膨胀成 start + end。
    const a = ta.normalizeTranscript({
      transcript: [{ text: 'Guten Tag', start: 2, end: 4.5 }],
    });
    expect(a.sentences[0].start).toBe(2);
    expect(a.sentences[0].duration).toBe(2.5);

    // 混合形状：有 duration 的条目不受影响
    const b = ta.normalizeTranscript({
      transcript: [
        { text: 'Hallo', start: 0, duration: 1.5 },
        { text: 'Welt', start: 1.5, end: 3 },
      ],
    });
    expect(b.sentences[0].duration).toBe(1.5);
    expect(b.sentences[1].duration).toBe(1.5);

    // end <= start（脏数据）时不换算，保持 null 由下游按无时长处理
    const c = ta.normalizeTranscript({ transcript: [{ text: 'X', start: 5, end: 3 }] });
    expect(c.sentences[0].duration).toBe(null);
  });

  it('未配置 Key 时所有调用明确报错', async () => {
    writeKey('');
    await expect(ta.searchVideos('日本語')).rejects.toThrow(/TranscriptAPI Key/);
    await expect(ta.getTranscript('dQw4w9WgXcQ')).rejects.toThrow(/TranscriptAPI Key/);
    const r = await ta.testConnection();
    expect(r.ok).toBe(false);
    expect(r.reason).toBe('no-key');
  });

  it('searchVideos 解析结果并写缓存', async () => {
    writeKey('ta-test-key');
    let calls = 0;
    mockFetch((url) => {
      calls += 1;
      expect(url.startsWith('https://transcriptapi.com/api/v2/youtube/search')).toBe(true);
      expect(url.includes('q=')).toBe(true);
      return {
        body: {
          results: [
            { videoId: 'vidA', title: '日语课 1', author: 'ChanA', duration: '10:00', views: 1234 },
            { id: 'vidB', title: '德语课', channelTitle: 'ChanB', url: 'https://youtu.be/vidB' },
          ],
        },
      };
    });

    const first = await ta.searchVideos('日本語', { limit: 5 });
    expect(calls).toBe(1);
    expect(first.videos.length).toBe(2);
    expect(first.videos[0].videoId).toBe('vidA');
    expect(first.videos[0].title).toBe('日语课 1');
    expect(first.videos[1].videoId).toBe('vidB');
    expect(String(first.videos[1].thumbnail).includes('vidB')).toBe(true);

    // 第二次相同搜索命中缓存，不再发请求
    const second = await ta.searchVideos('日本語', { limit: 5 });
    expect(calls).toBe(1);
    expect(second.cached).toBe(true);
  });

  it('两种适配器共用可移植缓存名，保留 TTL 和旧缓存命中', async () => {
    const { readCache, writeCache } = await import('./lib/transcript-cache');
    const isolated = path.join(tmpDir, 'portable-cache');
    process.env.LIBRARY_CACHE_DIR = isolated;
    writeCache('transcript:abcdefghijk:ja', { text: 'hello' });
    const [file] = fs.readdirSync(isolated);
    expect(file).toMatch(/^[0-9a-f]{64}\.json$/);
    expect(readCache('transcript:abcdefghijk:ja')).toEqual({ text: 'hello' });
    const aiAdapter = await import('../ai/adapters/transcriptapi');
    expect(await aiAdapter.getTranscript('abcdefghijk', { language: 'ja' })).toMatchObject({ text: 'hello', cached: true });
    writeCache('search:expired', 3, -1000);
    expect(readCache('search:expired')).toBeNull();
    // 模拟另一台主机仍可读的旧格式文件；Windows 不同文件系统支持情况不同。
    const original = fs.readFileSync;
    const legacy = path.join(isolated, 'info:abcdefghijk.json');
    const spy = vi.spyOn(fs, 'readFileSync').mockImplementation((...args: Parameters<typeof original>) =>
      args[0] === legacy ? JSON.stringify({ data: 7, expires: 0 }) : original(...args));
    try {
      expect(readCache('info:abcdefghijk')).toBe(7);
    } finally {
      spy.mockRestore();
    }
  });

  it('getTranscript 归一化并长期缓存', async () => {
    writeKey('ta-test-key');
    let calls = 0;
    mockFetch((url) => {
      calls += 1;
      expect(url.includes('/transcript')).toBe(true);
      expect(url.includes('video_url=abcdefghijk')).toBe(true);
      return {
        body: {
          video_id: 'vidA', title: '日语课 1', author: 'ChanA',
          transcript: [{ text: 'こんにちは', start: 0, duration: 2 }, { text: 'ありがとう', start: 2, duration: 2 }],
        },
      };
    });

    const first = await ta.getTranscript('abcdefghijk');
    expect(calls).toBe(1);
    expect(first.sentences.length).toBe(2);
    expect(first.title).toBe('日语课 1');
    expect(first.videoId).toBe('abcdefghijk'); // 以解析出的规范 ID 为准

    const second = await ta.getTranscript('abcdefghijk');
    expect(calls).toBe(1);
    expect(second.cached).toBe(true);
  });

  it('无字幕视频与非法 ID 明确报错', async () => {
    writeKey('ta-test-key');
    mockFetch(() => ({ body: { transcript: [] } }));
    await expect(ta.getTranscript('bbbbbbbbbbb')).rejects.toThrow(/没有可用字幕/);

    await expect(ta.getTranscript('https://example.com/not-youtube')).rejects.toThrow(/无法解析/);
  });

  it('连接测试保留 HTTP 401 和凭据提示，丢弃供应商错误正文', async () => {
    writeKey('ta-bad-key');
    mockFetch(() => ({ status: 401, body: { error: { message: 'private-upstream-fixture' } } }));
    const r = await ta.testConnection();
    expect(r.ok).toBe(false);
    expect(r.message).toMatch(/401/);
    expect(r.reason).toBe('HTTP_401');
    expect(r.message).toContain('密钥');
    expect(r.message).not.toContain('private-upstream-fixture');
  });

  it('连接测试成功路径', async () => {
    writeKey('ta-ok');
    mockFetch(() => ({ body: { results: [{ videoId: 'vidA', title: 'x' }] } }));
    const r = await ta.testConnection();
    expect(r.ok).toBe(true);
    expect(r.message).toMatch(/连接成功/);
  });

  it('真实响应结构锁定：info 的 metadata/available_languages(kind) 与 transcript', async () => {
    writeKey('ta-real');
    mockFetch((url) => {
      if (url.includes('/info')) {
        return {
          body: {
            video_id: 'dQw4w9WgXcQ',
            metadata: {
              title: 'やさしい日本語', author_name: '佐賀県',
              author_url: 'https://www.youtube.com/channel/x', thumbnail_url: 'https://i.ytimg.com/x.webp',
            },
            available_languages: [
              { code: 'ja', name: 'Japanese', kind: 'manual' },
              { code: 'asr-ja', name: 'Japanese (auto-generated)', kind: 'auto' },
              { code: 'vi', name: 'Vietnamese', kind: 'manual' },
            ],
          },
        };
      }
      return {
        body: {
          video_id: 'dQw4w9WgXcQ', language: 'ja',
          transcript: [{ text: 'こんにちは。佐賀県国際課です。', start: 20.023, duration: 3.484 }],
        },
      };
    });

    const info = await ta.getVideoInfo('dQw4w9WgXcQ');
    expect(info.title).toBe('やさしい日本語');
    expect(info.author).toBe('佐賀県');
    expect(info.thumbnail).toBe('https://i.ytimg.com/x.webp');
    expect(info.languages.map((l) => [l.code, l.asr])).toEqual(
      [['ja', false], ['asr-ja', true], ['vi', false]],
    );

    const tr = await ta.getTranscript('dQw4w9WgXcQ');
    expect(tr.sentences.length).toBe(1);
    expect(tr.sentences[0].start).toBe(20.023);
    expect(tr.sentences[0].duration).toBe(3.484);
    expect(tr.lang).toBe('ja');
  });

  it('getChannelLatest 归一化多种响应结构并缓存', async () => {
    writeKey('ta-test-key');
    let calls = 0;
    mockFetch((url) => {
      calls += 1;
      expect(url.includes('/channel/latest')).toBe(true);
      expect(url.includes('channel=UC123')).toBe(true);
      return {
        body: {
          videos: [
            { videoId: 'vidA', title: '视频 1', author: 'ChanA', duration: '10:00' },
            { id: 'vidB', title: '视频 2', url: 'https://youtu.be/vidB' },
            { title: '无 ID 应被过滤' },
          ],
        },
      };
    });

    const first = await ta.getChannelLatest('UC123', { limit: 5 });
    expect(first.videos.length).toBe(2);
    expect(first.videos[0].videoId).toBe('vidA');
    expect(first.videos[1].videoId).toBe('vidB');
    expect(String(first.videos[1].thumbnail).includes('vidB')).toBe(true);

    const second = await ta.getChannelLatest('UC123', { limit: 5 });
    expect(calls).toBe(1);
    expect(second.cached).toBe(true);
  });

  it('getChannelLatest：缺频道 ID 明确报错', async () => {
    writeKey('ta-test-key');
    await expect(ta.getChannelLatest('')).rejects.toThrow(/缺少频道 ID/);
  });
});
