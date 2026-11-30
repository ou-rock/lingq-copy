// langRock 生产编排：构建后用产物启动——单一进程（shell）承载全部三个模块。
//   shell :4310  进程内挂载 reader（backend/dist 构建产物 + frontend/dist 静态产物）
//              与 course（server 应用 + public 静态产物），外加 /api/v1/* 统一能力。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmInvocation } from './npm-invocation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const skipBuild = args.includes('--skip');


function run(npmArgs, label) {
  const inv = npmInvocation(npmArgs);
  return new Promise((resolve, reject) => {
    const child = spawn(inv.cmd, inv.args, { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`${label} 退出码 ${code}`))));
  });
}

function missingArtifacts() {
  const checks = [
    ['apps/lingq/backend/dist/server.js', 'reader 后端构建产物（npm run build:backend）'],
    // course 后端已并入 reader 后端：shell 进程内 require 它，缺了 /course 整块不可用
    ['apps/lingq/backend/dist/course/app.js', 'course 后端构建产物（npm run build:backend）'],
    ['apps/lingq/frontend/dist/index.html', 'reader 前端构建产物（npm run build:frontend）'],
  ];
  return checks.filter(([p]) => !fs.existsSync(path.join(ROOT, p)));
}

if (!skipBuild) {
  process.stdout.write('[langrock] 构建 reader 后端 + 前端…\n');
  await run(['run', 'build'], 'build');
} else {
  const missing = missingArtifacts();
  if (missing.length) {
    for (const [p, hint] of missing) {
      process.stderr.write(`[langrock] 缺少 ${p}：${hint}\n`);
    }
    process.exit(1);
  }
}

process.stdout.write('[langrock] 启动统一进程 shell → http://127.0.0.1:4310\n');
const inv = npmInvocation(['run', 'start', '--prefix', 'shell']);
const child = spawn(inv.cmd, inv.args, { cwd: ROOT, stdio: 'inherit', env: process.env });
child.on('exit', (code) => process.exit(code ?? 0));

function stopTree() {
  if (process.platform === 'win32') {
    spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', shell: true });
  } else {
    child.kill('SIGTERM');
  }
  process.exit(0);
}
process.on('SIGINT', stopTree);
process.on('SIGTERM', stopTree);
