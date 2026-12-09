import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const EXTERNAL_SCHEME = /^(?:https?:|mailto:|tel:|data:|javascript:)/i;

function walkMarkdown(dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkMarkdown(full));
    else if (entry.isFile() && entry.name.endsWith('.md')) out.push(full);
  }
  return out;
}

export function collectMarkdownFiles(root = ROOT) {
  const fixed = ['AGENTS.md', 'GLOSSARY.md']
    .map((rel) => path.join(root, rel))
    .filter((file) => fs.existsSync(file));
  return [
    ...fixed,
    ...walkMarkdown(path.join(root, 'docs', 'adr')),
    ...walkMarkdown(path.join(root, 'docs', 'agents')),
    ...walkMarkdown(path.join(root, '.agents', 'skills')),
  ].sort();
}

export function extractLocalLinks(markdown) {
  const links = [];
  let inFence = false;
  const lines = markdown.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;

    const regex = /!?\[[^\]]*\]\(([^)]+)\)/g;
    for (const match of line.matchAll(regex)) {
      let target = match[1].trim();
      if (target.startsWith('<') && target.includes('>')) {
        target = target.slice(1, target.indexOf('>'));
      } else {
        target = target.split(/\s+["']/)[0].trim();
      }
      if (!target || target.startsWith('#') || EXTERNAL_SCHEME.test(target)) continue;
      links.push({ line: index + 1, target });
    }
  }
  return links;
}

function localPath(file, target) {
  const withoutFragment = target.split('#')[0].split('?')[0];
  if (!withoutFragment) return null;
  let decoded = withoutFragment;
  try {
    decoded = decodeURIComponent(withoutFragment);
  } catch {
    // Keep the original value; the existence check will report it as missing.
  }
  return path.resolve(path.dirname(file), decoded);
}

export function checkFile(file) {
  const markdown = fs.readFileSync(file, 'utf8');
  const errors = [];
  for (const link of extractLocalLinks(markdown)) {
    const resolved = localPath(file, link.target);
    if (!resolved) continue;
    const directoryLink = link.target.split('#')[0].split('?')[0].endsWith('/');
    const exists = directoryLink ? fs.existsSync(resolved) && fs.statSync(resolved).isDirectory() : fs.existsSync(resolved);
    if (!exists) errors.push({ file, line: link.line, target: link.target });
  }
  return errors;
}

export function main(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || ROOT);
  const files = collectMarkdownFiles(root);
  const errors = files.flatMap(checkFile);
  if (errors.length > 0) {
    for (const error of errors) {
      const rel = path.relative(root, error.file) || error.file;
      console.error(`${rel}:${error.line}: 本地链接不存在: ${error.target}`);
    }
    console.error(`\nAgent 文档检查失败：${errors.length} 个失效链接，扫描 ${files.length} 个文件。`);
    return 1;
  }
  console.log(`Agent 文档检查通过：扫描 ${files.length} 个文件，无失效本地链接。`);
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
