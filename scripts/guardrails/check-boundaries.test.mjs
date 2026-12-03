import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  extractImportSpecifiers,
  compareEdges,
  collectCrossEdges,
  collectSharedViolations,
  checkListen,
  main,
} from './check-boundaries.mjs';

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-bounds-'));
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

function write(dir, rel, content) {
  const file = path.join(dir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content);
}

function seedRepo(dir, { extraReaderImport = false, keepCourseImport = true, standaloneListen = true } = {}) {
  write(dir, 'apps/lingq/backend/src/course/comprehension.ts', keepCourseImport
    ? "import { chat } from '../services/llm-client';\nexport const x = chat;\n"
    : 'export const x = 1;\n');
  write(dir, 'apps/lingq/backend/src/services/llm-client.ts', extraReaderImport
    ? "import { x } from '../course/comprehension';\nexport const chat = x;\n"
    : 'export const chat = 1;\n');
  write(dir, 'apps/lingq/backend/src/index.ts', "app.listen(4310);\n");
  write(dir, 'shell/server.mjs', 'app.listen(PORT);\n');
  write(dir, 'apps/lingq/backend/src/course/app.ts', standaloneListen
    ? "if (require.main === module) {\n  createCourseApp().listen(3210);\n}\n"
    : 'export function createCourseApp() { return {}; }\n');
  write(dir, 'apps/lingq/backend/src/ok.test.ts', 'createApp().listen(0);\n');
  write(dir, 'shell/lib/contract-check.mjs', 'app.listen(0);\n');
  write(dir, 'packages/shared/index.js', 'export const ok = 1;\n');
  write(dir, 'scripts/guardrails/import-baseline.json', `${JSON.stringify([
    'apps/lingq/backend/src/course/comprehension.ts → apps/lingq/backend/src/services/llm-client.ts',
  ], null, 2)}\n`);
  write(dir, 'scripts/guardrails/listen-baseline.json', `${JSON.stringify([
    { file: 'apps/lingq/backend/src/course/app.ts', deprecated: true },
  ], null, 2)}\n`);
}

test('extractImportSpecifiers 解析 import/export/require 字面量', () => {
  const specs = extractImportSpecifiers(`
    import { a } from './course/x';
    export { b } from "../services/y";
    const c = require('./z');
    const d = await import('./w');
    // import { fake } from './nope';
  `);
  assert.deepEqual(specs.map((s) => s.spec).sort(), ['./course/x', './w', './z', '../services/y'].sort());
});

test('compareEdges 区分新增边与失效基线', () => {
  const result = compareEdges(
    [{ edge: 'a.ts → b.ts' }, { edge: 'c.ts → d.ts' }],
    ['a.ts → b.ts', 'gone.ts → old.ts'],
  );
  assert.deepEqual(result.added, ['c.ts → d.ts']);
  assert.deepEqual(result.removed, ['gone.ts → old.ts']);
});

test('main 报告新增跨界 import、失效基线；真实结构为绿', () => withTempDir((dir) => {
  seedRepo(dir, { extraReaderImport: true, keepCourseImport: false });
  const bad = capture(() => main([dir]));
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /新增跨界 import/);
  assert.match(bad.stderr, /基线条目已失效，请从基线删除/);

  seedRepo(dir);
  const good = capture(() => main([dir]));
  assert.equal(good.code, 0, good.stderr);
}));

test('shared 反向依赖与白名单外 listen 失败；测试与 *-check 放行', () => withTempDir((dir) => {
  seedRepo(dir);
  write(dir, 'packages/shared/bad.js', "const x = require('../../apps/lingq/backend/src/index.ts');\n");
  write(dir, 'apps/lingq/backend/src/extra.ts', 'server.listen(9999);\n');
  const errors = [...collectSharedViolations(dir), ...checkListen(dir)];
  assert.ok(errors.some((e) => e.message.includes('packages/shared 不得 import')));
  assert.ok(errors.some((e) => e.file.endsWith('extra.ts')));
  assert.ok(!errors.some((e) => e.file.endsWith('ok.test.ts')));
  assert.ok(!errors.some((e) => e.file.includes('contract-check.mjs')));
}));

test('listen 基线条目消失时失败', () => withTempDir((dir) => {
  seedRepo(dir, { standaloneListen: false });
  const errors = checkListen(dir);
  assert.ok(errors.some((e) => e.message.includes('listen 基线条目已失效')));
}));

test('collectCrossEdges 忽略测试文件', () => withTempDir((dir) => {
  seedRepo(dir);
  write(dir, 'apps/lingq/backend/src/services/foo.test.ts', "import { x } from '../course/comprehension';\n");
  const edges = collectCrossEdges(dir).map((e) => e.edge);
  assert.ok(!edges.some((e) => e.includes('foo.test.ts')));
}));
