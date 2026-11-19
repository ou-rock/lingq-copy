import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BOX_INTERVALS_DAYS, grade, isDue, intervalForBox, dueAt, extractVocab } from '../server/data/srs.js';
import { loadCourses } from '../server/data/store.js';

test('Leitner 盒间隔递增', () => {
  assert.equal(intervalForBox(1), 0);
  assert.equal(intervalForBox(2), 1);
  assert.equal(intervalForBox(5), 21);
  assert.equal(intervalForBox(99), 21);
});

test('答对进盒、答错回一盒', () => {
  const now = 1_000_000;
  const g1 = grade(null, true, now);
  assert.equal(g1.box, 1);
  const g2 = grade(g1, true, now);
  assert.equal(g2.box, 2);
  assert.equal(g2.due, dueAt(2, now));
  const g3 = grade(g2, false, now);
  assert.equal(g3.box, 1);
  assert.equal(g3.lapsed, 1);
  assert.equal(g3.seen, 3);
});

test('到期判断', () => {
  const now = 5_000_000;
  const item = grade(null, true, now); // box 1 → 间隔 0 → 立即到期
  assert.equal(isDue(item, now), true);
  const item2 = grade(null, true, now);
  const item3 = grade(item2, true, now); // box 2 → 1 天
  assert.equal(isDue(item3, now), false);
  assert.equal(isDue(item3, now + 2 * 86400000), true);
  assert.equal(isDue(null, now), true);
});

test('词汇提取覆盖全部课程且无重复', () => {
  for (const course of loadCourses().courses) {
    const vocab = extractVocab(course);
    assert.ok(vocab.length >= 10, `${course.id} 词汇过少`);
    const ids = new Set(vocab.map((v) => v.id));
    assert.equal(ids.size, vocab.length, `${course.id} 词汇 id 重复`);
    for (const v of vocab) {
      assert.ok(v.text && v.scene && v.lang, `${course.id} 词汇字段不完整`);
      assert.equal(v.id, `${course.id}:${v.text.toLowerCase()}`);
    }
  }
});
