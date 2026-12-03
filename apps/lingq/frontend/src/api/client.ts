/**
 * Shared API client for communicating with the backend.
 * Base URL 指向 langRock 网关下的 reader 模块挂载点（/reader/api），
 * 由网关转发到 reader 后端——浏览器只面向单一 origin（:4310）。
 */

const BASE_URL = '/reader/api';

export interface ApiError {
  message: string;
  status: number;
  requestId?: string;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // Backend routes return `{ error }`; a few return `{ message }`. Check both,
    // otherwise the user only ever sees the bare HTTP status text.
    const message = body.message || body.error || res.statusText;
    throw { message, status: res.status, requestId: res.headers?.get?.('x-request-id') ?? undefined } as ApiError;
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

// ─── Lessons ────────────────────────────────────────────────────────────────────

export const MATERIAL_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unknown'] as const;
export type MaterialLevel = (typeof MATERIAL_LEVELS)[number];
export type MaterialSource = 'manual' | 'file' | 'web' | 'html' | 'ai' | 'unknown';

interface MaterialMetadata {
  source?: MaterialSource;
  level?: MaterialLevel;
  sourceUrl?: string;
}

interface MaterialFilters {
  source?: MaterialSource;
  level?: MaterialLevel;
  q?: string;
  folderId?: string;
}

export interface LessonSummary extends MaterialMetadata {
  id: string;
  title: string;
  language: string;
  importedAt: string;
  new_word_count?: number;
  /** Mastery percentage in the range 0-100. Render directly, do not rescale. */
  progress?: number;
  /** Present on import only: how many lessons a long text was split into. */
  partCount?: number;
  /** ISO timestamp of the last time the learner opened this lesson (recently-read). */
  lastReadAt?: string;
  /** Folder this lesson is filed in, if any. */
  folderId?: string;
}

export interface LessonDetail extends MaterialMetadata {
  id: string;
  title: string;
  language: string;
  content: string;
  tokens: { text: string; position: number; sentenceIndex: number; reading?: string; partOfSpeech?: string; baseForm?: string }[];
  created_at: string;
}

function lessonParams(
  language?: string,
  sort?: string,
  filters: MaterialFilters = {},
) {
  const params = new URLSearchParams();
  if (language) params.set('language', language);
  if (sort) params.set('sort', sort);
  if (filters.source) params.set('source', filters.source);
  if (filters.level) params.set('level', filters.level);
  if (filters.q) params.set('q', filters.q);
  if (filters.folderId) params.set('folderId', filters.folderId);
  return params;
}

export function getLessons(language?: string, sort?: string, filters: MaterialFilters = {}, signal?: AbortSignal): Promise<LessonSummary[]> {
  const qs = lessonParams(language, sort, filters).toString();
  return request<LessonSummary[]>(`/lessons${qs ? '?' + qs : ''}`, { signal });
}

// A deployment may default the cohort off. A per-browser override permits
// a gradual rollout and immediate fallback without clearing learning data.
function useSummaryApi(): boolean {
  try {
    const override = window.localStorage.getItem('reader.lessonSummary');
    if (override === '0' || override === '1') return override === '1';
  } catch { /* storage can be disabled */ }
  return import.meta.env.VITE_READER_LESSON_SUMMARY !== '0';
}

export interface LessonPage {
  items: LessonSummary[];
  nextCursor: string | null;
}

export async function getLessonPage(language?: string, sort?: string, filters: MaterialFilters = {},
  cursor?: string, signal?: AbortSignal): Promise<LessonPage> {
  if (!useSummaryApi()) return { items: await getLessons(language, sort, filters, signal), nextCursor: null };
  const params = lessonParams(language, sort, filters);
  params.set('limit', '24');
  if (cursor) params.set('cursor', cursor);
  return request<LessonPage>('/lessons/summary?' + params, { signal });
}

export async function getLessonCounts(signal?: AbortSignal): Promise<Record<string, number>> {
  if (useSummaryApi()) return request('/lessons/counts', { signal });
  const counts: Record<string, number> = {};
  for (const lesson of await getLessons(undefined, undefined, {}, signal)) counts[lesson.language] = (counts[lesson.language] ?? 0) + 1;
  return counts;
}

// ─── Recently-read ────────────────────────────────────────────────────────────
export interface RecentLesson {
  id: string;
  title: string;
  language: string;
  lastReadAt: string;
  source?: MaterialSource;
  sourceUrl?: string;
  progress: number;
}

export async function getRecentLessons(limit = 8, signal?: AbortSignal): Promise<RecentLesson[]> {
  const { items } = await request<{ items: RecentLesson[] }>(`/lessons/recent?limit=${limit}`, { signal });
  return items;
}

// ─── Folders (reader library organization) ─────────────────────────────────────
export interface Folder {
  id: string;
  name: string;
  position: number;
  lessonCount: number;
}

export async function listFolders(signal?: AbortSignal): Promise<Folder[]> {
  const { items } = await request<{ items: Folder[] }>('/folders', { signal });
  return items;
}

export function createFolder(name: string): Promise<Folder> {
  return request<Folder>('/folders', { method: 'POST', body: JSON.stringify({ name }) });
}

export function renameFolder(id: string, name: string): Promise<Folder> {
  return request<Folder>(`/folders/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ name }) });
}

export function deleteFolder(id: string): Promise<void> {
  return request<void>(`/folders/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export function assignLessonFolder(lessonId: string, folderId: string | null): Promise<{ lessonId: string; folderId: string | null }> {
  return request(`/folders/lesson/${encodeURIComponent(lessonId)}`, { method: 'PUT', body: JSON.stringify({ folderId }) });
}

export function getLesson(id: string, signal?: AbortSignal): Promise<LessonDetail> {
  return request<LessonDetail>(`/lessons/${id}`, { signal });
}

export function deleteLesson(id: string): Promise<void> {
  return request<void>(`/lessons/${id}`, { method: 'DELETE' });
}

export function importLesson(formData: FormData, requestKey?: string): Promise<LessonSummary> {
  return fetch(`${BASE_URL}/lessons`, {
    method: 'POST',
    headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
    body: formData,
  }).then(async (res) => {
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      // Routes report failures under `error`; fall back to `message` and finally
      // the HTTP status text so the user sees the real reason, not "Bad Request".
      throw {
        message: body.error || body.message || res.statusText,
        status: res.status,
        requestId: res.headers?.get?.('x-request-id') ?? undefined,
      } as ApiError;
    }
    return res.json();
  });
}

export function importFromUrl(url: string, language: string, title?: string, level?: MaterialLevel, requestKey?: string): Promise<LessonSummary> {
  return request<LessonSummary>('/lessons/import-url', {
    method: 'POST',
    headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
    body: JSON.stringify({ url, language, title, level }),
  });
}

export function importMaterialText(format: 'txt' | 'html', text: string, language: string, title?: string, level?: MaterialLevel, requestKey?: string): Promise<LessonSummary> {
  return request<LessonSummary>('/lessons', {
    method: 'POST',
    headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
    body: JSON.stringify({ format, text, language, title, level }),
  });
}

export function generateMaterial(prompt: string, language: string, title?: string, level?: MaterialLevel, requestKey?: string): Promise<LessonSummary> {
  return request<LessonSummary>('/lessons/generate', {
    method: 'POST',
    headers: requestKey ? { 'Idempotency-Key': requestKey } : undefined,
    body: JSON.stringify({ prompt, language, title, level }),
  });
}

// ─── TTS ────────────────────────────────────────────────────────────────────────

export interface WordTiming {
  text: string;
  /** Start time in milliseconds from the beginning of the audio. */
  startMs: number;
  durationMs: number;
}

export interface TtsResult {
  audioUrl: string;
  timings: WordTiming[];
  cached: boolean;
  voice: string;
  audioBytes: number;
  /** Which engine produced the audio: StepFun AI or Edge. */
  provider?: 'stepfun' | 'volc' | 'edge';
}

/**
 * Synthesize speech server-side, returning an audio URL and a word timeline.
 * Server generation keeps read-along identical across browsers.
 */
export function synthesizeSpeech(
  text: string,
  language: string,
  rate = 1
): Promise<TtsResult> {
  return request<TtsResult>('/tts', {
    method: 'POST',
    body: JSON.stringify({ text, language, rate }),
  });
}

export interface SimplifiedLesson extends LessonSummary {
  /** Number of known words (level 3+) offered to the model as a rewrite vocabulary. */
  knownWordCount?: number;
  /** True when the source article was truncated to fit the request budget. */
  truncated?: boolean;
  /** True when an existing simplified version was returned; no quota was spent. */
  reused?: boolean;
  /** Output/input character ratio. Low values mean the model summarized. */
  outputRatio?: number;
  usage?: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
    cachedTokens: number;
  } | null;
}

/**
 * 认知极简: AI-rewrite a lesson using words the learner already knows.
 * Creates and returns a NEW lesson; the original is left untouched.
 */
export function simplifyLesson(id: string): Promise<SimplifiedLesson> {
  return request<SimplifiedLesson>(`/lessons/${id}/simplify`, { method: 'POST' });
}

// ─── Vocabulary List ────────────────────────────────────────────────────────────

export interface VocabularyListItem {
  text: string;
  level: number;
  definitions: string[];
  context: string;
  partOfSpeech?: string;
  reading?: string;
  createdAt: string;
  updatedAt?: string;
}

export interface VocabularyListResponse {
  words: VocabularyListItem[];
  total: number;
  page: number;
  perPage: number;
}

export function getVocabularyList(
  language: string,
  params?: { page?: number; perPage?: number; filter?: string; search?: string; sort?: string }
): Promise<VocabularyListResponse> {
  const qs = new URLSearchParams();
  if (params?.page) qs.set('page', String(params.page));
  if (params?.perPage) qs.set('perPage', String(params.perPage));
  if (params?.filter) qs.set('filter', params.filter);
  if (params?.search) qs.set('search', params.search);
  if (params?.sort) qs.set('sort', params.sort);
  const query = qs.toString();
  return request<VocabularyListResponse>(`/vocabulary/${language}${query ? '?' + query : ''}`);
}

// ─── Words / Vocabulary ─────────────────────────────────────────────────────────

export interface WordInfo {
  text: string;
  language: string;
  level: number;
  definitions: string[];
}

export function getWords(language: string, lessonId?: string, signal?: AbortSignal): Promise<WordInfo[]> {
  const query = lessonId ? '?' + new URLSearchParams({ lessonId }) : '';
  return request<WordInfo[]>(`/words/${language}${query}`, { signal });
}

export function getReaderWords(language: string, lessonId: string, signal?: AbortSignal): Promise<WordInfo[]> {
  let scoped = import.meta.env.VITE_READER_LESSON_WORDS !== '0';
  try {
    const override = localStorage.getItem('reader.lessonWords');
    if (override === '0' || override === '1') scoped = override === '1';
  } catch { /* Storage may be disabled for this browser. */ }
  return getWords(language, scoped ? lessonId : undefined, signal);
}

export interface WordOrigin { lessonId: string; position: number }

export function updateWordStatus(word: string, level: number, language?: string, origin?: WordOrigin): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ level, language, origin }),
  });
}

export function addWordDefinition(word: string, definition: string, language?: string, origin?: WordOrigin): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/definition`, {
    method: 'POST',
    body: JSON.stringify({ definition, language, origin }),
  });
}

export function markWordKnown(word: string, language?: string, lessonId?: string): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/known`, {
    method: 'PUT',
    body: JSON.stringify({ language, ...(lessonId ? { lessonId } : {}) }),
  });
}

// ─── Phrases ────────────────────────────────────────────────────────────────────

export function createPhrase(data: {
  lessonId: string;
  text: string;
  language: string;
  startPosition: number;
  endPosition: number;
}): Promise<PhraseInfo> {
  return request<PhraseInfo>('/phrases', {
    method: 'POST',
    body: JSON.stringify(data),
  });
}

export interface PhraseInfo {
  id: string;
  text: string;
  language: string;
  lessonId: string;
  startPosition: number;
  endPosition: number;
  level: number;
}

export function getPhrasesForLesson(lessonId: string, signal?: AbortSignal): Promise<PhraseInfo[]> {
  return request<PhraseInfo[]>(`/phrases/${lessonId}`, { signal });
}

export function deletePhraseById(phraseId: string): Promise<void> {
  return request<void>(`/phrases/${phraseId}`, { method: 'DELETE' });
}

export interface ScannedPhrase {
  text: string;
  meaning: string;
  startToken: number;
  endToken: number;
}

export interface ScannedProperNoun {
  text: string;
  type: 'person' | 'place' | 'other';
  tokenIndex: number;
}

export interface ScanResult {
  phrases: ScannedPhrase[];
  properNouns: ScannedProperNoun[];
}

export function scanArticlePhrases(tokens: string[], language: string): Promise<ScanResult> {
  return request<ScanResult>('/phrases/scan', {
    method: 'POST',
    body: JSON.stringify({ tokens, language }),
  });
}

// ─── Review ─────────────────────────────────────────────────────────────────────

export interface ReviewCard {
  word: string;
  definition: string;
  contextSentence: string;
  level: number;
  nextReviewDate: string;
}

export function getReviewCards(language: string): Promise<ReviewCard[]> {
  return request<ReviewCard[]>(`/review/${language}`);
}

export function submitReviewResult(word: string, result: 'remembered' | 'forgotten', language?: string, dueAt?: string): Promise<void> {
  return request<void>(`/review/${encodeURIComponent(word)}/result`, {
    method: 'POST',
    body: JSON.stringify({ result, language, dueAt }),
  });
}

export function getReviewCount(language: string, signal?: AbortSignal): Promise<{ count: number }> {
  return request<{ count: number }>(`/review/${language}/count`, { signal });
}

// ─── Statistics ─────────────────────────────────────────────────────────────────

export interface LanguageStats {
  knownWordsCount: number;
  distribution: { level1: number; level2: number; level3: number; level4: number; total: number };
  listenSeconds: number;
}

export interface ListeningTimePayload {
  eventId: string;
  language: string;
  deltaSec: number;
}

export function recordListeningTime(
  payload: ListeningTimePayload,
  keepalive = false,
): Promise<{ listenSeconds: number }> {
  return request<{ listenSeconds: number }>('/stats/listening', {
    method: 'POST',
    body: JSON.stringify(payload),
    keepalive,
  });
}

export interface LessonStats {
  lessonId: string;
  title: string;
  totalWords: number;
  knownWords: number;
  progress: number;
}

export function getLanguageStats(language: string): Promise<LanguageStats> {
  return request<LanguageStats>(`/stats/${language}`);
}

export function getLessonStats(lessonId: string): Promise<LessonStats> {
  return request<LessonStats>(`/stats/lessons/${lessonId}`);
}

// ─── Dictionary ─────────────────────────────────────────────────────────────────

export interface DictionaryResult {
  error?: string;
  source: string;
  definitions: string[];
  url?: string;
  type: 'api' | 'link';
}

export function lookupDictionary(word: string, language: string, retry = false): Promise<DictionaryResult[]> {
  return request<DictionaryResult[]>(`/dictionary/${language}/${encodeURIComponent(word)}${retry ? '?retry=1' : ''}`);
}

export interface WordComprehension {
  word: string;
  language: string;
  /** Probability (0..1) that the learner understands this word, estimated by Jev. */
  understands: number | null;
  effort: 'skip' | 'light' | 'normal' | 'intensive' | null;
  source: 'jev' | 'cache' | 'stepfun' | 'llm' | 'local-chat' | 'heuristic';
  model: string | null;
  available: boolean;
  error: string | null;
}

export function getWordComprehension(
  word: string,
  language: string,
  options?: { baseForm?: string; isPhrase?: boolean; signal?: AbortSignal },
): Promise<WordComprehension> {
  const params = new URLSearchParams();
  if (options?.baseForm) params.set('baseForm', options.baseForm);
  if (options?.isPhrase) params.set('isPhrase', '1');
  const qs = params.toString();
  return request<WordComprehension>(
    `/comprehension/${language}/${encodeURIComponent(word)}${qs ? '?' + qs : ''}`,
    { signal: options?.signal },
  );
}

export interface BatchWordComprehensionEntry {
  understands: number;
  effort: string;
  source: string;
  model: string | null;
  impact?: number;
  isKeyBlocker?: boolean;
  seriesCount?: number;
  partsAppeared?: number;
}

export interface BatchWordComprehensionResponse {
  available: boolean;
  error: string | null;
  model: string | null;
  results: Record<string, BatchWordComprehensionEntry>;
  seriesInfo?: {
    totalParts: number;
    cleanChars: number;
    impactLimit: number;
  };
}

export function getBatchWordComprehension(
  language: string,
  items: Array<{ word: string; baseForm?: string; isPhrase?: boolean; count?: number; partOfSpeech?: string }>,
  options?: { lessonId?: string; articleTitle?: string; articleText?: string; signal?: AbortSignal },
): Promise<BatchWordComprehensionResponse> {
  return request<BatchWordComprehensionResponse>(`/comprehension/${language}/batch`, {
    method: 'POST',
    body: JSON.stringify({
      items,
      lessonId: options?.lessonId,
      articleTitle: options?.articleTitle,
      articleText: options?.articleText,
    }),
    signal: options?.signal,
  });
}

export interface LessonBlockerEntry {
  word: string;
  understands: number;
  calibratedUnderstands: number;
  impact: number;
  effort?: string;
  seriesCount?: number;
  partsAppeared?: number;
}

export interface LessonBlockersResponse {
  lessonId: string;
  status: 'ready' | 'heuristic_fallback';
  recomputing: boolean;
  source: 'jev' | 'stepfun' | 'local-chat' | 'llm' | 'heuristic';
  model: string | null;
  vocabVersion: number;
  algoVersion: string;
  ruleVersion: string;
  computedAt: string | null;
  blockers: LessonBlockerEntry[];
  seriesInfo?: {
    totalParts: number;
    cleanChars: number;
    impactLimit: number;
  };
  calibration?: {
    bias: number;
    effectiveBias: number;
    samples: number;
  };
}

export function getLessonBlockers(
  lessonId: string,
  options?: { signal?: AbortSignal },
): Promise<LessonBlockersResponse> {
  return request<LessonBlockersResponse>(`/lessons/${encodeURIComponent(lessonId)}/blockers`, {
    signal: options?.signal,
  });
}

export function recomputeLessonBlockers(
  lessonId: string,
): Promise<{ queued: boolean; recomputing: boolean }> {
  return request<{ queued: boolean; recomputing: boolean }>(
    `/lessons/${encodeURIComponent(lessonId)}/blockers/recompute`,
    { method: 'POST' },
  );
}

export function batchUpdateWordStatus(
  words: string[],
  level: number,
  language: string,
  lessonId?: string,
): Promise<{ updated: number; level: number; words: string[] }> {
  return request<{ updated: number; level: number; words: string[] }>('/words/batch-status', {
    method: 'PUT',
    body: JSON.stringify({ words, level, language, ...(lessonId ? { lessonId } : {}) }),
  });
}

export function translateSentence(text: string, language: string): Promise<{ translation: string }> {
  return request<{ translation: string }>(`/translate/${language}?text=${encodeURIComponent(text)}`);
}

// ─── Settings ───────────────────────────────────────────────────────────────────

export interface ImmersionSettings {
  enabled: boolean;
  threshold: number;
  /** Number of Level 3+ words counted toward the unlock threshold. */
  currentCount?: number;
  /** Whether the threshold is already met. */
  eligible?: boolean;
  /** Words still needed to reach the threshold; 0 once eligible. */
  gap?: number;
}

export function getImmersionSettings(language: string): Promise<ImmersionSettings> {
  return request<ImmersionSettings>(`/settings/immersion/${language}`);
}

export interface ImmersionDefinition {
  word: string;
  language: string;
  /** Null when the meaning can't be expressed with the learner's known words. */
  definition: string | null;
}

/**
 * Target-language definition built only from words the learner already knows.
 * Generated on first request and cached server-side.
 */
export function getImmersionDefinition(
  language: string,
  word: string
): Promise<ImmersionDefinition> {
  return request<ImmersionDefinition>(
    `/settings/immersion/${language}/definition?word=${encodeURIComponent(word)}`
  );
}

export function updateImmersionSettings(language: string, settings: { enabled: boolean; threshold: number }): Promise<void> {
  return request<void>(`/settings/immersion/${language}`, {
    method: 'PUT',
    body: JSON.stringify(settings),
  });
}

// ─── Seed Companion & Aha Loop ────────────────────────────────────────────────

/** 词友生命周期六态（服务端校验白名单）。 */
export type SeedState = 'carried' | 'awaiting' | 'reunion' | 'consolidating' | 'captured' | 'retired';

export interface LessonSeedItem {
  word: string;
  seedState: SeedState;
  seedCarriedAt: string;
  seedMetCount: number;
  seedContext?: string;
  seedLessonId: string;
  originLessonTitle?: string;
}

export interface CompanionReunion {
  lessonId: string;
  lessonTitle: string | null;
  firedAt: string;
}

export interface CompanionItem {
  word: string;
  language: string;
  state: SeedState;
  originLessonId: string;
  originLessonTitle: string | null;
  originSentence: string | null;
  carriedAt: string;
  seedMetCount: number;
  reunionCount: number;
  reunionLessonId?: string | null;
  reunionAt?: string | null;
  capturedAt?: string | null;
  recentReunions: CompanionReunion[];
}

export interface SeedLineage {
  word: string;
  language: string;
  originLessonId: string;
  originLessonTitle: string | null;
  originSentence: string | null;
  carriedAt: string;
  reunionLessonId: string | null;
  reunionAt: string | null;
  capturedAt: string | null;
  reunionCount: number;
  seedMetCount: number;
}

export type SeedCaptureResponse =
  | { captured: true; lineage: SeedLineage }
  | { captured: false; reason: string };

/** 本篇 ripe 词友（驱动「老熟人」tooltip 与词卡「它的轨迹」）。 */
export function getLessonSeeds(lessonId: string, signal?: AbortSignal): Promise<{ lessonId: string; seeds: LessonSeedItem[] }> {
  return request<{ lessonId: string; seeds: LessonSeedItem[] }>(
    `/lessons/${encodeURIComponent(lessonId)}/seeds`,
    { signal },
  );
}

/**
 * 啊哈即时收服。Web v1.0 与 iPad 共用同一判定与幂等键（SEED-REQ-16 决策：
 * 按 PRD §14 做即时 capture，代价是后续加开关关）。
 */
export function captureSeed(payload: {
  word: string;
  lessonId: string;
  pageIndex: number;
  metCount: number;
  channel?: 'toast' | 'silent';
}, signal?: AbortSignal): Promise<SeedCaptureResponse> {
  return request<SeedCaptureResponse>('/seeds/capture', {
    method: 'POST',
    body: JSON.stringify(payload),
    signal,
  });
}

/** 词友记列表（carrying=陪伴中 / captured=已收服）。 */
export function getSeedCompanions(
  options: { language?: string; state?: 'carrying' | 'captured' } = {},
  signal?: AbortSignal,
): Promise<{ items: CompanionItem[] }> {
  const params = new URLSearchParams();
  if (options.language) params.set('language', options.language);
  if (options.state) params.set('state', options.state);
  const qs = params.toString();
  return request<{ items: CompanionItem[] }>(`/seeds/companions${qs ? '?' + qs : ''}`, { signal });
}

// ─── Reading Aids ───────────────────────────────────────────────────────────────

export interface ReadingAidMetadata {
  position: number;
  text: string;
  level: number;
  aids: Record<string, any>;
}

export async function getReadingAids(lessonId: string, aids: string[]): Promise<ReadingAidMetadata[]> {
  const aidsParam = aids.join(',');
  return request<ReadingAidMetadata[]>(`/lessons/${lessonId}/reading-aids?aids=${aidsParam}`);
}

// ─── AI Providers ────────────────────────────────────────────────────────────

export type AiCapability = 'chat' | 'tts' | 'asr' | 'dictionary' | 'romanize';
export type AiCriticality = 'core' | 'enhancement';
export type AiDegradationKind = 'local' | 'browser' | 'disabled';

/** 能力无可用 provider 时的降级说明——是正常状态，不是错误。 */
export interface AiDegradation {
  kind: AiDegradationKind;
  notice: string;
}

/** 能力维度的可用性；availableProviders 为空表示该能力当前走降级路径。 */
export interface AiCapabilityStatus {
  capability: AiCapability;
  criticality: AiCriticality;
  degradation: AiDegradation;
  availableProviders: string[];
}

/**
 * 单个提供方的对外状态。maskedKey 是唯一可见的 key 形态；
 * fromEnv 为 true 时服务端改动不生效，UI 需明示。
 */
export interface AiProviderStatus {
  serverManaged?: boolean;
  id: string;
  label: string;
  capabilities: AiCapability[];
  configured: boolean;
  enabled: boolean;
  maskedKey: string;
  fromEnv: boolean;
  /** adapter 自定义的可编辑字段名，驱动输入框渲染。 */
  fields: string[];
}

/** 统一出站层（后端 ai/egress.ts）的出口模式。 */
export type AiEgressMode = 'direct' | 'proxy' | 'auto';

/**
 * 最近一次出站结果。causeCode 是真实网络错误码（ECONNRESET/ENOTFOUND/…），
 * HTTP 4xx/5xx 不算出口失败（ok=true）。host 为回环时服务端统一显示 'local'
 * （本地模型地址不外泄）。at 为毫秒时间戳。
 */
export interface AiEgressLast {
  route: 'direct' | 'proxy';
  ok: boolean;
  causeCode: string | null;
  host: string;
  at: number;
}

/** 出站诊断：新增字段，旧后端没有 egress 时 UI 不渲染该卡片。 */
export interface AiEgressStatus {
  mode: AiEgressMode;
  last: AiEgressLast | null;
}

export interface AiConfig {
  providers: AiProviderStatus[];
  capabilities: AiCapabilityStatus[];
  egress?: AiEgressStatus;
}

/** 读取全部提供方状态与能力可用性（响应只含掩码 key）。 */
export function getAiConfig(): Promise<AiConfig> {
  return request<AiConfig>('/settings/ai');
}

/**
 * 保存某个提供方的配置节（apiKey / models / adapter 自定义字段）。
 * apiKey 传空串表示保持不变。
 */
export function updateAiProvider(id: string, patch: Record<string, unknown>): Promise<AiProviderStatus> {
  return request<AiProviderStatus>(`/settings/ai/providers/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: JSON.stringify(patch),
  });
}

/** 用最小请求实测一次连接，返回 { ok, message }。 */
export function testAiProvider(id: string): Promise<{ ok: boolean; message: string }> {
  return request<{ ok: boolean; message: string }>(
    `/settings/ai/providers/${encodeURIComponent(id)}/test`,
    { method: 'POST' },
  );
}
