// 自包含课程包（metadata + 字幕 + 学习计划）。
// 给他人导入本地 langRock 使用：不写 YouTube 链接，不写 API Key，导入后不再向
// YouTube / TranscriptAPI 拉字幕。
import fs from 'node:fs';
import path from 'node:path';
import { RUNTIME_DIR } from '../paths';
import { readCache, writeCache } from '../lib/transcript-cache';

export const PACK_KIND = 'langrock-course-pack';
export const PACK_VERSION = 1;

const COURSE_LANGS = new Set(['ja', 'de', 'zh']);
const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;
const YOUTUBE_URL = /https?:\/\/(?:www\.)?(?:youtube\.com|youtu\.be)\b[^\s"'<>]*/gi;
const SECRET_KEY = /api[_-]?key|secret|password|token|authorization|private[_-]?key|access[_-]?key/i;
const SECRET_VALUE = /^(?:sk|rk|key|ak)-[A-Za-z0-9_-]{16,}$/i;

export type CoursePackLang = 'ja' | 'de' | 'zh';

export interface CoursePackSentence {
  text: string;
  start: number | null;
  duration?: number | null;
}

export interface CoursePackMeta {
  videoId: string;
  lang: CoursePackLang;
  title: string;
  author?: string;
  thumbnail?: string | null;
  duration?: string | number | null;
  captionLanguages?: Array<{ code: string; label?: string; asr?: boolean }>;
}

export interface CoursePack {
  kind: typeof PACK_KIND;
  version: typeof PACK_VERSION;
  exportedAt: string;
  course: CoursePackMeta;
  transcript: {
    lang: CoursePackLang;
    sentences: CoursePackSentence[];
  };
  plan: {
    textDemand?: unknown;
    comprehensionProfile?: unknown;
    analysis: Record<string, unknown>;
  };
}

export interface CoursePackSummary {
  videoId: string;
  lang: CoursePackLang;
  title: string;
  author?: string;
  thumbnail?: string | null;
  sentenceCount: number;
  exportedAt: string;
  learnPath: string;
}

export class CoursePackError extends Error {
  code: string;
  status: number;
  details?: object;
  constructor(message: string, code: string, status = 400, details?: object) {
    super(message);
    this.name = 'CoursePackError';
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export function packsDirectory(): string {
  const override = process.env.IMPORTED_PACKS_DIR?.trim();
  return override ? path.resolve(override) : path.join(RUNTIME_DIR, 'imported-packs');
}

export function packFilePath(lang: string, videoId: string): string {
  return path.join(packsDirectory(), `${lang}-${videoId}.json`);
}

export function packFileName(lang: string, videoId: string, title?: string): string {
  const slug = slugTitle(title);
  return slug
    ? `langrock-${lang}-${videoId}-${slug}.langrock-pack.json`
    : `langrock-${lang}-${videoId}.langrock-pack.json`;
}

export function learnPathOf(videoId: string, lang: string): string {
  return `#/library/learn/${videoId}/${lang}`;
}

function slugTitle(title?: string): string {
  if (!title) return '';
  const ascii = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return ascii;
}

export function parseVideoIdOnly(input: unknown): string | null {
  const raw = String(input || '').trim();
  if (VIDEO_ID.test(raw)) return raw;
  const m = raw.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/);
  return m ? m[1] : null;
}

export function parsePackLang(input: unknown): CoursePackLang | null {
  const value = String(input || '').trim().toLowerCase();
  if (COURSE_LANGS.has(value)) return value as CoursePackLang;
  if (value === 'japanese') return 'ja';
  if (value === 'german') return 'de';
  if (value === 'cantonese' || value === 'yue') return 'zh';
  return null;
}

/** 学习/计划路由只支持日语和德语；未传语种时默认日语，其它语种不偷偷改成日语。 */
export function resolvePlanLang(input?: unknown): 'ja' | 'de' | null {
  if (input == null || String(input).trim() === '') return 'ja';
  const value = String(input).trim().toLowerCase();
  if (value === 'ja' || value === 'de') return value;
  return null;
}

export function normalizePackLang(input: unknown, fallback: CoursePackLang = 'ja'): CoursePackLang {
  return parsePackLang(input) ?? fallback;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function rewriteThumbnail(url: string): string | null {
  const m = url.match(
    /https?:\/\/(?:img\.youtube\.com|i\.ytimg\.com)\/vi(?:_webp)?\/([A-Za-z0-9_-]{11})\/([^/?#]+)/i,
  );
  if (m) {
    const file = m[2].replace(/\.webp$/i, '.jpg');
    return `https://i.ytimg.com/vi/${m[1]}/${file}`;
  }
  if (/youtube\.com|youtu\.be/i.test(url)) return null;
  return url;
}

function stripYouTubeUrls(value: string): string {
  return value.replace(YOUTUBE_URL, '').replace(/\s{2,}/g, ' ').trim();
}

export function sanitizeValue(value: unknown, key = ''): unknown {
  if (typeof value === 'string') {
    if (SECRET_KEY.test(key) || SECRET_VALUE.test(value.trim())) return undefined;
    if (key === 'thumbnail' || key === 'thumb') return rewriteThumbnail(value);
    if (key === 'authorUrl' || key === 'author_url' || key === 'url' || key === 'link' || key === 'href') {
      return /youtube\.com|youtu\.be/i.test(value) ? undefined : value;
    }
    return stripYouTubeUrls(value);
  }
  if (Array.isArray(value)) {
    return value
      .map((item) => sanitizeValue(item, key))
      .filter((item) => item !== undefined);
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (SECRET_KEY.test(k)) continue;
      const cleaned = sanitizeValue(v, k);
      if (cleaned !== undefined) out[k] = cleaned;
    }
    return out;
  }
  return value;
}

export function packContainsBlockedUrl(pack: unknown): boolean {
  return JSON.stringify(pack).search(/youtube\.com|youtu\.be/i) !== -1;
}

function asSentence(raw: unknown): CoursePackSentence | null {
  if (!isPlainObject(raw)) return null;
  const text = stripYouTubeUrls(String(raw.text ?? raw.content ?? raw.sentence ?? '').trim());
  if (!text) return null;
  const start = Number(raw.start ?? raw.offset ?? raw.startTime ?? raw.start_time);
  let duration = Number(raw.duration ?? raw.dur);
  if (!Number.isFinite(duration) && raw.end != null) {
    const endVal = Number(raw.end);
    if (Number.isFinite(endVal) && Number.isFinite(start) && endVal > start) {
      duration = endVal - start;
    }
  }
  return {
    text,
    start: Number.isFinite(start) ? start : null,
    duration: Number.isFinite(duration) ? duration : null,
  };
}

export function parseCoursePack(input: unknown): CoursePack {
  const root = isPlainObject(input) && isPlainObject(input.pack) && !input.kind
    ? input.pack
    : input;
  if (!isPlainObject(root)) {
    throw new CoursePackError('课程包不是有效的 JSON 对象', 'PACK_INVALID');
  }
  if (root.kind !== PACK_KIND) {
    throw new CoursePackError(
      `不支持的课程包类型（需要 ${PACK_KIND}）`,
      'PACK_KIND',
    );
  }
  const version = Number(root.version);
  if (version !== PACK_VERSION) {
    throw new CoursePackError(
      `不支持的课程包版本（需要 ${PACK_VERSION}）`,
      'PACK_VERSION',
    );
  }

  const courseRaw = isPlainObject(root.course) ? root.course : {};
  const videoId = parseVideoIdOnly(courseRaw.videoId || courseRaw.video || courseRaw.id);
  if (!videoId) {
    throw new CoursePackError('课程包缺少有效的 videoId', 'PACK_VIDEO');
  }
  const lang = normalizePackLang(courseRaw.lang || courseRaw.courseId || courseRaw.language);
  const title = stripYouTubeUrls(String(courseRaw.title || '').trim()) || videoId;
  const author = courseRaw.author != null
    ? stripYouTubeUrls(String(courseRaw.author).trim())
    : '';
  const thumbnail = typeof courseRaw.thumbnail === 'string'
    ? rewriteThumbnail(courseRaw.thumbnail)
    : null;
  const duration = courseRaw.duration ?? null;
  const captionLanguages = Array.isArray(courseRaw.captionLanguages)
    ? courseRaw.captionLanguages
    : [];

  const transcriptRaw = isPlainObject(root.transcript) ? root.transcript : {};
  const sentences = (Array.isArray(transcriptRaw.sentences) ? transcriptRaw.sentences : [])
    .map(asSentence)
    .filter((s): s is CoursePackSentence => !!s);
  if (!sentences.length) {
    throw new CoursePackError('课程包没有字幕句子，无法导入', 'PACK_TRANSCRIPT');
  }

  const planRaw = isPlainObject(root.plan) ? root.plan : {};
  const analysis = isPlainObject(planRaw.analysis) ? planRaw.analysis : {};
  if (!Object.keys(analysis).length && !Array.isArray((analysis as { keyWords?: unknown }).keyWords)) {
    // analysis 允许较瘦，但至少应能放下字幕清洗结果；若完全空，用原文塞一份，
    // 让学习页仍能浏览句子。
    analysis.sentences = sentences;
    analysis.sentenceCount = sentences.length;
    analysis.lang = lang;
  }

  const exportedAt = typeof root.exportedAt === 'string' && root.exportedAt.trim()
    ? root.exportedAt.trim()
    : new Date().toISOString();

  const pack = sanitizeValue({
    kind: PACK_KIND,
    version: PACK_VERSION,
    exportedAt,
    course: {
      videoId,
      lang,
      title,
      ...(author ? { author } : {}),
      ...(thumbnail ? { thumbnail } : {}),
      ...(duration != null && duration !== '' ? { duration } : {}),
      ...(captionLanguages.length ? { captionLanguages } : {}),
    },
    transcript: {
      lang: normalizePackLang(transcriptRaw.lang, lang),
      sentences,
    },
    plan: {
      ...(planRaw.textDemand !== undefined ? { textDemand: planRaw.textDemand } : {}),
      ...(planRaw.comprehensionProfile !== undefined
        ? { comprehensionProfile: planRaw.comprehensionProfile }
        : {}),
      analysis,
    },
  }) as CoursePack;

  if (packContainsBlockedUrl(pack)) {
    throw new CoursePackError('课程包仍含 YouTube 链接，已拒绝导入', 'PACK_YOUTUBE_URL');
  }
  return pack;
}

export function buildCoursePack(input: {
  videoId: string;
  lang?: unknown;
  title?: string;
  author?: string;
  thumbnail?: string | null;
  duration?: string | number | null;
  captionLanguages?: CoursePackMeta['captionLanguages'];
  sentences: CoursePackSentence[];
  textDemand?: unknown;
  comprehensionProfile?: unknown;
  analysis?: Record<string, unknown>;
  exportedAt?: string;
}): CoursePack {
  const videoId = parseVideoIdOnly(input.videoId);
  if (!videoId) throw new CoursePackError('缺少有效的 videoId', 'PACK_VIDEO');
  const lang = normalizePackLang(input.lang);
  const sentences = (input.sentences || []).map(asSentence).filter((s): s is CoursePackSentence => !!s);
  if (!sentences.length) throw new CoursePackError('没有可导出的字幕', 'PACK_TRANSCRIPT');
  return parseCoursePack({
    kind: PACK_KIND,
    version: PACK_VERSION,
    exportedAt: input.exportedAt || new Date().toISOString(),
    course: {
      videoId,
      lang,
      title: input.title || videoId,
      author: input.author,
      thumbnail: input.thumbnail,
      duration: input.duration,
      captionLanguages: input.captionLanguages,
    },
    transcript: { lang, sentences },
    plan: {
      textDemand: input.textDemand,
      comprehensionProfile: input.comprehensionProfile,
      analysis: input.analysis || { lang, sentences, sentenceCount: sentences.length },
    },
  });
}

export function buildCoursePackFromPlanResponse(
  plan: Record<string, unknown>,
  rawTranscript?: { sentences?: unknown[]; lang?: unknown; title?: unknown; author?: unknown; thumbnail?: unknown },
): CoursePack {
  const video = isPlainObject(plan.video) ? plan.video : {};
  const analysis = isPlainObject(plan.analysis) ? plan.analysis : {};
  const transcriptSentences = Array.isArray(rawTranscript?.sentences)
    ? rawTranscript!.sentences
    : Array.isArray(analysis.sentences) ? analysis.sentences : [];
  const lang = normalizePackLang(
    rawTranscript?.lang || video.lang || analysis.lang || video.courseId,
  );
  return buildCoursePack({
    videoId: String(video.videoId || ''),
    lang,
    title: String(video.title || rawTranscript?.title || ''),
    author: String(video.author || rawTranscript?.author || ''),
    thumbnail: (video.thumbnail || rawTranscript?.thumbnail || null) as string | null,
    duration: (video.duration ?? null) as string | number | null,
    captionLanguages: Array.isArray(video.captionLanguages)
      ? video.captionLanguages as CoursePackMeta['captionLanguages']
      : undefined,
    sentences: transcriptSentences as CoursePackSentence[],
    textDemand: plan.textDemand,
    comprehensionProfile: plan.comprehensionProfile,
    analysis,
  });
}

export function transcriptFromPack(pack: CoursePack): Record<string, unknown> {
  return {
    videoId: pack.course.videoId,
    title: pack.course.title,
    author: pack.course.author || null,
    thumbnail: pack.course.thumbnail || null,
    lang: pack.transcript.lang,
    sentences: pack.transcript.sentences,
    cached: true,
    source: 'pack',
  };
}

export function infoFromPack(pack: CoursePack): Record<string, unknown> {
  return {
    videoId: pack.course.videoId,
    title: pack.course.title,
    author: pack.course.author || null,
    duration: pack.course.duration ?? null,
    thumbnail: pack.course.thumbnail || null,
    languages: pack.course.captionLanguages || [],
    cached: true,
    source: 'pack',
  };
}

export function planFromPack(
  pack: CoursePack,
  session: unknown = null,
): Record<string, unknown> {
  const analysis = { ...pack.plan.analysis };
  if (!Array.isArray(analysis.sentences) || !(analysis.sentences as unknown[]).length) {
    analysis.sentences = pack.transcript.sentences;
    analysis.sentenceCount = pack.transcript.sentences.length;
  }
  return {
    video: {
      videoId: pack.course.videoId,
      title: pack.course.title,
      author: pack.course.author || null,
      thumbnail: pack.course.thumbnail || null,
      duration: pack.course.duration ?? null,
      captionLanguages: pack.course.captionLanguages || [],
      cached: true,
      source: 'pack',
    },
    captionWarning: null,
    textDemand: pack.plan.textDemand ?? null,
    comprehensionProfile: pack.plan.comprehensionProfile ?? null,
    analysis,
    session,
    pack: {
      kind: pack.kind,
      version: pack.version,
      exportedAt: pack.exportedAt,
      source: 'pack',
    },
  };
}

export function summarizePack(pack: CoursePack): CoursePackSummary {
  return {
    videoId: pack.course.videoId,
    lang: pack.course.lang,
    title: pack.course.title,
    author: pack.course.author,
    thumbnail: pack.course.thumbnail ?? null,
    sentenceCount: pack.transcript.sentences.length,
    exportedAt: pack.exportedAt,
    learnPath: learnPathOf(pack.course.videoId, pack.course.lang),
  };
}

function readPackFile(file: string): CoursePack | null {
  try {
    return parseCoursePack(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch {
    return null;
  }
}

export function readImportedPack(videoId: string, lang?: string | null): CoursePack | null {
  const id = parseVideoIdOnly(videoId);
  if (!id) return null;
  if (lang) {
    const normalized = normalizePackLang(lang);
    return readPackFile(packFilePath(normalized, id));
  }
  for (const candidate of COURSE_LANGS) {
    const pack = readPackFile(packFilePath(candidate, id));
    if (pack) return pack;
  }
  return null;
}

export function listImportedPacks(): CoursePackSummary[] {
  const dir = packsDirectory();
  let files: string[] = [];
  try {
    files = fs.readdirSync(dir).filter((name) => name.endsWith('.json'));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  const out: CoursePackSummary[] = [];
  for (const name of files) {
    const pack = readPackFile(path.join(dir, name));
    if (pack) out.push(summarizePack(pack));
  }
  out.sort((a, b) => a.lang.localeCompare(b.lang) || a.title.localeCompare(b.title));
  return out;
}

export function importCoursePack(
  input: unknown,
  opts: { overwrite?: boolean } = {},
): { pack: CoursePack; summary: CoursePackSummary; overwritten: boolean } {
  const pack = parseCoursePack(input);
  const dir = packsDirectory();
  fs.mkdirSync(dir, { recursive: true });
  const target = packFilePath(pack.course.lang, pack.course.videoId);
  const existed = fs.existsSync(target);
  if (existed && !opts.overwrite) {
    const current = readPackFile(target);
    throw new CoursePackError(
      `该课程已导入《${current?.course.title || pack.course.title}》。确认覆盖后再导入。`,
      'PACK_EXISTS',
      409,
      current ? summarizePack(current) : summarizePack(pack),
    );
  }
  const temporary = `${target}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(pack, null, 2));
  fs.renameSync(temporary, target);

  // 写入长期字幕/元数据缓存（expires=0 永不过期），其它仍走缓存的接口也不会回源 YouTube。
  writeCache(`transcript:${pack.course.videoId}:${pack.course.lang}`, {
    videoId: pack.course.videoId,
    title: pack.course.title,
    author: pack.course.author || null,
    thumbnail: pack.course.thumbnail || null,
    lang: pack.transcript.lang,
    sentences: pack.transcript.sentences,
  }, 0);
  writeCache(`info:${pack.course.videoId}`, {
    videoId: pack.course.videoId,
    title: pack.course.title,
    author: pack.course.author || null,
    duration: pack.course.duration ?? null,
    thumbnail: pack.course.thumbnail || null,
    languages: pack.course.captionLanguages || [],
  }, 0);

  return { pack, summary: summarizePack(pack), overwritten: existed };
}

export function deleteImportedPack(videoId: string, lang?: string | null): CoursePackSummary {
  const pack = readImportedPack(videoId, lang);
  if (!pack) throw new CoursePackError('没有找到已导入的课程包', 'PACK_NOT_FOUND', 404);
  const target = packFilePath(pack.course.lang, pack.course.videoId);
  try {
    fs.unlinkSync(target);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    throw new CoursePackError('没有找到已导入的课程包', 'PACK_NOT_FOUND', 404);
  }
  return summarizePack(pack);
}

export function exportCoursePack(videoId: string, lang?: string | null): CoursePack {
  const id = parseVideoIdOnly(videoId);
  if (!id) throw new CoursePackError('缺少有效的 videoId', 'PACK_VIDEO');
  const imported = readImportedPack(id, lang);
  if (imported) return imported;

  const resolvedLang = resolvePlanLang(lang);
  if (!resolvedLang) {
    throw new CoursePackError('学习计划目前只支持日语和德语，无法按该语种导出', 'PACK_LANG');
  }
  const cached = readCache(`transcript:${id}:${resolvedLang}`)
    || readCache(`transcript:${id}:default`);
  if (!cached || !Array.isArray(cached.sentences) || !cached.sentences.length) {
    throw new CoursePackError('本地没有该课的字幕，无法导出课程包', 'PACK_NOT_FOUND', 404);
  }
  const info = readCache(`info:${id}`) || {};
  return buildCoursePack({
    videoId: id,
    lang: resolvedLang,
    title: cached.title || info.title || id,
    author: cached.author || info.author || '',
    thumbnail: cached.thumbnail || info.thumbnail || null,
    duration: info.duration ?? null,
    captionLanguages: info.languages,
    sentences: cached.sentences,
    analysis: {
      lang: resolvedLang,
      sentences: cached.sentences,
      sentenceCount: cached.sentences.length,
    },
  });
}
