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

import { log, measureExternal } from '../logging';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { TargetLanguage } from '../types';
import { getDataDirectory } from '../runtime-paths';
import {
  DEFAULT_TTS_VOLUME as STEPFUN_TTS_VOLUME,
  synthesize as synthesizeStepFunAudio,
  ttsSupported as stepfunTtsSupported,
} from '../course/stepfun';
import {
  getTtsModel as getStepFunTtsModel,
  getTtsVoice as getStepFunTtsVoice,
} from '../course/config';

/**
 * Which engine produced the audio.
 *
 * StepFun (`stepaudio-3-tts`) is preferred for supported languages (currently
 * Japanese) when configured; Edge TTS handles the remaining languages and acts
 * as fallback if StepFun is unavailable.
 */
export type TtsProvider = 'stepfun' | 'edge';

const STEPFUN_LANGS: Partial<Record<TargetLanguage, string>> = {
  japanese: 'ja-JP',
};

const STEPFUN_MAX_CHUNK_CHARS = 900;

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
const HANDSHAKE_TIMEOUT = 10_000;
const DEFAULT_MAX_RETRIES = 2;
const DEFAULT_RETRY_DELAY_MS = 250;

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

/**
 * Proxy support: this machine reaches the service through a local proxy.
 *
 * 第二批出站收敛的刻意保留：这里唯一的出站点是 Edge TTS 的 WebSocket（MsEdgeTTS
 * 的 agent 选项要的是 http.Agent，走 CONNECT 隧道），egressFetch 只覆盖 HTTP fetch，
 * undici 的 EnvHttpProxyAgent 不能给 ws 用——稳定性第一，不为了收敛冒险换传输层。
 * StepFun 路径已经由 course/stepfun.ts 走 egressFetch（第一批）。因此这里维持
 * 「有代理 env 就走 https-proxy-agent」的旧行为，不读 LANGROCK_EGRESS，默认行为
 * 与第一批完全一致。后续若要收敛，应在 egress 层加 WS 专用 agent 助手再迁。
 */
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
    log.warn('OPERATION_DEGRADED', { operation: 'tts', reason: 'proxy-unavailable' });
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

  log.debug('OPERATION_TRACE', { operation: 'tts', reason: 'started' });
  const stepfunLang = STEPFUN_LANGS[language];
  if (stepfunLang && stepfunTtsSupported(stepfunLang)) {
    try {
      return await synthesizeWithStepFun(trimmed, stepfunLang, rate);
    } catch (err: any) {
      log.warn('OPERATION_DEGRADED', {
        operation: 'tts',
        component: 'stepfun-tts',
        reason: 'stepfun-fallback-to-edge',
      });
    }
  }
  return synthesizeWithEdge(trimmed, language, rate);
}

/** Split text into <= maxChars chunks on sentence/line boundaries for StepFun's 1000-char cap. */
function splitForStepFun(text: string, maxChars = STEPFUN_MAX_CHUNK_CHARS): string[] {
  if (text.length <= maxChars) return [text];
  const parts = text.split(/(?<=[。！？.!?\n])/);
  const chunks: string[] = [];
  let buf = '';
  for (const part of parts) {
    if (!part) continue;
    if ((buf + part).length > maxChars && buf) {
      chunks.push(buf.trim());
      buf = part;
    } else {
      buf += part;
    }
    while (buf.length > maxChars) {
      chunks.push(buf.slice(0, maxChars).trim());
      buf = buf.slice(maxChars);
    }
  }
  if (buf.trim()) chunks.push(buf.trim());
  return chunks.filter(Boolean);
}

/** StepFun AI TTS (`stepaudio-3-tts`) — natural neural speech for supported languages. */
async function synthesizeWithStepFun(
  trimmed: string,
  lang: string,
  rate: number
): Promise<TtsResult> {
  const model = getStepFunTtsModel();
  const voice = getStepFunTtsVoice();
  const key = cacheKey(trimmed, `${model}:${voice}:vol=${STEPFUN_TTS_VOLUME}`, rate, 'stepfun');
  ensureCacheDir();
  const mp3Path = path.join(CACHE_DIR, `${key}.mp3`);
  const jsonPath = path.join(CACHE_DIR, `${key}.json`);

  if (fs.existsSync(mp3Path)) {
    try {
      const timings = fs.existsSync(jsonPath)
        ? (JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as WordTiming[])
        : [];
      const bytes = fs.statSync(mp3Path).size;
      if (bytes > 0) {
        log.debug('OPERATION_TRACE', { operation: 'tts', component: 'stepfun-tts', reason: 'cache-hit' });
        return {
          audioUrl: `/api/tts/audio/${key}.mp3`,
          timings,
          cached: true,
          voice,
          audioBytes: bytes,
          provider: 'stepfun',
        };
      }
    } catch {
      log.warn('OPERATION_DEGRADED', { operation: 'tts', component: 'stepfun-tts', reason: 'cache-invalid' });
    }
  }

  const chunks = splitForStepFun(trimmed);
  const buffers: Buffer[] = [];
  for (const chunk of chunks) {
    const { buffer } = await measureExternal('stepfun-tts', 'synthesize', () =>
      synthesizeStepFunAudio(chunk, lang, { speed: rate, voice })
    );
    buffers.push(buffer);
  }
  const audio = Buffer.concat(buffers);
  if (audio.length === 0) {
    throw Object.assign(new Error('StepFun 语音合成失败：未返回音频'), { status: 502 });
  }

  const timings: WordTiming[] = [];
  fs.writeFileSync(mp3Path, audio);
  fs.writeFileSync(jsonPath, JSON.stringify(timings));
  log.info('OPERATION_COMPLETED', { operation: 'tts', component: 'stepfun-tts' });

  return {
    audioUrl: `/api/tts/audio/${key}.mp3`,
    timings,
    cached: false,
    voice,
    audioBytes: audio.length,
    provider: 'stepfun',
  };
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
      log.debug('OPERATION_TRACE', { operation: 'tts', reason: 'cache-hit' });
      return {
        audioUrl: `/api/tts/audio/${key}.mp3`,
        timings, cached: true, voice, audioBytes: bytes, provider: 'edge',
      };
    } catch {
      log.warn('OPERATION_DEGRADED', { operation: 'tts', reason: 'cache-invalid' });
    }
  }

  const { audio, metaChunks } = await measureExternal('edge-tts', 'synthesize', () =>
    requestEdgeAudio(trimmed, voice, rate)
  );
  const timings = parseTimings(metaChunks);
  log.info('OPERATION_COMPLETED', { operation: 'tts' });
  if (timings.length === 0) {
    // Audio still plays; read-along just can't follow along.
    log.warn('OPERATION_DEGRADED', { operation: 'tts', reason: 'missing-timings' });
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

export interface EdgeTtsStreamBundle {
  audioStream: NodeJS.EventEmitter & { destroy?: (error?: Error) => void };
  metadataStream?: (NodeJS.EventEmitter & { destroy?: (error?: Error) => void }) | null;
}

export interface EdgeTtsClientLike {
  setMetadata(
    voiceName: string,
    outputFormat: string,
    metadataOptions: { wordBoundaryEnabled: boolean; sentenceBoundaryEnabled: boolean }
  ): Promise<void>;
  toStream(input: string, options?: { rate?: string }): EdgeTtsStreamBundle;
  close?(): void;
  _ws?: {
    once?: (event: string, listener: (...args: unknown[]) => void) => void;
    addEventListener?: (event: string, listener: () => void, options?: { once?: boolean }) => void;
    close?: () => void;
    terminate?: () => void;
  };
}

export interface EdgeRequestOptions {
  createClient?: () => EdgeTtsClientLike;
  handshakeTimeoutMs?: number;
  requestTimeoutMs?: number;
  maxRetries?: number;
  retryDelayMs?: number;
}

function sleepUnref(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    t.unref?.();
  });
}

function safeCloseEdgeClient(
  tts: EdgeTtsClientLike,
  streams?: Partial<EdgeTtsStreamBundle>
): void {
  try { streams?.audioStream?.destroy?.(); } catch { /* noop */ }
  try { streams?.metadataStream?.destroy?.(); } catch { /* noop */ }
  try {
    // Absorb late ws error emitted when terminating a CONNECTING socket.
    tts._ws?.once?.('error', () => {});
  } catch { /* noop */ }
  try { tts.close?.(); } catch { /* noop */ }
  try { tts._ws?.terminate?.(); } catch { /* noop */ }
}

async function requestEdgeAudioOnce(
  trimmed: string,
  voice: string,
  rate: number,
  options: EdgeRequestOptions = {}
): Promise<{ audio: Buffer; metaChunks: Buffer[] }> {
  const handshakeTimeoutMs =
    options.handshakeTimeoutMs ??
    (Number(process.env.EDGE_TTS_HANDSHAKE_TIMEOUT_MS) || HANDSHAKE_TIMEOUT);
  const requestTimeoutMs =
    options.requestTimeoutMs ??
    (Number(process.env.EDGE_TTS_TIMEOUT_MS) || REQUEST_TIMEOUT);

  const tts: EdgeTtsClientLike =
    options.createClient?.() ?? (new MsEdgeTTS({ agent: getAgent() }) as unknown as EdgeTtsClientLike);
  let streams: EdgeTtsStreamBundle | undefined;

  try {
    // Guard setMetadata with both a handshake timeout and early-close detection:
    // msedge-tts._initClient() does not reject its Promise if the peer closes the
    // socket before `onopen` without emitting `onerror`.
    const metadataPromise = tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
      wordBoundaryEnabled: true,
      sentenceBoundaryEnabled: false,
    });
    // Prevent unhandledRejection if handshake times out first and metadataPromise rejects later.
    metadataPromise.catch(() => {});

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(handshakeTimer);
        clearInterval(wsWatcher);
        fn();
      };

      const handshakeTimer = setTimeout(() => {
        finish(() => reject(new Error(`Edge TTS 握手超时（>${handshakeTimeoutMs}ms）`)));
      }, handshakeTimeoutMs);
      handshakeTimer.unref?.();

      // Attach close listener as soon as msedge-tts instantiates `_ws` (after async Sec-MS-GEC).
      let hookedWs = false;
      const hookWsClose = () => {
        if (hookedWs || settled || !tts._ws) return;
        hookedWs = true;
        const onEarlyClose = () => {
          finish(() => reject(new Error('Edge TTS 握手期间连接提前关闭')));
        };
        if (typeof tts._ws.once === 'function') {
          tts._ws.once('close', onEarlyClose);
        } else if (typeof tts._ws.addEventListener === 'function') {
          tts._ws.addEventListener('close', onEarlyClose, { once: true });
        }
      };
      hookWsClose();
      const wsWatcher = setInterval(hookWsClose, 10);
      wsWatcher.unref?.();

      metadataPromise.then(
        () => finish(resolve),
        (err) => finish(() => reject(err))
      );
    });

    // toStream wraps the input in its own <prosody> element, so rate goes through
    // the options parameter. Nesting a second <prosody> produces invalid SSML and
    // the service closes the socket before turn.end.
    const ratePct = Math.round((rate - 1) * 100);
    const rateAttr = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;

    streams = tts.toStream(escapeText(trimmed), { rate: rateAttr });
    const { audioStream, metadataStream } = streams;

    const audioChunks: Buffer[] = [];
    const metaChunks: Buffer[] = [];

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('语音合成超时'));
      }, requestTimeoutMs);
      timer.unref?.();

      const done = () => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const fail = (e: Error) => {
        if (settled) return;
        settled = true;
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
    if (audio.length === 0) {
      throw Object.assign(new Error('语音合成失败：未返回音频'), { status: 502 });
    }

    return { audio, metaChunks };
  } finally {
    // 退出兜底：无论成功、抛错还是超时，一律销毁流并关闭底层 WebSocket，绝不泄漏连接。
    safeCloseEdgeClient(tts, streams);
  }
}

export async function requestEdgeAudio(
  trimmed: string,
  voice: string,
  rate: number,
  options: EdgeRequestOptions = {}
): Promise<{ audio: Buffer; metaChunks: Buffer[] }> {
  const configuredRetries =
    options.maxRetries ??
    (process.env.EDGE_TTS_MAX_RETRIES !== undefined
      ? Number(process.env.EDGE_TTS_MAX_RETRIES)
      : DEFAULT_MAX_RETRIES);
  const maxRetries = Math.min(5, Math.max(0, Number.isFinite(configuredRetries) ? Math.trunc(configuredRetries) : DEFAULT_MAX_RETRIES));
  const retryDelayMs =
    options.retryDelayMs ??
    (process.env.EDGE_TTS_RETRY_DELAY_MS !== undefined
      ? Number(process.env.EDGE_TTS_RETRY_DELAY_MS)
      : DEFAULT_RETRY_DELAY_MS);

  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await requestEdgeAudioOnce(trimmed, voice, rate, options);
    } catch (err: any) {
      lastError = err;
      if (attempt < maxRetries) {
        log.warn('OPERATION_DEGRADED', {
          operation: 'tts',
          reason: 'edge-retry',
          attempt: attempt + 1,
        });
        await sleepUnref(retryDelayMs * (attempt + 1));
        continue;
      }
    }
  }

  const finalErr: Error & { status?: number } = lastError instanceof Error
    ? (lastError as Error & { status?: number })
    : new Error(String(lastError || '语音合成失败'));
  if (!finalErr.status) finalErr.status = 502;
  throw finalErr;
}

/** Absolute path of a cached MP3, or null when absent/unsafe. */
export function getCachedAudioPath(fileName: string): string | null {
  // Reject anything that isn't a plain cache key, so this can't traverse out.
  if (!/^[a-f0-9]{32}\.mp3$/.test(fileName)) return null;
  const full = path.join(CACHE_DIR, fileName);
  return fs.existsSync(full) ? full : null;
}

export { VOICES, MAX_TTS_CHARS };
