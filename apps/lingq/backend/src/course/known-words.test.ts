// 「已掌握词」汇总的健壮性回归测试（Round 12 · BUG-R12-01）：
// review 条目 id 形如 `${lang}:${词}`（wordId() 不做编码），字幕里出现 "50%"
// 一类词时会原样落库。userKnownWords() 旧实现对后缀直接 decodeURIComponent，
// 遇到孤立 '%' 抛 URIError，使 /api/library/plan 直接 500——预习→回看闭环入口整体不可用。
// 迁移前在 apps/immerso/tests/known-words.test.js（node:test → vitest）。
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// analyze.ts 经 lib/srs 间接依赖 store 的 import 期路径快照，env 必须先设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-known-words-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');

// 仅类型导入（编译期擦除，无运行期副作用）。
import type { Course } from './lib/store';

type AnalyzeModule = typeof import('./library/analyze');

let analyze: AnalyzeModule;
let courses: Course[];

beforeAll(async () => {
  analyze = await import('./library/analyze');
  // 原测试用 createRequire 直接读 content/courses.json；迁移后改走 course 的
  // store.loadCourses()（同一份只读内容资源），顺带覆盖新路径出口。
  const store = await import('./lib/store');
  courses = store.loadCourses().courses;
});

describe('course library/analyze：userKnownWords', () => {
  it('含孤立 % 的 review 词条不再抛错，且仍计入已掌握', () => {
    const id = analyze.wordId('ja', '50%');
    const known = analyze.userKnownWords({ review: { [id]: { box: 3 } } }, courses);
    expect(known.size > 0).toBe(true);
    // normalizeText 把 % 当标点换成空格，故匹配键是归一化后的 "50"
    expect(known.has('50')).toBe(true);
  });

  it('合法编码的后缀仍被解码（既有行为不回退）', () => {
    const id = `ja:${encodeURIComponent('こんにちは')}`;
    const known = analyze.userKnownWords({ review: { [id]: { box: 3 } } }, courses);
    expect(known.has('こんにちは')).toBe(true);
  });

  it('盒位不足 2 的词条不计入（既有筛选不回退）', () => {
    const known = analyze.userKnownWords({ review: { [analyze.wordId('ja', '50%')]: { box: 1 } } }, courses);
    expect(known.has('50')).toBe(false);
  });

  it('混合正常词与含 % 词条时不抛错', () => {
    const known = analyze.userKnownWords({
      review: {
        [analyze.wordId('ja', 'こんにちは')]: { box: 3 },
        [analyze.wordId('ja', '100%けいさん')]: { box: 3 },
        [analyze.wordId('de', '50%')]: { box: 3 },
      },
    }, courses);
    expect(known.has('こんにちは')).toBe(true);
    expect(known.has('けいさん')).toBe(true);
  });
});
