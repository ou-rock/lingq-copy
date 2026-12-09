import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SRC_ROOT = path.join('apps', 'lingq', 'backend', 'src');
const BASELINE_NAME = 'import-baseline.json';
const LISTEN_BASELINE_NAME = 'listen-baseline.json';

export const LISTEN_WHITELIST = [
  'shell/server.mjs',
  'apps/lingq/backend/src/index.ts',
  'apps/lingq/backend/src/desktop.ts',
  'apps/lingq/backend/src/services/local-scan.ts',
];

function relPosix(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function walk(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'dist-course' || entry.name === '.git') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, predicate));
    else if (entry.isFile() && predicate(full, entry.name)) out.push(full);
  }
  return out;
}

export function stripComments(source) {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/(^|[^:])\/\/.*$/gm, '$1');
}

export function extractImportSpecifiers(source) {
  const code = stripComments(source);
  const specs = [];
  const patterns = [
    /\b(?:import|export)(?:\s+type)?[\s\S]*?\bfrom\s*(['"])([^'"]+)\1/g,
    /\b(?:import|require)\(\s*(['"])([^'"]+)\1\s*\)/g,
    /\bimport\s*(['"])([^'"]+)\1/g,
  ];
  for (const re of patterns) {
    re.lastIndex = 0;
    for (const match of code.matchAll(re)) {
      const spec = match[2];
      const line = code.slice(0, match.index).split(/\r?\n/).length;
      specs.push({ spec, line });
    }
  }
  const seen = new Set();
  return specs.filter((item) => {
    const key = `${item.line}:${item.spec}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export function resolveImport(importerFile, spec) {
  if (!spec.startsWith('.')) return null;
  const base = path.resolve(path.dirname(importerFile), spec);
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    path.join(base, 'index.ts'),
    path.join(base, 'index.js'),
    path.join(base, 'index.mjs'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
  }
  return `${base}.ts`;
}

export function sideOf(srcRel) {
  return srcRel.startsWith('course/') ? 'course' : 'reader';
}

export function formatEdge(importerRel, targetRel) {
  return `${importerRel} → ${targetRel}`;
}

export function collectCrossEdges(root = ROOT) {
  const srcRoot = path.join(root, SRC_ROOT);
  const files = walk(srcRoot, (_full, name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
  const edges = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const { spec, line } of extractImportSpecifiers(source)) {
      const resolved = resolveImport(file, spec);
      if (!resolved) continue;
      const importerRel = relPosix(root, file);
      let targetRel;
      try {
        targetRel = relPosix(root, resolved);
      } catch {
        continue;
      }
      const importerSrc = relPosix(srcRoot, file);
      let targetSrc;
      try {
        targetSrc = relPosix(srcRoot, resolved);
      } catch {
        continue;
      }
      if (targetSrc.startsWith('..')) continue;
      if (sideOf(importerSrc) === sideOf(targetSrc)) continue;
      edges.push({
        edge: formatEdge(importerRel, targetRel),
        file: importerRel,
        line,
        spec,
      });
    }
  }
  edges.sort((a, b) => a.edge.localeCompare(b.edge) || a.line - b.line);
  return edges;
}

export function loadJsonList(file) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  return Array.isArray(data) ? data : [];
}

export function compareEdges(actualEdges, baseline) {
  const actual = [...new Set(actualEdges.map((e) => e.edge))].sort();
  const expected = [...baseline].map(String).sort();
  const actualSet = new Set(actual);
  const expectedSet = new Set(expected);
  return {
    added: actual.filter((e) => !expectedSet.has(e)),
    removed: expected.filter((e) => !actualSet.has(e)),
  };
}

export function collectSharedViolations(root = ROOT) {
  const sharedRoot = path.join(root, 'packages', 'shared');
  const files = walk(sharedRoot, (full, name) => /\.(js|mjs|cjs|ts)$/.test(name));
  const errors = [];
  for (const file of files) {
    const source = fs.readFileSync(file, 'utf8');
    for (const { spec, line } of extractImportSpecifiers(source)) {
      let hit = /^(?:apps|shell)(?:\/|$)/.test(spec);
      if (spec.startsWith('.')) {
        const resolved = resolveImport(file, spec);
        if (resolved) {
          const rel = relPosix(root, resolved).replace(/\\/g, '/');
          if (rel.startsWith('apps/') || rel.startsWith('shell/')) hit = true;
        }
      }
      if (hit) {
        errors.push({
          file: relPosix(root, file),
          line,
          message: `packages/shared 不得 import apps/ 或 shell/（${spec}）`,
        });
      }
    }
  }
  return errors;
}

function isTestFile(rel) {
  return /\.test\.[^.]+$/.test(rel) || /\/__tests__\//.test(rel);
}

function isCheckScript(rel) {
  return /^shell\/lib\/[^/]+-check\.mjs$/.test(rel);
}

export function collectListenSites(root = ROOT) {
  const groups = [
    path.join(root, 'apps', 'lingq', 'backend', 'src'),
    path.join(root, 'shell'),
  ];
  const sites = [];
  for (const dir of groups) {
    const files = walk(dir, (_full, name) => /\.(ts|js|mjs|cjs)$/.test(name));
    for (const file of files) {
      const rel = relPosix(root, file);
      const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        const trimmed = lines[i].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '');
        if (/\.listen\s*\(/.test(trimmed)) {
          sites.push({ file: rel, line: i + 1 });
        }
      }
    }
  }
  return sites;
}

export function checkListen(root = ROOT, baselinePath) {
  const errors = [];
  const baselineFile = baselinePath || path.join(root, 'scripts', 'guardrails', LISTEN_BASELINE_NAME);
  const baseline = loadJsonList(baselineFile).map((item) => (typeof item === 'string' ? item : item.file));
  const baselineSet = new Set(baseline);
  const seenBaseline = new Set();
  const whitelist = new Set(LISTEN_WHITELIST);
  for (const site of collectListenSites(root)) {
    if (isTestFile(site.file) || isCheckScript(site.file)) continue;
    if (whitelist.has(site.file)) continue;
    if (baselineSet.has(site.file)) {
      seenBaseline.add(site.file);
      continue;
    }
    errors.push({
      file: site.file,
      line: site.line,
      message: '生产代码中的 .listen( 不在白名单内（shell 是唯一入口；local-scan 除外）',
    });
  }
  for (const file of baseline) {
    if (!seenBaseline.has(file)) {
      errors.push({ file, line: 1, message: 'listen 基线条目已失效，请从 listen-baseline.json 删除' });
    }
  }
  return errors;
}

export function writeImportBaseline(root = ROOT, outFile) {
  const edges = [...new Set(collectCrossEdges(root).map((e) => e.edge))].sort();
  const target = outFile || path.join(root, 'scripts', 'guardrails', BASELINE_NAME);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, `${JSON.stringify(edges, null, 2)}\n`);
  return target;
}

export function collectErrors(root = ROOT) {
  const errors = [];
  const baselinePath = path.join(root, 'scripts', 'guardrails', BASELINE_NAME);
  const baseline = loadJsonList(baselinePath);
  const edges = collectCrossEdges(root);
  const { added, removed } = compareEdges(edges, baseline);
  const byEdge = new Map(edges.map((e) => [e.edge, e]));
  for (const edge of added) {
    const site = byEdge.get(edge);
    errors.push({
      file: site ? site.file : 'scripts/guardrails/import-baseline.json',
      line: site ? site.line : 1,
      message: `新增跨界 import：${edge}。需要新能力时建显式 facade，或经评审后更新基线`,
    });
  }
  for (const edge of removed) {
    errors.push({
      file: 'scripts/guardrails/import-baseline.json',
      line: 1,
      message: `基线条目已失效，请从基线删除：${edge}`,
    });
  }
  errors.push(...collectSharedViolations(root));
  errors.push(...checkListen(root));
  return errors;
}

export function main(argv = process.argv.slice(2)) {
  const args = argv.filter((a) => a !== '--write-baseline');
  const write = argv.includes('--write-baseline');
  const root = path.resolve(args[0] || ROOT);
  if (write) {
    const file = writeImportBaseline(root);
    console.log(`已写入 import 基线：${relPosix(root, file)}`);
    return 0;
  }
  const errors = collectErrors(root);
  if (errors.length > 0) {
    for (const error of errors) console.error(`${error.file}:${error.line}: ${error.message}`);
    console.error(`\n模块边界检查失败：${errors.length} 个问题。`);
    return 1;
  }
  console.log('模块边界检查通过。');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
