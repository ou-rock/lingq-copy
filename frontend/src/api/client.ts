/**
 * Shared API client for communicating with the backend.
 * Base URL uses the Vite proxy (/api) so requests go through to localhost:3001.
 */

const BASE_URL = '/api';

export interface ApiError {
  message: string;
  /** Trusted HTTP status boundary for client-side fallback classification. */
  status: number;
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const res = await fetch(`${BASE_URL}${path}`, {
    headers: {
      'Content-Type': 'application/json',
      ...options?.headers,
    },
    ...options,
  });

  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    // Backend routes return `{ error }`; a few return `{ message }`. Check both,
    // otherwise the user only ever sees the bare HTTP status text.
    const message = body.message || body.error || res.statusText;
    throw { message, status: res.status } as ApiError;
  }

  if (res.status === 204) return undefined as T;
  return res.json();
}

// ─── Lessons ────────────────────────────────────────────────────────────────────

export interface LessonSummary {
  id: string;
  title: string;
  language: string;
  importedAt: string;
  new_word_count?: number;
  /** Mastery percentage in the range 0-100. Render directly, do not rescale. */
  progress?: number;
  /** Present on import only: how many lessons a long text was split into. */
  partCount?: number;
  /** Set when the lesson came from a YouTube video. */
  videoId?: string;
  sourceChannelId?: string;
  /** JSON string: { source: string; target?: string } — caption track languages. */
  captionTrackLanguages?: string;
}

export interface LessonDetail {
  id: string;
  title: string;
  language: string;
  content: string;
  tokens: {
    text: string;
    position: number;
    sentenceIndex: number;
    reading?: string;
    partOfSpeech?: string;
    baseForm?: string;
    startTime?: number;
    endTime?: number;
  }[];
  created_at: string;
  /** JSON string of {de,en}[] — line-aligned reference translations, if the lesson has them. */
  translationPairs?: string;
  videoId?: string;
  sourceChannelId?: string;
  captionTrackLanguages?: string;
}

export function getLessons(language?: string, sort?: string): Promise<LessonSummary[]> {
  const params = new URLSearchParams();
  if (language) params.set('language', language);
  if (sort) params.set('sort', sort);
  const qs = params.toString();
  return request<LessonSummary[]>(`/lessons${qs ? '?' + qs : ''}`);
}

export function getLesson(id: string): Promise<LessonDetail> {
  return request<LessonDetail>(`/lessons/${id}`);
}

export function deleteLesson(id: string): Promise<void> {
  return request<void>(`/lessons/${id}`, { method: 'DELETE' });
}

export function importLesson(formData: FormData): Promise<LessonSummary> {
  return fetch(`${BASE_URL}/lessons`, {
    method: 'POST',
    body: formData,
  }).then(async (res) => {
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      // Routes report failures under `error`; fall back to `message` and finally
      // the HTTP status text so the user sees the real reason, not "Bad Request".
      throw {
        message: body.error || body.message || res.statusText,
        status: res.status,
      } as ApiError;
    }
    return res.json();
  });
}

export function importFromUrl(url: string, language: string, title?: string): Promise<LessonSummary> {
  return request<LessonSummary>('/lessons/import-url', {
    method: 'POST',
    body: JSON.stringify({ url, language, title: title || undefined }),
  });
}

/**
 * Import a lesson from a YouTube video URL. The server fetches the original
 * caption track and (best-effort) Chinese track via TranscriptAPI, aligns them
 * by cue order, and persists a normal lesson with translationPairs populated.
 *
 * The returned LessonSummary carries videoId when successful.
 */
export function importYouTube(url: string, language: string, title?: string): Promise<LessonSummary> {
  return request<LessonSummary>('/lessons/import-youtube', {
    method: 'POST',
    body: JSON.stringify({ url, language, title: title || undefined }),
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
  /** Server engine that produced the successful audio response. */
  provider: 'siliconflow' | 'edge';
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

export function getWords(language: string): Promise<WordInfo[]> {
  return request<WordInfo[]>(`/words/${language}`);
}

export function updateWordStatus(word: string, level: number, language?: string): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/status`, {
    method: 'PUT',
    body: JSON.stringify({ level, language }),
  });
}

export function addWordDefinition(word: string, definition: string, language?: string): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/definition`, {
    method: 'POST',
    body: JSON.stringify({ definition, language }),
  });
}

export function markWordKnown(word: string, language?: string): Promise<void> {
  return request<void>(`/words/${encodeURIComponent(word)}/known`, {
    method: 'PUT',
    body: JSON.stringify({ language }),
  });
}

// ─── Phrases ────────────────────────────────────────────────────────────────────

export function createPhrase(data: {
  lessonId: string;
  text: string;
  language: string;
  startPosition: number;
  endPosition: number;
}): Promise<void> {
  return request<void>('/phrases', {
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

export function getPhrasesForLesson(lessonId: string): Promise<PhraseInfo[]> {
  return request<PhraseInfo[]>(`/phrases/${lessonId}`);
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
}

export function getReviewCards(language: string): Promise<ReviewCard[]> {
  return request<ReviewCard[]>(`/review/${language}`);
}

export function submitReviewResult(word: string, result: 'remembered' | 'forgotten', language?: string): Promise<void> {
  return request<void>(`/review/${encodeURIComponent(word)}/result`, {
    method: 'POST',
    body: JSON.stringify({ result, language }),
  });
}

export function getReviewCount(language: string): Promise<{ count: number }> {
  return request<{ count: number }>(`/review/${language}/count`);
}

// ─── Statistics ─────────────────────────────────────────────────────────────────

export interface LanguageStats {
  knownWordsCount: number;
  distribution: { level1: number; level2: number; level3: number; level4: number; total: number };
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
  source: string;
  definitions: string[];
  url?: string;
  type: 'api' | 'link';
}

export function lookupDictionary(word: string, language: string): Promise<DictionaryResult[]> {
  return request<DictionaryResult[]>(`/dictionary/${language}/${encodeURIComponent(word)}`);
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
