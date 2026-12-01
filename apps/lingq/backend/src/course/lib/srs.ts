// Leitner 盒式间隔重复：算法已上提至共享内核 @langrock/shared（packages/shared/srs.js），
// 全平台只有这一份实现。本文件仅作门面 + 保留课程内容域的 extractVocab。
//
// F-33（Round 33）：算法层已从 Leitner 更换为 FSRS（引擎 ts-fsrs）。存量 Leitner
// 条目 {box,due,seen,lapsed} 在首次复习时由 grade() 惰性迁移为 FSRS 卡；
// 熟练度口径统一为 masteryOf()（稳定度天数），历史阈值 MASTERY_KNOWN_DAYS=3（原 box2）。
import * as sharedNs from '@langrock/shared';
import type { FsrsCard, LegacyReviewState } from '@langrock/shared';
import type { Course } from './store';

// 共享内核的运行时出口是聚合对象（packages/shared/index.js：
// module.exports = { languages, srs, contract, curriculum, theme, applyTheme }），
// 而其 index.d.ts 只声明扁平命名导出——reader 侧 src/types/index.ts 的扁平 import
// 仅用于类型层，运行期取不到值。故这里按运行时真实形态取 srs 命名空间，
// 并用手写接口补齐 d.ts 缺失的聚合面（不动共享内核类型文件）。
type ReviewItem = Partial<FsrsCard & LegacyReviewState>;

/** @langrock/shared 的 SRS 命名空间形态（与 packages/shared/srs.js 的导出一致）。 */
interface SrsKernel {
  BOX_INTERVALS_DAYS: number[];
  intervalForBox(box: number): number;
  MASTERY_KNOWN_DAYS: number;
  MASTERY_MASTERED_DAYS: number;
  masteryOf(item: ReviewItem | null | undefined): number;
  // d.ts 把 rating 窄化成 boolean；运行期 normalizeRating 还接受 'good' | 'hard' | 'again'
  grade(item: ReviewItem | null | undefined, rating: boolean | 'good' | 'hard' | 'again', now?: number): FsrsCard;
  isDue(item: ReviewItem | null | undefined, now?: number): boolean;
}

const { srs } = sharedNs as unknown as { srs: SrsKernel };

export const BOX_INTERVALS_DAYS = srs.BOX_INTERVALS_DAYS;
export const intervalForBox = srs.intervalForBox;
export const MASTERY_KNOWN_DAYS = srs.MASTERY_KNOWN_DAYS;
export const MASTERY_MASTERED_DAYS = srs.MASTERY_MASTERED_DAYS;
export const masteryOf = srs.masteryOf;
export function grade(item: ReviewItem | null | undefined, rating: boolean | 'good' | 'hard' | 'again', now?: number): FsrsCard {
  // 保留来源和提交凭据，同时让 FSRS 接管旧 Leitner 调度字段。
  const { box: _box, seen: _seen, lapsed: _lapsed, ...metadata } = item ?? {};
  return { ...metadata, ...srs.grade(item, rating, now) };
}
export const isDue = srs.isDue;

/** 从课程内容中提取出的词汇条目。 */
export interface VocabEntry {
  id: string;
  courseId: string;
  text: string;
  scene: string | undefined;
  lessonId: string;
  lang: string | undefined;
}

// 从课程内容中提取词汇条目（intro / speak / choice 的正确选项）。
export function extractVocab(course: Course): VocabEntry[] {
  const seen = new Map<string, VocabEntry>();
  const add = (text: string, scene: string | undefined, lessonId: string) => {
    const key = text.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.set(key, { id: `${course.id}:${key}`, courseId: course.id, text, scene, lessonId, lang: course.speechLang });
  };
  for (const unit of course.units || []) {
    // 书库单元（kind="book"）承载长篇图页与章节摘录，不进入单句/词汇闪卡池。
    if (unit.kind === 'book') continue;
    for (const lesson of unit.lessons || []) {
      for (const screen of lesson.screens || []) {
        // intro/speak 必有 text，choice 必有 prompt/options/answer（课程内容 schema 保证）
        if (screen.type === 'intro' || screen.type === 'speak') {
          add(screen.text!, screen.scene, lesson.id);
        } else if (screen.type === 'choice') {
          const opt = screen.options![screen.answer!];
          // 看图选择题把场景挂在题目上（scene/sceneImage），选项只有文字：回退到题目场景
          if (opt) add(screen.prompt!.text!, opt.scene || screen.scene, lesson.id);
        }
      }
    }
  }
  return [...seen.values()];
}
