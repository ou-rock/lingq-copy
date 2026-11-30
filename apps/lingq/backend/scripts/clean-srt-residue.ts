/**
 * F-06 一次性数据清理：剔除历史课程 content 里的 SRT 字幕残留（P3）。
 *
 * 背景：2026-11-20 凌晨导入的 3 门日语课（「【やさしい日本語｜入門編】やさしい日本語とは？
 * （字幕课）」「字段探查」「测试课」）的 content 里混入了原始 SRT 结构——每段正文前面有
 * 递增序号行和「HH:MM:SS,mmm --> HH:MM:SS,mmm」时间戳行。当前 srt 导入链路本身已经会
 * 正确清洗（见 src/parsers/srt-parser.ts），所以这只是历史数据问题，不是代码问题。
 *
 * F-12 追加能力：content 被清洗后，派生的 lesson_tokens 表不会自动再生，导致阅读辅助
 * API（reading-aids）的 token 数 / furigana / posHighlight 命中仍基于陈旧分词。加
 * --retokenize 可与 --apply 组合，对每门课按导入链路同样的方式重新分词并刷新
 * lesson_tokens（因目标课往往已被上一轮 --apply 清洗干净，故 --retokenize 覆盖全部课程，
 * 从各课「当前」content 重新派生，幂等且逐课校验）。
 *
 * 安全设计：
 * - 默认 DRY-RUN：用 better-sqlite3 的 readonly 句柄自己开库（绝不调用 getDatabase()——
 *   那个入口会跑 migration，可能写库），只打印「会改哪些课」，不写任何东西。
 * - 只有加 --apply 才写库，并且写入走项目现有的 getDatabase() 模块。
 * - 写库前对每门课二次校验：清洗后 content 非空、且不含任何残留时间戳行；不满足就跳过
 *   该课并在输出里说明原因。
 * - 写库后回读再校验一次。
 *
 * 运行方式（在 apps/lingq/backend 目录下执行；ts-node 由上层 apps/lingq/node_modules 提供）：
 *   npx ts-node scripts/clean-srt-residue.ts --apply --retokenize
 *     清洗 content 且按导入链路重新分词、刷新 lesson_tokens（唯一会写库的组合）。
 *   npx ts-node scripts/clean-srt-residue.ts --apply
 *     只清洗 content，不碰 lesson_tokens。
 *   npx ts-node scripts/clean-srt-residue.ts [--retokenize]
 *     dry-run：只读开库；加 --retokenize 时只分词预览（打印 lesson_tokens 旧数→新数），
 *     仍不写任何东西。
 *
 * --retokenize 默认关闭，且只在 --apply 下才写库；单独 --retokenize（无 --apply）等价于
 * dry-run 预览。--apply 走 getDatabase()，会执行项目常规的启动 migration，最好在 reader
 * 服务停止时运行（本脚本不负责启停服务）。
 */

import path from 'path';
import Database from 'better-sqlite3';
import { getDatabase, closeDatabase } from '../src/db/database';
import { getDataDirectory } from '../src/runtime-paths';
import { Token, TargetLanguage } from '../src/types';
import { TokenizerService, initializeTokenizer } from '../src/tokenizers/tokenizer-service';

const APPLY = process.argv.includes('--apply');
const RETOKENIZE = process.argv.includes('--retokenize');
const SHOW_HELP = process.argv.includes('--help') || process.argv.includes('-h');
const PREVIEW_CHARS = 80;

/**
 * 复用导入链路（src/services/import-service.ts createLesson）同一个分词入口，绝不自己重写
 * 分词逻辑：import-service.ts 用的是模块级 `new TokenizerService().tokenize(text, language)`，
 * 这里用同一个类的另一个实例，行为完全一致。
 */
const tokenizerService = new TokenizerService();

/** SRT 时间戳行，如 `00:00:20,023 --> 00:00:23,507`；容忍行首行尾空白与 `,` / `.` 毫秒分隔符。 */
const TIMESTAMP_LINE_RE = /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}$/;

/** SRT 序号行：单独一行、纯数字。 */
const INDEX_LINE_RE = /^\d+$/;

/** 时间戳形状的 token：以 HH:MM:SS 开头或含 `-->`（用于刷新 lesson_tokens 后的二次校验）。 */
function isTimestampShapedToken(text: string): boolean {
  return /^\d{2}:\d{2}:\d{2}/.test(text) || text.includes('-->');
}

interface LessonRow {
  id: string;
  title: string;
  language: string;
  content: string;
}

interface CleanResult {
  cleaned: string;
  removedTimestamps: number;
  removedIndices: number;
}

interface Plan {
  row: LessonRow;
  cleaned: string;
  removedTimestamps: number;
  removedIndices: number;
  /** 刷新前该课 lesson_tokens 的现有行数（--retokenize 时用于前后对比）。 */
  currentTokenCount: number;
}

/** --retokenize 的重新分词对象：覆盖全部课程，content 取「当前」正文（本轮清洗过的用清洗后）。 */
interface RetokenizeTarget {
  lesson: LessonRow;
  content: string;
  currentTokenCount: number;
  /** 重新分词得到的新 token 列表；分词失败则为 undefined（写库时跳过该课）。 */
  newTokens?: Token[];
}

function isTimestampLine(line: string): boolean {
  return TIMESTAMP_LINE_RE.test(line.trim());
}

/**
 * 清洗 content 里的 SRT 残留：
 * - 删除时间戳行（整行trim 后匹配 TIMESTAMP_LINE_RE）；
 * - 删除序号行（纯数字，且下一行是时间戳行）——下一行不是时间戳的纯数字行保守保留，
 *   因为它可能是正文（年份、编号列表等）；
 * - 归一化换行后按行处理，连续空行折叠成一个，首尾空行去掉，正文原样保留。
 */
function cleanSrtResidue(content: string): CleanResult {
  const lines = content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const kept: string[] = [];
  let removedTimestamps = 0;
  let removedIndices = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (isTimestampLine(trimmed)) {
      removedTimestamps++;
      continue;
    }
    if (INDEX_LINE_RE.test(trimmed) && i + 1 < lines.length && isTimestampLine(lines[i + 1])) {
      removedIndices++;
      continue; // 配对的 timestamp 行在下一轮被删掉并计数
    }
    kept.push(line);
  }

  const folded: string[] = [];
  for (const line of kept) {
    if (line.trim() === '') {
      if (folded.length > 0 && folded[folded.length - 1] === '') continue;
      folded.push('');
    } else {
      folded.push(line);
    }
  }
  while (folded.length > 0 && folded[0] === '') folded.shift();
  while (folded.length > 0 && folded[folded.length - 1] === '') folded.pop();

  return { cleaned: folded.join('\n'), removedTimestamps, removedIndices };
}

/** 写库前的二次校验：返回 null 表示通过，否则返回失败原因。 */
function validateCleaned(cleaned: string): string | null {
  if (cleaned.trim().length === 0) return '清洗后 content 为空';
  const residue = cleaned.split('\n').find((line) => isTimestampLine(line));
  if (residue !== undefined) return `清洗后仍含时间戳行: ${residue.trim()}`;
  return null;
}

/** 取前 80 个字符并把换行转义成 \n，保证每门课的摘要只占一行。 */
function preview(text: string): string {
  const head = text.slice(0, PREVIEW_CHARS).replace(/\r?\n/g, '\\n');
  return text.length > PREVIEW_CHARS ? `${head}…` : head;
}

/** 只读方式开库读取课程及各课现有 lesson_tokens 行数；任何失败都直接退出，绝不退化成可写连接。 */
function loadLessonsReadonly(
  dbPath: string
): { lessons: LessonRow[]; tokenCounts: Map<string, number> } {
  try {
    const ro = new Database(dbPath, { readonly: true, fileMustExist: true });
    try {
      const lessons = ro
        .prepare('SELECT id, title, language, content FROM lessons')
        .all() as LessonRow[];
      const tokenCounts = new Map<string, number>();
      const countRows = ro
        .prepare('SELECT lesson_id, COUNT(*) AS n FROM lesson_tokens GROUP BY lesson_id')
        .all() as { lesson_id: string; n: number }[];
      for (const r of countRows) tokenCounts.set(r.lesson_id, r.n);
      return { lessons, tokenCounts };
    } finally {
      ro.close();
    }
  } catch (e) {
    console.error(`[错误] 无法以只读方式打开数据库: ${dbPath}`);
    console.error(`       ${e instanceof Error ? e.message : String(e)}`);
    console.error('       若报 WAL / recovery 相关错误，请先让 reader 服务正常关闭一次再重试 dry-run。');
    process.exit(1);
  }
}

/**
 * --retokenize：对每门课按导入链路同样的方式分词，得到新 token 列表。
 * 只做内存分词、按语种初始化 tokenizer，绝不碰数据库；dry-run 与 --apply 都走这里，
 * 写不写库由调用方决定。
 */
async function prepareRetokenize(targets: RetokenizeTarget[]): Promise<void> {
  const initialized = new Set<TargetLanguage>();
  for (const t of targets) {
    const lang = t.lesson.language as TargetLanguage;
    try {
      if (!initialized.has(lang)) {
        await initializeTokenizer(lang);
        initialized.add(lang);
      }
      t.newTokens = tokenizerService.tokenize(t.content, lang);
    } catch (e) {
      t.newTokens = undefined;
      console.log(
        `[WARN] 「${t.lesson.title}」 id=${t.lesson.id} 分词失败，将跳过该课刷新: ${
          e instanceof Error ? e.message : String(e)
        }\n`
      );
    }
  }
}

/**
 * 在事务里刷新某课的 lesson_tokens：先 DELETE 该 lesson_id 全部行，再按导入链路
 * （src/services/import-service.ts createLesson）同样的列形状批量插入新 token。
 * 事务内做二次校验——行数 > 0 且不含时间戳形状 token；不满足就抛错，让 better-sqlite3
 * 自动 ROLLBACK，该课旧 token 原样保留。返回刷新后的行数。
 */
function refreshLessonTokens(db: Database.Database, lessonId: string, tokens: Token[]): number {
  const del = db.prepare('DELETE FROM lesson_tokens WHERE lesson_id = ?');
  const insertToken = db.prepare(
    'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );
  const refresh = db.transaction((rows: Token[]) => {
    del.run(lessonId);
    for (const t of rows) {
      insertToken.run(
        lessonId,
        t.text,
        t.position,
        t.sentenceIndex,
        t.reading ?? null,
        t.partOfSpeech ?? null,
        t.baseForm ?? null
      );
    }
    // 二次校验（在事务内，失败即抛错触发 ROLLBACK）
    const countRow = db
      .prepare('SELECT COUNT(*) AS n FROM lesson_tokens WHERE lesson_id = ?')
      .get(lessonId) as { n: number };
    if (countRow.n === 0) {
      throw new Error('刷新后 lesson_tokens 为 0 行');
    }
    const texts = db
      .prepare('SELECT text FROM lesson_tokens WHERE lesson_id = ?')
      .all(lessonId) as { text: string }[];
    const residue = texts.find((r) => isTimestampShapedToken(r.text));
    if (residue !== undefined) {
      throw new Error(`刷新后仍含时间戳形状 token: "${residue.text}"`);
    }
    return countRow.n;
  });
  return refresh(tokens);
}

async function main(): Promise<void> {
  if (SHOW_HELP) {
    console.log('用法: npx ts-node scripts/clean-srt-residue.ts [--apply] [--retokenize]');
    console.log('  默认 dry-run：只读开库，打印会改哪些课，不写库。');
    console.log('  --apply       真正写库（写库前逐课二次校验，写库后回读再校验）。');
    console.log('  --retokenize 需配合 --apply：对每门课按导入链路重新分词并刷新 lesson_tokens。');
    console.log('               单独使用（无 --apply）等价 dry-run，只分词预览，不写库。');
    return;
  }

  const dbPath = path.join(getDataDirectory(), 'lingq.db');
  console.log(
    `F-06 SRT 残留清理${RETOKENIZE ? ' + F-12 重新分词' : ''} — ${APPLY ? 'APPLY（将写库）' : 'DRY-RUN（不写库）'}`
  );
  console.log(`数据库: ${dbPath}${APPLY ? '' : ' [只读]'}\n`);

  const { lessons, tokenCounts } = loadLessonsReadonly(dbPath);

  const plans: Plan[] = [];
  const skipped: { row: LessonRow; reason: string }[] = [];

  for (const row of lessons) {
    const result = cleanSrtResidue(row.content);
    if (result.removedTimestamps === 0 && result.removedIndices === 0) continue; // 无残留

    const problem = validateCleaned(result.cleaned);
    if (problem !== null) {
      skipped.push({ row, reason: problem });
      console.log(`[SKIP] 「${row.title}」 id=${row.id} lang=${row.language} — ${problem}\n`);
      continue;
    }
    plans.push({
      row,
      cleaned: result.cleaned,
      removedTimestamps: result.removedTimestamps,
      removedIndices: result.removedIndices,
      currentTokenCount: tokenCounts.get(row.id) ?? 0,
    });
  }

  // F-12：--retokenize 时重新分词覆盖全部课程，content 取「当前」正文（本轮清洗过的用清洗后）。
  const retokenizeTargets: RetokenizeTarget[] = RETOKENIZE
    ? lessons.map((lesson) => {
        const cleaned = plans.find((p) => p.row.id === lesson.id)?.cleaned;
        return {
          lesson,
          content: cleaned ?? lesson.content,
          currentTokenCount: tokenCounts.get(lesson.id) ?? 0,
        };
      })
    : [];
  if (RETOKENIZE && retokenizeTargets.length > 0) {
    await prepareRetokenize(retokenizeTargets);
  }

  plans.forEach((plan, i) => {
    console.log(
      `[${i + 1}] 「${plan.row.title}」 id=${plan.row.id} lang=${plan.row.language}\n` +
        `     清除 ${plan.removedTimestamps} 个时间戳行 + ${plan.removedIndices} 个序号行` +
        `（长度 ${plan.row.content.length} → ${plan.cleaned.length} 字符）\n` +
        `     改前(${PREVIEW_CHARS}): "${preview(plan.row.content)}"\n` +
        `     改后(${PREVIEW_CHARS}): "${preview(plan.cleaned)}"\n`
    );
  });

  if (RETOKENIZE && retokenizeTargets.length > 0) {
    console.log(
      `— 重新分词预览（F-12，lesson_tokens 旧数 → 新数${APPLY ? '' : '，dry-run 未写库'}）—`
    );
    retokenizeTargets.forEach((t, i) => {
      const arrow =
        t.newTokens !== undefined
          ? `${t.currentTokenCount} → ${t.newTokens.length} 行`
          : '分词失败（将跳过）';
      console.log(
        `  [${i + 1}] 「${t.lesson.title}」 id=${t.lesson.id} lang=${t.lesson.language} — lesson_tokens: ${arrow}`
      );
    });
    console.log('');
  }

  let applied = 0;
  let retokenized = 0;
  let retokenizeFailed = 0;
  if (APPLY && (plans.length > 0 || RETOKENIZE)) {
    const db = getDatabase(dbPath);
    try {
      const update = db.prepare('UPDATE lessons SET content = ? WHERE id = ?');
      const applyAll = db.transaction((rows: Plan[]) => {
        let n = 0;
        for (const p of rows) {
          if (update.run(p.cleaned, p.row.id).changes > 0) n++;
        }
        return n;
      });
      applied = applyAll(plans);

      const readBack = db.prepare('SELECT content FROM lessons WHERE id = ?');
      let bad = 0;
      for (const p of plans) {
        const back = readBack.get(p.row.id) as { content: string } | undefined;
        const problem = back ? validateCleaned(back.content) : '写库后读不回该课程';
        if (problem !== null) {
          bad++;
          console.log(`[WARN] 「${p.row.title}」 id=${p.row.id} 回读校验失败: ${problem}`);
        }
      }
      console.log(`已写库 ${applied} 门，回读校验${bad === 0 ? '全部通过' : `失败 ${bad} 门`}。`);

      if (RETOKENIZE) {
        for (const t of retokenizeTargets) {
          if (!t.newTokens || t.newTokens.length === 0) {
            retokenizeFailed++;
            console.log(
              `[WARN] 「${t.lesson.title}」 id=${t.lesson.id} 分词结果为空，跳过刷新 lesson_tokens`
            );
            continue;
          }
          try {
            const inserted = refreshLessonTokens(db, t.lesson.id, t.newTokens);
            retokenized++;
            console.log(
              `[re-tokenize] 「${t.lesson.title}」 id=${t.lesson.id} lesson_tokens ${t.currentTokenCount} → ${inserted} 行`
            );
          } catch (e) {
            retokenizeFailed++;
            console.log(
              `[WARN] 「${t.lesson.title}」 id=${t.lesson.id} 刷新 lesson_tokens 失败并已回滚该课: ${
                e instanceof Error ? e.message : String(e)
              }`
            );
          }
        }
      }
    } finally {
      closeDatabase();
    }
  }

  console.log(
    `\n汇总: 共扫描 ${lessons.length} 门，可清洗 ${plans.length} 门，已应用 ${applied} 门` +
      `${APPLY ? '' : '（dry-run，未写库）'}` +
      `${skipped.length > 0 ? `；另有 ${skipped.length} 门含残留但校验未通过，已跳过` : ''}` +
      `${
        RETOKENIZE
          ? `；重新分词 ${retokenized} 门${retokenizeFailed > 0 ? `，失败/回滚 ${retokenizeFailed} 门` : ''}${APPLY ? '' : '（dry-run 预览，未写库）'}`
          : ''
      }`
  );
  if (!APPLY && plans.length > 0) {
    console.log('确认以上改前/改后内容无误后，再执行: npx ts-node scripts/clean-srt-residue.ts --apply');
  }
  if (!APPLY && RETOKENIZE) {
    console.log(
      '重新分词预览仅供核对；确认 token 旧数→新数合理后，执行: npx ts-node scripts/clean-srt-residue.ts --apply --retokenize'
    );
  }
}

main().catch((e) => {
  console.error(`[错误] 清理脚本失败: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
});
