#!/usr/bin/env node
/**
 * 合并项目统一开发入口。
 *
 * 一条命令同时拉起三个互不冲突的服务（代码逻辑与原项目完全一致，仅在此处编排）：
 *   - LingQ 后端 API      http://127.0.0.1:3001   (apps/lingq/backend)
 *   - LingQ 前端 (vite)   http://127.0.0.1:5173   (apps/lingq/frontend，/api 代理到 3001)
 *   - 沉浸语 Immerso      http://127.0.0.1:3210   (apps/immerso)
 *
 * 依赖安装：npm run setup（两个应用各自安装，见 README「安装」）。
 *
 * 用法：
 *   npm run dev                      # 全部启动
 *   npm run dev -- --only immerso    # 只启动 Immerso
 *   npm run dev -- --skip lingq-web  # 除 LingQ 前端外全部启动
 */

import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SERVICES = [
  {
    key: 'lingq-backend',
    label: 'lingq:api',
    cwd: path.join(ROOT, 'apps', 'lingq'),
    cmd: 'npm run dev --workspace=backend',
    url: 'http://127.0.0.1:3001',
    color: '36',
  },
  {
    key: 'lingq-frontend',
    label: 'lingq:web',
    cwd: path.join(ROOT, 'apps', 'lingq'),
    cmd: 'npm run dev --workspace=frontend',
    url: 'http://127.0.0.1:5173',
    color: '35',
  },
  {
    key: 'immerso',
    label: 'immerso',
    cwd: path.join(ROOT, 'apps', 'immerso'),
    cmd: 'npm start',
    url: 'http://127.0.0.1:3210',
    color: '33',
  },
];

const args = process.argv.slice(2);
const onlyIndex = args.indexOf('--only');
const skipIndex = args.indexOf('--skip');
const only = onlyIndex >= 0 ? args[onlyIndex + 1]?.split(',').map((s) => s.trim()).filter(Boolean) : null;
const skip = skipIndex >= 0 ? args[skipIndex + 1]?.split(',').map((s) => s.trim()).filter(Boolean) : [];

const selected = SERVICES.filter((s) => (!only || only.includes(s.key)) && !skip.includes(s.key));

if (selected.length === 0) {
  console.error('没有匹配的服务。可用 key：' + SERVICES.map((s) => s.key).join(', '));
  process.exit(1);
}

const paint = (text, color) => `\u001b[${color}m${text}\u001b[0m`;

console.log(paint('── 合并项目开发模式（lingq-rosetta-platform）──────────────', '1'));
for (const service of selected) {
  console.log(`  ${paint(service.label, service.color)}  ${service.url}   [${service.cmd}]`);
}
console.log(paint('按 Ctrl+C 停止全部服务', '2'));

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

for (const service of selected) {
  const child = spawn(service.cmd, {
    cwd: service.cwd,
    shell: true,
    detached: process.platform !== 'win32',
    env: process.env,
  });
  children.push(child);

  const prefix = paint(`[${service.label}]`, service.color);
  const writeOut = (chunk) => {
    process.stdout.write(prefix + ' ' + String(chunk).replace(/\n(?!$)/g, `\n${prefix} `));
  };
  const writeErr = (chunk) => {
    process.stderr.write(prefix + ' ' + String(chunk).replace(/\n(?!$)/g, `\n${prefix} `));
  };

  child.stdout?.on('data', writeOut);
  child.stderr?.on('data', writeErr);

  child.on('exit', (code, signal) => {
    if (shuttingDown) return;
    console.error(paint(`[${service.label}] 已退出 (code=${code} signal=${signal})`, '31'));
    if (code) shutdown(code);
  });

  child.on('error', (error) => {
    console.error(paint(`[${service.label}] 启动失败: ${error.message}`, '31'));
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => shutdown(0));
}
