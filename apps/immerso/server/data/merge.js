// 进度合并（多设备同步，设计文档「账户体系与多设备同步」的零后端轻量版）：
// 用户在一台设备导出进度 JSON，在另一台设备导入；合并规则保证不丢已学内容。
// 纯函数，便于测试与复用。

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

// 校验导入数据是否像一份进度快照；返回 { ok, errors }。
export function validateProgressSnapshot(input) {
  const errors = [];
  if (!isObj(input)) return { ok: false, errors: ['不是合法的 JSON 对象'] };
  if (isObj(input.progress)) {
    // 兼容导出文件的外层包装 { exportedAt, progress: {...} }
    return validateProgressSnapshot(input.progress);
  }
  if (input.lessons !== undefined && !isObj(input.lessons)) errors.push('lessons 应为对象');
  if (input.phrases !== undefined && !Array.isArray(input.phrases)) errors.push('phrases 应为数组');
  if (input.review !== undefined && !isObj(input.review)) errors.push('review 应为对象');
  if (input.videoSessions !== undefined && !Array.isArray(input.videoSessions)) errors.push('videoSessions 应为数组');
  const hasContent = ['lessons', 'phrases', 'review', 'videoSessions', 'stats', 'settings']
    .some((k) => input[k] !== undefined);
  if (!hasContent) errors.push('没有任何可识别的进度字段');
  // 逐项抽查 lessons 结构
  if (isObj(input.lessons)) {
    for (const [id, entry] of Object.entries(input.lessons)) {
      if (!isObj(entry) || typeof entry.score !== 'number') {
        errors.push(`lessons["${id}"] 缺少分数`);
        break;
      }
    }
  }
  return { ok: errors.length === 0, errors };
}

// 进度摘要（导入前预览用）。
export function summarizeProgress(p) {
  const lessons = Object.values(p?.lessons || {});
  const review = Object.values(p?.review || {});
  const mastered = review.filter((r) => (r?.box || 0) >= 4).length;
  return {
    lessons: lessons.length,
    avgScore: lessons.length
      ? Math.round(lessons.reduce((n, l) => n + (l.score || 0), 0) / lessons.length)
      : 0,
    phrases: (p?.phrases || []).length,
    reviewItems: review.length,
    mastered,
    videoSessions: (p?.videoSessions || []).length,
    xp: p?.stats?.xp || 0,
    streak: p?.stats?.streak || 0,
  };
}

// 合并：保留双方已学内容，冲突时取「更先进」的一侧。
// strategy: 'merge'（默认，合并） | 'replace'（用导入数据整体替换）
export function mergeProgress(current, incoming, strategy = 'merge') {
  if (strategy === 'replace') {
    return structuredClone(incoming);
  }
  const base = structuredClone(current || {});
  const inc = structuredClone(incoming || {});

  const out = {
    version: Math.max(base.version || 1, inc.version || 1),
    lessons: { ...(base.lessons || {}) },
    phrases: [...(base.phrases || [])],
    review: { ...(base.review || {}) },
    videoSessions: [...(base.videoSessions || [])],
    stats: { ...(base.stats || {}), ...(inc.stats || {}) },
    settings: { ...(base.settings || {}), ...(inc.settings || {}) },
  };

  // 课程成绩：保留更高分
  for (const [id, entry] of Object.entries(inc.lessons || {})) {
    const prev = out.lessons[id];
    if (!prev || (entry.score || 0) > (prev.score || 0)) out.lessons[id] = entry;
  }

  // 生词簿：按 id 去重合并
  const phraseIds = new Set(out.phrases.map((p) => p.id));
  for (const phrase of inc.phrases || []) {
    if (phrase?.id && !phraseIds.has(phrase.id)) {
      out.phrases.push(phrase);
      phraseIds.add(phrase.id);
    }
  }

  // 复习状态：取盒位更高（更先进）的一侧；盒位相同取到期更早的
  for (const [id, state] of Object.entries(inc.review || {})) {
    const prev = out.review[id];
    if (!prev || isMoreAdvanced(state, prev)) out.review[id] = state;
  }

  // 视频会话：按 (videoId, courseId) 合并，保留更新的完成状态
  const sessionKeys = new Set(out.videoSessions.map((s) => `${s.videoId}|${s.courseId}`));
  for (const session of inc.videoSessions || []) {
    if (!session?.videoId || !session?.courseId) continue;
    const key = `${session.videoId}|${session.courseId}`;
    const prev = out.videoSessions.find((s) => `${s.videoId}|${s.courseId}` === key);
    if (!prev) {
      out.videoSessions.push(session);
      sessionKeys.add(key);
    } else if (session.rewatchCompleted && !prev.rewatchCompleted) {
      Object.assign(prev, session);
    }
  }

  // 统计：经验/连续天数取最大值（不叠加，避免重复计数虚高）
  out.stats.xp = Math.max(base.stats?.xp || 0, inc.stats?.xp || 0);
  out.stats.streak = Math.max(base.stats?.streak || 0, inc.stats?.streak || 0);
  out.stats.dailyGoal = Math.max(base.stats?.dailyGoal || 1, inc.stats?.dailyGoal || 1);

  return out;
}

function isMoreAdvanced(a, b) {
  const boxA = a?.box || 0;
  const boxB = b?.box || 0;
  if (boxA !== boxB) return boxA > boxB;
  // 盒位相同：到期更早 = 更需要复习 = 更新鲜的状态
  return (a?.due || 0) < (b?.due || 0);
}

// 导出文件包装：带元数据，便于识别与预览。
export function buildExportSnapshot(progress) {
  return {
    app: 'immerso-rosetta-clone',
    kind: 'progress-snapshot',
    version: progress?.version || 1,
    exportedAt: new Date().toISOString(),
    summary: summarizeProgress(progress),
    progress,
  };
}
