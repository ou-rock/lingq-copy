// 学习记录回流：把 course 侧学到的词写回 reader 的词库（SQLite words 表）。
//
// 为什么需要它：course 的视频学习（勾选「掌握」→ 完成二刷）原先只写进
// var/course/progress.json 的 review（FSRS 复习队列），reader 的 words 表一个都没长。
// 结果是：用户在视频里认真学了 30 个词，下次 /api/library/plan 的「已掌握词库」
// 还是老样子，理解度判定不涨——学习记录没有反馈到之后的学习中。
//
// 闭环长这样：
//   学视频 → 攻克词 → 写回 words(level 4) → 词库变厚
//          → Jev 看到更多已掌握词 → 理解概率上升
//          → 更难的词组才进入缺口列表 → 继续学
//
// 写入走 reader 的 updateWordStatus（幂等 upsert），不自己拼 SQL：
// 那一条路已经处理了 user_id 维度、level 语义与复习记录联动。
import path from 'node:path';
import * as sharedNs from '@langrock/shared';
import { courseOwner } from './account-context';
import { REPO_ROOT } from '../paths';

// @langrock/shared 的手写 index.d.ts 只声明了扁平导出，运行时真实形态是命名空间
// （packages/shared/index.js: module.exports = { languages, ... }）。按运行时形态取。
const languagesNs = sharedNs as unknown as {
  languages: { toTargetLanguage(code: string): string | null };
};

// updateWordStatus / getWordStatus 在 services/ 下；course 被 shell 以
// createRequire 挂载后解析根在 shell/，相对 import 跨不出去，故按绝对路径
// require dist 产物（与 lib/reader-vocab.ts 取 kuromoji / better-sqlite3 同一条路）。
// eslint-disable-next-line @typescript-eslint/no-var-requires
const vocabService = require(path.join(REPO_ROOT, 'apps', 'lingq', 'backend', 'dist', 'services', 'vocabulary-service.js')) as {
  updateWordStatus: (text: string, language: string, level: number, userId?: string) => { level: number };
  getWordStatus: (text: string, language: string, userId?: string) => { level: number } | null;
};

export interface FeedbackResult {
  /** 实际写入或升级的词数。 */
  written: number;
  /** 写入前就已是 level 4 的词数。 */
  alreadyKnown: number;
  /** 被跳过的词（空串 / 纯标点 / 单次写入失败）。 */
  skipped: number;
  /** reader 是否可用（dist 未构建 / 无用户时为 false，调用方应降级）。 */
  available: boolean;
  error: string | null;
}

/**
 * 把一组词写回 reader 词库，标为已掌握（level 4）。
 *
 * 语义（对应「学的词越多，理解概率越高」）：
 *   - 词库没有       → 新增 level 4
 *   - 词库有但 level<4 → 升级到 4（学过就是学过）
 *   - 词库已 level 4  → 不动
 *   - level 5（主动忽略）→ 不动，尊重用户的忽略决定
 *
 * 单个词失败不中断整批：可能是标点或超长串，记账后继续。
 */
export function feedLearnedWords(
  texts: Array<string | { text?: string; surface?: string }>,
  courseCode: string,
): FeedbackResult {
  const out: FeedbackResult = { written: 0, alreadyKnown: 0, skipped: 0, available: false, error: null };
  const target = languagesNs.languages.toTargetLanguage(courseCode);
  if (!target) {
    out.error = `不支持的语种：${courseCode}`;
    return out;
  }

  const userId = courseOwner();
  if (!userId) {
    out.error = 'reader 词库不可用（无用户 / dist 未构建）';
    return out;
  }
  out.available = true;

  const seen = new Set<string>();
  for (const raw of texts) {
    const text = String(typeof raw === 'string' ? raw : (raw?.text || raw?.surface || '')).trim();
    if (!text) { out.skipped++; continue; }
    const dedupKey = `${target}:${text.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    try {
      const before = vocabService.getWordStatus(text, target, userId)?.level ?? 0;
      if (before === 4) { out.alreadyKnown++; continue; }
      if (before === 5) { out.skipped++; continue; }  // 用户主动忽略，不覆盖
      vocabService.updateWordStatus(text, target, 4, userId);
      out.written++;
    } catch (err) {
      out.skipped++;
      out.error = String((err as Error)?.message || err);
    }
  }
  return out;
}
