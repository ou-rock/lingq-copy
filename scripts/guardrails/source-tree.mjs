import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export const ALLOWED_PREFIXES = ['var/', 'tmp/', 'temp/', 'dist/', 'dist-course/'];

export function parsePorcelain(text) {
  const paths = [];
  for (const line of String(text || '').split(/\r?\n/)) {
    if (!line) continue;
    const rename = line.match(/^.{2} (?:.+? -> )(.+)$/);
    const raw = rename ? rename[1] : line.slice(3);
    const cleaned = raw.replace(/^"|"$/g, '').replace(/\\/g, '/');
    paths.push(cleaned);
  }
  return paths;
}

function isAllowed(repoPath, allowedPrefixes) {
  const norm = repoPath.replace(/\\/g, '/');
  const parts = norm.split('/');
  for (const prefix of allowedPrefixes) {
    const name = prefix.endsWith('/') ? prefix.slice(0, -1) : prefix;
    if (norm === name || norm.startsWith(`${name}/`) || parts.includes(name)) return true;
  }
  return false;
}

export function diffPorcelain(before, after, allowedPrefixes = ALLOWED_PREFIXES) {
  const beforeSet = new Set(parsePorcelain(before));
  const added = parsePorcelain(after).filter((p) => !beforeSet.has(p));
  return added.filter((p) => !isAllowed(p, allowedPrefixes));
}

export function gitPorcelain(cwd) {
  if (!fs.existsSync(path.join(cwd, '.git'))) return null;
  return execFileSync('git', ['status', '--porcelain'], { cwd, encoding: 'utf8' });
}

// 只抓仓库根 var/ 的字面路径拼接，例如 'var/reader'、path.join(ROOT, 'var'。
// 注释、mkdtempSync 临时目录、path.join(tempRepo, 'var', ...) 不在此列。
const LITERAL_VAR = /(['"])var\/(?:reader|course|ai\.json|ai)\b(?:\/[^'"]*)?\1/;
const JOIN_ROOT_VAR = /\b(?:path\.)?(?:join|resolve)\(\s*(?:ROOT|REPO_ROOT|repoRoot|rootDir|REPO|root)\s*,\s*(['"])var(?:\/|\1)/;

export function findOfficialVarPathRefs(source) {
  const hits = [];
  const lines = source.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const code = lines[i].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/, '');
    if (LITERAL_VAR.test(code) || JOIN_ROOT_VAR.test(code)) {
      hits.push({ line: i + 1, text: lines[i].trim() });
    }
  }
  return hits;
}

export function collectOfficialVarPathErrors(root) {
  const errors = [];
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'dist-course' || entry.name === 'var' || entry.name === 'tmp') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.isFile() && /\.test\.[^.]+$/.test(entry.name)) {
        const rel = path.relative(root, full).split(path.sep).join('/');
        // 本目录的检查器单测会以内嵌字面量验证规则本身，不作为产品测试扫描。
        if (rel.startsWith('scripts/guardrails/')) continue;
        for (const hit of findOfficialVarPathRefs(fs.readFileSync(full, 'utf8'))) {
          errors.push({
            file: rel,
            line: hit.line,
            message: '测试文件不得拼接仓库根 var/ 路径（正式 4310 数据）；请改用 mkdtempSync 临时目录',
          });
        }
      }
    }
  }
  return errors;
}

export function main(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || ROOT);
  const errors = collectOfficialVarPathErrors(root);
  if (errors.length > 0) {
    for (const error of errors) console.error(`${error.file}:${error.line}: ${error.message}`);
    console.error(`\n源码树路径检查失败：${errors.length} 个问题。`);
    return 1;
  }
  console.log('源码树路径检查通过。');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
