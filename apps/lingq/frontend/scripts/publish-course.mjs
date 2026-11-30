#!/usr/bin/env node
// dist-course → apps/immerso/public 原子替换（react-migration-design.md §2 L4 / W3）。
//
// 为什么不能 vite emptyOutDir 直写 public/：course 应用 app.ts 的 assertStaticRoots()
// 只查目录存在，server.mjs 的 sendFile 无 error 中间件——若 vite 直指 public/，
// 构建中途抛错（如 4806 超限、url-shape 违规）就会把线上静态面清空，失败形态
// 从 404 恶化成 500。因此产物先落 frontend/dist-course，本脚本只在构建成功后运行，
// 用「同文件系统 rename」做原子替换，旧 public/ 在任何失败路径下都逐字节保留。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const FRONTEND = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIST = path.join(FRONTEND, 'dist-course');
const PUBLIC = path.resolve(FRONTEND, '..', '..', 'immerso', 'public');
// public.prev 与 public 同目录（同文件系统）——rename 才是原子的
const PREV = `${PUBLIC}.prev`;
// 与 scripts/course-shell-plugin.ts 的 SHELL_HTML_BYTES 同值（守门常量在
// shell/lib/course-url-check.mjs 的 ['/', 4806]；改这里不改那里没有意义）。
const SHELL_HTML_BYTES = 4806;

const fail = (msg) => {
  console.error(`✗ publish-course: ${msg}`);
  process.exit(1);
};

// 前置校验：产物完整才允许替换（缺一件都视为构建未完成）
for (const rel of ['index.html', 'sw.js', 'manifest.webmanifest', 'icons', 'data/catalog/manifest.json']) {
  if (!fs.existsSync(path.join(DIST, rel))) {
    fail(`dist-course 缺少 ${rel}（course 构建未完成或 publicDir 未生效）`);
  }
}
const shellBytes = Buffer.byteLength(fs.readFileSync(path.join(DIST, 'index.html')));
if (shellBytes !== SHELL_HTML_BYTES) {
  fail(`index.html 为 ${shellBytes}B，预期 ${SHELL_HTML_BYTES}B（course-shell-plugin 的垫字节应已保证）`);
}

// Existing sessions may still request the preceding JS, manifest and objects.
// Carry immutable history and locally released assets into the staging tree.
if (fs.existsSync(PUBLIC)) {
  fs.cpSync(PUBLIC, DIST, { recursive: true, force: false, errorOnExist: false });
}
// 原子替换：public → public.prev；dist-course → public；删除 public.prev。
// 任一步失败都把 public.prev 迁回，绝不留下半替换状态。
try {
  if (fs.existsSync(PREV)) fs.rmSync(PREV, { recursive: true, force: true });
  if (fs.existsSync(PUBLIC)) fs.renameSync(PUBLIC, PREV);
} catch (err) {
  fail(`旧 public/ 无法迁出（${err.message}）——未做任何改动`);
}
try {
  fs.renameSync(DIST, PUBLIC);
} catch (err) {
  if (fs.existsSync(PREV)) fs.renameSync(PREV, PUBLIC); // 回滚
  fail(`dist-course 迁入失败，已回滚（${err.message}）`);
}
fs.rmSync(PREV, { recursive: true, force: true });

console.log(`✓ publish-course: ${path.relative(FRONTEND, DIST)} → ${path.relative(FRONTEND, PUBLIC)}（外壳 ${SHELL_HTML_BYTES}B）`);
