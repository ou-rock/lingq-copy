// langRock 开发编排：一条命令拉起统一入口。
//
// 进程拓扑（浏览器只面向 http://127.0.0.1:4310 一个 origin）：
//   shell   :4310  统一网关（挂载 course 于 /course；reader 视 dist 是否就绪选择
//                  进程内挂载或代理到 reader-api；非 API 的 /reader/* 代理到 reader-web）
//   reader-api :3001  reader 后端（ts-node-dev，仅 dev 需要）
//   reader-web :5173  reader 前端 Vite dev server（base=/reader/，仅 dev 需要）
// course 后端在 dev 下由 shell 进程内挂载（与生产同一路径），不再单独占端口。
import { spawn, spawnSync } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmInvocation } from './npm-invocation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 端口预检：共享工作树 + WSL/Windows 镜像网络下，另一侧（或上次运行）的进程
// 占着 4310/5173/3001 时，各服务会报难懂的 EADDRINUSE——提前告知占用者与处理方式。
function portInUse(port) {
  return new Promise((resolve) => {
    const socket = net.connect(port, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => resolve(false));
  });
}

const PORTS = [
  { port: 4310, who: 'langRock 网关（shell）', hint: '另一套 langRock 正在跑？先停掉它，或 LANGROCK_PORT=其他端口' },
  { port: 5173, who: 'reader 前端（vite）', hint: '上次运行的 vite 残留？Windows: netstat -ano | findstr :5173 → taskkill /PID <pid> /F；WSL: ss -tlnp | grep :5173 → kill <pid>' },
  { port: 3001, who: 'reader 后端（reader-api）', hint: '并行会话/上次运行的 reader-api 残留？可 `npm run dev -- --skip reader-api` 复用已在跑的实例（同代码）' },
];
const busy = [];
for (const p of PORTS) {
  if (await portInUse(p.port)) busy.push(p);
}
if (busy.length) {
  process.stdout.write('\n⚠ 以下端口已被占用（共享工作树/镜像网络下的常见冲突）：\n');
  for (const p of busy) process.stdout.write(`  · :${p.port} ${p.who} —— ${p.hint}\n`);
  process.stdout.write('\n仍尝试启动（冲突的服务会各自失败）……\n\n');
}

// 启动前平台校验：node_modules 不跨 OS 共享，错配时 fail-fast 并给出提示
// （否则要到 vite/ts-node-dev/DB 加载时才报难懂的 MODULE_NOT_FOUND）。
{
  const { status } = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'check-native.mjs')], {
    cwd: ROOT, stdio: 'inherit',
  });
  if (status !== 0) process.exit(status ?? 1);
}

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1] : null;
const skip = args.includes('--skip') ? args[args.indexOf('--skip') + 1] : null;


const SERVICES = [
  { name: 'reader-api', npmArgs: ['run', 'dev:backend', '--prefix', 'apps/lingq'] },
  { name: 'reader-web', npmArgs: ['run', 'dev:frontend', '--prefix', 'apps/lingq'] },
  { name: 'shell', npmArgs: ['run', 'dev:shell'], env: { LANGROCK_DEV: '1' } },
];

const selected = SERVICES.filter((s) => (!only || s.name === only) && s.name !== skip);

// course 后端已并入 reader 后端：源码在 apps/lingq/backend/src/course，shell 在 dev 下
// 也是进程内 require dist/course/app.js（与生产同一路径，不再有 ESM 源码直载的老路）。
// 因此拉起 shell 之前必须先构建 backend，否则 /course 整块报「产物缺失」。
if (selected.some((s) => s.name === 'shell')) {
  process.stdout.write('\n=== 构建 reader 后端（course 现由其进程内挂载） ===\n');
  const inv = npmInvocation(['run', 'build:backend', '--prefix', 'apps/lingq']);
  const { status } = spawnSync(inv.cmd, inv.args, { cwd: ROOT, stdio: 'inherit' });
  if (status !== 0) {
    process.stderr.write('\n后端构建失败：/course 需要 apps/lingq/backend/dist/course/app.js。\n');
    process.exit(status ?? 1);
  }
}

const children = selected.map((svc) => {
  const inv = npmInvocation(svc.npmArgs);
  const child = spawn(inv.cmd, inv.args, {
    cwd: ROOT,
    env: { ...process.env, ...(svc.env || {}) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const tag = `[${svc.name}]`.padEnd(13);
  const pipe = (stream, out) => {
    stream.setEncoding('utf8');
    let buffer = '';
    stream.on('data', (chunk) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';
      for (const line of lines) if (line.trim()) out.write(`${tag} ${line}\n`);
    });
  };
  pipe(child.stdout, process.stdout);
  pipe(child.stderr, process.stderr);
  child.on('exit', (code) => {
    process.stdout.write(`${tag} exited(${code})\n`);
    shutdown(code ?? 1);
  });
  return child;
});

let shuttingDown = false;
// Windows 上杀 npm-cli 的 node 进程杀不掉其 workspace 子进程——用 taskkill 杀整树。
function killChild(child) {
  if (process.platform === 'win32') {
    try {
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { stdio: 'ignore', shell: true });
    } catch { /* 进程已退出 */ }
  } else if (child.exitCode === null) {
    child.kill('SIGTERM');
  }
}
function shutdown(exitCode = 0) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) killChild(child);
  }
  process.exit(exitCode);
}
process.on('SIGINT', () => shutdown());
process.on('SIGTERM', () => shutdown());

process.stdout.write('langRock dev: 统一入口 http://127.0.0.1:4310\n');
process.stdout.write(`  启动: ${selected.map((s) => s.name).join(', ')}\n`);
