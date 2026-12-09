import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diffPorcelain, findOfficialVarPathRefs, main } from './source-tree.mjs';

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-tree-'));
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

test('diffPorcelain 只报增量且放行允许目录', () => {
  const before = ' M already.ts\n?? var/reader/db.sqlite\n';
  const after = [
    ' M already.ts',
    '?? var/reader/db.sqlite',
    '?? tmp/vitest.json',
    '?? apps/lingq/backend/dist/index.js',
    '?? src/polluted.ts',
    '?? docs/note.md',
  ].join('\n') + '\n';
  const dirty = diffPorcelain(before, after);
  assert.deepEqual(dirty.sort(), ['docs/note.md', 'src/polluted.ts']);
});

test('既有脏状态不误报，允许目录全部放行', () => {
  const before = ' M src/old.ts\n';
  const after = ' M src/old.ts\n?? temp/out.txt\n?? dist-course/app.js\n';
  assert.deepEqual(diffPorcelain(before, after), []);
});

test('findOfficialVarPathRefs 抓住字面拼接，放过临时目录与注释', () => {
  const source = [
    "const bad = 'var/reader';",
    "const also = path.join(ROOT, 'var', 'course');",
    "const tmp = path.join(tempRepo, 'var', 'bug-reports');",
    '// 不读真实 var/ai.json',
    "const suffix = path.join('var', 'course', 'stepfun.json');",
    '',
  ].join('\n');
  const hits = findOfficialVarPathRefs(source);
  assert.deepEqual(hits.map((h) => h.line), [1, 2]);
});

test('main 报告测试文件中的官方 var 路径', () => withTempDir((dir) => {
  const file = path.join(dir, 'apps', 'demo.test.mjs');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "const p = 'var/reader';\nconst ok = path.join(tempDir, 'x');\n");
  const bad = capture(() => main([dir]));
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /demo\.test\.mjs:1:/);
  fs.writeFileSync(file, "const ok = path.join(tempDir, 'var', 'x');\n");
  const good = capture(() => main([dir]));
  assert.equal(good.code, 0, good.stderr);
}));
