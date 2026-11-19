// JSONL 数据交换层（设计文档 4.2「脚本与版本交换层」）：
// 把课程资产导出为标准化 JSONL 快照，字段对齐设计文档的 text_items 表，
// 便于本地脚本批量生成 / AI 清洗 / Git 版本追踪与备份。
import { loadCourses } from '../data/store.js';

const SENTENCE_END = /[。！？.!?…]/;

function itemTypeOf(text) {
  const t = String(text || '').trim();
  if (!t) return 'word';
  if (SENTENCE_END.test(t)) return 'classical_sentence';
  if (/\s/.test(t)) return 'phrase';
  return 'word';
}

function lingMetaOf(screen) {
  const meta = {};
  if (screen.phonetic) meta.phonetic = screen.phonetic;
  if (screen.kana) meta.kana = screen.kana;
  if (Array.isArray(screen.furigana)) meta.furigana = screen.furigana;
  if (screen.gender) meta.gender = screen.gender;
  return meta;
}

function slugOf(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\u3040-\u30ff\u4e00-\u9fff]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 48) || 'item';
}

// 课程内容 → text_items 记录数组（同一文本跨课程去重，保留首次出现的场景与元数据）。
export function exportTextItems(courses) {
  const seen = new Set();
  const items = [];

  const push = (course, lessonId, screen, text) => {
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

export function toJsonl(items) {
  return items.map((i) => JSON.stringify(i)).join('\n') + '\n';
}

export function buildExport() {
  const { courses } = loadCourses();
  const items = exportTextItems(courses);
  return {
    jsonl: toJsonl(items),
    count: items.length,
    langs: [...new Set(items.map((i) => i.lang))].sort(),
  };
}
