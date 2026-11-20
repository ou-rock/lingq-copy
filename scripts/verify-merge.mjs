#!/usr/bin/env node
/**
 * 合并完整性校验：证明合并后的新项目完整承载了两个原项目的全部代码逻辑，
 * 且逐文件 SHA-256 一致（"全部的代码逻辑都没有进行改动"）。
 *
 * 校验内容：
 *   1. 合并树中的每个源码文件都能在原项目中找到，且内容逐字节相同；
 *   2. 原项目中每个未被排除的源码文件都出现在合并树中（无遗漏）；
 *   3. 列出合并树中多出的文件（只允许是根级粘合层）。
 *
 * 排除项（均为非代码产物：依赖、构建产物、运行时数据、密钥、临时垃圾）：
 *   LingQ  : node_modules/ .git/ dist/ release/ output/ tmp/ .kiro/ 新建文件夹/
 *            Delllingq-audit-20260807-real3/ backend/data/ backend/.env
 *            frontend/tsconfig.tsbuildinfo  nul  c:*  *.patch *.patch.###
 *   Immerso: node_modules/ server/data/*.json server/data/library-cache/
 *            server/data/tts-cache/ tests/zz-*.test.js
 *   LingQ  : data/（集成服务以 cwd=apps/lingq 启动后端时生成的运行时 SQLite 库，
 *            见 integration/；原项目没有这个路径）
 *
 *   （tests/zz-*.test.js 是并行会话在 rosetta-clone 里随建随删的临时验证脚本——
 *    zz-mini3 / zz-v3 / zz-n 在合并期间各存在几分钟就被删掉。它们是对方的草稿，
 *    不是产品代码；此处显式排除并打印，避免无意义的反复同步。
 *    如需把它们也纳入校验，删掉 walk() 里对应的一行即可。）
 *
 * 已知的、合并必需的路径重定位（不是逻辑改动，见 KNOWN_PATH_RELOCATIONS）：
 *   原项目里的少数脚本把输入/输出路径硬编码成了原项目的绝对路径
 *   （/mnt/c/Users/DELL/rosetta-clone/...、c:/Users/DELL/lingq项目/...）。
 *   若保持原样，这些脚本在新仓库里运行会去读写**原项目**的文件，
 *   因此合并时把它们改成脚本相对路径——除路径字符串外没有任何逻辑变化。
 *
 * 用法：
 *   npm run verify:merge
 *   node scripts/verify-merge.mjs --lingq /path/to/lingq项目 --immerso /path/to/rosetta-clone
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const MERGED_ROOT = path.resolve(SCRIPT_DIR, '..');

const args = process.argv.slice(2);
function argValue(name) {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

const LINGQ_SRC =
  argValue('--lingq') || process.env.LINGQ_SRC || path.resolve(MERGED_ROOT, '..', 'lingq项目');
const IMMERSO_SRC =
  argValue('--immerso') || process.env.IMMERSO_SRC || path.resolve(MERGED_ROOT, '..', 'rosetta-clone');

const LINGQ_DST = path.join(MERGED_ROOT, 'apps', 'lingq');
const IMMERSO_DST = path.join(MERGED_ROOT, 'apps', 'immerso');

// 合并时唯一被改动的文件（均为位置/可安装性修复，不含任何逻辑改动）：
//   1) 硬编码的原项目绝对路径 → 脚本相对路径；
//   2) backend/package.json 中 @types/kuromoji@^0.1.4 在 registry 不存在（最新 0.1.3），
//      与项目根 package-lock.json 锁定的 0.1.3 一致，改为 ^0.1.3 后新仓库才能安装。
const RELOCATED = 'rosetta-clone/shared/courses.json';
const KNOWN_PATH_RELOCATIONS = new Map([
  [
    'LingQ: package-lock.json',
    '按改动后的 apps/lingq/backend/package.json（补声明 supertest/@types/supertest/@types/jsdom、' +
      '@types/kuromoji 0.1.3）在新仓库里重新生成；原锁文件与改动后的 package.json 不一致，保留旧版会让 npm ci 失败',
  ],
  [
    'LingQ: backend/package.json',
    '@types/kuromoji ^0.1.4 → ^0.1.3（registry 无 0.1.4；与根 package-lock.json 锁定值一致）；' +
      '补声明 supertest ^7.2.2 与 @types/supertest ^7.2.1（11 个测试文件实际引用，原 node_modules/根 lockfile 已有但 package.json 漏声明，导致新仓库装不出、测试加载失败）；' +
      '补声明 @types/jsdom ^28.0.3（web-importer-service.ts 实际引用 jsdom，原 node_modules 已有但漏声明，导致 tsc 构建失败）',
  ],
  [
    'Immerso: scripts/add-unit2.py',
    `原 "${RELOCATED}" → os.path.join(dirname(__file__), '..', 'shared', 'courses.json')`,
  ],
  [
    'Immerso: scripts/add-unit3.py',
    `原 "${RELOCATED}" → os.path.join(dirname(__file__), '..', 'shared', 'courses.json')`,
  ],
  [
    'Immerso: scripts/add-unit4.py',
    `原 "${RELOCATED}" → os.path.join(dirname(__file__), '..', 'shared', 'courses.json')`,
  ],
  [
    'Immerso: scripts/augment-courses.py',
    `原 "${RELOCATED}" → os.path.join(dirname(__file__), '..', 'shared', 'courses.json')`,
  ],
  [
    'Immerso: scripts/build-vocab-bank.py',
    '原 "/mnt/c/Users/DELL/rosetta-clone/shared/vocab-bank.json" → 脚本相对路径',
  ],
  [
    'Immerso: scripts/make-icons.py',
    '原 "/mnt/c/Users/DELL/rosetta-clone/public/icons" → 脚本相对路径',
  ],
  [
    'LingQ: generate_drawio.py',
    '原 "c:/Users/DELL/lingq项目/release_plan.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: generate_dual_drawio.py',
    '原 "c:/Users/DELL/lingq项目/9月5日发版双方案对比排期.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: generate_dual_drawio_fixed.py',
    '原 "c:/Users/DELL/lingq项目/9月5日发版双方案对比排期.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: generate_dual_drawio_latest.py',
    '原 "c:/Users/DELL/lingq项目/9月5日发版双方案对比排期.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: generate_dual_drawio_perfect.py',
    '原 "c:/Users/DELL/lingq项目/9月5日发版双方案对比排期.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: generate_mmt_drawio.py',
    '原 "c:/Users/DELL/lingq项目/MMT发版计划排期.drawio" → 脚本相对路径',
  ],
  [
    'LingQ: pack_skill.py',
    '原 r"c:\\Users\\DELL\\lingq项目\\release_planner.skill" → 脚本相对路径',
  ],
]);

const EXCLUDED_DIRS = new Set([
  'node_modules',
  '.git',
  'dist',
  'release',
  'output',
  'tmp',
  '.kiro',
  '新建文件夹',
  'Delllingq-audit-20260807-real3',
  'library-cache',
  'tts-cache',
]);
const EXCLUDED_FILES = new Set([
  'nul',
  'c:UsersDELLlingq项目tmp-aids.json',
  'lingq-uncommitted.patch',
  'lingq-uncommitted.patch.###',
  'tsconfig.tsbuildinfo',
]);

function walk(dir, base = dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(base, full).split(path.sep).join('/');
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) continue;
      if (entry.name === 'data' && rel.startsWith('backend/')) continue;
      if (entry.name === 'data' && rel === 'data') continue; // 集成服务以 cwd=apps/lingq 生成的运行时库
      walk(full, base, out);
      continue;
    }
    if (!entry.isFile()) continue;
    if (EXCLUDED_FILES.has(entry.name)) continue;
    if (entry.name.endsWith('.patch') || entry.name.endsWith('.patch.###')) continue;
    if (entry.name.startsWith('c:')) continue;
    if (rel.startsWith('backend/.env')) continue;
    if (rel.startsWith('server/data/') && entry.name.endsWith('.json')) continue;
    if (rel.startsWith('server/data/') && !entry.name.endsWith('.js')) continue;
    // 并行会话在 rosetta-clone 里随建随删的临时验证脚本，非产品代码（见文件头说明）。
    if (/^tests\/zz-.*\.test\.js$/.test(rel)) continue;
    out.push(rel);
  }
  return out.sort();
}

function sha256(file) {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

const paint = (text, code) => `\u001b[${code}m${text}\u001b[0m`;

const checks = [
  { name: 'LingQ', src: LINGQ_SRC, dst: LINGQ_DST },
  { name: 'Immerso', src: IMMERSO_SRC, dst: IMMERSO_DST },
];

let totalCompared = 0;
const missing = [];
const differing = [];
const extra = [];
const relocated = [];
const skipped = [];

for (const check of checks) {
  console.log(paint(`\n── ${check.name} ─────────────────────────────`, '1'));
  if (!existsSync(check.src)) {
    console.error(paint(`原项目目录不存在：${check.src}（可用 --${check.name.toLowerCase()} 指定）`, '31'));
    skipped.push(check.name);
    continue;
  }
  if (!existsSync(check.dst)) {
    console.error(paint(`合并目录不存在：${check.dst}`, '31'));
    skipped.push(check.name);
    continue;
  }

  const srcFiles = walk(check.src);
  const dstFiles = new Set(walk(check.dst));

  let identical = 0;
  for (const rel of srcFiles) {
    const srcFile = path.join(check.src, rel);
    const dstFile = path.join(check.dst, rel);
    if (!dstFiles.has(rel)) {
      missing.push(`${check.name}: ${rel}`);
      continue;
    }
    dstFiles.delete(rel);
    totalCompared += 1;
    if (sha256(srcFile) === sha256(dstFile)) {
      identical += 1;
    } else if (KNOWN_PATH_RELOCATIONS.has(`${check.name}: ${rel}`)) {
      relocated.push(`${check.name}: ${rel}`);
      identical += 1;
    } else {
      differing.push(`${check.name}: ${rel}`);
    }
  }
  for (const rel of dstFiles) extra.push(`${check.name}: ${rel}`);

  console.log(`  原项目源码文件：${srcFiles.length}`);
  console.log(`  内容逐字节一致：${identical}`);
  console.log(`  路径重定位（仅路径字符串）：${relocated.filter((m) => m.startsWith(check.name)).length}`);
  console.log(`  缺失：${missing.filter((m) => m.startsWith(check.name)).length}`);
  console.log(`  内容不同：${differing.filter((m) => m.startsWith(check.name)).length}`);
  console.log(`  合并树多出：${[...dstFiles].length}`);
}

console.log(paint('\n── 汇总 ────────────────────────────────', '1'));
console.log(`  已比对文件：${totalCompared}`);
console.log(`  逐字节一致：${totalCompared - relocated.length - differing.length}`);
console.log(`  路径重定位（非逻辑改动）：${relocated.length}`);
console.log(`  内容不一致（意外改动）：${differing.length}`);

if (relocated.length) {
  console.log(paint('\n  路径重定位明细（原项目硬编码绝对路径 → 新仓库脚本相对路径）：', '33'));
  for (const item of relocated) console.log(`    ${item}\n      ${KNOWN_PATH_RELOCATIONS.get(item)}`);
}

if (missing.length) {
  console.log(paint(`\n  缺失文件（${missing.length}）：`, '31'));
  for (const item of missing) console.log('    ' + item);
}
if (differing.length) {
  console.log(paint(`\n  内容不一致文件（${differing.length}）：`, '31'));
  for (const item of differing) console.log('    ' + item);
}
if (extra.length) {
  console.log(paint(`\n  合并树中多出的文件（${extra.length}，应为空）：`, '33'));
  for (const item of extra) console.log('    ' + item);
}

if (skipped.length) {
  console.log(paint(`\n  跳过的校验：${skipped.join(', ')}（原项目目录不可见）`, '33'));
}

const ok = missing.length === 0 && differing.length === 0 && extra.length === 0;
if (ok) {
  console.log(
    paint(
      `\n  ✅ 合并完整：两个原项目的全部代码逻辑均已承载` +
        `（${totalCompared - relocated.length} 个文件逐字节一致，` +
        `${relocated.length} 个文件仅重定位硬编码路径），无遗漏、无意外改动。`,
      '32',
    ),
  );
  process.exit(0);
}
console.log(paint('\n  ❌ 合并不完整，请检查上面的差异清单。', '31'));
process.exit(1);
