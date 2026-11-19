// 「已掌握词」汇总的健壮性回归测试（Round 12 · BUG-R12-01）：
// review 条目 id 形如 `${lang}:${词}`（wordId() 不做编码），字幕里出现 "50%"
// 一类词时会原样落库。userKnownWords() 旧实现对后缀直接 decodeURIComponent，
// 遇到孤立 '%' 抛 URIError，使 /api/library/plan 直接 500——预习→回看闭环入口整体不可用。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { userKnownWords, wordId } from '../server/library/analyze.js';

const require = createRequire(import.meta.url);
const courses = require('../shared/courses.json').courses;

test('含孤立 % 的 review 词条不再抛错，且仍计入已掌握', () => {
  const id = wordId('ja', '50%');
  const known = userKnownWords({ review: { [id]: { box: 3 } } }, courses);
  assert.ok(known.size > 0, '应汇总出已掌握词');
  // normalizeText 把 % 当标点换成空格，故匹配键是归一化后的 "50"
  assert.ok(known.has('50'), `应计入归一化键，实际: ${[...known].join(',')}`);
});

test('合法编码的后缀仍被解码（既有行为不回退）', () => {
  const id = `ja:${encodeURIComponent('こんにちは')}`;
  const known = userKnownWords({ review: { [id]: { box: 3 } } }, courses);
  assert.ok(known.has('こんにちは'), '编码后缀应解码后匹配');
});

test('盒位不足 2 的词条不计入（既有筛选不回退）', () => {
  const known = userKnownWords({ review: { [wordId('ja', '50%')]: { box: 1 } } }, courses);
  assert.ok(!known.has('50'));
});

test('混合正常词与含 % 词条时不抛错', () => {
  const known = userKnownWords({
    review: {
      [wordId('ja', 'こんにちは')]: { box: 3 },
      [wordId('ja', '100%けいさん')]: { box: 3 },
      [wordId('de', '50%')]: { box: 3 },
    },
  }, courses);
  assert.ok(known.has('こんにちは'));
  assert.ok(known.has('けいさん'), `含 % 词条的分词键应仍在，实际: ${[...known].join(',')}`);
});
