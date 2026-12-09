import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// 放行规则：
// - 路径为 .env.example（或 **/.env.example）
// - 明显假值：sk-test-fake-key、以 sk-test- / sk-fake- 开头、your-* / changeme / xxx / placeholder / <...> / $VAR
// - 空值
const FAKE_KEY = /^(?:sk-test-fake-key|sk-test-[A-Za-z0-9_-]+|sk-fake-[A-Za-z0-9_-]+)$/i;
const PLACEHOLDER = /^(?:[<].*[>]|\$[A-Za-z0-9_{}]+|your[-_A-Za-z0-9]+|changeme|xxx|placeholder|todo|replace[-_]?me)?$/i;

const SK_RE = /\bsk-[A-Za-z0-9]{8,}\b/g;
const ENV_RE = /\b(?:[A-Z][A-Z0-9_]*)_(?:API_KEY|TOKEN)\s*=\s*([^\s]+)/g;
const PEM_RE = /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/;

export function isForbiddenPath(repoPath) {
  const norm = String(repoPath || '').replace(/\\/g, '/').replace(/^\.\//, '');
  if (norm === '.env' || /(^|\/)\.env$/.test(norm)) return true;
  if (norm === 'var' || norm.startsWith('var/')) return true;
  return false;
}

export function isAllowedSecretPath(repoPath) {
  const norm = String(repoPath || '').replace(/\\/g, '/');
  return /(^|\/)\.env\.example$/.test(norm);
}

export function isPlaceholderValue(value) {
  const raw = String(value || '').trim().replace(/^['"]|['"]$/g, '');
  if (!raw) return true;
  if (FAKE_KEY.test(raw) || PLACEHOLDER.test(raw)) return true;
  return false;
}

export function parseDiff(diffText) {
  const files = [];
  let current = null;
  for (const line of String(diffText || '').split(/\n/)) {
    const header = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (header) {
      current = { file: header[2], lines: [], newLine: 0 };
      files.push(current);
      continue;
    }
    const plusPath = line.match(/^\+\+\+ b\/(.+)$/);
    if (plusPath && current) current.file = plusPath[1];
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk && current) {
      current.newLine = Number(hunk[1]);
      continue;
    }
    if (!current) continue;
    if (line.startsWith('+') && !line.startsWith('+++')) {
      current.lines.push({ line: current.newLine || 0, text: line.slice(1) });
      current.newLine = (current.newLine || 0) + 1;
    } else if (line.startsWith('-') && !line.startsWith('---')) {
      // deleted lines do not advance the new-file line number
    } else if (!line.startsWith('\\')) {
      current.newLine = (current.newLine || 0) + 1;
    }
  }
  return files;
}

export function scanStagedDiff(diffText) {
  const findings = [];
  for (const file of parseDiff(diffText)) {
    if (file.file === '/dev/null') continue;
    if (isForbiddenPath(file.file)) {
      findings.push({ file: file.file, line: 1, rule: 'forbidden-path' });
      continue;
    }
    if (isAllowedSecretPath(file.file)) continue;
    for (const { line, text } of file.lines) {
      if (PEM_RE.test(text)) {
        findings.push({ file: file.file, line, rule: 'pem-private-key' });
      }
      SK_RE.lastIndex = 0;
      for (const match of text.matchAll(SK_RE)) {
        if (isPlaceholderValue(match[0])) continue;
        findings.push({ file: file.file, line, rule: 'sk-key' });
      }
      ENV_RE.lastIndex = 0;
      for (const match of text.matchAll(ENV_RE)) {
        if (isPlaceholderValue(match[1])) continue;
        findings.push({ file: file.file, line, rule: 'api-key-env' });
      }
    }
  }
  return findings;
}

export function readStagedDiff(cwd = ROOT) {
  return execFileSync('git', ['diff', '--cached', '-U0', '--no-color', '--no-ext-diff'], {
    cwd,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  });
}

export function main(argv = process.argv.slice(2)) {
  let diffText = '';
  if (argv[0] === '--diff-file') {
    diffText = fs.readFileSync(argv[1], 'utf8');
  } else {
    const cwd = path.resolve(argv[0] || ROOT);
    try {
      diffText = readStagedDiff(cwd);
    } catch (err) {
      console.error(`读取暂存区 diff 失败：${err.message}`);
      return 1;
    }
  }
  const findings = scanStagedDiff(diffText);
  if (findings.length > 0) {
    for (const item of findings) {
      console.error(`${item.file}:${item.line}: 暂存区命中规则 ${item.rule}`);
    }
    console.error(`\n暂存区扫描失败：${findings.length} 个问题（不回显匹配值）。`);
    return 1;
  }
  console.log('暂存区扫描通过。');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
