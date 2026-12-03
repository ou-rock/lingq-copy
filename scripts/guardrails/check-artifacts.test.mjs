import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkSpec, checkReview, parseBlockedBy, main } from './check-artifacts.mjs';

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-artifacts-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function capture(fn) {
  const stdout = [];
  const stderr = [];
  const ol = console.log;
  const oe = console.error;
  console.log = (...args) => stdout.push(args.map(String).join(' '));
  console.error = (...args) => stderr.push(args.map(String).join(' '));
  try {
    return { code: fn(), stdout: stdout.join('\n'), stderr: stderr.join('\n') };
  } finally {
    console.log = ol;
    console.error = oe;
  }
}

const SPEC = [
  '# Spec：demo',
  '## Problem Statement',
  'p',
  '## Solution',
  's',
  '## User Stories',
  'u',
  '## Implementation Decisions',
  'i',
  '## Testing Decisions',
  't',
  '## Out of Scope',
  'o',
  '',
].join('\n');

function ticket(id, extra = {}) {
  return [
    `# ${id} — demo`,
    `**What to build:** ${extra.build || 'something'}`,
    `**Blocked by:** ${extra.blocked || 'None — can start immediately'}`,
    `**Status:** ${extra.status || 'ready-for-agent'}`,
    '**Demo path:** demo',
    '**Seam:** seam',
    '## Acceptance Criteria',
    extra.unchecked ? '- [ ] still open' : '- [x] done item',
    '## Validation',
    '- focused test',
    '',
  ].join('\n');
}

test('checkSpec 缺标题时报错', () => {
  const errors = checkSpec('# Spec\n## Problem Statement\n', 'spec.md');
  assert.ok(errors.some((e) => e.message.includes('Solution')));
});

test('parseBlockedBy 解析 None 与编号列表', () => {
  assert.deepEqual(parseBlockedBy('None — can start immediately'), []);
  assert.deepEqual(parseBlockedBy('01、02、03、05'), ['01', '02', '03', '05']);
});

test('checkReview 要求 Standards 与 Spec 两节', () => {
  const errors = checkReview('# Review\n## Summary\n', 'review.md');
  assert.equal(errors.length, 2);
});

test('main 报告非法依赖与缺节，干净 feature 退出 0；散落 md 不检查', () => withTempDir((dir) => {
  const feature = path.join(dir, '.scratch', 'demo');
  fs.mkdirSync(path.join(feature, 'issues'), { recursive: true });
  fs.writeFileSync(path.join(feature, 'spec.md'), SPEC.replace('## Out of Scope\no\n', ''));
  fs.writeFileSync(path.join(feature, 'issues', '02-later.md'), ticket('02', { blocked: '03 — not yet' }));
  fs.writeFileSync(path.join(feature, 'review.md'), '# Review\n## Summary\n');
  fs.writeFileSync(path.join(dir, '.scratch', 'notes.md'), '# loose file should be ignored\n');

  const bad = capture(() => main([dir]));
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /spec 缺少标题 ## Out of Scope/);
  assert.match(bad.stderr, /编号必须从 01 连续，期望 01，实际 02/);
  assert.match(bad.stderr, /Blocked by 引用了不存在的编号 03/);
  assert.match(bad.stderr, /review.md 缺少 ## Standards/);
  assert.doesNotMatch(bad.stderr, /notes\.md/);

  fs.writeFileSync(path.join(feature, 'spec.md'), SPEC);
  fs.writeFileSync(path.join(feature, 'issues', '01-first.md'), ticket('01'));
  fs.writeFileSync(path.join(feature, 'issues', '02-later.md'), ticket('02', { blocked: '01 — first' }));
  fs.writeFileSync(path.join(feature, 'review.md'), '# Review\n## Standards\n## Spec\n');
  const good = capture(() => main([dir]));
  assert.equal(good.code, 0, good.stderr);
}));

test('done ticket 留有 - [ ] 时失败', () => withTempDir((dir) => {
  const feature = path.join(dir, '.scratch', 'demo');
  fs.mkdirSync(path.join(feature, 'issues'), { recursive: true });
  fs.writeFileSync(path.join(feature, 'spec.md'), SPEC);
  fs.writeFileSync(path.join(feature, 'issues', '01-first.md'), ticket('01', { status: 'done', unchecked: true }));
  const result = capture(() => main([dir]));
  assert.equal(result.code, 1);
  assert.match(result.stderr, /不能保留未完成项/);
}));
