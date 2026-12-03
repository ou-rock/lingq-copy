// course 模块（原 Immerso）客户端。
//
// 融合前：融合层通过 HTTP 调用独立部署的 Immerso（:3210，该独立入口已废弃）。
// 融合后：course 由 shell 进程内挂载于 /course，客户端默认**自引用**
// （http://127.0.0.1:<shellPort>/course）；设置 IMMERSO_URL 可指向独立部署的
// course 实例（此时不加 /course 前缀），便于单独开发/调试 course。
let BASE = process.env.IMMERSO_URL || 'http://127.0.0.1:4310';
let PREFIX = process.env.IMMERSO_URL ? '' : '/course';

export function setImmersoBase(url, { prefix = '/course' } = {}) {
  BASE = url;
  PREFIX = prefix;
}

export function courseUrl(pathname) {
  return `${BASE}${PREFIX}${pathname}`;
}

async function getJSON(pathname, { timeoutMs = 20000 } = {}) {
  const res = await fetch(courseUrl(pathname), { signal: AbortSignal.timeout(timeoutMs) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`course ${res.status}: ${data.error || pathname}`);
  }
  return data;
}

async function postJSON(pathname, body, { timeoutMs = 30000 } = {}) {
  const res = await fetch(courseUrl(pathname), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`course ${res.status}: ${data.error || pathname}`);
  }
  return data;
}

export const immerso = {
  get base() {
    return BASE;
  },
  get prefix() {
    return PREFIX;
  },

  async health() {
    try {
      await getJSON('/api/courses', { timeoutMs: 5000 });
      return { ok: true };
    } catch (err) {
      return { ok: false, error: String(err.message || err) };
    }
  },

  // 带时间戳字幕（免费端点；内部有磁盘缓存）
  transcript(video, courseId = 'ja') {
    return getJSON(`/api/library/transcript?video=${encodeURIComponent(video)}&courseId=${encodeURIComponent(courseId)}`);
  },

  // 理解度缺口分析（免费 info + 分词 + 覆盖率）
  plan(video, courseId = 'ja') {
    return getJSON(`/api/library/plan?video=${encodeURIComponent(video)}&courseId=${encodeURIComponent(courseId)}`);
  },

  // 到期复习队列（Leitner，共享内核 srs.js 调度）
  dueReviews(courseId) {
    const q = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
    return getJSON(`/api/review/due${q}`);
  },

  // 学习进度（Leitner 复习态 / 连续学习 / 课程完成度）
  progress() {
    return getJSON('/api/progress');
  },

  // StepFun 语音合成（共享发音引擎）
  tts(text, lang, speed = 1) {
    return postJSON('/api/tts', { text, lang, speed });
  },

  // 关键词搜索 YouTube（计 1 credit，由 course 侧缓存）
  search(q, courseId = 'ja', limit = 12) {
    const params = new URLSearchParams({ q, courseId, limit: String(limit), captionsOnly: '1' });
    return getJSON(`/api/library/search?${params}`);
  },
};
