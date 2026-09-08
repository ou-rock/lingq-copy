/**
 * YouTube Importer Service
 *
 * Builds a LingQ lesson from a YouTube video URL by fetching two caption
 * tracks (original language + Chinese) via TranscriptAPI.com and aligning
 * them by cue order.
 *
 * The Chinese track is best-effort: when absent, the lesson is still created
 * with the original track only and the reader surfaces a "no Chinese track"
 * hint.
 *
 * No LLM translation is invoked. The lesson's translationPairs column carries
 * `{ de, en }[]` pairs (de = original-language cue, en = Chinese cue) so the
 * existing 对照译文 panel in ArticleArea renders unchanged.
 */

import { SubtitleEntry } from '../types';
import { createLesson, VideoMeta } from './import-service';
import { TargetLanguage } from '../types';
import { Lesson } from '../types';
import { ProxyAgent, fetch as undiciFetch } from 'undici';
import { chat } from './llm-client';

/**
 * Resolve the proxy URL for outbound TranscriptAPI calls.
 *
 * Priority: explicit `TRANSCRIPT_API_PROXY_URL` → `HTTPS_PROXY` → `https_proxy`
 * → `http://127.0.0.1:12334` (hiddify's default local port). Returns null when
 * no proxy is configured, in which case plain fetch is used.
 */
function resolveProxyUrl(): string | null {
  const explicit = process.env.TRANSCRIPT_API_PROXY_URL?.trim();
  if (explicit) return explicit;
  const upper = process.env.HTTPS_PROXY?.trim();
  if (upper) return upper;
  const lower = process.env.https_proxy?.trim();
  if (lower) return lower;
  return 'http://127.0.0.1:12334';
}

/** A module-scoped dispatcher so we only build the ProxyAgent once per process. */
let cachedDispatcher: ProxyAgent | null = null;
function getDispatcher(): ProxyAgent | null {
  const url = resolveProxyUrl();
  if (!url) return null;
  if (!cachedDispatcher) cachedDispatcher = new ProxyAgent(url);
  return cachedDispatcher;
}

interface TranscriptApiResponse {
  video_id?: string;
  language?: string;
  transcript?: { text: string; start: number; duration: number }[];
  metadata?: { title?: string; author_name?: string };
}

interface AlignedPair {
  source: SubtitleEntry;
  target: SubtitleEntry;
}

interface AlignResult {
  pairs: AlignedPair[];
  unmatched: number;
}

/** Priority order when probing for a Chinese track. */
const CHINESE_LANG_PRIORITY = 'zh-Hans,zh-CN,zh,zh-Hant,zh-HK,zh-TW';

/** Maps a TargetLanguage to a TranscriptAPI language priority string. */
function originalLangPriority(language: TargetLanguage): string {
  switch (language) {
    case 'german':
      return 'de,de-DE,en,asr';
    case 'japanese':
      return 'ja,ja-JP,en,asr';
    case 'italian':
      return 'it,it-IT,en,asr';
    case 'korean':
      return 'ko,ko-KR,en,asr';
    case 'cantonese':
      return 'yue,zh-HK,zh-Hant,en,asr';
    default:
      return 'en,en-US,asr';
  }
}

/** Formats seconds as "HH:MM:SS,mmm" — matches the existing SubtitleEntry shape. */
function formatSrtTime(seconds: number): string {
  const ms = Math.round((seconds - Math.floor(seconds)) * 1000);
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/** Parses an "HH:MM:SS,mmm" SRT timestamp into milliseconds. */
function srtTimeToMs(t: string): number {
  const m = /^(\d+):(\d+):(\d+),(\d+)$/.exec(t);
  if (!m) return 0;
  const [, h, mm, ss, ms] = m;
  return (+h * 3600 + +mm * 60 + +ss) * 1000 + +ms;
}

/** Extract the 11-char YouTube video id from a watch/shorts/embed URL or a bare id. */
export function parseVideoId(urlOrId: string): string | null {
  const trimmed = urlOrId.trim();
  // Bare 11-char id (allow letters, digits, dash, underscore).
  if (/^[A-Za-z0-9_-]{11}$/.test(trimmed)) return trimmed;
  // youtu.be/<id>
  const shortMatch = trimmed.match(/youtu\.be\/([A-Za-z0-9_-]{11})/);
  if (shortMatch) return shortMatch[1];
  // ?v=<id> or &v=<id>
  const vMatch = trimmed.match(/[?&]v=([A-Za-z0-9_-]{11})/);
  if (vMatch) return vMatch[1];
  // /embed/<id> or /shorts/<id>
  const embedMatch = trimmed.match(/\/(?:embed|shorts)\/([A-Za-z0-9_-]{11})/);
  if (embedMatch) return embedMatch[1];
  return null;
}

/** Performs a single TranscriptAPI transcript call and returns the parsed shape. */
async function callTranscriptApi(
  videoId: string,
  languagePriority: string
): Promise<TranscriptApiResponse | null> {
  const apiKey = process.env.TRANSCRIPT_API_KEY;
  if (!apiKey) {
    throw new Error('服务器未配置 TRANSCRIPT_API_KEY 环境变量');
  }

  const url = new URL('https://transcriptapi.com/api/v2/youtube/transcript');
  url.searchParams.set('video_url', videoId);
  url.searchParams.set('language', languagePriority);
  url.searchParams.set('format', 'json');
  url.searchParams.set('include_timestamp', 'true');
  url.searchParams.set('send_metadata', 'true');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'User-Agent': 'LingQBackend/1.0',
  };

  let response: Awaited<ReturnType<typeof undiciFetch>>;
  try {
    const dispatcher = getDispatcher();
    const fetchOpts: any = { headers };
    if (dispatcher) fetchOpts.dispatcher = dispatcher;
    response = await undiciFetch(url.toString(), fetchOpts);
  } catch (err: any) {
    throw new Error(`TranscriptAPI 网络请求失败: ${err?.message || '未知错误'}`);
  }

  if (!response.ok) {
    const body = await response.text();
    if (response.status === 404) return null;
    throw new Error(`TranscriptAPI 返回 ${response.status}: ${body.slice(0, 200)}`);
  }
  return (await response.json()) as TranscriptApiResponse;
}

/** Maps TranscriptAPI's json shape to the project's SubtitleEntry contract. */
export function parseTranscriptApiResponse(payload: TranscriptApiResponse | null): SubtitleEntry[] {
  if (!payload || !Array.isArray(payload.transcript)) return [];
  return payload.transcript.map((cue, i) => {
    const start = cue.start;
    const end = cue.start + cue.duration;
    return {
      index: i + 1,
      startTime: formatSrtTime(start),
      endTime: formatSrtTime(end),
      text: cue.text,
    };
  });
}

/** Pair the source and target tracks by cue order, skipping either side if blank. */
export function alignByOrder(
  source: SubtitleEntry[],
  target: SubtitleEntry[]
): AlignResult {
  const n = Math.min(source.length, target.length);
  const pairs: AlignedPair[] = [];
  for (let i = 0; i < n; i++) {
    const s = source[i].text.trim();
    const t = target[i].text.trim();
    if (s && t) pairs.push({ source: source[i], target: target[i] });
  }
  return { pairs, unmatched: Math.max(source.length, target.length) - n };
}

/** Compose the lesson content from the source-language cue texts. */
function buildContent(source: SubtitleEntry[]): string {
  return source
    .map((cue) => cue.text.trim())
    .filter((text) => text.length > 0)
    .join('\n');
}

/** Encode the aligned pairs as the legacy `{ de, en }[]` shape for translationPairs. */
function buildTranslationPairsJson(pairs: AlignedPair[]): string {
  const obj = pairs.map((p) => ({ de: p.source.text.trim(), en: p.target.text.trim() }));
  return JSON.stringify(obj);
}

/**
 * Build a timestamped subtitle list for the reader's subtitle rail.
 *
 * Every non-blank source cue becomes an entry, carrying its millisecond
 * start/end so the frontend can highlight the current line and seek on click.
 * The Chinese translation is attached by cue ORDER when a Chinese track exists
 * (same pairing rule as alignByOrder); entries without an aligned Chinese cue
 * carry an empty `en`, so the rail still tracks the original-language audio even
 * when the video has no Chinese captions.
 *
 * Shape: `{ de, en, startMs, endMs }[]` — the existing 对照译文 panel reads
 * `de`/`en` and ignores the extra fields, so this is backward compatible.
 */
export function buildSubtitlePairsJson(
  source: SubtitleEntry[],
  chinese: SubtitleEntry[]
): string {
  const obj = source
    .map((cue, i) => {
      const de = cue.text.trim();
      if (!de) return null;
      const target = chinese[i];
      const en = target ? target.text.trim() : '';
      return {
        de,
        en,
        startMs: srtTimeToMs(cue.startTime),
        endMs: srtTimeToMs(cue.endTime),
      };
    })
    .filter((x): x is { de: string; en: string; startMs: number; endMs: number } => x !== null);
  return JSON.stringify(obj);
}

/** Encode the caption track languages as JSON for caption_track_languages. */
function buildCaptionLanguages(sourceLang: string, targetLang: string | null): string {
  return JSON.stringify({ source: sourceLang, target: targetLang });
}

/**
 * Re-segment auto-generated YouTube captions into clean sentences via LLM.
 *
 * YouTube's ASR tracks break lines arbitrarily (mid-sentence, by length), so
 * the subtitle rail reads as chopped fragments. This merges consecutive
 * fragments into complete sentences, keeping the original wording and deriving
 * each sentence's [startMs, endMs] from the first/last fragment merged into it.
 *
 * Chunks of ~80 fragments keep each call inside a flash model's context/output
 * budget. Any failure (no LLM key, gateway down, JSON parse error) falls back
 * to the raw cues so import never blocks on AI availability.
 *
 * Only applied when there is no Chinese track — refinement changes cue count
 * and would desync order-aligned translation pairs.
 */
async function refineSubtitlesWithLLM(source: SubtitleEntry[]): Promise<SubtitleEntry[]> {
  if (source.length === 0) return source;

  const msCues = source.map((c) => ({
    text: c.text,
    startMs: srtTimeToMs(c.startTime),
    endMs: srtTimeToMs(c.endTime),
  }));

  const CHUNK = 50;
  const refined: { text: string; startMs: number; endMs: number }[] = [];
  for (let i = 0; i < msCues.length; i += CHUNK) {
    const chunk = msCues.slice(i, i + CHUNK);
    let part: { text: string; startMs: number; endMs: number }[];
    try {
      const result = await chat({
        system:
          'You re-segment auto-generated YouTube captions into clean, complete sentences. ' +
          'Input is a JSON array of {text, startMs, endMs} fragments, in order. ' +
          'Merge consecutive fragments into complete sentences: a sentence ends at a terminal mark (. ! ? …) or a strong grammatical boundary. ' +
          'Rules: (1) preserve the original wording exactly — do not rewrite, translate, or add words; ' +
          '(2) for each output sentence, startMs = the startMs of the FIRST fragment merged into it, endMs = the endMs of the LAST fragment merged into it; ' +
          '(3) keep order; (4) cover every input fragment exactly once. ' +
          'Output ONLY a JSON array of {text, startMs, endMs}. No prose, no code fences.',
        user: JSON.stringify(chunk),
        tier: 'flash',
        maxTokens: 4000,
        temperature: 0,
        timeoutMs: 60_000,
        label: 'Subtitle-refine',
      });
      const parsed = JSON.parse(result.content);
      if (!Array.isArray(parsed)) throw new Error('LLM output not an array');
      part = parsed
        .filter((p: any) => p && typeof p.text === 'string' && typeof p.startMs === 'number' && typeof p.endMs === 'number')
        .map((p: any) => ({ text: p.text, startMs: p.startMs, endMs: p.endMs }));
      if (part.length === 0) throw new Error('LLM output empty/invalid');
    } catch (err: any) {
      // Fall back to the raw chunk only — keep partial refinement for the rest.
      console.warn(`[YouTube] subtitle refine chunk @${i} failed, using raw chunk: ${err.message}`);
      part = chunk;
    }
    refined.push(...part);
  }

  return refined.map((cue, idx) => ({
    index: idx + 1,
    startTime: formatSrtTime(cue.startMs / 1000),
    endTime: formatSrtTime(cue.endMs / 1000),
    text: cue.text,
  }));
}

/**
 * Public entry point: build a lesson from a YouTube URL.
 * Returns the created Lesson (id, title, language, videoId, ...).
 */
export async function importYouTubeLesson(
  url: string,
  language: TargetLanguage,
  title: string | undefined,
  userId: string | undefined
): Promise<Lesson> {
  const videoId = parseVideoId(url);
  if (!videoId) {
    throw new Error('无法解析 YouTube 视频 ID，请确认链接格式');
  }

  // 1) Original-language track.
  const sourcePayload = await callTranscriptApi(videoId, originalLangPriority(language));
  const sourceCues = parseTranscriptApiResponse(sourcePayload);
  if (sourceCues.length === 0) {
    throw new Error(`未找到 ${language} 字幕轨道`);
  }
  const actualSourceLang = sourcePayload?.language || language;

  // 2) Optional Chinese track. Probe; tolerate 404.
  let chineseCues: SubtitleEntry[] = [];
  let actualChineseLang: string | null = null;
  try {
    const zhPayload = await callTranscriptApi(videoId, CHINESE_LANG_PRIORITY);
    if (zhPayload && zhPayload.language && zhPayload.language.startsWith('zh')) {
      chineseCues = parseTranscriptApiResponse(zhPayload);
      actualChineseLang = zhPayload.language;
    }
  } catch (err: any) {
    // Non-fatal: log and continue without Chinese track.
    console.warn(`[YouTube] Chinese track probe failed for ${videoId}: ${err.message}`);
  }

  // 3) Build content + timestamped subtitle pairs.
  // Re-segment the ASR track into clean sentences when there's no Chinese
  // track (refinement would desync order-aligned translation pairs otherwise).
  const sourceCuesForPairs =
    chineseCues.length === 0 ? await refineSubtitlesWithLLM(sourceCues) : sourceCues;
  const text = buildContent(sourceCuesForPairs);
  const translationPairs = buildSubtitlePairsJson(sourceCuesForPairs, chineseCues);
  const captionTrackLanguages = buildCaptionLanguages(actualSourceLang, actualChineseLang);

  const lessonTitle =
    title?.trim() || sourcePayload?.metadata?.title?.slice(0, 80) || `YouTube ${videoId}`;

  const videoMeta: VideoMeta = {
    videoId,
    captionTrackLanguages,
  };

  return createLesson(
    text,
    language,
    lessonTitle,
    userId,
    `https://www.youtube.com/watch?v=${videoId}`,
    undefined,
    translationPairs,
    videoMeta
  );
}
