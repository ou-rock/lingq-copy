import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
// 初始上限：当前 AGENTS.md 行数向上取整到 10。
export const AGENTS_MD_MAX_LINES = 40;
const SKILL_REF = /\.agents\/skills\/(\{[^}]+\}|[A-Za-z0-9._-]+)/g;

function walk(dir, predicate) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === '.git' || entry.name === 'dist' || entry.name === 'dist-course' || entry.name === 'var' || entry.name === 'tmp' || entry.name === 'temp') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, predicate));
    else if (entry.isFile() && predicate(full, entry.name)) out.push(full);
  }
  return out;
}

function relPosix(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function lineCount(text) {
  const lines = text.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === '') lines.pop();
  return lines.length;
}

export function parseFrontmatter(text) {
  if (!text.startsWith('---')) return null;
  const rest = text.slice(3);
  const nl = rest.startsWith('\r\n') ? 2 : rest.startsWith('\n') ? 1 : 0;
  if (!nl) return null;
  const end = rest.search(/\r?\n---\s*(?:\r?\n|$)/);
  if (end < 0) return null;
  const raw = rest.slice(nl, end);
  const data = {};
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Za-z0-9_-]+):\s*(.*)$/);
    if (m) {
      current = m[1];
      data[current] = m[2];
    } else if (current && (/^\s+\S/.test(line) || line.trim() === '>' || line.trim() === '>-' || line.trim() === '|')) {
      data[current] = `${data[current] || ''}\n${line}`.trim();
    }
  }
  const endLine = raw.split(/\r?\n/).length + 2; // closing ---
  return { data, endLine };
}

export function checkSkillFile(file, root = ROOT) {
  const errors = [];
  const rel = relPosix(root, file);
  const dirName = path.basename(path.dirname(file));
  const text = fs.readFileSync(file, 'utf8');
  const fm = parseFrontmatter(text);
  if (!fm) {
    errors.push({ file: rel, line: 1, message: '缺少 YAML frontmatter（文件须以 --- 开头并以 --- 结束）' });
    return errors;
  }
  if (!fm.data.name || !String(fm.data.name).trim()) {
    errors.push({ file: rel, line: 2, message: 'frontmatter 缺少 name' });
  } else if (String(fm.data.name).trim() !== dirName) {
    errors.push({ file: rel, line: 2, message: `name "${String(fm.data.name).trim()}" 与所在目录名 "${dirName}" 不一致` });
  }
  if (!fm.data.description || !String(fm.data.description).trim()) {
    errors.push({ file: rel, line: 2, message: 'frontmatter 缺少 description' });
  }

  const lines = text.split(/\r?\n/);
  let inCompletion = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^##\s+完成条件\s*$/.test(line)) {
      inCompletion = true;
      continue;
    }
    if (inCompletion && /^##\s+/.test(line)) break;
    if (!inCompletion) continue;
    const item = line.match(/^\s*-\s+(.*)$/);
    if (!item) continue;
    if (!/^\[(?: |x|X)\]\s+/.test(item[1])) {
      errors.push({ file: rel, line: i + 1, message: '完成条件条目须使用 `- [ ]` 或 `- [x]` 格式' });
    }
  }
  return errors;
}

export function collectSkillNames(root = ROOT) {
  const skillsDir = path.join(root, '.agents', 'skills');
  const names = new Set();
  if (!fs.existsSync(skillsDir)) return names;
  for (const entry of fs.readdirSync(skillsDir, { withFileTypes: true })) {
    if (entry.isDirectory() && fs.existsSync(path.join(skillsDir, entry.name, 'SKILL.md'))) {
      names.add(entry.name);
    }
  }
  return names;
}

export function checkSkillReferences(markdown, names, fileRel) {
  const errors = [];
  let inFence = false;
  const lines = markdown.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    SKILL_REF.lastIndex = 0;
    for (const match of line.matchAll(SKILL_REF)) {
      const token = match[1];
      const parts = token.startsWith('{') && token.endsWith('}')
        ? token.slice(1, -1).split(',').map((s) => s.trim()).filter(Boolean)
        : [token];
      for (const name of parts) {
        if (!names.has(name)) {
          errors.push({ file: fileRel, line: i + 1, message: `引用的 skill 不存在: .agents/skills/${name}` });
        }
      }
    }
  }
  return errors;
}

export function checkAgentsLineLimit(text, maxLines = AGENTS_MD_MAX_LINES) {
  const lines = lineCount(text);
  if (lines > maxLines) {
    return [{ file: 'AGENTS.md', line: lines, message: `AGENTS.md 共 ${lines} 行，超过上限 ${maxLines}` }];
  }
  return [];
}

export function collectErrors(root = ROOT) {
  const errors = [];
  const skillFiles = walk(path.join(root, '.agents', 'skills'), (_full, name) => name === 'SKILL.md');
  for (const file of skillFiles) errors.push(...checkSkillFile(file, root));

  const names = collectSkillNames(root);
  const mdFiles = walk(root, (_full, name) => name.endsWith('.md'));
  for (const file of mdFiles) {
    const rel = relPosix(root, file);
    errors.push(...checkSkillReferences(fs.readFileSync(file, 'utf8'), names, rel));
  }

  const agentsPath = path.join(root, 'AGENTS.md');
  if (fs.existsSync(agentsPath)) {
    errors.push(...checkAgentsLineLimit(fs.readFileSync(agentsPath, 'utf8')));
  }
  return errors;
}

export function main(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || ROOT);
  const errors = collectErrors(root);
  if (errors.length > 0) {
    for (const error of errors) {
      console.error(`${error.file}:${error.line}: ${error.message}`);
    }
    console.error(`\nSkill 格式检查失败：${errors.length} 个问题。`);
    return 1;
  }
  console.log('Skill 格式检查通过。');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
