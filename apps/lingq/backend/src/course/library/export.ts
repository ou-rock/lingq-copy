// JSONL 数据交换层（设计文档 4.2「脚本与版本交换层」）：
// 把课程资产导出为标准化 JSONL 快照，字段对齐设计文档的 text_items 表，
// 便于本地脚本批量生成 / AI 清洗 / Git 版本追踪与备份。
import { loadCourses } from '../lib/store';
import type { ContentCourse, ContentScreen } from './analyze';

/** text_items 记录的 item_type 三态（无标点无空格 → word，含空格 → phrase，句末标点 → classical_sentence）。 */
export type TextItemType = 'word' | 'phrase' | 'classical_sentence';

/** text_items 记录的 ling_meta（教学元数据：振假名 / 德语性别等，按屏幕实际字段择要而入）。 */
export interface LingMeta {
  phonetic?: string;
  kana?: string;
  furigana?: unknown[];
  gender?: string;
}

/** text_items 记录（字段对齐设计文档的 text_items 表）。 */
export interface TextItem {
  id: string;
  slug: string;
  lang: string;
  item_type: TextItemType;
  content: string;
  cefr_level: string;
  scene: string | null;
  lesson_id: string;
  ling_meta: LingMeta;
  status: string;
}

const SENTENCE_END = /[。！？.!?…]/;

function itemTypeOf(text: unknown): TextItemType {
  const t = String(text || '').trim();
  if (!t) return 'word';
  if (SENTENCE_END.test(t)) return 'classical_sentence';
  if (/\s/.test(t)) return 'phrase';
  return 'word';
}

function lingMetaOf(screen: ContentScreen): LingMeta {
  const meta: LingMeta = {};
  if (screen.phonetic) meta.phonetic = screen.phonetic;
  if (screen.kana) meta.kana = screen.kana;
  if (Array.isArray(screen.furigana)) meta.furigana = screen.furigana;
  if (screen.gender) meta.gender = screen.gender;
  return meta;
}

function slugOf(text: unknown): string {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'item';
}

// 课程内容 → text_items 记录数组（同一文本跨课程去重，保留首次出现的场景与元数据）。
export function exportTextItems(courses: ContentCourse[]): TextItem[] {
  const seen = new Set<string>();
  const items: TextItem[] = [];

  const push = (course: ContentCourse, lessonId: string, screen: ContentScreen, text: unknown) => {
    const content = String(text || '').trim();
    if (!content) return;
    const key = `${course.id}:${content}`;
    if (seen.has(key)) return;
    seen.add(key);
    items.push({
      id: key,
      slug: `${course.id}_${slugOf(content)}`,
      lang: course.id,
      item_type: itemTypeOf(content),
      content,
      cefr_level: 'A1',
      scene: screen.scene || null,
      lesson_id: lessonId,
      ling_meta: lingMetaOf(screen),
      status: 'approved',
    });
  };

  for (const course of courses) {
    for (const unit of course.units || []) {
      for (const lesson of unit.lessons || []) {
        for (const screen of lesson.screens || []) {
          if (screen.text) push(course, lesson.id, screen, screen.text);
          if (screen.prompt?.text) push(course, lesson.id, screen, screen.prompt.text);
          if (typeof screen.answer === 'string') push(course, lesson.id, screen, screen.answer);
          for (const w of screen.words || []) push(course, lesson.id, screen, w);
          for (const pair of screen.pairs || []) push(course, lesson.id, screen, pair.text);
        }
      }
    }
  }
  return items;
}

export function toJsonl(items: TextItem[]): string {
  return items.map((i) => JSON.stringify(i)).join('\n') + '\n';
}

export function buildExport(): { jsonl: string; count: number; langs: string[] } {
  const { courses } = loadCourses();
  const items = exportTextItems(courses);
  return {
    jsonl: toJsonl(items),
    count: items.length,
    langs: [...new Set(items.map((i) => i.lang))].sort(),
  };
}
