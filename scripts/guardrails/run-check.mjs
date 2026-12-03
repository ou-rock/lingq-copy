import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { main as checkSkills } from './check-agent-skills.mjs';
import { main as checkArtifacts } from './check-artifacts.mjs';
import { main as checkBoundaries } from './check-boundaries.mjs';
import { main as checkSourceTree } from './source-tree.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHECKS = [
  ['agent-skills', './check-agent-skills.mjs', checkSkills],
  ['artifacts', './check-artifacts.mjs', checkArtifacts],
  ['boundaries', './check-boundaries.mjs', checkBoundaries],
  ['source-tree', './source-tree.mjs', checkSourceTree],
];

export async function main(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || ROOT);
  const docs = await import(pathToFileURL(path.join(ROOT, 'scripts', 'check-agent-docs.mjs')).href);
  const runners = [...CHECKS.map(([name, , fn]) => [name, fn]), ['agent-docs', docs.main]];
  let failed = 0;
  for (const [name, fn] of runners) {
    process.stdout.write(`\n=== ${name} ===\n`);
    const code = await fn([root]);
    if (code !== 0) {
      failed += 1;
      process.stderr.write(`✗ ${name} 失败（退出码 ${code}）\n`);
    } else {
      process.stdout.write(`✓ ${name} 通过\n`);
    }
  }
  if (failed > 0) {
    process.stderr.write(`\n${failed} 项静态检查失败\n`);
    return 1;
  }
  process.stdout.write('\n全部静态检查通过\n');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main();
}
