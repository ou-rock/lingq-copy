// Leitner 盒式间隔重复：盒 1-5，间隔按天数递增。
export const BOX_INTERVALS_DAYS = [0, 1, 3, 7, 21];

export function intervalForBox(box) {
  const b = Math.min(Math.max(box, 1), BOX_INTERVALS_DAYS.length);
  return BOX_INTERVALS_DAYS[b - 1];
}

export function dueAt(box, now = Date.now()) {
  return now + intervalForBox(box) * 86400000;
}

// 判定一次复习结果，返回新的复习状态。
export function grade(item, correct, now = Date.now()) {
  const current = item || { box: 0, due: 0, seen: 0, lapsed: 0 };
  const box = correct ? Math.min(current.box + 1, BOX_INTERVALS_DAYS.length) : 1;
  return {
    box,
    due: dueAt(box, now),
    seen: (current.seen || 0) + 1,
    lapsed: correct ? current.lapsed || 0 : (current.lapsed || 0) + 1,
  };
}

export function isDue(item, now = Date.now()) {
  if (!item) return true;
  return item.due <= now;
}

// 从课程内容中提取词汇条目（intro / speak / choice 的正确选项）。
export function extractVocab(course) {
  const seen = new Map();
  const add = (text, scene, lessonId) => {
    const key = text.trim().toLowerCase();
    if (!key || seen.has(key)) return;
    seen.set(key, { id: `${course.id}:${key}`, courseId: course.id, text, scene, lessonId, lang: course.speechLang });
  };
  for (const unit of course.units || []) {
    for (const lesson of unit.lessons || []) {
      for (const screen of lesson.screens || []) {
        if (screen.type === 'intro' || screen.type === 'speak') {
          add(screen.text, screen.scene, lesson.id);
        } else if (screen.type === 'choice') {
          const opt = screen.options[screen.answer];
          if (opt) add(screen.prompt.text, opt.scene, lesson.id);
        }
      }
    }
  }
  return [...seen.values()];
}
