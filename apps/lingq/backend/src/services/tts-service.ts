/**
 * Server-side TTS with word-level timings.
 *
 * Why this exists: the browser's SpeechSynthesis API fires `boundary` events
 * inconsistently. Edge emits one per word for CJK text; Chrome emits them
 * sparsely or only at sentence ends, so read-along fell back to guessing word
 * durations from character counts — which is why highlighting tracked poorly in
 * Chrome but acceptably in Edge.
 *
 * Generating the audio here fixes that: one MP3 plus an authoritative timeline,
 * identical in every browser. The client just plays the file and follows the
 * timeline, with no engine-specific behaviour left to diverge.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { TargetLanguage } from '../types';
import { getDataDirectory } from '../runtime-paths';

/**
 * Which engine produced the audio.
 *
 * Only Edge remains. Doubao's large-model voices were tried and removed: they
 * accept a `language` parameter for Cantonese, German and Italian and return
 * well-formed audio with timestamps, but they pronounce all of them through a
 * Mandarin phoneme set. For a learner training their ear that is worse than a
 * plain neutral voice, since the pronunciation being learned is wrong. Only
 * Japanese was acceptable, which isn't worth a second engine.
 *
 * Lesson for any future provider: HTTP 200 proves nothing about pronunciation.
 * Listen to every language before shipping it.
 */
export type TtsProvider = 'edge';

/**
 * Neural voices per language. These are the same voices Edge's Read Aloud uses,
 * so quality is well above the local system voices Chrome falls back to.
 */
const VOICES: Record<string, string> = {
  japanese: 'ja-JP-NanamiNeural',
  cantonese: 'zh-HK-HiuGaaiNeural',
  german: 'de-DE-KatjaNeural',
  italian: 'it-IT-ElsaNeural',
  korean: 'ko-KR-SunHiNeural',
};

const DEFAULT_VOICE = 'ja-JP-NanamiNeural';

/** Audio + timeline cache. Regenerating on every play would be slow and rude. */
const CACHE_DIR = path.join(getDataDirectory(), 'tts-cache');

/** Cap per request; a whole lesson page is well within this. */
const MAX_TTS_CHARS = 4000;

const REQUEST_TIMEOUT = 60_000;

/** Offsets from the service are in 100-nanosecond ticks. */
const TICKS_PER_MS = 10_000;

export interface WordTiming {
  /** Word text as the synthesizer segmented it. */
  text: string;
  /** Start time in milliseconds from the beginning of the audio. */
  startMs: number;
  /** Spoken duration in milliseconds. */
  durationMs: number;
}

export interface TtsResult {
  /** Relative URL the client can play. */
  audioUrl: string;
  timings: WordTiming[];
  /** True when served from cache (no synthesis was performed). */
  cached: boolean;
  voice: string;
  audioBytes: number;
  provider: TtsProvider;
}

function ensureCacheDir(): void {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
}

/**
 * Cache key covers everything that changes the output, so a rate or voice
 * change produces a different file rather than serving a stale one.
 */
function cacheKey(text: string, voice: string, rate: number, provider: string): string {
  return crypto
    .createHash('sha256')
    .update(`${provider}|${voice}|${rate}|${text}`)
    .digest('hex')
    .slice(0, 32);
}

/** Proxy support: this machine reaches the service through a local proxy. */
function getAgent(): any {
  const proxy =
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.http_proxy ||
    process.env.HTTP_PROXY;
  if (!proxy) return undefined;
  try {
    // Optional dependency: absent in environments that don't need it.
    const { HttpsProxyAgent } = require('https-proxy-agent');
    return new HttpsProxyAgent(proxy);
  } catch {
    console.warn('[TTS] 检测到代理设置但 https-proxy-agent 不可用，将直连');
    return undefined;
  }
}

/**
 * Parse the raw metadata stream into a flat word timeline.
 *
 * Each event arrives as a JSON buffer holding a `Metadata` array. Only
 * WordBoundary entries are kept — sentence boundaries would double-count.
 */
export function parseTimings(chunks: Buffer[]): WordTiming[] {
  const timings: WordTiming[] = [];

  // Concatenate first, then split on JSON object boundaries. Decoding each
  // chunk on its own corrupts multi-byte characters whenever a frame is split
  // mid-character, which turned Japanese words into mojibake.
  const whole = Buffer.concat(chunks).toString('utf-8');

  for (const jsonText of splitJsonObjects(whole)) {
    let parsed: any;
    try {
      parsed = JSON.parse(jsonText);
    } catch {
      continue; // partial frame; skip rather than fail the whole request
    }
    for (const entry of parsed?.Metadata ?? []) {
      if (entry?.Type !== 'WordBoundary') continue;
      const d = entry.Data ?? {};
      const text = d.text?.Text;
      if (typeof text !== 'string') continue;
      timings.push({
        text,
        startMs: Math.round((d.Offset ?? 0) / TICKS_PER_MS),
        durationMs: Math.round((d.Duration ?? 0) / TICKS_PER_MS),
      });
    }
  }

  return timings.sort((a, b) => a.startMs - b.startMs);
}

/**
 * Split a stream of concatenated top-level JSON objects.
 * Brace counting is enough here: the payload has no strings containing braces.
 */
function splitJsonObjects(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') { inString = true; continue; }
    if (ch === '{') {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === '}') {
      depth--;
      if (depth === 0 && start >= 0) {
        out.push(text.slice(start, i + 1));
        start = -1;
      }
    }
  }
  return out;
}

/** SSML-escape user text so it can't alter the markup. */
function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Synthesize text to an MP3 with word timings, caching the result on disk.
 *
 * @param rate Speaking rate as a multiplier, 1 = normal.
 */
export async function synthesize(
  text: string,
  language: TargetLanguage,
  rate = 1
): Promise<TtsResult> {
  const trimmed = (text ?? '').trim();
  if (!trimmed) {
    throw Object.assign(new Error('朗读内容为空'), { status: 400 });
  }
  if (trimmed.length > MAX_TTS_CHARS) {
    throw Object.assign(
      new Error(`朗读内容过长（${trimmed.length} 字符，上限 ${MAX_TTS_CHARS}）`),
      { status: 400 }
    );
  }

  console.log(`[TTS] ▶  合成 ${trimmed.length} 字符，语言 ${language}，速率 ${rate}`);
  return synthesizeWithEdge(trimmed, language, rate);
}

/** Edge TTS — native neural voices for all five target languages. */
async function synthesizeWithEdge(
  trimmed: string,
  language: TargetLanguage,
  rate: number
): Promise<TtsResult> {
  const voice = VOICES[language] || DEFAULT_VOICE;
  const key = cacheKey(trimmed, voice, rate, 'edge');
  ensureCacheDir();
  const mp3Path = path.join(CACHE_DIR, `${key}.mp3`);
  const jsonPath = path.join(CACHE_DIR, `${key}.json`);

  if (fs.existsSync(mp3Path) && fs.existsSync(jsonPath)) {
    try {
      const timings = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as WordTiming[];
      const bytes = fs.statSync(mp3Path).size;
      console.log(`[TTS] ♻️  缓存命中 ${key}（edge）`);
      return {
        audioUrl: `/api/tts/audio/${key}.mp3`,
        timings, cached: true, voice, audioBytes: bytes, provider: 'edge',
      };
    } catch {
      console.warn(`[TTS] 缓存 ${key} 损坏，重新生成`);
    }
  }

  const startedAt = Date.now();
  const tts = new MsEdgeTTS({ agent: getAgent() });
  // Word boundaries are opt-in; without this the service returns audio only.
  await tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
    wordBoundaryEnabled: true,
    sentenceBoundaryEnabled: false,
  });

  // toStream wraps the input in its own <prosody> element, so rate goes through
  // the options parameter. Nesting a second <prosody> produces invalid SSML and
  // the service closes the socket before turn.end.
  const ratePct = Math.round((rate - 1) * 100);
  const rateAttr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;

  const { audioStream, metadataStream } = tts.toStream(escapeText(trimmed), {
    rate: rateAttr,
  });

  const audioChunks: Buffer[] = [];
  const metaChunks: Buffer[] = [];

  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('语音合成超时')), REQUEST_TIMEOUT);
    const done = () => {
      clearTimeout(timer);
      resolve();
    };
    const fail = (e: Error) => {
      clearTimeout(timer);
      reject(e);
    };

    audioStream.on('data', (c: Buffer) => audioChunks.push(Buffer.from(c)));
    audioStream.on('end', done);
    audioStream.on('error', fail);
    // Chunks may arrive as Buffer or as string depending on stream encoding.
    // Buffer.from(string) defaults to utf-8, but Buffer.from(buffer) copies
    // bytes — passing the wrong one through a single path mangles multi-byte
    // characters, which is what turned Japanese words into mojibake.
    metadataStream?.on('data', (m: Buffer | string) => {
      metaChunks.push(typeof m === 'string' ? Buffer.from(m, 'utf-8') : Buffer.from(m));
    });
  });

  const audio = Buffer.concat(audioChunks);
  const timings = parseTimings(metaChunks);
  const elapsed = Date.now() - startedAt;


  if (audio.length === 0) {
    throw Object.assign(new Error('语音合成失败：未返回音频'), { status: 502 });
  }

  console.log(
    `[TTS] ✅ Edge 合成完成，耗时 ${elapsed}ms，音频 ${audio.length} 字节，` +
    `词时间点 ${timings.length} 个`
  );
  if (timings.length === 0) {
    // Audio still plays; read-along just can't follow along.
    console.warn('[TTS] ⚠️  未获得词级时间轴，跟读高亮将不可用');
  }

  fs.writeFileSync(mp3Path, audio);
  fs.writeFileSync(jsonPath, JSON.stringify(timings));

  return {
    audioUrl: `/api/tts/audio/${key}.mp3`,
    timings,
    cached: false,
    voice,
    audioBytes: audio.length,
    provider: 'edge',
  };
}

/** Absolute path of a cached MP3, or null when absent/unsafe. */
export function getCachedAudioPath(fileName: string): string | null {
  // Reject anything that isn't a plain cache key, so this can't traverse out.
  if (!/^[a-f0-9]{32}\.mp3$/.test(fileName)) return null;
  const full = path.join(CACHE_DIR, fileName);
  return fs.existsSync(full) ? full : null;
}

export { VOICES, MAX_TTS_CHARS };
