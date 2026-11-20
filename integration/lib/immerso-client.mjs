// Immerso（沉浸语）HTTP 客户端：融合层通过它调用 Immerso 的字幕采集、
// 复习队列与 StepFun 语音能力（Immerso 运行于 :3210）。
const BASE = process.env.IMMERSO_URL || 'http://127.0.0.1:3210';

async function getJSON(pathname, { timeoutMs = 20000 } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Immerso ${res.status}: ${data.error || pathname}`);
  }
  return data;
}

async function postJSON(pathname, body, { timeoutMs = 30000 } = {}) {
  const res = await fetch(`${BASE}${pathname}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body || {}),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(`Immerso ${res.status}: ${data.error || pathname}`);
  }
  return data;
}

export const immerso = {
  base: BASE,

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

  // 到期复习队列（Leitner）
  dueReviews(courseId) {
    const q = courseId ? `?courseId=${encodeURIComponent(courseId)}` : '';
    return getJSON(`/api/review/due${q}`);
  },

  // StepFun 语音合成（共享发音引擎）
  tts(text, lang, speed = 1) {
    return postJSON('/api/tts', { text, lang, speed });
  },

  // 关键词搜索 YouTube（计 1 credit，由 Immerso 侧缓存）
  search(q, courseId = 'ja', limit = 12) {
    const params = new URLSearchParams({ q, courseId, limit: String(limit), captionsOnly: '1' });
    return getJSON(`/api/library/search?${params}`);
  },
};
