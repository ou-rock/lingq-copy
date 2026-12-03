import test from 'node:test';
import assert from 'node:assert/strict';
import { scanStagedDiff, isForbiddenPath, isPlaceholderValue, main } from './scan-staged.mjs';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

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

function diffFor(file, addedLines, start = 1) {
  return [
    `diff --git a/${file} b/${file}`,
    `--- a/${file}`,
    `+++ b/${file}`,
    `@@ -0,0 +${start},${addedLines.length} @@`,
    ...addedLines.map((line) => `+${line}`),
    '',
  ].join('\n');
}

test('isForbiddenPath 拒绝 var/ 与 .env', () => {
  assert.equal(isForbiddenPath('var/x'), true);
  assert.equal(isForbiddenPath('.env'), true);
  assert.equal(isForbiddenPath('apps/foo/.env'), true);
  assert.equal(isForbiddenPath('.env.example'), false);
  assert.equal(isForbiddenPath('README.md'), false);
});

test('scanStagedDiff 抓住 sk- 密钥、环境变量和 PEM，且不回显值', () => {
  const sk = 'sk-' + 'abcdefghijklmnop';
  const envVal = 'real-secret-value' + '-not-placeholder';
  const pem = '-----BEGIN ' + 'PRIVATE KEY-----';
  const assigned = ['DEEPSEEK_' + 'API_KEY', envVal].join('=');
  const text = [
    diffFor('src/config.js', [
      `const key = '${sk}';`,
      assigned,
      pem,
    ]),
  ].join('\n');
  const findings = scanStagedDiff(text);
  assert.deepEqual(findings.map((f) => f.rule).sort(), ['api-key-env', 'pem-private-key', 'sk-key']);
  const rendered = capture(() => main(['--diff-file', writeTemp(text)]));
  assert.equal(rendered.code, 1);
  assert.doesNotMatch(rendered.stderr, new RegExp(sk));
  assert.doesNotMatch(rendered.stderr, new RegExp(envVal));
  assert.match(rendered.stderr, /命中规则 sk-key/);
});

test('假值与 .env.example 放行；var 路径拒绝', () => {
  assert.equal(isPlaceholderValue('sk-test-fake-key'), true);
  const live = 'sk-live-' + 'should-be-ok-in-example';
  const ok = scanStagedDiff(diffFor('docs/.env.example', [
    ['DEEPSEEK_' + 'API_KEY', live].join('='),
    'const demo = "sk-test-fake-key";',
  ]));
  assert.deepEqual(ok, []);

  const fakeInSrc = scanStagedDiff(diffFor('src/demo.test.js', [
    "const demo = 'sk-test-fake-key';",
    ['ARK_' + 'API_KEY', 'your-key-here'].join('='),
  ]));
  assert.deepEqual(fakeInSrc, []);

  const forbidden = scanStagedDiff(diffFor('var/ai.json', ['{}']));
  assert.equal(forbidden[0].rule, 'forbidden-path');
});

function writeTemp(text) {
  const file = path.join(os.tmpdir(), `langrock-diff-${process.pid}-${Date.now()}.diff`);
  fs.writeFileSync(file, text);
  return file;
}
