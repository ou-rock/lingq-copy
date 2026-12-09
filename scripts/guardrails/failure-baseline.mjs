import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const BASELINE_PATH = path.join(ROOT, 'scripts', 'guardrails', 'known-failures.json');

export function failureId(item) {
  if (item.suite) return `suite:${item.suite}`;
  const file = String(item.file || '').split(path.sep).join('/');
  return `${file} :: ${item.name || ''}`;
}

export function normalizeFailure(item) {
  if (item.suite) return { id: failureId(item), suite: item.suite, file: null, name: null };
  return {
    id: failureId(item),
    suite: null,
    file: String(item.file || '').split(path.sep).join('/'),
    name: item.name || '',
  };
}

export function loadBaseline(file = BASELINE_PATH) {
  if (!fs.existsSync(file)) return [];
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!Array.isArray(data)) throw new Error('known-failures.json 必须是数组');
  return data;
}

export function validateBaseline(baseline) {
  const errors = [];
  for (const [index, item] of baseline.entries()) {
    if (!item || typeof item !== 'object') {
      errors.push(`基线条目 #${index} 格式错误`);
      continue;
    }
    if (!item.reason || !String(item.reason).trim()) {
      errors.push(`基线条目 ${failureId(item) || `#${index}`} 缺少 reason`);
    }
    if (!item.ticket || !String(item.ticket).trim()) {
      errors.push(`基线条目 ${failureId(item) || `#${index}`} 缺少 ticket`);
    }
    if (!item.suite && !item.file) {
      errors.push(`基线条目 #${index} 须提供 file+name 或 suite`);
    } else if (!item.suite && item.file && !item.name) {
      errors.push(`基线条目 #${index} 须提供 name（文件级用 "*"）`);
    }
  }
  return errors;
}

/**
 * 比较实际失败与基线。
 * flaky: true 的条目允许失败也允许通过，不触发“转绿未删”。
 */
export function isWildcard(entry) {
  return Boolean(entry && entry.file && (entry.name === '*'));
}

export function fileKey(file) {
  return String(file || '').split(path.sep).join('/');
}

export function findBaselineEntry(item, baseline) {
  const normalized = normalizeFailure(item);
  const exact = baseline.find((entry) => failureId(entry) === normalized.id);
  if (exact) return exact;
  if (normalized.file) {
    return baseline.find((entry) => !entry.suite && fileKey(entry.file) === normalized.file && (entry.name === '*' || !entry.name)) || null;
  }
  return null;
}

export function compareFailures(actual, baseline) {
  const baselineErrors = validateBaseline(baseline);
  const newFailures = [];
  const resolved = [];
  const known = [];
  const matched = new Set();

  for (const item of actual) {
    const entry = findBaselineEntry(item, baseline);
    if (entry) {
      matched.add(failureId(entry));
      known.push({ ...item, reason: entry.reason, flaky: !!entry.flaky });
    } else {
      newFailures.push(item);
    }
  }

  for (const entry of baseline) {
    if (entry.flaky) continue;
    if (!matched.has(failureId(entry))) resolved.push(entry);
  }

  return { newFailures, resolved, known, baselineErrors };
}

export function formatCompareErrors({ newFailures, resolved, baselineErrors }) {
  const lines = [];
  for (const msg of baselineErrors) lines.push(`scripts/guardrails/known-failures.json:1: ${msg}`);
  for (const item of newFailures) {
    const where = item.suite ? item.suite : `${item.file}`;
    const line = item.suite ? `${where}:1: 新失败（不在基线内）` : `${where}:1: 新失败：${item.name}`;
    lines.push(line);
  }
  for (const item of resolved) {
    lines.push(`scripts/guardrails/known-failures.json:1: 基线条目已转绿，请从基线删除：${failureId(item)}`);
  }
  return lines;
}

export function hasCompareFailures(result) {
  return result.newFailures.length > 0 || result.resolved.length > 0 || result.baselineErrors.length > 0;
}


export function parseVitestJson(data, root = ROOT) {
  const json = typeof data === 'string' ? JSON.parse(data) : data;
  const files = json.testResults || json.files || [];
  const failures = [];
  for (const file of files) {
    const abs = file.name || file.filepath || file.id || '';
    const fileRel = abs ? path.relative(root, abs).split(path.sep).join('/') : '';
    const assertions = file.assertionResults || file.tasks || [];
    const stack = [...assertions];
    while (stack.length) {
      const t = stack.pop();
      if (t.tasks) stack.push(...t.tasks);
      const status = t.status || t.result?.state;
      const failed = status === 'failed' || status === 'fail';
      if (!failed) continue;
      const name = t.fullName || [...(t.ancestorTitles || []), t.title || t.name].filter(Boolean).join(' > ');
      if (name) failures.push({ file: fileRel || fileKey(t.file), name });
    }
  }
  return failures;
}
