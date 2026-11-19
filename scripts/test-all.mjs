#!/usr/bin/env node
/**
 * 依次跑完两个应用的全部测试，并给出合并报表（不会因为第一个失败就跳过第二个）。
 *
 *   LingQ    : 后端 vitest + 前端 vitest（apps/lingq 根脚本）
 *   Immerso  : node --test（apps/immerso）
 *
 * 退出码：任一套件失败即为 1。
 */

import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SUITES = [
  { name: 'LingQ（后端 + 前端）', prefix: path.join(ROOT, 'apps', 'lingq') },
  { name: 'Immerso', prefix: path.join(ROOT, 'apps', 'immerso') },
];

const paint = (text, code) => `\u001b[${code}m${text}\u001b[0m`;
const results = [];

for (const suite of SUITES) {
  console.log(paint(`\n━━━ ${suite.name} ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━`, '1'));
  const run = spawnSync('npm', ['test', '--prefix', suite.prefix], { stdio: 'inherit' });
  const code = run.status ?? 1;
  results.push({ name: suite.name, code });
  console.log(paint(`━━━ ${suite.name} 退出码 ${code} ━━━`, code === 0 ? '32' : '31'));
}

console.log(paint('\n── 测试汇总 ─────────────────────────────────', '1'));
for (const result of results) {
  console.log(`  ${result.code === 0 ? paint('✅ 通过', '32') : paint('❌ 失败', '31')}  ${result.name}`);
}

const failed = results.filter((r) => r.code !== 0);
if (failed.length === 0) {
  console.log(paint('\n全部测试套件通过。', '32'));
  process.exit(0);
}
console.log(paint(`\n${failed.length} 个套件失败。`, '31'));
process.exit(1);
