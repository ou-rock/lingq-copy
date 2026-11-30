// 共享内核链接修复：为三个消费方建立 node_modules/@langrock/shared → packages/shared。
//
// 为什么需要：reader 后端（TypeScript→CJS）与 reader 前端（tsc 类型检查）按包名
// '@langrock/shared' 解析——tsc 的 rootDir/outDir 限制使相对路径导入不可行，
// 必须走 node_modules。shell 与 course 的纯 JS 消费方已改用相对导入，不依赖本脚本；
// 本脚本是给包名解析方的跨平台兜底（WSL 里 ln -s 建的符号链接，Windows 原生
// Node 可能不跟随；Windows 用 junction，无需管理员权限）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TARGETS = [
  path.join(ROOT, 'apps', 'lingq', 'node_modules', '@langrock', 'shared'),
  path.join(ROOT, 'apps', 'immerso', 'node_modules', '@langrock', 'shared'),
  path.join(ROOT, 'shell', 'node_modules', '@langrock', 'shared'),
];

for (const link of TARGETS) {
  const rel = path.relative(path.dirname(link), path.join(ROOT, 'packages', 'shared'));
  fs.mkdirSync(path.dirname(link), { recursive: true });
  try {
    const stat = fs.lstatSync(link);
    if (stat.isSymbolicLink() || stat.isDirectory()) {
      // 已存在（npm file: 依赖建的链接或此前的手动链接）：验证可用即跳过
      try {
        fs.accessSync(path.join(link, 'index.js'));
        process.stdout.write(`✓ 已就绪 ${path.relative(ROOT, link)}\n`);
        continue;
      } catch { /* 链接损坏，重建 */ }
    }
    fs.rmSync(link, { recursive: true, force: true });
  } catch { /* 不存在，直接建 */ }
  try {
    fs.symlinkSync(rel, link, process.platform === 'win32' ? 'junction' : 'dir');
    process.stdout.write(`✓ 已创建 ${path.relative(ROOT, link)} → ${rel}\n`);
  } catch (err) {
    process.stderr.write(`⚠ 无法创建 ${path.relative(ROOT, link)}：${err.message}\n`);
    process.stderr.write('  请手动执行：npm install --prefix apps/lingq（file: 依赖会建立链接）\n');
  }
}
