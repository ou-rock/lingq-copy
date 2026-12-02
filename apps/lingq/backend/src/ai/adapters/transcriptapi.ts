// TranscriptAPI.com 接入层：YouTube 搜索 + 官方字幕（真实母语语料）。
//
// 逻辑从 course/transcriptapi.ts 原样搬来：那个文件留在原地继续服务旧路由，
// 本文件是同一套接入在 ai 层的家。请求形状、缓存 TTL、防御性归一化、错误信息
// 逐字不变；唯一差别是 key 的来源改成 ai/config 的 providers.transcriptapi 节
// （getProviderConfig('transcriptapi')，env TRANSCRIPT_API_KEY 由 config 层合并，
// 优先级最高），缓存目录默认值照搬 <repo>/var/course/library-cache。
//
// 真实契约（2026-11 用线上 API 实测校正）：
//   Base  https://transcriptapi.com/api/v2/youtube
//   Auth  Authorization: Bearer $TRANSCRIPT_API_KEY
//   GET /search?q=&type=video&limit=         1 credit
//       → { results: [{ videoId, title, channelId, channelTitle, lengthText,
//                       viewCountText, thumbnails:[{url}], hasCaptions, ... }] }
//   GET /info?video_url=<id|url>              免费
//       → { video_id, metadata:{ title, author_name, author_url, thumbnail_url },
//           available_languages: [{ code, name, kind: manual|auto }] }
//   GET /transcript?video_url=<id|url>        1 credit
//       → { video_id, language, transcript: [{ text, start, duration }] }
//   GET /channel/resolve?input=@handle        FREE
// 搜索/字幕结果带磁盘缓存，重复访问不消耗额度。
import crypto from 'node:crypto';
import { getProviderConfig } from '../config';
// 出站走统一出站层（LANGROCK_EGRESS 决定 direct/proxy/auto）；网络错误归一后
// cause 链保留，下面 catch 里 err?.cause?.code 的读法与文案不变。
import { egressFetch } from '../egress';
import { AiAdapter } from '../types';
import { readCache, writeCache } from '../../course/lib/transcript-cache';

const BASE = 'https://transcriptapi.com/api/v2/youtube';
const SEARCH_TTL_MS = 60 * 60 * 1000; // 搜索结果缓存 1 小时，节省额度

interface TranscriptSentence {
  text: string;
  start: number | null;
  duration: number | null;
}

interface NormalizedTranscript {
  videoId: string | null;
  title: string | null;
  author: string | null;
  authorUrl: string | null;
  thumbnail: string | null;
  lang: string | null;
  sentences: TranscriptSentence[];
}

interface VideoSummary {
  videoId: string | null;
  title: string;
  author: string;
  thumbnail: string | null;
  url: string | null;
  duration: string | number | null;
  views: string | number | null;
}

interface LanguageEntry {
  code: string;
  label: string;
  asr: boolean;
}

function hash(s: string): string {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 20);
}

// key 来源：env TRANSCRIPT_API_KEY > var/ai.json 的 providers.transcriptapi.apiKey。
// 三级合并（defaults < 文件 < env）由 getProviderConfig 完成，这里每次调用现取。
function getTranscriptApiKey(): string {
  const key = getProviderConfig('transcriptapi').apiKey;
  return typeof key === 'string' ? key : '';
}

async function call(pathname: string, params: Record<string, string | number | undefined> = {}): Promise<any> {
  const key = getTranscriptApiKey();
  if (!key) {
    throw Object.assign(new Error('尚未填写 TranscriptAPI Key'), { code: 'NO_KEY' });
  }
  const url = new URL(`${BASE}${pathname}`);
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== null && v !== '') url.searchParams.set(k, String(v));
  }
  let res;
  try {
    res = await egressFetch(url, {
      headers: { Authorization: `Bearer ${key}`, 'User-Agent': 'Immerso/1.0' },
      signal: AbortSignal.timeout(10_000), // 单点慢不影响整体（BUG-05）
    });
  } catch (err: any) {
    // 网络层失败（DNS/连接重置/出站被屏蔽）——与 Key 是否有效无关。
    throw Object.assign(
      new Error(`无法连接到 transcriptapi.com（网络层失败：${err?.cause?.code || err?.message || 'fetch failed'}）。`
        + '如果你在自己的电脑上运行 npm start，请确认该网络可以访问 transcriptapi.com；'
        + '云端/沙箱/代理环境可能屏蔽了出站请求。Key 本身已保存，无需重新填写。'),
      { code: 'NETWORK' },
    );
  }
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* 保留原文 */ }
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || data?.error || text.slice(0, 200) || `HTTP ${res.status}`;
    throw Object.assign(new Error(`TranscriptAPI ${res.status}: ${msg}`), { code: `HTTP_${res.status}` });
  }
  return data ?? {};
}

// 从任意 YouTube 链接/ID 中提取 11 位视频 ID。
export function parseVideoId(input: unknown): string | null {
  const s = String(input || '').trim();
  const m = s.match(/(?:v=|youtu\.be\/|embed\/|shorts\/|live\/)([A-Za-z0-9_-]{11})/) || s.match(/^([A-Za-z0-9_-]{11})$/);
  return m ? m[1] : null;
}

// 字幕结构防御性归一化：兼容 {text,start,duration} / {text,offset,duration} / 纯字符串数组。
export function normalizeTranscript(payload: any): NormalizedTranscript {
  const raw = payload?.transcript || payload?.segments || payload?.captions || payload?.results || [];
  const arr = Array.isArray(raw) ? raw : [];
  const sentences: TranscriptSentence[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      const t = item.trim();
      if (t) sentences.push({ text: t, start: null, duration: null });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const text = String(item.text ?? item.content ?? item.sentence ?? '').trim();
    if (!text) continue;
    const start = Number(item.start ?? item.offset ?? item.startTime ?? item.start_time);
    let duration = Number(item.duration ?? item.dur);
    // {text, start, end} 形状（部分字幕源给的是绝对结束时间戳）：end 不是时长，
    // 若直接当 duration 用，下游 end = start + duration 会膨胀成 start + end（BUG-R25-01）。
    // 仅在 end 为绝对时间且大于 start 时换算为 duration；否则忽略（保持 null，下游按无时长处理）。
    if (!Number.isFinite(duration) && item.end != null) {
      const endVal = Number(item.end);
      if (Number.isFinite(endVal) && Number.isFinite(start) && endVal > start) {
        duration = endVal - start;
      }
    }
    sentences.push({
      text,
      start: Number.isFinite(start) ? start : null,
      duration: Number.isFinite(duration) ? duration : null,
    });
  }
  const meta = payload?.metadata || payload?.video || payload || {};
  return {
    videoId: payload?.video_id || payload?.videoId || meta?.id || null,
    title: payload?.title || meta?.title || null,
    author: payload?.author || payload?.channel || meta?.author || meta?.author_name || null,
    authorUrl: payload?.author_url || meta?.author_url || null,
    thumbnail: payload?.thumbnail || meta?.thumbnail || meta?.thumbnail_url || null,
    lang: payload?.language || payload?.lang || null,
    sentences,
  };
}

export async function searchVideos(
  q: string,
  { lang = '', limit = 12, type = 'video' }: { lang?: string; limit?: number; type?: string } = {},
): Promise<{ videos: VideoSummary[]; cached?: boolean }> {
  const cacheKey = `search:${hash(`${q}|${lang}|${limit}|${type}`)}`;
  const cached = readCache(cacheKey);
  if (cached) return { ...cached, cached: true };
  const data = await call('/search', { q, type, limit });
  const raw = data?.results || data?.items || data?.videos || (Array.isArray(data) ? data : []);
  const videos = raw.map((v: any) => {
    const videoId = v.videoId || v.id || v.video_id || parseVideoId(v.url || v.link) || null;
    const thumb = v.thumbnail || v.thumb
      || (Array.isArray(v.thumbnails) && v.thumbnails.length ? v.thumbnails[v.thumbnails.length - 1].url : null)
      || (videoId ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` : null);
    return {
      videoId,
      title: v.title || v.name || '',
      author: v.author || v.channel || v.channelTitle || v.channel_title || '',
      thumbnail: thumb,
      url: v.url || v.link || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : null),
      duration: v.duration || v.length || v.lengthText || null,
      views: v.views || v.viewCount || v.view_count || v.viewCountText || null,
      hasCaptions: v.hasCaptions ?? null,
    };
  }).filter((v: VideoSummary) => v.videoId);
  const result = { videos };
  writeCache(cacheKey, result, SEARCH_TTL_MS);
  return result;
}

export async function getTranscript(
  input: string,
  { language = '' }: { language?: string } = {},
): Promise<NormalizedTranscript & { cached?: boolean }> {
  const videoId = parseVideoId(input);
  if (!videoId) throw Object.assign(new Error('无法解析 YouTube 视频 ID'), { code: 'BAD_VIDEO' });
  const cacheKey = `transcript:${videoId}:${language || 'default'}`;
  const cached = readCache(cacheKey);
  if (cached) return { ...cached, cached: true };
  // language：指定字幕语种优先级（如 ja/de）；send_metadata：免费带回标题与作者。
  const data = await call('/transcript', {
    video_url: videoId,
    ...(language ? { language } : {}),
    send_metadata: 'true',
  });
  const normalized = { ...normalizeTranscript(data), videoId };
  if (!normalized.sentences.length) {
    throw Object.assign(new Error('该视频没有可用字幕（可能未开启 CC）'), { code: 'NO_TRANSCRIPT' });
  }
  writeCache(cacheKey, normalized); // 字幕长期缓存，避免重复消耗额度
  return normalized;
}

// 免费元数据预检（设计文档第 2 步）：确认视频存在、时长与可用字幕语种，
// 无目标语种字幕时直接过滤，避免浪费付费的字幕提取额度。
export async function getVideoInfo(input: string): Promise<{
  videoId: string;
  title: string | null;
  author: string | null;
  duration: string | number | null;
  thumbnail: string | null;
  languages: LanguageEntry[];
  cached?: boolean;
}> {
  const videoId = parseVideoId(input);
  if (!videoId) throw Object.assign(new Error('无法解析 YouTube 视频 ID'), { code: 'BAD_VIDEO' });
  const cacheKey = `info:${videoId}`;
  const cached = readCache(cacheKey);
  if (cached) return { ...cached, cached: true };
  const data = await call('/info', { video_url: videoId });
  const meta = data?.video || data?.metadata || data;
  // 真实响应中 available_languages 位于顶层，metadata 内为兼容旧结构保留。
  const languages = normalizeLanguages(
    data?.available_languages || data?.availableLanguages
    || meta?.available_languages || meta?.availableLanguages || meta?.languages || [],
  );
  const normalized = {
    videoId,
    title: meta?.title || data?.title || null,
    author: meta?.author || meta?.channel || meta?.author_name || data?.author || null,
    duration: meta?.duration || meta?.duration_sec || data?.duration || null,
    thumbnail: meta?.thumbnail || meta?.thumbnail_url || data?.thumbnail || null,
    languages,
  };
  writeCache(cacheKey, normalized, 6 * 60 * 60 * 1000); // 元数据缓存 6 小时
  return normalized;
}

// 语种列表防御性归一化：兼容字符串数组与 {code/language,label,name,is_asr} 对象数组。
function normalizeLanguages(raw: any): LanguageEntry[] {
  const arr = Array.isArray(raw) ? raw : [];
  const out: LanguageEntry[] = [];
  for (const item of arr) {
    if (typeof item === 'string') {
      out.push({ code: item, label: item, asr: item.startsWith('asr-') });
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const code = String(item.code || item.language || item.lang || item.id || '').trim();
    if (!code) continue;
    const asrFlag = item.asr ?? item.is_asr ?? item.isAsr;
    out.push({
      code,
      label: String(item.label || item.name || item.title || code),
      asr: asrFlag !== undefined ? Boolean(asrFlag) : (item.kind === 'auto' || code.startsWith('asr-')),
    });
  }
  return out;
}

// 用免费 info 接口补充搜索结果的真实字幕语种（搜索结果的 hasCaptions 不含自动字幕，不可靠）。
// 并发上限 6：info 免费但慢，避免 12 路同时打满上游（BUG-05）。
export async function enrichWithCaptions(videos: VideoSummary[], langPrefix = ''): Promise<Array<VideoSummary & {
  captionLangs: string[];
  hasTargetCaptions: boolean | null;
  targetCaptionsAsrOnly: boolean | null;
}>> {
  const top = videos.slice(0, 12);
  const infos = new Array(top.length).fill(null);
  const CONCURRENCY = 6;
  for (let i = 0; i < top.length; i += CONCURRENCY) {
    const batch = top.slice(i, i + CONCURRENCY);
    const results = await Promise.all(batch.map((v) => getVideoInfo(v.videoId as string).catch(() => null)));
    results.forEach((r, j) => { infos[i + j] = r; });
  }
  return videos.map((v, i) => {
    const info = i < top.length ? infos[i] : null;
    const langs = info?.languages || [];
    const codes = langs.map((l: LanguageEntry) => l.code);
    const hasTarget = langPrefix
      ? codes.some((c: string) => c === langPrefix || c === `asr-${langPrefix}`)
      : null;
    const targetEntry = langs.find((l: LanguageEntry) => l.code === langPrefix);
    const targetAsrEntry = langs.find((l: LanguageEntry) => l.code === `asr-${langPrefix}`);
    return {
      ...v,
      captionLangs: codes,
      hasTargetCaptions: hasTarget,
      targetCaptionsAsrOnly: hasTarget ? (!targetEntry && !!targetAsrEntry) : null,
      duration: v.duration || info?.duration || null,
    };
  });
}

export async function resolveChannel(input: string): Promise<{ channelId: string | null; raw: any }> {
  const data = await call('/channel/resolve', { input });
  return { channelId: data?.channelId || data?.channel_id || data?.id || null, raw: data };
}

// 频道最新视频（设计文档 §2.4 第 1 步「发现与检索」：channel/latest 免费追踪优质母语频道）。
// 响应结构按公开文档防御性解析：兼容 {videos:[...]} / {items:[...]} / {results:[...]} 与裸数组。
export async function getChannelLatest(
  channelId: string,
  { limit = 12 }: { limit?: number } = {},
): Promise<{ channelId: string; videos: Array<VideoSummary & { publishedAt: string | null }>; cached?: boolean }> {
  if (!channelId) throw Object.assign(new Error('缺少频道 ID（请先 resolve）'), { code: 'BAD_CHANNEL' });
  const cacheKey = `channel:${hash(`${channelId}|${limit}`)}`;
  const cached = readCache(cacheKey);
  if (cached) return { ...cached, cached: true };

  const data = await call('/channel/latest', { channel: channelId, limit });
  const raw = data?.videos || data?.items || data?.results || (Array.isArray(data) ? data : []);
  const videos = raw.map((v: any) => {
    // 先归一化出视频 ID，再据此回填缩略图/链接（否则 {id:...} 形状会漏回填）
    const videoId = v.videoId || v.id || v.video_id || parseVideoId(v.url || v.link) || null;
    return {
      videoId,
      title: v.title || v.name || '',
      author: v.author || v.channel || v.channelTitle || v.channel_name || data?.channelName || data?.author || '',
      thumbnail: v.thumbnail || v.thumb || (videoId ? `https://img.youtube.com/vi/${videoId}/mqdefault.jpg` : null),
      url: v.url || v.link || (videoId ? `https://www.youtube.com/watch?v=${videoId}` : null),
      duration: v.duration || v.length || null,
      views: v.views || v.viewCount || v.view_count || null,
      publishedAt: v.publishedAt || v.published_at || v.uploadDate || null,
    };
  }).filter((v: VideoSummary) => v.videoId);

  const result = { channelId, videos };
  writeCache(cacheKey, result, 30 * 60 * 1000); // 频道列表缓存 30 分钟
  return result;
}

// 连接测试：用一句固定搜索验证 key（消耗 1 credit）。
export async function testConnection(): Promise<{ ok: boolean; reason?: string; message: string }> {
  const key = getTranscriptApiKey();
  if (!key) return { ok: false, reason: 'no-key', message: '尚未填写 TranscriptAPI Key' };
  try {
    const { videos } = await searchVideos('こんにちは', { limit: 1 });
    return { ok: true, message: `连接成功，搜索返回 ${videos.length} 条结果` };
  } catch (err: any) {
    return { ok: false, reason: String(err.code || ''), message: String(err.message || err).slice(0, 300) };
  }
}

/**
 * registry 看到的 adapter 对象。
 *
 * 这是「真实语料库」provider：YouTube 搜索 + 官方字幕，给课程/沉浸输入供给母语语料。
 * 它不属于 chat/tts/asr/dictionary/romanize 五个 AI 能力中的任何一个，因此单独登记为
 * `transcript` 能力（types.ts 的 Capability 联合类型里）。声明它的目的是：
 *   - 设置页能存 key、展示掩码、测试连接；
 *   - capabilityStatus() 能告诉前端「字幕采集不可用，请改用文件导入」这条降级路径。
 * adaptersFor('chat'|'tts'|'asr') 永远不会选到它。
 *
 * 凭据：有 key 才 isConfigured()；无 key = 不参与、也不报错。
 */
export const transcriptApiAdapter: AiAdapter = {
  id: 'transcriptapi',
  label: 'TranscriptAPI',
  capabilities: ['transcript'],
  isConfigured: () => getTranscriptApiKey().length > 0,
  testConnection,
};
