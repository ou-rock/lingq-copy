// 原生模块平台校验：node_modules 不跨 OS 共享（better-sqlite3/rollup 等原生绑定
// 按平台编译）。在另一套 OS 里装过的树，本机启动时会在 vite/ts-node-dev/DB 加载时才
// 报难懂的 MODULE_NOT_FOUND / ENOENT——这里在启动前快检，失败时给出可操作的提示。
//
// 用法：node scripts/check-native.mjs（dev-all.mjs 启动时自动调用；不匹配 exit 1）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const LINGQ = path.join(REPO, 'apps', 'lingq');
const BIN = path.join(LINGQ, 'node_modules', '.bin');
const SQLITE = path.join(LINGQ, 'node_modules', 'better-sqlite3', 'build', 'Release', 'better_sqlite3.node');

const problems = [];

function fileMagic(p) {
  try {
    const fd = fs.openSync(p, 'r');
    const buf = Buffer.alloc(4);
    fs.readSync(fd, buf, 0, 4, 0);
    fs.closeSync(fd);
    return buf.toString('hex');
  } catch {
    return null;
  }
}

if (!fs.existsSync(path.join(LINGQ, 'node_modules'))) {
  problems.push('apps/lingq/node_modules 不存在——请先运行 npm run setup');
} else {
  if (process.platform === 'win32') {
    // Windows：npm 会生成 .bin\*.cmd；缺失说明树是别的 OS 装的
    if (!fs.existsSync(path.join(BIN, 'vite.cmd'))) {
      problems.push('apps/lingq/node_modules 缺少 .bin\\vite.cmd——疑似在 WSL/Linux 侧安装的树，Windows 无法使用');
    }
    if (fs.existsSync(SQLITE)) {
      const magic = fileMagic(SQLITE);
      if (magic && magic !== '4d5a9000') { // MZ = PE
        problems.push(`better_sqlite3.node 不是 Windows 二进制（magic=${magic}）——请重装`);
      }
    }
  } else {
    // Linux/macOS：需要无扩展名 sh 启动器与匹配魔数的原生模块
    if (!fs.existsSync(path.join(BIN, 'vite'))) {
      problems.push('apps/lingq/node_modules 缺少 .bin/vite——疑似在 Windows 侧安装的树，本机无法使用');
    }
    if (fs.existsSync(SQLITE)) {
      const magic = fileMagic(SQLITE);
      const want = process.platform === 'darwin' ? ['cffaedfe', 'cfaedfe', 'cafebabe'] : ['7f454c46']; // Mach-O / ELF
      if (magic && !want.includes(magic)) {
        problems.push(`better_sqlite3.node 不是本机平台二进制（magic=${magic}，期望 ${want.join('/')}）——请重装`);
      }
    }
    if (!fs.existsSync(path.join(REPO, 'node_modules', '@langrock', 'shared', 'index.js'))
      && !fs.existsSync(path.join(LINGQ, 'node_modules', '@langrock', 'shared', 'index.js'))) {
      problems.push('共享内核 @langrock/shared 链接缺失——请运行 node scripts/link-shared.mjs 或 npm run setup');
    }
  }

  // rollup 原生包（vite 的真正的平台绑定）：装错 OS 时 vite 报难懂的
  // rollup/dist/native.js MODULE_NOT_FOUND。按平台检查对应可选依赖是否存在。
  const ROLLUP_NATIVE = {
    win32: ['rollup-win32-x64-msvc', 'rollup-win32-x64-gnu', 'rollup-win32-ia32-msvc', 'rollup-win32-arm64-msvc'],
    linux: ['rollup-linux-x64-gnu', 'rollup-linux-x64-musl', 'rollup-linux-arm64-gnu', 'rollup-linux-riscv64-gnu', 'rollup-linux-s390x-gnu', 'rollup-linux-loong64-gnu'],
    darwin: ['rollup-darwin-x64', 'rollup-darwin-arm64'],
  }[process.platform] || [];
  const rollupDir = path.join(LINGQ, 'node_modules', '@rollup');
  if (ROLLUP_NATIVE.length) {
    let installed = [];
    try { installed = fs.readdirSync(rollupDir); } catch { /* 目录不存在 */ }
    const foreign = installed.filter((d) => d.startsWith('rollup-') && !ROLLUP_NATIVE.includes(d));
    if (foreign.length && !installed.some((d) => ROLLUP_NATIVE.includes(d))) {
      problems.push(`@rollup 原生包是别的平台的（装了 ${foreign.join(', ')}）——vite 无法启动，请重装`);
    }
  }
}

if (problems.length) {
  process.stderr.write('\n✗ 依赖与当前操作系统不匹配：\n');
  for (const p of problems) process.stderr.write(`  · ${p}\n`);
  process.stderr.write('\n处理：在本机执行 npm run setup（node_modules 不跨 OS 共享）。\n');
  process.stderr.write('若两个环境（Windows/WSL）交替使用同一工作树，每次切换后都需要在当次使用的一侧重装。\n\n');
  process.exit(1);
}
process.stdout.write('✓ 依赖平台校验通过\n');
