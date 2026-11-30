// iPad 轻阅读前端 API 客户端 —— 全部复用同源网关下的 /reader/api/* 与 /api/v1/*
// 会话通过 HttpOnly Cookie (langrock_session) 自动携带，与桌面端共享词库、进度与缓存。

const READER_BASE = '/reader/api';

async function apiFetch(url, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const res = await fetch(url, {
    credentials: 'same-origin',
    ...options,
    headers,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    const message =
      body?.error?.message ||
      (typeof body?.error === 'string' ? body.error : '') ||
      body?.message ||
      `请求失败 (${res.status})`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }

  if (res.status === 204) return null;
  return res.json();
}

const readerApi = (path, options) => apiFetch(`${READER_BASE}${path}`, options);

// ─── 身份认证 ────────────────────────────────────────────────────────────────

export async function getAuthMe() {
  const res = await fetch(`${READER_BASE}/auth/me`, { credentials: 'same-origin' });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, setupRequired: !!data.setupRequired, user: data.user || null };
}

export function login(username, password) {
  return readerApi('/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function registerFirstAdmin(username, password) {
  return readerApi('/auth/register-first-admin', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export function logout() {
  return readerApi('/auth/logout', { method: 'POST' });
}

// ─── 书架与课程 ──────────────────────────────────────────────────────────────

export function getLessonCounts(signal) {
  return readerApi('/lessons/counts', { signal });
}

export function getLessonSummaries({ language, sort = 'date', level, closureStage, q, cursor, limit = 24 } = {}, signal) {
  const params = new URLSearchParams();
  if (language) params.set('language', language);
  if (sort) params.set('sort', sort);
  if (level) params.set('level', level);
  if (closureStage && closureStage !== 'all') params.set('closureStage', closureStage);
  if (q) params.set('q', q);
  if (cursor) params.set('cursor', cursor);
  params.set('limit', String(limit));
  return readerApi(`/lessons/summary?${params.toString()}`, { signal });
}

export function getLesson(id, signal) {
  return readerApi(`/lessons/${encodeURIComponent(id)}`, { signal });
}

export function getRecentLessons(limit = 8, signal) {
  return readerApi(`/lessons/recent?limit=${limit}`, { signal });
}

export function listFolders(signal) {
  return readerApi('/folders', { signal });
}

export function createFolder(name) {
  return readerApi('/folders', { method: 'POST', body: JSON.stringify({ name }) });
}

export function renameFolder(id, name) {
  return readerApi(`/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

export function deleteFolder(id) {
  return readerApi(`/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function assignLessonFolder(lessonId, folderId) {
  return readerApi(`/folders/lesson/${encodeURIComponent(lessonId)}`, { method: 'PUT', body: JSON.stringify({ folderId }) });
}

export function getLessonWords(language, lessonId, signal) {
  const params = new URLSearchParams({ lessonId });
  return readerApi(`/words/${encodeURIComponent(language)}?${params.toString()}`, { signal });
}

export function getLessonPhrases(lessonId, signal) {
  return readerApi(`/phrases/${encodeURIComponent(lessonId)}`, { signal });
}

export function getReadingAids(lessonId, aids, signal) {
  const params = new URLSearchParams({ aids: aids.join(',') });
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/reading-aids?${params.toString()}`, { signal });
}

// ─── 查词、状态标记、词组与翻译 ──────────────────────────────────────────────

export function lookupDictionary(word, language, retry = false) {
  const suffix = retry ? '?retry=1' : '';
  return readerApi(`/dictionary/${encodeURIComponent(language)}/${encodeURIComponent(word)}${suffix}`);
}

export function translateSentence(text, language) {
  const params = new URLSearchParams({ text });
  return readerApi(`/translate/${encodeURIComponent(language)}?${params.toString()}`);
}

export function updateWordStatus(word, level, language, origin) {
  return readerApi(`/words/${encodeURIComponent(word)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ level, language, origin }),
  });
}

export function markWordKnown(word, language) {
  return readerApi(`/words/${encodeURIComponent(word)}/known`, {
    method: 'PUT',
    body: JSON.stringify({ language }),
  });
}

export function batchUpdateWordStatus(words, level, language) {
  return readerApi('/words/batch-status', {
    method: 'PUT',
    body: JSON.stringify({ words, level, language }),
  });
}

export function addWordDefinition(word, definition, language, origin) {
  return readerApi(`/words/${encodeURIComponent(word)}/definition`, {
    method: 'POST',
    body: JSON.stringify({ definition, language, origin }),
  });
}

export function createPhrase({ lessonId, startPosition, endPosition, language }) {
  return readerApi('/phrases', {
    method: 'POST',
    body: JSON.stringify({ lessonId, startPosition, endPosition, language }),
  });
}

export function deletePhrase(phraseId) {
  return readerApi(`/phrases/${encodeURIComponent(phraseId)}`, { method: 'DELETE' });
}

// ─── 服务端语音合成 (电脑端 Edge TTS / StepFun) ──────────────────────────────

export function synthesizeSpeech(text, language, rate = 1) {
  return readerApi('/tts', {
    method: 'POST',
    body: JSON.stringify({ text, language, rate }),
  });
}

/**
 * 批量预加载单页最小集（未掌握生词释义 + 本页句译 + 电脑端 TTS 音频）
 */
export function preloadPageMinimalSet(payload, signal) {
  return readerApi('/translate/preload', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

// ─── iPad 端快捷导入（由本地电脑抓取与分词） ─────────────────────────────────

function makeIdempotencyKey() {
  return `ipad_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 9)}`;
}

export function importWebUrl({ url, language, title }) {
  return readerApi('/lessons/import-url', {
    method: 'POST',
    headers: { 'Idempotency-Key': makeIdempotencyKey() },
    body: JSON.stringify({ url, language, ...(title ? { title } : {}) }),
  });
}

export function importPasteText({ text, language, title }) {
  return readerApi('/lessons', {
    method: 'POST',
    headers: { 'Idempotency-Key': makeIdempotencyKey() },
    body: JSON.stringify({ format: 'txt', text, language, ...(title ? { title } : {}) }),
  });
}

export function importYoutube({ video, courseId }) {
  return apiFetch('/api/v1/import/youtube', {
    method: 'POST',
    body: JSON.stringify({ video, courseId }),
  });
}

// ─── 渐进式阅读与 AI 阶段性结案 ──────────────────────────────────────────────

export function getLessonFocusBlockers(lessonId, sentencesPerPage = 16, signal) {
  const params = new URLSearchParams({ sentencesPerPage: String(sentencesPerPage) });
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/focus-blockers?${params.toString()}`, { signal });
}

export function getLessonClosureLatest(lessonId, signal) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/latest`, { signal });
}

export function previewLessonClosure(lessonId, trajectory, signal) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/preview`, {
    method: 'POST',
    body: JSON.stringify(trajectory),
    signal,
  });
}

export function commitLessonClosure(lessonId, payload) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/commit`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export function generateMicroActivation(lessonId, seeds) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/micro-activation`, {
    method: 'POST',
    body: JSON.stringify({ seeds }),
  });
}

export function getClosureGistQuiz(lessonId) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/gist-quiz`);
}

export function answerClosureGistQuiz(lessonId, selectedIndex) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/closure/gist-quiz/answer`, {
    method: 'POST',
    body: JSON.stringify({ selectedIndex }),
  });
}

// ─── 词友陪伴与啊哈时刻（Seed Companion & Aha Loop） ─────────────────────────

/** 本篇 ripe 词友（驱动「老熟人」纸面标记与悬停文案）。 */
export function getLessonSeeds(lessonId, signal) {
  return readerApi(`/lessons/${encodeURIComponent(lessonId)}/seeds`, { signal });
}

/** 啊哈即时收服（幂等；失败时客户端入待发队列，下次结案补账）。 */
export function captureSeed(payload) {
  return readerApi('/seeds/capture', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

/** 词友记列表（carrying=陪伴中 / captured=已收服）。 */
export function getSeedCompanions({ language, state } = {}, signal) {
  const params = new URLSearchParams();
  if (language) params.set('language', language);
  if (state) params.set('state', state);
  const qs = params.toString();
  return readerApi(`/seeds/companions${qs ? `?${qs}` : ''}`, { signal });
}
