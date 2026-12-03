import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  parseFrontmatter,
  checkSkillFile,
  checkSkillReferences,
  checkAgentsLineLimit,
  main,
  AGENTS_MD_MAX_LINES,
} from './check-agent-skills.mjs';

function withTempDir(run) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-skills-'));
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

test('parseFrontmatter 读取 name 与 description', () => {
  const fm = parseFrontmatter('---\nname: tdd\ndescription: 用于测试先行\n---\n# TDD\n');
  assert.equal(fm.data.name, 'tdd');
  assert.equal(fm.data.description, '用于测试先行');
});

test('checkSkillFile 报告缺 frontmatter、缺字段和目录名不一致', () => withTempDir((dir) => {
  const skillDir = path.join(dir, '.agents', 'skills', 'tdd');
  fs.mkdirSync(skillDir, { recursive: true });
  const file = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(file, '# no frontmatter\n');
  const missing = checkSkillFile(file, dir);
  assert.ok(missing.some((e) => e.message.includes('缺少 YAML frontmatter')));

  fs.writeFileSync(file, '---\nname: other\n---\n# x\n');
  const fields = checkSkillFile(file, dir);
  assert.ok(fields.some((e) => e.message.includes('缺少 description')));
  assert.ok(fields.some((e) => e.message.includes('与所在目录名')));
}));

test('完成条件漏写复选框时报错', () => withTempDir((dir) => {
  const skillDir = path.join(dir, '.agents', 'skills', 'demo');
  fs.mkdirSync(skillDir, { recursive: true });
  const file = path.join(skillDir, 'SKILL.md');
  fs.writeFileSync(file, [
    '---',
    'name: demo',
    'description: demo skill',
    '---',
    '',
    '## 完成条件',
    '- [ ] 已写复选框',
    '- 漏写复选框',
    '- [x] 已完成',
    '',
  ].join('\n'));
  const errors = checkSkillFile(file, dir);
  assert.equal(errors.length, 1);
  assert.equal(errors[0].line, 8);
  assert.match(errors[0].message, /完成条件条目须使用/);
}));

test('引用不存在的 skill 时报错，花括号列表会展开', () => {
  const names = new Set(['tdd', 'retro']);
  const md = '见 `.agents/skills/{tdd,missing,retro}` 与 .agents/skills/nope\n';
  const errors = checkSkillReferences(md, names, 'AGENTS.md');
  const messages = errors.map((e) => e.message).sort();
  assert.deepEqual(messages, [
    '引用的 skill 不存在: .agents/skills/missing',
    '引用的 skill 不存在: .agents/skills/nope',
  ]);
});

test('AGENTS.md 超过行数上限时报错', () => {
  const text = Array.from({ length: AGENTS_MD_MAX_LINES + 1 }, (_, i) => `line ${i}`).join('\n') + '\n';
  const errors = checkAgentsLineLimit(text);
  assert.equal(errors.length, 1);
  assert.match(errors[0].message, /超过上限/);
});

test('main 在 fixture 中对格式错误退出 1，对干净仓库退出 0', () => withTempDir((dir) => {
  const skillDir = path.join(dir, '.agents', 'skills', 'demo');
  fs.mkdirSync(skillDir, { recursive: true });
  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), [
    '---',
    'name: other-name',
    'description: demo skill',
    '---',
    '',
    '## 完成条件',
    '- 漏写复选框',
    '',
  ].join('\n'));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# ok\n');

  const bad = capture(() => main([dir]));
  assert.equal(bad.code, 1);
  assert.match(bad.stderr, /name "other-name" 与所在目录名 "demo" 不一致/);
  assert.match(bad.stderr, /完成条件条目须使用/);

  fs.writeFileSync(path.join(skillDir, 'SKILL.md'), [
    '---',
    'name: demo',
    'description: demo skill',
    '---',
    '',
    '## 完成条件',
    '- [ ] 已写复选框',
    '',
  ].join('\n'));
  const good = capture(() => main([dir]));
  assert.equal(good.code, 0);
  assert.match(good.stdout, /Skill 格式检查通过/);
}));
