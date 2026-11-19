// API 客户端：优先走后端，失败时回退到静态课程数据（保证可纯静态部署）。
const BASE = '';

async function getJSON(url, fallback = null) {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } catch (err) {
    if (fallback) return fallback;
    throw err;
  }
}

let coursesCache = null;

export async function fetchCourses() {
  if (coursesCache) return coursesCache;
  const data = await getJSON(`${BASE}/api/courses`, null);
  if (data?.courses) {
    coursesCache = data.courses;
    return coursesCache;
  }
  const staticData = await getJSON(`${BASE}/data/courses.json`);
  coursesCache = staticData.courses;
  return coursesCache;
}

export async function fetchCourse(courseId) {
  const courses = await fetchCourses();
  return courses.find((c) => c.id === courseId) || null;
}


export function nextLesson(course, lessonId) {
  const all = (course.units || []).flatMap((u) => u.lessons.map((l) => ({ unit: u, lesson: l })));
  const idx = all.findIndex((x) => x.lesson.id === lessonId);
  return idx >= 0 && idx + 1 < all.length ? all[idx + 1] : null;
}

export function fetchProgress() {
  return getJSON(`${BASE}/api/progress`, { progress: null });
}

export async function postLessonResult(lessonId, courseId, score) {
  try {
    const data = await fetchJSON(`${BASE}/api/progress/lesson`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lessonId, courseId, score }),
    });
    return data.progress;
  } catch {
    return null;
  }
}

export async function postPhrase(action, phrase) {
  try {
    const data = await fetchJSON(`${BASE}/api/progress/phrase`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, phrase }),
    });
    return data.progress;
  } catch {
    return null;
  }
}

export async function postReview(item, correct) {
  try {
    const data = await fetchJSON(`${BASE}/api/progress/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ item, correct }),
    });
    return data.progress;
  } catch {
    return null;
  }
}

export async function postSettings(patch) {
  try {
    const data = await fetchJSON(`${BASE}/api/progress/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return data.progress;
  } catch {
    return null;
  }
}

async function fetchJSON(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

export async function fetchDueItems(courseId) {
  const url = courseId ? `${BASE}/api/review/due?courseId=${courseId}` : `${BASE}/api/review/due`;
  const data = await getJSON(url, { items: [] });
  return data.items || [];
}

/* ---------------- 真实语料库 ---------------- */

export async function fetchLibrarySearch(q, courseId = 'ja', { limit = 12, captionsOnly = true } = {}) {
  const params = new URLSearchParams({ q });
  if (courseId) params.set('courseId', courseId);
  params.set('limit', String(limit));
  if (captionsOnly) params.set('captionsOnly', '1');
  const res = await fetch(`${BASE}/api/library/search?${params}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `搜索失败（HTTP ${res.status}）`);
  return data;
}

export async function fetchTranscript(video, courseId = 'ja') {
  const res = await fetch(`${BASE}/api/library/transcript?video=${encodeURIComponent(video)}&courseId=${encodeURIComponent(courseId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `字幕加载失败（HTTP ${res.status}）`);
  return data;
}

export async function postLibraryTest() {
  const res = await fetch(`${BASE}/api/library/test`, { method: 'POST' });
  return res.json();
}

/* ---------------- 频道追踪（免费 channel/resolve + channel/latest） ---------------- */

async function getJSONOrThrow(url) {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  return data;
}

export async function fetchChannel(input) {
  return getJSONOrThrow(`${BASE}/api/library/channel?input=${encodeURIComponent(input)}`);
}

export async function fetchChannelLatest(channel, { limit = 12 } = {}) {
  const params = new URLSearchParams({ channel, limit: String(limit) });
  return getJSONOrThrow(`${BASE}/api/library/channel/latest?${params}`);
}
/* ---------------- 高频词汇库（主题音频闪卡） ---------------- */

export async function fetchVocabBank() {
  const res = await fetch(`${BASE}/data/vocab-bank.json`);
  if (!res.ok) throw new Error(`词汇库加载失败（HTTP ${res.status}）`);
  return res.json();
}

/* ---------------- 视频学习闭环（预习 → 回看） ---------------- */
export async function fetchLibraryInfo(video) {
  const res = await fetch(`${BASE}/api/library/info?video=${encodeURIComponent(video)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `信息加载失败（HTTP ${res.status}）`);
  return data;
}

// 理解度缺口分析 + 预习微课蓝图。
export async function fetchLibraryPlan(video, courseId = 'ja') {
  const res = await fetch(`${BASE}/api/library/plan?video=${encodeURIComponent(video)}&courseId=${encodeURIComponent(courseId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `分析失败（HTTP ${res.status}）`);
  return data;
}

// 记录视频学习会话；rewatchCompleted=true 时攻克词写入 SRS 长期记忆库。
export async function postVideoSession(payload) {
  try {
    const data = await fetchJSON(`${BASE}/api/progress/video-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return data.progress;
  } catch {
    return null;
  }
}
