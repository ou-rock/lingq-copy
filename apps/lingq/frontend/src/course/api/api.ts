// API 客户端：从 apps/immerso/public/js/api.js 逐函数移植。
// 优先走后端，失败时回退到静态课程数据（保证可纯静态部署）。
//
// 路径前缀说明：挂载于 langRock 网关的 course 挂载点时，api 与 data 的前缀由
// course.html 的挂载适配器统一添加——本文件源码不出现任何网关前缀字样
// （design W6 断言；独立部署时适配器不生效，行为与迁移前完全一致）。
import type {
  Course, CourseLessonLevels, GistQuiz, GistQuizGradeResult, Lesson, LibraryPlan, LibrarySearchResult, LibraryVideo, Progress,
  ReviewItem, Settings, Transcript, Unit, VideoSessionPayload, VocabBank,
} from '../types';

import { previousPublicCourses, verifyCatalog } from '../assets/verify-catalog.mjs';

const BASE = '';
async function getJSON<T>(url: string, fallback: T | null = null): Promise<T> {
  try {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return (await res.json()) as T;
  } catch (err) {
    if (fallback) return fallback;
    throw err;
  }
}

async function fetchJSON<T>(url: string, opts?: RequestInit): Promise<T> {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return (await res.json()) as T;
}

let coursesCache: Promise<Course[]> | undefined;
let assets: Record<string, string> = {};
interface Catalog { courses?: Course[]; assets?: Record<string, string> }

export function legacyCourses() {
  try {
    const override = globalThis.localStorage?.getItem('langrock.course.catalog');
    if (override) return override === 'legacy';
  } catch { /* Storage can be disabled. */ }
  return import.meta.env.VITE_COURSE_CATALOG === 'legacy';
}

export async function fetchCourses(): Promise<Course[]> {
  coursesCache ??= loadDirectory().catch(error => { coursesCache = undefined; throw error; });
  return coursesCache;
}

async function loadDirectory(): Promise<Course[]> {
  const legacy = legacyCourses();
  const paths = legacy ? ['/api/courses', '/data/courses.json'] :
    ['/api/catalog/manifest.json', '/data/catalog/manifest.json'];
  for (const url of paths) {
    const catalog = await getJSON<Catalog>(url, {});
    if (Array.isArray(catalog?.courses)) {
      if (!legacy) {
        try { await verifyCatalog(catalog, hashBytes); } catch { continue; }
      }
      assets = catalog.assets || {};
      return catalog.courses;
    }
  }
  // During an upgrade without connectivity the installed legacy worker's
  // public package can be the only complete copy. Read that local copy only.
  if (!legacy && globalThis.caches) {
    const local = await previousPublicCourses(caches).catch(() => undefined);
    if (local?.ok) {
      const archived = await local.json().catch(() => ({}));
      if (Array.isArray(archived.courses)) return archived.courses;
    }
  }
  throw new Error('此设备暂无可用课程目录。请联网打开课程，再离线学习。');
}

async function hashBytes(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
    : (await import('@noble/hashes/sha2')).sha256(bytes);
  return Array.from(digest, b => b.toString(16).padStart(2, '0')).join('');
}

export async function fetchShard<T>(hash: string): Promise<T> {
  if (!/^[a-f\d]{64}$/.test(hash)) throw new Error('课程资源地址无效');
  const response = await fetch('/data/catalog/objects/' + hash + '.json');
  if (!response.ok) throw new Error('课程资源尚未下载，请联网后重试');
  const bytes = await response.arrayBuffer();
  if (await hashBytes(new Uint8Array(bytes)) !== hash) throw new Error('课程资源校验失败');
  return JSON.parse(new TextDecoder().decode(bytes)) as T;
}

export function publicAsset(original: string, key = original): string {
  const hash = assets[key];
  if (!hash) return original;
  return 'data/catalog/objects/' + hash + (key.endsWith('.webp') ? '.webp' : '.json');
}

export function coursePlateAsset(originalKey: string): string | undefined {
  const key = originalKey.replace('/images/curriculum/', '/images/course-plates/');
  if (assets[key]) return publicAsset(key.slice(1), key);
  return legacyCourses() ? key.slice(1) : undefined;
}

export async function loadStories(course: Course) {
  return course.storiesShard ? fetchShard<NonNullable<Course['stories']>>(course.storiesShard) : course.stories || [];
}

export async function fetchCourse(courseId: string): Promise<Course | null> {
  const courses = await fetchCourses();
  return courses.find((c) => c.id === courseId) || null;
}

export async function fetchCourseLevels(courseId: string): Promise<CourseLessonLevels> {
  const course = await fetchCourse(courseId);
  if (course?.levels) return course.levels;
  const data = await getJSON<Record<string, { lessons?: CourseLessonLevels }>>('/data/course-levels.json', {});
  return data?.[courseId]?.lessons ?? {};
}
export function nextLesson(course: Course, lessonId: string): { unit: Unit; lesson: Lesson } | null {
  for (const unit of course.units || []) {
    if (unit.kind !== 'book') continue;
    const bookIdx = (unit.lessons || []).findIndex((l) => l.id === lessonId);
    if (bookIdx >= 0) {
      return bookIdx + 1 < unit.lessons.length ? { unit, lesson: unit.lessons[bookIdx + 1] } : null;
    }
  }
  const all = (course.units || []).flatMap(unit => (
    unit.kind === 'book'
      ? []
      : unit.lessons.filter(lesson => !lesson.supplemental).map(lesson => ({ unit, lesson }))
  ));
  const idx = all.findIndex((x) => x.lesson.id === lessonId);
  return idx >= 0 && idx + 1 < all.length ? all[idx + 1] : null;
}

export function fetchProgress(): Promise<{ progress: Progress | null }> {
  return getJSON(`${BASE}/api/progress`, { progress: null });
}

export function newSubmissionId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

export async function postLessonResult(lessonId: string, courseId: string, score: number, submissionId?: string): Promise<Progress | null> {
  try {
    const data = await fetchJSON<{ progress: Progress }>(`${BASE}/api/progress/lesson`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ lessonId, courseId, score, submissionId }),
    });
    return data.progress ?? null;
  } catch {
    return null;
  }
}

export async function postPhrase(action: string, phrase: unknown): Promise<Progress | null> {
  try {
    const data = await fetchJSON<{ progress: Progress }>(`${BASE}/api/progress/phrase`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action, phrase }),
    });
    return data.progress;
  } catch {
    return null;
  }
}

export function postReview(item: unknown, correct: boolean, rating?: string, submissionId?: string): Promise<Progress | null> {
  return saveReview({ item, correct, rating, submissionId });
}

export function enqueueReview(item: unknown): Promise<Progress | null> {
  return saveReview({ item, correct: true, enqueueOnly: true });
}

async function saveReview(payload: { item: unknown; correct: boolean; rating?: string; submissionId?: string; enqueueOnly?: boolean }): Promise<Progress | null> {
  try {
    const data = await fetchJSON<{ progress: Progress }>(`${BASE}/api/progress/review`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return data.progress ?? null;
  } catch {
    return null;
  }
}

export async function postSettings(patch: Partial<Settings>): Promise<Progress | null> {
  try {
    const data = await fetchJSON<{ progress: Progress }>(`${BASE}/api/progress/settings`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(patch),
    });
    return data.progress;
  } catch {
    return null;
  }
}

export async function fetchDueItems(courseId?: string): Promise<ReviewItem[] | null> {
  const url = courseId ? `${BASE}/api/review/due?courseId=${encodeURIComponent(courseId)}` : `${BASE}/api/review/due`;
  const data = await getJSON<{ items: ReviewItem[] | null }>(url, { items: null });
  return Array.isArray(data?.items) ? data.items : null;
}

/* ---------------- 真实语料库 ---------------- */

export async function fetchLibrarySearch(q: string, courseId = 'ja', { limit = 12, captionsOnly = true }: { limit?: number; captionsOnly?: boolean } = {}): Promise<LibrarySearchResult> {
  const params = new URLSearchParams({ q });
  if (courseId) params.set('courseId', courseId);
  params.set('limit', String(limit));
  if (captionsOnly) params.set('captionsOnly', '1');
  const res = await fetch(`${BASE}/api/library/search?${params}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `搜索失败（HTTP ${res.status}）`);
  return data;
}

export async function fetchTranscript(video: string, courseId = 'ja'): Promise<Transcript> {
  const res = await fetch(`${BASE}/api/library/transcript?video=${encodeURIComponent(video)}&courseId=${encodeURIComponent(courseId)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `字幕加载失败（HTTP ${res.status}）`);
  return data;
}

export async function postLibraryTest(): Promise<{ ok?: boolean; message?: string }> {
  const res = await fetch(`${BASE}/api/library/test`, { method: 'POST' });
  return res.json();
}

/* ---------------- 频道追踪（免费 channel/resolve + channel/latest） ---------------- */

async function getJSONOrThrow<T>(url: string): Promise<T> {
  const res = await fetch(url);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `请求失败（HTTP ${res.status}）`);
  return data;
}

export async function fetchChannel(input: string): Promise<{ channelId: string; channel?: { title?: string; name?: string } }> {
  return getJSONOrThrow(`${BASE}/api/library/channel?input=${encodeURIComponent(input)}`);
}

export async function fetchChannelLatest(channel: string, { limit = 12 }: { limit?: number } = {}): Promise<{ videos: LibraryVideo[]; cached?: boolean }> {
  const params = new URLSearchParams({ channel, limit: String(limit) });
  return getJSONOrThrow(`${BASE}/api/library/channel/latest?${params}`);
}

/* ---------------- 高频词汇库（主题音频闪卡） ---------------- */

export async function fetchVocabBank(): Promise<VocabBank> {
  const res = await fetch(publicAsset('/data/vocab-bank.json'));
  if (!res.ok) throw new Error(`词汇库加载失败（HTTP ${res.status}）`);
  return res.json();
}

/* ---------------- 视频学习闭环（预习 → 回看） ---------------- */

export async function fetchLibraryInfo(video: string): Promise<{ title?: string; author?: string; lang?: string }> {
  const res = await fetch(`${BASE}/api/library/info?video=${encodeURIComponent(video)}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `信息加载失败（HTTP ${res.status}）`);
  return data;
}

// 理解度缺口分析 + 预习微课蓝图。
export async function fetchLibraryPlan(video: string, courseId = 'ja', opts?: { recompute?: boolean }): Promise<LibraryPlan> {
  const params = new URLSearchParams({ video, courseId });
  if (opts?.recompute) params.set('recompute', '1');
  const res = await fetch(`${BASE}/api/library/plan?${params}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `分析失败（HTTP ${res.status}）`);
  return data;
}

// 记录视频学习会话；rewatchCompleted=true 时攻克词写入 SRS 长期记忆库并提交校准/IRT 更新。
export async function postVideoSession(payload: VideoSessionPayload): Promise<Progress | null> {
  try {
    const data = await fetchJSON<{ progress: Progress }>(`${BASE}/api/progress/video-session`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    return data.progress;
  } catch {
    return null;
  }
}

// 获取可选 1 题 L1（中文）篇章主旨微测。
export async function fetchGistQuiz(video: string, courseId = 'ja', title?: string): Promise<GistQuiz> {
  const params = new URLSearchParams({ video, courseId });
  if (title) params.set('title', title);
  const res = await fetch(`${BASE}/api/library/gist-quiz?${params}`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.quiz) throw new Error(data.error || `主旨微测加载失败（HTTP ${res.status}）`);
  return data.quiz as GistQuiz;
}

// 提交 L1 中文主旨微测作答，回流 IRT 与 calibration.jsonl。
export async function postGistQuizAnswer(payload: {
  videoId: string;
  courseId: string;
  selectedIndex: number;
  predictedOverall?: number | null;
  grammarPatterns?: Array<{ id: string; label: string; level: number }>;
  domains?: string[];
  speechCps?: number | null;
}): Promise<GistQuizGradeResult> {
  const res = await fetch(`${BASE}/api/library/gist-quiz/answer`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `作答提交失败（HTTP ${res.status}）`);
  return data as GistQuizGradeResult;
}


export interface ImportedCoursePack {
  videoId: string;
  lang: string;
  title: string;
  author?: string;
  thumbnail?: string | null;
  sentenceCount: number;
  exportedAt?: string;
  learnPath: string;
}

export async function fetchImportedPacks(): Promise<ImportedCoursePack[]> {
  const res = await fetch(`${BASE}/api/library/imported-packs`);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `课程包列表加载失败（HTTP ${res.status}）`);
  return Array.isArray(data.packs) ? data.packs as ImportedCoursePack[] : [];
}

export class CoursePackExistsError extends Error {
  code = 'PACK_EXISTS';
  videoId?: string;
  lang?: string;
  title?: string;
  constructor(message: string, extra: { videoId?: string; lang?: string; title?: string } = {}) {
    super(message);
    this.name = 'CoursePackExistsError';
    this.videoId = extra.videoId;
    this.lang = extra.lang;
    this.title = extra.title;
  }
}

export async function importCoursePack(payload: unknown, opts?: { overwrite?: boolean }): Promise<ImportedCoursePack & { ok: boolean; overwritten?: boolean }> {
  const url = `${BASE}/api/library/import-pack${opts?.overwrite ? '?overwrite=1' : ''}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 409 || data.code === 'PACK_EXISTS') {
    throw new CoursePackExistsError(data.error || '该课程已导入。确认覆盖后再导入。', data);
  }
  if (!res.ok) throw new Error(data.error || `课程包导入失败（HTTP ${res.status}）`);
  return data as ImportedCoursePack & { ok: boolean; overwritten?: boolean };
}

export async function importCoursePackFile(file: File, opts?: { overwrite?: boolean }): Promise<ImportedCoursePack & { ok: boolean; overwritten?: boolean }> {
  const text = await file.text();
  let payload: unknown;
  try {
    payload = JSON.parse(text);
  } catch {
    throw new Error('这不是有效的 JSON 课程包');
  }
  return importCoursePack(payload, opts);
}

function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const star = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (star) {
    try { return decodeURIComponent(star[1]); } catch { /* 保持原值 */ }
  }
  const plain = header.match(/filename="?([^";]+)"?/i);
  return plain ? plain[1] : fallback;
}

export async function downloadCoursePack(video: string, courseId = 'ja'): Promise<string> {
  const params = new URLSearchParams({ video, courseId });
  const res = await fetch(`${BASE}/api/library/export-pack?${params}`);
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error((data as { error?: string }).error || `导出课程包失败（HTTP ${res.status}）`);
  }
  const blob = await res.blob();
  const filename = filenameFromDisposition(
    res.headers.get('content-disposition'),
    `langrock-${courseId}-${video}.langrock-pack.json`,
  );
  const href = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = href;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(href);
  return filename;
}

export async function deleteImportedPack(video: string, courseId = 'ja'): Promise<ImportedCoursePack & { ok: boolean }> {
  const params = new URLSearchParams({ video, courseId });
  const res = await fetch(`${BASE}/api/library/imported-pack?${params}`, { method: 'DELETE' });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `删除课程包失败（HTTP ${res.status}）`);
  return data as ImportedCoursePack & { ok: boolean };
}
