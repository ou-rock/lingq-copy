#!/usr/bin/env node
/**
 * 合并项目统一生产入口（先构建，再以产物启动）。
 *
 *   - LingQ 后端 API       http://127.0.0.1:3001   (apps/lingq/backend/dist/index.js)
 *   - LingQ 前端 (preview) http://127.0.0.1:5173   (apps/lingq/frontend/dist，/api 代理到 3001)
 *   - 沉浸语 Immerso       http://127.0.0.1:3210   (apps/immerso，零构建直接伺服 public/)
 *
 * 用法：
 *   npm start                 # 构建 + 启动全部
 *   npm start -- --skip build # 不重新构建，直接启动已有产物
 */

import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINGQ = path.join(ROOT, 'apps', 'lingq');
const IMMERSO = path.join(ROOT, 'apps', 'immerso');

const args = process.argv.slice(2);
const runBuild = !args.includes('--skip') && !args.includes('--skip-build');

const paint = (text, color) => `\u001b[${color}m${text}\u001b[0m`;

if (runBuild) {
  console.log(paint('── 构建 LingQ（backend tsc + frontend vite）──', '1'));
  for (const script of ['build:backend', 'build:frontend']) {
    const result = spawnSync('npm', ['run', script, '--prefix', LINGQ], { stdio: 'inherit' });
    if (result.status !== 0) {
      console.error(paint(`构建失败（${script}），已中止启动。`, '31'));
      process.exit(result.status ?? 1);
    }
  }
}

const SERVICES = [
  {
    key: 'lingq-backend',
    label: 'lingq:api',
    cwd: LINGQ,
    cmd: 'npm run start --workspace=backend',
    url: 'http://127.0.0.1:3001',
    color: '36',
  },
  {
    key: 'lingq-frontend',
    label: 'lingq:web',
    cwd: LINGQ,
    cmd: 'npm run preview --workspace=frontend',
    url: 'http://127.0.0.1:5173',
    color: '35',
  },
  {
    key: 'immerso',
    label: 'immerso',
    cwd: IMMERSO,
    cmd: 'npm start',
    url: 'http://127.0.0.1:3210',
    color: '33',
  },
];

console.log(paint('── 合并项目生产模式（lingq-rosetta-platform）──────────────', '1'));
for (const service of SERVICES) {
  console.log(`  ${paint(service.label, service.color)}  ${service.url}`);
}

const children = [];
let shuttingDown = false;

function killTree(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32' && child.pid) {
    spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { shell: true, stdio: 'ignore' });
  } else if (child.pid) {
    try {
      process.kill(-child.pid, 'SIGTERM');
    } catch {
      child.kill('SIGTERM');
    }
  }
}

function shutdown(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) killTree(child);
  setTimeout(() => process.exit(code), 300);
}

for (const service of SERVICES) {
  const child = spawn(service.cmd, {
    cwd: service.cwd,
    shell: true,
    detached: process.platform !== 'win32',
    env: process.env,
  });
  children.push(child);

  const prefix = paint(`[${service.label}]`, service.color);
  const write = (target) => (chunk) => {
    target.write(prefix + ' ' + String(chunk).replace(/\n(?!$)/g, `\n${prefix} `));
  };
  child.stdout?.on('data', write(process.stdout));
  child.stderr?.on('data', write(process.stderr));

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(paint(`[${service.label}] 已退出 (code=${code} signal=${signal})`, '31'));
    if (code) shutdown(code);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => shutdown(0));
}
