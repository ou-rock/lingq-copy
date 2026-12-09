// langRock 统一测试入口：各套件依序执行，对照 known-failures 棘轮基线，
// 并在全部套件前后比较 git 工作区增量，防止测试污染源码树。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { npmInvocation } from './npm-invocation.mjs';
import {
  compareFailures,
  formatCompareErrors,
  hasCompareFailures,
  loadBaseline,
  parseVitestJson,
} from './guardrails/failure-baseline.mjs';
import { diffPorcelain, gitPorcelain } from './guardrails/source-tree.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, 'tmp');

function vitestInvoke(prefix, outputFile) {
  return npmInvocation([
    'test',
    '--prefix',
    prefix,
    '--',
    '--reporter=default',
    '--reporter=json',
    `--outputFile=${outputFile}`,
  ]);
}

const SUITES = [
  {
    name: 'reader（LingQ 血统 vitest 后端+前端；含 course React 化后 port 的全部套件）',
    steps: [
      {
        invoke: vitestInvoke('apps/lingq/backend', path.join(TMP, 'vitest-backend.json')),
        json: path.join(TMP, 'vitest-backend.json'),
      },
      {
        invoke: vitestInvoke('apps/lingq/frontend', path.join(TMP, 'vitest-frontend.json')),
        json: path.join(TMP, 'vitest-frontend.json'),
      },
    ],
  },
  { name: 'dev 编排冒烟', cmd: process.execPath, args: ['--test', 'scripts/dev-all-smoke.test.mjs', 'scripts/npm-invocation.test.mjs'] },
  { name: '聚合复习来源状态', cmd: process.execPath, args: ['--test', 'scripts/review-today.test.mjs'] },
  { name: '桌面外观持久化', cmd: process.execPath, args: ['--test', 'apps/lingq/desktop/appearance.test.cjs'] },
  { name: 'course URL 自检（端点面 + 静态别名 + 404 信封）', cmd: process.execPath, args: ['shell/lib/course-url-check.mjs'] },
  { name: 'shell（API 契约自检）', cmd: process.execPath, args: ['shell/lib/contract-check.mjs'] },
  { name: 'Bug 录制与回放接口', cmd: process.execPath, args: ['--test', 'shell/lib/bug-capture.test.mjs'] },
  { name: '字幕导入与阅读课程归属', cmd: process.execPath, args: ['--test', 'scripts/subtitle-import.test.mjs'] },
];

function runCommand({ cmd, args, invoke }) {
  const { cmd: realCmd, args: realArgs } = invoke || { cmd, args };
  return new Promise((resolve) => {
    const child = spawn(realCmd, realArgs, { cwd: ROOT, stdio: 'inherit' });
    child.on('exit', (code) => resolve(code ?? 1));
  });
}

function readVitestFailures(jsonFile) {
  if (!fs.existsSync(jsonFile)) return null;
  try {
    return parseVitestJson(fs.readFileSync(jsonFile, 'utf8'), ROOT);
  } catch (err) {
    process.stderr.write(`无法解析 ${path.relative(ROOT, jsonFile)}：${err.message}\n`);
    return null;
  }
}

export async function runAll(root = ROOT) {
  fs.mkdirSync(path.join(root, 'tmp'), { recursive: true });
  let before = null;
  try {
    before = gitPorcelain(root);
    if (before === null) process.stdout.write('源码树洁净检查：当前不是 git 仓库，已跳过。\n');
  } catch (err) {
    process.stderr.write(`读取 git 状态失败：${err.message}\n`);
    before = null;
  }

  const actual = [];
  for (const suite of SUITES) {
    process.stdout.write(`\n=== ${suite.name} ===\n`);
    const steps = suite.steps || [suite];
    let failed = false;
    const vitestFailures = [];
    let parsedAllJson = true;
    for (const step of steps) {
      const code = await runCommand(step);
      if (code !== 0) failed = true;
      if (step.json) {
        const parsed = readVitestFailures(step.json);
        if (parsed) vitestFailures.push(...parsed);
        else parsedAllJson = false;
      }
    }
    if (suite.steps || steps[0].json) {
      if (failed && !parsedAllJson) actual.push({ suite: suite.name });
      else actual.push(...vitestFailures);
      if (failed) process.stderr.write(`✗ ${suite.name} 失败（详见用例列表）\n`);
      else process.stdout.write(`✓ ${suite.name} 通过\n`);
    } else if (failed) {
      actual.push({ suite: suite.name });
      process.stderr.write(`✗ ${suite.name} 失败（退出码非 0）\n`);
    } else {
      process.stdout.write(`✓ ${suite.name} 通过\n`);
    }
  }

  const baseline = loadBaseline();
  const compared = compareFailures(actual, baseline);
  if (compared.known.length > 0) {
    process.stdout.write('\n基线内失败：\n');
    for (const item of compared.known) {
      const label = item.suite ? item.suite : `${item.file} :: ${item.name}`;
      process.stdout.write(`  - ${label}${item.reason ? `（${item.reason}）` : ''}\n`);
    }
  }

  let checkFailed = false;
  if (hasCompareFailures(compared)) {
    checkFailed = true;
    process.stderr.write('\n测试失败棘轮检查未通过：\n');
    for (const line of formatCompareErrors(compared)) process.stderr.write(`  ${line}\n`);
  }

  if (before !== null) {
    const after = gitPorcelain(root);
    const dirty = diffPorcelain(before, after);
    if (dirty.length > 0) {
      checkFailed = true;
      process.stderr.write('\n源码树洁净检查失败，测试引入了不允许的增量改动：\n');
      for (const file of dirty) process.stderr.write(`  ${file}\n`);
    } else {
      process.stdout.write('\n源码树洁净检查通过。\n');
    }
  }

  if (checkFailed) return 1;
  process.stdout.write(compared.known.length ? '\n全部测试通过（含基线内已知失败）\n' : '\n全部测试通过\n');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await runAll();
}
