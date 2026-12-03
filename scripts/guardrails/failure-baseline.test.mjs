import test from 'node:test';
import assert from 'node:assert/strict';
import { compareFailures, formatCompareErrors, hasCompareFailures, failureId } from './failure-baseline.mjs';

const actual = [
  { file: 'apps/lingq/backend/src/foo.test.ts', name: 'does a thing' },
];

test('新失败导致检查失败', () => {
  const result = compareFailures(actual, []);
  assert.equal(hasCompareFailures(result), true);
  assert.equal(result.newFailures.length, 1);
  assert.match(formatCompareErrors(result).join('\n'), /新失败：does a thing/);
});

test('基线条目转绿且未删除时失败', () => {
  const baseline = [{
    file: 'apps/lingq/backend/src/foo.test.ts',
    name: 'does a thing',
    reason: 'old',
    ticket: 'unscheduled',
  }];
  const result = compareFailures([], baseline);
  assert.equal(hasCompareFailures(result), true);
  assert.equal(result.resolved.length, 1);
  assert.match(formatCompareErrors(result).join('\n'), /基线条目已转绿/);
});

test('基线条目缺 reason 失败；缺 ticket 也失败', () => {
  const baseline = [{ file: 'a.test.ts', name: 'x' }];
  const result = compareFailures([], baseline);
  assert.ok(result.baselineErrors.some((e) => e.includes('缺少 reason')));
  assert.ok(result.baselineErrors.some((e) => e.includes('缺少 ticket')));
});

test('基线内失败视为已知，整体比较通过', () => {
  const baseline = [{
    file: 'apps/lingq/backend/src/foo.test.ts',
    name: 'does a thing',
    reason: 'fixture 缺失',
    ticket: 'unscheduled',
  }];
  const result = compareFailures(actual, baseline);
  assert.equal(hasCompareFailures(result), false);
  assert.equal(result.known.length, 1);
});

test('flaky 条目允许通过也允许失败', () => {
  const baseline = [{
    file: 'apps/lingq/backend/src/routes/materials.test.ts',
    name: 'sometimes times out',
    reason: '全量运行时 30s 超时',
    ticket: 'unscheduled',
    flaky: true,
  }];
  assert.equal(hasCompareFailures(compareFailures([], baseline)), false);
  assert.equal(hasCompareFailures(compareFailures([
    { file: 'apps/lingq/backend/src/routes/materials.test.ts', name: 'sometimes times out' },
  ], baseline)), false);
});

test('套件级失败按 suite 记录', () => {
  const baseline = [{
    suite: 'course URL 自检（端点面 + 静态别名 + 404 信封）',
    reason: '公开目录 content-length 超过 128KB 门禁',
    ticket: 'unscheduled',
  }];
  const result = compareFailures([
    { suite: 'course URL 自检（端点面 + 静态别名 + 404 信封）' },
  ], baseline);
  assert.equal(hasCompareFailures(result), false);
  assert.equal(failureId({ suite: 'course URL 自检（端点面 + 静态别名 + 404 信封）' }).startsWith('suite:'), true);
});

test('file 级 * 通配可将该文件任意失败视为已知', () => {
  const baseline = [{
    file: 'apps/lingq/backend/src/routes/materials.test.ts',
    name: '*',
    reason: '全量运行时 30s 超时',
    ticket: 'unscheduled',
    flaky: true,
  }];
  const result = compareFailures([
    { file: 'apps/lingq/backend/src/routes/materials.test.ts', name: 'any one of the tests' },
  ], baseline);
  assert.equal(hasCompareFailures(result), false);
});
