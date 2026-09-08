/**
 * Compatibility façade for server-side TTS.
 *
 * Why this exists: the browser's SpeechSynthesis API fires `boundary` events
 * inconsistently, so read-along highlighting used to depend on the engine.
 * Synthesizing here produces one MP3 plus an authoritative timeline that
 * behaves identically in every browser.
 *
 * Edge synthesis itself now lives in the injectable `EdgeProvider` adapter
 * (MsEdgeTTS, SSML escaping, word-boundary parsing, voices, timeout and stream
 * cleanup), and provider selection lives in `ProviderChain`. This module keeps
 * the existing cache layout, request validation, public exports and response
 * shape so current routes and importers stay stable.
 *
 * SiliconFlow is now wired into the chain, but only when the backend runtime
 * configuration reports it available. The kill switch defaults to off, so a
 * deployment that sets nothing keeps running Edge-only exactly as before. The
 * provider-aware cache identity, Cost Guard reservation, user grants and
 * observability wiring arrive with task 7.2.
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import type { TargetLanguage } from '../types';
import { getDataDirectory } from '../runtime-paths';
import { EdgeProvider, EDGE_VOICES } from './tts/providers/edge-provider';
import { SiliconFlowProvider } from './tts/providers/siliconflow-provider';
import { SiliconFlowHttpTransport } from './tts/providers/siliconflow-http';
import type { TtsProviderAdapter } from './tts/providers/tts-provider';
import { ProviderChain } from './tts/provider-chain';
import { loadTtsRuntimeConfig } from './tts/tts-config';
import {
  MAX_TTS_CODEPOINTS,
  MIN_TTS_CODEPOINTS,
  RetryableTtsUnavailableError,
  type ProviderArtifact,
  type TtsResult,
  type WordTiming,
} from './tts/tts-types';

export { parseTimings, VOICES } from './tts/providers/edge-provider';
export { MAX_TTS_CHARS } from './tts/tts-types';
export type { TtsProvider, TtsResult, WordTiming } from './tts/tts-types';

/** Audio + timeline cache. Regenerating on every play would be slow and rude. */
const CACHE_DIR = path.join(getDataDirectory(), 'tts-cache');

/** Fallback voice for an unexpected language value, as before the refactor. */
const DEFAULT_VOICE = EDGE_VOICES.japanese;

const edgeProvider = new EdgeProvider();

/** Built once on first use so importing this module stays side-effect free. */
let providerChain: ProviderChain | null = null;

/**
 * Assemble the server chain. SiliconFlow joins only when the backend-only
 * runtime configuration reports it available with complete bounds; any
 * configuration problem, missing Secret or construction error leaves the chain
 * Edge-only rather than failing the request.
 */
function getProviderChain(): ProviderChain {
  if (providerChain !== null) return providerChain;

  const providers: TtsProviderAdapter[] = [];
  const siliconflow = createSiliconFlowProvider();
  if (siliconflow !== null) providers.push(siliconflow);
  providers.push(edgeProvider);

  providerChain = new ProviderChain({ providers });
  return providerChain;
}

function createSiliconFlowProvider(): TtsProviderAdapter | null {
  try {
    const config = loadTtsRuntimeConfig();
    const runtime = config.runtimeConfig.siliconflow;
    if (
      !runtime.enabled ||
      !runtime.availability.available ||
      runtime.timeoutMs === null ||
      runtime.maxAudioBytes === null
    ) {
      // Kill switch off or fail-closed configuration: Edge-only, no Secret use.
      console.log(
        `[TTS] SiliconFlow 未启用（${
          runtime.availability.available ? 'disabled' : runtime.availability.reason
        }），使用 Edge`,
      );
      return null;
    }

    return new SiliconFlowProvider({
      config,
      transport: new SiliconFlowHttpTransport({
        timeoutMs: runtime.timeoutMs,
        maxResponseBytes: runtime.maxAudioBytes,
      }),
    });
  } catch {
    // Configuration/transport construction is a control: never fail open, and
    // never surface configuration or Secret detail.
    console.warn('[TTS] SiliconFlow 配置不可用，使用 Edge');
    return null;
  }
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

/** Edge voice for a language; unknown values keep the legacy default. */
function edgeVoiceFor(language: TargetLanguage): string {
  return Object.prototype.hasOwnProperty.call(EDGE_VOICES, language)
    ? EDGE_VOICES[language]
    : DEFAULT_VOICE;
}

/** Read a complete legacy cache entry, or null when it is unusable. */
function readCachedResult(
  key: string,
  voice: string,
  provider: TtsResult['provider'],
): TtsResult | null {
  const mp3Path = path.join(CACHE_DIR, `${key}.mp3`);
  const jsonPath = path.join(CACHE_DIR, `${key}.json`);
  if (!fs.existsSync(mp3Path) || !fs.existsSync(jsonPath)) return null;

  try {
    const timings = JSON.parse(fs.readFileSync(jsonPath, 'utf-8')) as WordTiming[];
    const bytes = fs.statSync(mp3Path).size;
    console.log(`[TTS] ♻️  缓存命中 ${key}（${provider}）`);
    return {
      audioUrl: `/api/tts/audio/${key}.mp3`,
      timings,
      cached: true,
      voice,
      audioBytes: bytes,
      provider,
    };
  } catch {
    console.warn(`[TTS] 缓存 ${key} 损坏，重新生成`);
    return null;
  }
}

/**
 * Synthesize text to an MP3 with word timings, caching the result on disk.
 *
 * @param rate Speaking rate as a multiplier, 1 = normal.
 */
export async function synthesize(
  text: string,
  language: TargetLanguage,
  rate = 1,
): Promise<TtsResult> {
  // Normalize leading/trailing Unicode whitespace and measure length by Unicode
  // code point BEFORE any cache lookup or provider call, so the cache identity
  // and the cost/quota accounting all see the same canonical input. Interior
  // text is never altered. `.length` (UTF-16 units) would miscount astral
  // symbols; `Array.from` counts code points.
  const trimmed = (text ?? '')
    .replace(/^\p{White_Space}+/u, '')
    .replace(/\p{White_Space}+$/u, '');
  const codePoints = Array.from(trimmed).length;
  if (codePoints < MIN_TTS_CODEPOINTS) {
    throw Object.assign(new Error('朗读内容为空'), { status: 400 });
  }
  if (codePoints > MAX_TTS_CODEPOINTS) {
    throw Object.assign(
      new Error(`朗读内容过长（${codePoints} 字符，上限 ${MAX_TTS_CODEPOINTS}）`),
      { status: 400 },
    );
  }

  console.log(`[TTS] ▶  合成 ${trimmed.length} 字符，语言 ${language}，速率 ${rate}`);

  // Cache lookup precedes synthesis: a hit must never call a provider, and a
  // hit is reported with the provider that actually produced the stored audio.
  // Only Edge entries exist in this legacy layout, so a SiliconFlow identity
  // always misses here; task 7.2 replaces this with provider-aware identity.
  const edgeVoice = edgeVoiceFor(language);
  const edgeKey = cacheKey(trimmed, edgeVoice, rate, edgeProvider.id);
  ensureCacheDir();

  const cached = readCachedResult(edgeKey, edgeVoice, edgeProvider.id);
  if (cached) return cached;

  const startedAt = Date.now();
  const artifact = await synthesizeWithChain(trimmed, language, rate);
  const elapsed = Date.now() - startedAt;

  const audio = artifact.audio;
  const timings = artifact.timings;
  console.log(
    `[TTS] ✅ ${artifact.provider} 合成完成，耗时 ${elapsed}ms，` +
      `音频 ${audio.length} 字节，词时间点 ${timings.length} 个`,
  );
  if (timings.length === 0) {
    // Audio still plays; read-along just can't follow along.
    console.warn('[TTS] ⚠️  未获得词级时间轴，跟读高亮将不可用');
  }

  // The artifact is authoritative: publish and report its own voice/provider.
  const artifactKey = cacheKey(trimmed, artifact.voice, rate, artifact.provider);
  fs.writeFileSync(path.join(CACHE_DIR, `${artifactKey}.mp3`), audio);
  fs.writeFileSync(path.join(CACHE_DIR, `${artifactKey}.json`), JSON.stringify(timings));

  return {
    audioUrl: `/api/tts/audio/${artifactKey}.mp3`,
    timings,
    cached: false,
    voice: artifact.voice,
    audioBytes: audio.length,
    provider: artifact.provider,
  };
}

/**
 * Run the provider chain with a request-scoped abort controller so timers,
 * sockets and streams are released on every terminal path. When every server
 * provider fails retryably the client receives the sanitized 503 shape, which
 * is what lets the frontend fall back to browser speech.
 */
async function synthesizeWithChain(
  trimmed: string,
  language: TargetLanguage,
  rate: number,
): Promise<ProviderArtifact> {
  const controller = new AbortController();
  try {
    const result = await getProviderChain().synthesize(
      {
        text: trimmed,
        language,
        rate,
        correlationId: crypto.randomUUID(),
      },
      controller.signal,
    );
    const fallbacks = result.attempts.filter(
      (candidate) => candidate.outcome !== 'succeeded',
    );
    for (const candidate of fallbacks) {
      // Reason codes only: no upstream body, text, path or credential detail.
      console.log(
        `[TTS] ↪ ${candidate.provider} ${candidate.outcome}：${candidate.reason}`,
      );
    }
    return result.artifact;
  } catch (error) {
    if (error instanceof RetryableTtsUnavailableError) throw error;
    // Unexpected internal error: keep the generic retryable projection.
    throw new RetryableTtsUnavailableError();
  } finally {
    // Idempotent: adapters have already cleaned up their own terminal path.
    controller.abort();
  }
}

/** Absolute path of a cached MP3, or null when absent/unsafe. */
export function getCachedAudioPath(fileName: string): string | null {
  // Reject anything that isn't a plain cache key, so this can't traverse out.
  if (!/^[a-f0-9]{32}\.mp3$/.test(fileName)) return null;
  const full = path.join(CACHE_DIR, fileName);
  return fs.existsSync(full) ? full : null;
}
