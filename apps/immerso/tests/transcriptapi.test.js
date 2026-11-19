// TranscriptAPI 接入层测试（mock fetch；沙箱无法直达该域名）。
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-lib-'));
const configPath = path.join(tmpDir, 'stepfun.json');
process.env.STEPFUN_CONFIG_PATH = configPath;
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'cache');
delete process.env.TRANSCRIPT_API_KEY;

let ta;
let originalFetch;

before(async () => {
  ta = await import('../server/transcriptapi.js');
  originalFetch = global.fetch;
});

after(() => {
  global.fetch = originalFetch;
  fs.rmSync(tmpDir, { recursive: true, force: true });
  delete process.env.STEPFUN_CONFIG_PATH;
  delete process.env.LIBRARY_CACHE_DIR;
});

function writeKey(key) {
  fs.writeFileSync(configPath, JSON.stringify({ transcriptApiKey: key || '' }));
}

function mockFetch(handler) {
  global.fetch = async (url, opts = {}) => {
    const r = handler(String(url), opts);
    if (r instanceof Error) throw r;
    return new Response(JSON.stringify(r.body ?? {}), {
      status: r.status ?? 200,
      headers: { 'content-type': 'application/json' },
    });
  };
}

test('parseVideoId 支持各种 YouTube 链接形式', () => {
  assert.equal(ta.parseVideoId('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(ta.parseVideoId('https://youtu.be/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(ta.parseVideoId('https://www.youtube.com/embed/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(ta.parseVideoId('https://www.youtube.com/shorts/dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(ta.parseVideoId('dQw4w9WgXcQ'), 'dQw4w9WgXcQ');
  assert.equal(ta.parseVideoId('https://example.com/video/abc'), null);
  assert.equal(ta.parseVideoId(''), null);
});

test('normalizeTranscript 兼容多种字幕结构', () => {
  // {text,start,duration}
  const a = ta.normalizeTranscript({
    video_id: 'vid1', title: 'T', author: 'ch', thumbnail: 'th',
    transcript: [{ text: 'こんにちは', start: 0.5, duration: 2.1 }, { text: 'さようなら', start: 3, duration: 1.5 }],
  });
  assert.equal(a.videoId, 'vid1');
  assert.equal(a.sentences.length, 2);
  assert.equal(a.sentences[0].start, 0.5);

  // {text,offset,duration}（offset 命名）
  const b = ta.normalizeTranscript({ transcript: [{ text: 'Hallo', offset: 1.2, duration: 0.8 }] });
  assert.equal(b.sentences[0].start, 1.2);
  assert.equal(b.sentences[0].text, 'Hallo');

  // 纯字符串数组
  const c = ta.normalizeTranscript({ transcript: ['Guten Tag.', '', 'Auf Wiedersehen.'] });
  assert.equal(c.sentences.length, 2);
  assert.equal(c.sentences[1].text, 'Auf Wiedersehen.');
  assert.equal(c.sentences[0].start, null);

  // 空/异常结构不崩溃
  const d = ta.normalizeTranscript({});
  assert.deepEqual(d.sentences, []);
  const e = ta.normalizeTranscript({ transcript: [null, 42, { noText: 1 }] });
  assert.deepEqual(e.sentences, []);
});

test('未配置 Key 时所有调用明确报错', async () => {
  writeKey('');
  await assert.rejects(() => ta.searchVideos('日本語'), /TranscriptAPI Key/);
  await assert.rejects(() => ta.getTranscript('dQw4w9WgXcQ'), /TranscriptAPI Key/);
  const r = await ta.testConnection();
  assert.equal(r.ok, false);
  assert.equal(r.reason, 'no-key');
});

test('searchVideos 解析结果并写缓存', async () => {
  writeKey('ta-test-key');
  let calls = 0;
  mockFetch((url) => {
    calls += 1;
    assert.ok(url.startsWith('https://transcriptapi.com/api/v2/youtube/search'), `URL 异常: ${url}`);
    assert.ok(url.includes('q='), '应带关键词参数');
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
  assert.equal(calls, 1);
  assert.equal(first.videos.length, 2);
  assert.equal(first.videos[0].videoId, 'vidA');
  assert.equal(first.videos[0].title, '日语课 1');
  assert.equal(first.videos[1].videoId, 'vidB');
  assert.ok(first.videos[1].thumbnail.includes('vidB'), '无缩略图时应回退到 ytimg');

  // 第二次相同搜索命中缓存，不再发请求
  const second = await ta.searchVideos('日本語', { limit: 5 });
  assert.equal(calls, 1, '相同搜索应命中缓存');
  assert.equal(second.cached, true);
});

test('getTranscript 归一化并长期缓存', async () => {
  writeKey('ta-test-key');
  let calls = 0;
  mockFetch((url) => {
    calls += 1;
    assert.ok(url.includes('/transcript'), `URL 异常: ${url}`);
    assert.ok(url.includes('video_url=abcdefghijk'), '应带视频 ID');
    return {
      body: {
        video_id: 'vidA', title: '日语课 1', author: 'ChanA',
        transcript: [{ text: 'こんにちは', start: 0, duration: 2 }, { text: 'ありがとう', start: 2, duration: 2 }],
      },
    };
  });

  const first = await ta.getTranscript('abcdefghijk');
  assert.equal(calls, 1);
  assert.equal(first.sentences.length, 2);
  assert.equal(first.title, '日语课 1');
  assert.equal(first.videoId, 'abcdefghijk'); // 以解析出的规范 ID 为准

  const second = await ta.getTranscript('abcdefghijk');
  assert.equal(calls, 1, '字幕应命中长期缓存');
  assert.equal(second.cached, true);
});

test('无字幕视频与非法 ID 明确报错', async () => {
  writeKey('ta-test-key');
  mockFetch(() => ({ body: { transcript: [] } }));
  await assert.rejects(() => ta.getTranscript('bbbbbbbbbbb'), /没有可用字幕/);

  await assert.rejects(() => ta.getTranscript('https://example.com/not-youtube'), /无法解析/);
});

test('HTTP 401 等错误透传', async () => {
  writeKey('ta-bad-key');
  mockFetch(() => ({ status: 401, body: { error: { message: 'Invalid API key' } } }));
  const r = await ta.testConnection();
  assert.equal(r.ok, false);
  assert.match(r.message, /401/);
  assert.match(r.message, /Invalid API key/);
});

test('连接测试成功路径', async () => {
  writeKey('ta-ok');
  mockFetch(() => ({ body: { results: [{ videoId: 'vidA', title: 'x' }] } }));
  const r = await ta.testConnection();
  assert.equal(r.ok, true);
  assert.match(r.message, /连接成功/);
});

test('真实响应结构锁定：info 的 metadata/available_languages(kind) 与 transcript', async () => {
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
  assert.equal(info.title, 'やさしい日本語');
  assert.equal(info.author, '佐賀県');
  assert.equal(info.thumbnail, 'https://i.ytimg.com/x.webp');
  assert.deepEqual(
    info.languages.map((l) => [l.code, l.asr]),
    [['ja', false], ['asr-ja', true], ['vi', false]],
    'kind=auto 应识别为 asr',
  );

  const tr = await ta.getTranscript('dQw4w9WgXcQ');
  assert.equal(tr.sentences.length, 1);
  assert.equal(tr.sentences[0].start, 20.023);
  assert.equal(tr.sentences[0].duration, 3.484);
  assert.equal(tr.lang, 'ja');
});

test('getChannelLatest 归一化多种响应结构并缓存', async () => {
  writeKey('ta-test-key');
  let calls = 0;
  mockFetch((url) => {
    calls += 1;
    assert.ok(url.includes('/channel/latest'), `URL 异常: ${url}`);
    assert.ok(url.includes('channel=UC123'), '应带频道 ID');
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
  assert.equal(first.videos.length, 2, '应过滤掉没有视频 ID 的条目');
  assert.equal(first.videos[0].videoId, 'vidA');
  assert.equal(first.videos[1].videoId, 'vidB');
  assert.ok(first.videos[1].thumbnail.includes('vidB'), '缺缩略图应回退 ytimg');

  const second = await ta.getChannelLatest('UC123', { limit: 5 });
  assert.equal(calls, 1, '第二次应命中缓存');
  assert.equal(second.cached, true);
});

test('getChannelLatest：缺频道 ID 明确报错', async () => {
  writeKey('ta-test-key');
  await assert.rejects(() => ta.getChannelLatest(''), /缺少频道 ID/);
});
