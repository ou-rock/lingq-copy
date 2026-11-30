// langRock 统一测试入口：四套测试依序执行，任一失败即整体失败。
//   reader（原 LingQ）  vitest：后端 42 文件 / 585 用例 + 前端 13 文件 / 97 用例
//                        （course React 化后，原 Immerso 的 9 套件 + 4 个守卫套件
//                         已 port 进 frontend vitest，随 reader 前端套件一起跑）
//   dev 编排冒烟（dev-all 语法 + 参数分支 + 构建门禁）
//   course URL 自检（端点面 + 静态别名 + 404 信封）
//   shell              API 契约自检：shared/contract 路由表逐条断言已注册
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmInvocation } from './npm-invocation.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');


const SUITES = [
  { name: 'reader（LingQ 血统 vitest 后端+前端；含 course React 化后 port 的全部套件）', invoke: npmInvocation(['test', '--prefix', 'apps/lingq']) },
  { name: 'dev 编排冒烟', cmd: process.execPath, args: ['--test', 'scripts/dev-all-smoke.test.mjs', 'scripts/npm-invocation.test.mjs'] },
  { name: '聚合复习来源状态', cmd: process.execPath, args: ['--test', 'scripts/review-today.test.mjs'] },
  { name: '桌面外观持久化', cmd: process.execPath, args: ['--test', 'apps/lingq/desktop/appearance.test.cjs'] },
  { name: 'course URL 自检（端点面 + 静态别名 + 404 信封）', cmd: process.execPath, args: ['shell/lib/course-url-check.mjs'] },
  { name: 'shell（API 契约自检）', cmd: process.execPath, args: ['shell/lib/contract-check.mjs'] },
  { name: 'Bug 录制与回放接口', cmd: process.execPath, args: ['--test', 'shell/lib/bug-capture.test.mjs'] },
  { name: '字幕导入与阅读课程归属', cmd: process.execPath, args: ['--test', 'scripts/subtitle-import.test.mjs'] },
];

let failed = 0;
for (const suite of SUITES) {
  process.stdout.write(`\n=== ${suite.name} ===\n`);
  const { cmd, args: cmdArgs } = suite.invoke || suite;
  const code = await new Promise((resolve) => {
    const child = spawn(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', resolve);
  });
  if (code !== 0) {
    failed += 1;
    process.stderr.write(`✗ ${suite.name} 失败（退出码 ${code}）\n`);
  } else {
    process.stdout.write(`✓ ${suite.name} 通过\n`);
  }
}

if (failed > 0) {
  process.stderr.write(`\n${failed} 套测试失败\n`);
  process.exit(1);
}
process.stdout.write('\n全部测试通过\n');
