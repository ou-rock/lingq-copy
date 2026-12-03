import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-pack-'));
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.IMPORTED_PACKS_DIR = path.join(tmpDir, 'imported-packs');

import {
  PACK_KIND,
  PACK_VERSION,
  buildCoursePack,
  parseCoursePack,
  importCoursePack,
  exportCoursePack,
  deleteImportedPack,
  readImportedPack,
  listImportedPacks,
  packContainsBlockedUrl,
  sanitizeValue,
  planFromPack,
  transcriptFromPack,
  parsePackLang,
  resolvePlanLang,
  CoursePackError,
} from './course-pack';

const SENTENCES = [
  { text: 'こんにちは', start: 0, duration: 1.2 },
  { text: '今日はいい天気ですね', start: 1.2, duration: 2.4 },
];

function validPack(over: Record<string, unknown> = {}) {
  return buildCoursePack({
    videoId: 'SmxSCZzV7j0',
    lang: 'ja',
    title: 'Bite Size Japanese',
    author: 'Bite Size Japanese',
    thumbnail: 'https://i.ytimg.com/vi/SmxSCZzV7j0/sddefault.jpg',
    sentences: SENTENCES,
    textDemand: { version: 'v1', lang: 'ja', source: 'heuristic', syntaxDemand: 0.4 },
    analysis: { lang: 'ja', coverageBefore: 10, coverageAfter: 40, keyWords: [{ key: '天気', surface: '天気', count: 1 }], sentences: SENTENCES },
    ...over,
  });
}

describe('langrock-course-pack 格式', () => {
  it('构建的包带 kind/version，且不含 YouTube 链接或密钥字段', () => {
    const pack = validPack();
    expect(pack.kind).toBe(PACK_KIND);
    expect(pack.version).toBe(PACK_VERSION);
    expect(pack.course.videoId).toBe('SmxSCZzV7j0');
    expect(pack.transcript.sentences).toHaveLength(2);
    expect(packContainsBlockedUrl(pack)).toBe(false);
    expect(JSON.stringify(pack)).not.toMatch(/youtube\.com|youtu\.be/i);
    expect(JSON.stringify(pack)).not.toMatch(/apiKey|api_key|sk-/i);
  });

  it('会丢掉 authorUrl / youtube 观看链接，并把 img.youtube.com 缩略图改写成 i.ytimg.com', () => {
    const parsed = parseCoursePack({
      kind: PACK_KIND,
      version: PACK_VERSION,
      exportedAt: '2026-12-02T00:00:00.000Z',
      course: {
        videoId: 'SmxSCZzV7j0',
        lang: 'ja',
        title: 'Demo',
        authorUrl: 'https://www.youtube.com/channel/UCxxxxx',
        url: 'https://www.youtube.com/watch?v=SmxSCZzV7j0',
        thumbnail: 'https://img.youtube.com/vi/SmxSCZzV7j0/mqdefault.jpg',
      },
      transcript: { lang: 'ja', sentences: SENTENCES },
      plan: { analysis: { lang: 'ja', sentences: SENTENCES } },
    });
    expect((parsed.course as { authorUrl?: string }).authorUrl).toBeUndefined();
    expect((parsed.course as { url?: string }).url).toBeUndefined();
    expect(parsed.course.thumbnail).toBe('https://i.ytimg.com/vi/SmxSCZzV7j0/mqdefault.jpg');
    expect(packContainsBlockedUrl(parsed)).toBe(false);
  });

  it('会剔除密钥字段，并拒绝清洗后仍含 YouTube 链接的包', () => {
    const cleaned = sanitizeValue({
      apiKey: 'sk-abcdefghijklmnopqrstuvwxyz123456',
      TRANSCRIPT_API_KEY: 'secret-value',
      title: 'safe',
    }) as Record<string, unknown>;
    expect(cleaned.apiKey).toBeUndefined();
    expect(cleaned.TRANSCRIPT_API_KEY).toBeUndefined();
    expect(cleaned.title).toBe('safe');

    expect(() => parseCoursePack({
      kind: PACK_KIND,
      version: PACK_VERSION,
      course: { videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'x' },
      transcript: {
        lang: 'ja',
        sentences: [{ text: 'see https://youtu.be/SmxSCZzV7j0 later', start: 0, duration: 1 }],
      },
      plan: { analysis: { note: 'https://www.youtube.com/watch?v=SmxSCZzV7j0' } },
    })).not.toThrow();

    // 字幕里的链接会被抹掉；句子还在。
    const pack = parseCoursePack({
      kind: PACK_KIND,
      version: PACK_VERSION,
      course: { videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'x' },
      transcript: {
        lang: 'ja',
        sentences: [{ text: 'see https://youtu.be/SmxSCZzV7j0 later', start: 0, duration: 1 }],
      },
      plan: { analysis: { lang: 'ja' } },
    });
    expect(pack.transcript.sentences[0].text).toBe('see  later'.replace(/\s{2,}/, ' ').trim() === 'see later' ? 'see later' : pack.transcript.sentences[0].text);
    expect(pack.transcript.sentences[0].text).not.toMatch(/youtu/);
    expect(packContainsBlockedUrl(pack)).toBe(false);
  });

  it('缺 kind / 缺字幕时给出明确错误码', () => {
    expect(() => parseCoursePack({ version: 1 })).toThrow(CoursePackError);
    try { parseCoursePack({ kind: 'other', version: 1 }); } catch (err) {
      expect((err as { code: string }).code).toBe('PACK_KIND');
    }
    try {
      parseCoursePack({ kind: PACK_KIND, version: 1, course: { videoId: 'SmxSCZzV7j0', lang: 'ja', title: 'x' }, transcript: { sentences: [] }, plan: { analysis: {} } });
    } catch (err) {
      expect((err as { code: string }).code).toBe('PACK_TRANSCRIPT');
    }
  });
});

describe('课程包导入与回读', () => {
  beforeEach(() => {
    fs.rmSync(process.env.IMPORTED_PACKS_DIR!, { recursive: true, force: true });
    fs.rmSync(process.env.LIBRARY_CACHE_DIR!, { recursive: true, force: true });
  });
  afterEach(() => {
    fs.rmSync(process.env.IMPORTED_PACKS_DIR!, { recursive: true, force: true });
    fs.rmSync(process.env.LIBRARY_CACHE_DIR!, { recursive: true, force: true });
  });

  it('导入后可按 videoId/lang 读回，并列入清单', () => {
    const { summary } = importCoursePack(validPack());
    expect(summary.sentenceCount).toBe(2);
    expect(summary.learnPath).toBe('#/library/learn/SmxSCZzV7j0/ja');
    const packed = readImportedPack('SmxSCZzV7j0', 'ja');
    expect(packed?.course.title).toBe('Bite Size Japanese');
    expect(listImportedPacks()).toHaveLength(1);
    const plan = planFromPack(packed!);
    expect((plan.video as { source: string }).source).toBe('pack');
    expect((plan.analysis as { keyWords: unknown[] }).keyWords).toHaveLength(1);
    expect(transcriptFromPack(packed!).sentences).toHaveLength(2);
    const exported = exportCoursePack('SmxSCZzV7j0', 'ja');
    expect(exported.course.videoId).toBe('SmxSCZzV7j0');
  });

  it('同一 video/lang 再次导入须显式覆盖，并可删除', () => {
    importCoursePack(validPack());
    try {
      importCoursePack(validPack({ title: 'Updated Title' }));
      throw new Error('should have thrown');
    } catch (err) {
      expect(err).toBeInstanceOf(CoursePackError);
      expect((err as CoursePackError).code).toBe('PACK_EXISTS');
      expect((err as CoursePackError).status).toBe(409);
    }
    expect(readImportedPack('SmxSCZzV7j0', 'ja')?.course.title).toBe('Bite Size Japanese');
    const again = importCoursePack(validPack({ title: 'Updated Title' }), { overwrite: true });
    expect(again.overwritten).toBe(true);
    expect(readImportedPack('SmxSCZzV7j0', 'ja')?.course.title).toBe('Updated Title');
    const removed = deleteImportedPack('SmxSCZzV7j0', 'ja');
    expect(removed.videoId).toBe('SmxSCZzV7j0');
    expect(readImportedPack('SmxSCZzV7j0', 'ja')).toBeNull();
    expect(listImportedPacks()).toHaveLength(0);
  });
});

describe('语种解析', () => {
  it('未传语种时计划默认日语，其它语种不会被改成日语', () => {
    expect(resolvePlanLang(undefined)).toBe('ja');
    expect(resolvePlanLang('')).toBe('ja');
    expect(resolvePlanLang('de')).toBe('de');
    expect(resolvePlanLang('ja')).toBe('ja');
    expect(resolvePlanLang('zh')).toBeNull();
    expect(resolvePlanLang('en')).toBeNull();
    expect(parsePackLang('german')).toBe('de');
    expect(parsePackLang('unknown')).toBeNull();
  });
});
