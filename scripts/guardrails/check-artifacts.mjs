import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const SPEC_HEADINGS = [
  'Problem Statement',
  'Solution',
  'User Stories',
  'Implementation Decisions',
  'Testing Decisions',
  'Out of Scope',
];
const TICKET_FIELDS = [
  'What to build',
  'Blocked by',
  'Status',
  'Demo path',
  'Seam',
  'Acceptance Criteria',
  'Validation',
];
export const STATUSES = ['ready-for-agent', 'in-progress', 'blocked', 'done', 'wontfix'];
const TICKET_NAME = /^(\d{2})-[a-z0-9]+(?:-[a-z0-9]+)*\.md$/;

function relPosix(root, file) {
  return path.relative(root, file).split(path.sep).join('/');
}

function lineOf(text, pattern) {
  const lines = text.split(/\r?\n/);
  const re = pattern instanceof RegExp ? pattern : new RegExp(pattern);
  for (let i = 0; i < lines.length; i += 1) {
    if (re.test(lines[i])) return i + 1;
  }
  return 1;
}

export function isFeatureDir(dir) {
  return fs.existsSync(path.join(dir, 'spec.md')) || fs.existsSync(path.join(dir, 'issues'));
}

export function collectFeatureDirs(root = ROOT) {
  const scratch = path.join(root, '.scratch');
  if (!fs.existsSync(scratch)) return [];
  return fs.readdirSync(scratch, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(scratch, entry.name))
    .filter(isFeatureDir)
    .sort();
}

export function checkSpec(text, fileRel) {
  const errors = [];
  for (const heading of SPEC_HEADINGS) {
    if (!new RegExp(`^##\\s+${heading}\\s*$`, 'm').test(text)) {
      errors.push({ file: fileRel, line: 1, message: `spec 缺少标题 ## ${heading}` });
    }
  }
  return errors;
}

export function parseBlockedBy(value) {
  const raw = String(value || '').trim();
  if (!raw || /^none\b/i.test(raw)) return [];
  return [...raw.matchAll(/\d+/g)].map((m) => m[0].padStart(2, '0'));
}

export function parseTicketMeta(text) {
  const field = (name) => {
    const heading = text.match(new RegExp(`^##\\s+${name}\\s*$`, 'm'));
    const bold = text.match(new RegExp(`^\\*\\*${name}:\\*\\*\\s*(.*)$`, 'm'));
    return { present: !!(heading || bold), value: bold ? bold[1].trim() : '', line: lineOf(text, new RegExp(`(\\*\\*${name}:\\*\\*|^##\\s+${name}\\s*$)`)) };
  };
  const meta = {};
  for (const name of TICKET_FIELDS) meta[name] = field(name);
  return meta;
}

export function checkTicket(text, fileRel, id, allIds) {
  const errors = [];
  const meta = parseTicketMeta(text);
  for (const name of TICKET_FIELDS) {
    if (!meta[name].present) {
      errors.push({ file: fileRel, line: 1, message: `ticket 缺少字段 ${name}` });
    }
  }
  const status = meta.Status.value;
  if (meta.Status.present && status && !STATUSES.includes(status)) {
    errors.push({ file: fileRel, line: meta.Status.line, message: `Status 非法: ${status}（允许: ${STATUSES.join(' / ')}）` });
  }
  if (meta['Blocked by'].present) {
    for (const dep of parseBlockedBy(meta['Blocked by'].value)) {
      if (!allIds.has(dep)) {
        errors.push({ file: fileRel, line: meta['Blocked by'].line, message: `Blocked by 引用了不存在的编号 ${dep}` });
      } else if (dep >= id) {
        errors.push({ file: fileRel, line: meta['Blocked by'].line, message: `Blocked by ${dep} 必须小于自身编号 ${id}` });
      }
    }
  }
  if (status === 'done' && /^- \[[ ]\]/m.test(text)) {
    errors.push({ file: fileRel, line: lineOf(text, /^- \[[ ]\]/), message: 'Status 为 done 的 ticket 不能保留未完成项 `- [ ]`' });
  }
  return errors;
}

export function checkReview(text, fileRel) {
  const errors = [];
  if (!/^##\s+Standards\s*$/m.test(text)) {
    errors.push({ file: fileRel, line: 1, message: 'review.md 缺少 ## Standards' });
  }
  if (!/^##\s+Spec\s*$/m.test(text)) {
    errors.push({ file: fileRel, line: 1, message: 'review.md 缺少 ## Spec' });
  }
  return errors;
}

export function checkFeature(dir, root = ROOT) {
  const errors = [];
  const specPath = path.join(dir, 'spec.md');
  if (fs.existsSync(specPath)) {
    errors.push(...checkSpec(fs.readFileSync(specPath, 'utf8'), relPosix(root, specPath)));
  }

  const issuesDir = path.join(dir, 'issues');
  const tickets = [];
  if (fs.existsSync(issuesDir)) {
    for (const name of fs.readdirSync(issuesDir)) {
      if (!name.endsWith('.md')) continue;
      const full = path.join(issuesDir, name);
      const rel = relPosix(root, full);
      const match = name.match(TICKET_NAME);
      if (!match) {
        errors.push({ file: rel, line: 1, message: 'ticket 文件名必须是 NN-<slug>.md（编号两位、slug 为小写字母数字与连字符）' });
        continue;
      }
      tickets.push({ id: match[1], name, full, rel, text: fs.readFileSync(full, 'utf8') });
    }
  }
  tickets.sort((a, b) => a.id.localeCompare(b.id));
  const allIds = new Set(tickets.map((t) => t.id));
  for (let i = 0; i < tickets.length; i += 1) {
    const expected = String(i + 1).padStart(2, '0');
    if (tickets[i].id !== expected) {
      errors.push({ file: tickets[i].rel, line: 1, message: `ticket 编号必须从 01 连续，期望 ${expected}，实际 ${tickets[i].id}` });
    }
    errors.push(...checkTicket(tickets[i].text, tickets[i].rel, tickets[i].id, allIds));
  }

  const reviewPath = path.join(dir, 'review.md');
  if (fs.existsSync(reviewPath)) {
    errors.push(...checkReview(fs.readFileSync(reviewPath, 'utf8'), relPosix(root, reviewPath)));
  }
  return errors;
}

export function collectErrors(root = ROOT) {
  return collectFeatureDirs(root).flatMap((dir) => checkFeature(dir, root));
}

export function main(argv = process.argv.slice(2)) {
  const root = path.resolve(argv[0] || ROOT);
  const errors = collectErrors(root);
  if (errors.length > 0) {
    for (const error of errors) console.error(`${error.file}:${error.line}: ${error.message}`);
    console.error(`\nArtifact 结构检查失败：${errors.length} 个问题。`);
    return 1;
  }
  console.log('Artifact 结构检查通过。');
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = main();
}
