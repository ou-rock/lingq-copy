// dev-all.mjs 冒烟自检：参数分支 + 构建门禁 + 语法。
//
// 背景：重构时「先构建 reader 后端」的代码块被插到 `const selected` 之前，导致
// selected 重复声明、`npm run dev` 直接 SyntaxError（F-08）。那是纯粹的静态错误，
// 任何运行期测试都跑不到——所以这里用 `node --check` + 干跑分支来守门。
//
// 干跑手法：把 npm_execpath 指向一个桩脚本。dev-all 用 npmInvocation() 派生所有
// 命令，桩收到的是 (args)，立刻退出——既验证了「派生的是哪条命令」，又不会真的
// 拉起 vite/ts-node-dev/shell。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEV_ALL = path.join(ROOT, 'scripts', 'dev-all.mjs');

// 桩 npm：记录被派生的参数后立刻成功退出。
const STUB = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dev-all-stub-')), 'stub-npm.mjs');
fs.writeFileSync(STUB, "console.log('[stub] ' + process.argv.slice(2).join(' '));\nprocess.exit(Number(process.env.LANGROCK_STUB_EXIT_CODE));\n");

function run(args, stubExitCode = 0) {
  return spawnSync(process.execPath, [DEV_ALL, ...args], {
    cwd: ROOT,
    env: { ...process.env, npm_execpath: STUB, LANGROCK_STUB_EXIT_CODE: String(stubExitCode) },
    encoding: 'utf8',
    timeout: 60_000,
  });
}

test('dev-all.mjs 语法正确（F-08 回归：selected 不得重复声明）', () => {
  const { status, stderr } = spawnSync(process.execPath, ['--check', DEV_ALL], { encoding: 'utf8' });
  assert.equal(status, 0, `node --check 失败：${stderr}`);
});

test('空 selection（--only 不存在的服务）干净退出，不触发构建', () => {
  const { status, stdout, stderr } = run(['--only', 'nonexistent-service']);
  assert.equal(status, 0, `应干净退出；stderr=${stderr}`);
  assert.doesNotMatch(stdout, /构建 reader 后端/, '空 selection 不应触发后端构建');
  assert.match(stdout, /启动:\s*$/, '应报告空启动列表');
});

test('--only shell 触发后端构建（course 需 dist 产物）', () => {
  const { stdout } = run(['--only', 'shell']);
  assert.match(stdout, /构建 reader 后端/, '选中 shell 必须先构建 reader 后端');
  assert.match(stdout, /\[stub\] run build:backend --prefix apps\/lingq/, '构建命令应为 build:backend');
  assert.match(stdout, /启动: shell/);
});

test('--only reader-web 不触发后端构建', () => {
  const { stdout } = run(['--only', 'reader-web']);
  assert.doesNotMatch(stdout, /构建 reader 后端/, '未选 shell 时不应构建后端');
  assert.match(stdout, /\[stub\] run dev:frontend --prefix apps\/lingq/);
  assert.match(stdout, /启动: reader-web/);
});

test('选中的开发服务失败时将其退出码返回给调用者', () => {
  assert.equal(run(['--only', 'reader-web'], 7).status, 7);
});

test('--skip 剔除单个服务后仍能启动剩余服务', () => {
  // 注意：--skip 只取一个值（args.indexOf('--skip') + 1），与端口提示里的
  // `npm run dev -- --skip reader-api` 用法一致；多个 --skip 不会叠加。
  const { status, stdout } = run(['--skip', 'shell']);
  assert.equal(status, 0);
  assert.doesNotMatch(stdout, /构建 reader 后端/, 'shell 被 skip 后不应构建');
  assert.match(stdout, /启动: reader-api, reader-web/, 'shell 被 skip，剩 reader-api + reader-web');
});
