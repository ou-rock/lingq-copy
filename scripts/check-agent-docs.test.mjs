import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractLocalLinks, checkFile, collectMarkdownFiles } from './check-agent-docs.mjs';

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-agent-docs-'));
  try {
    return run(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test('extractLocalLinks 跳过外部 URL、锚点和代码围栏', () => {
  const markdown = [
    '[ok](./target.md)',
    '[missing](../missing.md#section)',
    '[web](https://example.com)',
    '[mail](mailto:test@example.com)',
    '[anchor](#heading)',
    '```md',
    '[fake](./not-real.md)',
    '```',
  ].join('\n');

  assert.deepEqual(extractLocalLinks(markdown), [
    { line: 1, target: './target.md' },
    { line: 2, target: '../missing.md#section' },
  ]);
});

test('checkFile 报告缺失本地链接并保留行号', () => withTempDir((dir) => {
  const file = path.join(dir, 'README.md');
  fs.writeFileSync(file, '[ok](./target.md)\n[bad](./missing.md)\n');
  fs.writeFileSync(path.join(dir, 'target.md'), '# ok\n');

  const errors = checkFile(file);
  assert.deepEqual(errors, [{ file, line: 2, target: './missing.md' }]);
}));

test('checkFile 支持目录、查询串和 URL 编码', () => withTempDir((dir) => {
  const file = path.join(dir, 'README.md');
  fs.mkdirSync(path.join(dir, 'docs'));
  fs.writeFileSync(path.join(dir, 'docs', 'a b.md'), '# ok\n');
  fs.writeFileSync(file, '[dir](./docs/)\n[space](./docs/a%20b.md?plain=1#top)\n');

  assert.deepEqual(checkFile(file), []);
}));

test('collectMarkdownFiles 只收集约定范围内的 Markdown', () => withTempDir((dir) => {
  const expected = [
    'AGENTS.md',
    'GLOSSARY.md',
    'docs/adr/0001-test.md',
    'docs/agents/README.md',
    '.agents/skills/tdd/SKILL.md',
  ];
  for (const rel of expected) {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, '# test\n');
  }
  fs.writeFileSync(path.join(dir, 'README.md'), '# ignored\n');

  assert.deepEqual(collectMarkdownFiles(dir).sort(), expected.map((rel) => path.join(dir, rel)).sort());
}));
