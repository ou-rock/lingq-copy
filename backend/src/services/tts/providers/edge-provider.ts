import type { Agent } from 'http';
import { MsEdgeTTS, OUTPUT_FORMAT } from 'msedge-tts';
import { Readable } from 'stream';
import {
  ProviderFailure,
  VOICES,
  type ProviderArtifact,
  type ProviderAvailability,
  type ProviderRequest,
  type TargetLanguage,
  type WordTiming,
} from '../tts-types';
import type { TtsProviderAdapter } from './tts-provider';

export { VOICES } from '../tts-types';

export const EDGE_MODEL = 'edge-tts' as const;
export const EDGE_ROUTING_VERSION = 'edge' as const;
export const EDGE_REQUEST_TIMEOUT_MS = 60_000 as const;

const DEFAULT_VOICE = VOICES.japanese;
const TICKS_PER_MS = 10_000;
const AVAILABLE = Object.freeze({ available: true } as const);
const EDGE_UNAVAILABLE = Object.freeze({
  available: false,
  reason: 'invalid_routing' as const,
});

/** The subset of MsEdgeTTS used by the adapter, injectable for offline tests. */
export type EdgeTtsClient = Pick<MsEdgeTTS, 'setMetadata' | 'toStream' | 'close'>;
export type EdgeTtsFactory = (options: { agent?: Agent }) => EdgeTtsClient;

export interface EdgeProviderOptions {
  /** Timeout covers metadata setup and the complete audio stream. */
  readonly timeoutMs?: number;
  /** Injectable constructor seam; production uses MsEdgeTTS. */
  readonly ttsFactory?: EdgeTtsFactory;
  /** Injectable proxy resolution seam; no proxy is used by default. */
  readonly getAgent?: () => Agent | undefined;
}

/**
 * Edge's five fixed neural voices. The mapping is shared with the public
 * façade and never accepts a client-supplied voice.
 */
export const EDGE_VOICES = VOICES;

/** SSML-escape text before passing it to MsEdgeTTS's prosody wrapper. */
export function escapeText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Parse concatenated Edge metadata frames into a sorted word timeline.
 * Buffers are joined before UTF-8 decoding so a frame split inside a
 * multibyte character cannot create mojibake.
 */
export function parseTimings(chunks: readonly Buffer[]): WordTiming[] {
  const timings: WordTiming[] = [];
  const whole = Buffer.concat(chunks).toString('utf8');

  for (const jsonText of splitJsonObjects(whole)) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(jsonText) as unknown;
    } catch {
      // A malformed or partial metadata frame must not discard usable audio.
      continue;
    }

    if (!isRecord(parsed) || !Array.isArray(parsed.Metadata)) continue;
    for (const entry of parsed.Metadata) {
      if (!isRecord(entry) || entry.Type !== 'WordBoundary') continue;
      const data = isRecord(entry.Data) ? entry.Data : null;
      const textData = data && isRecord(data.text) ? data.text : null;
      const text = textData?.Text;
      if (typeof text !== 'string') continue;

      const offset = typeof data?.Offset === 'number' ? data.Offset : 0;
      const duration = typeof data?.Duration === 'number' ? data.Duration : 0;
      timings.push({
        text,
        startMs: Math.round(offset / TICKS_PER_MS),
        durationMs: Math.round(duration / TICKS_PER_MS),
      });
    }
  }

  return timings.sort((a, b) => a.startMs - b.startMs);
}

/** Split a stream of concatenated top-level JSON objects. */
export function splitJsonObjects(text: string): string[] {
  const output: string[] = [];
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (character === '\\') escaped = true;
      else if (character === '"') inString = false;
      continue;
    }
    if (character === '"') {
      inString = true;
      continue;
    }
    if (character === '{') {
      if (depth === 0) start = index;
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        output.push(text.slice(start, index + 1));
        start = -1;
      }
    }
  }

  return output;
}

/**
 * Injectable Edge provider adapter. It returns a provider artifact and owns
 * every MsEdgeTTS/socket/stream lifecycle; the façade owns cache projection.
 */
export class EdgeProvider implements TtsProviderAdapter {
  readonly id = 'edge' as const;

  private readonly timeoutMs: number;
  private readonly ttsFactory: EdgeTtsFactory;
  private readonly getAgent: () => Agent | undefined;

  constructor(options: EdgeProviderOptions = {}) {
    const timeoutMs = options.timeoutMs ?? EDGE_REQUEST_TIMEOUT_MS;
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      throw new RangeError('Edge provider timeout must be positive');
    }
    this.timeoutMs = timeoutMs;
    this.ttsFactory = options.ttsFactory ?? defaultTtsFactory;
    this.getAgent = options.getAgent ?? getProxyAgent;
  }

  isAvailable(language: TargetLanguage): ProviderAvailability {
    return Object.prototype.hasOwnProperty.call(VOICES, language)
      ? AVAILABLE
      : EDGE_UNAVAILABLE;
  }

  async synthesize(
    request: ProviderRequest,
    signal: AbortSignal,
  ): Promise<ProviderArtifact> {
    validateRequest(request, signal);

    let tts: EdgeTtsClient | undefined;
    let timedOut = false;
    let deadlineReject: ((reason: ProviderFailure) => void) | undefined;
    let timer: NodeJS.Timeout | undefined;
    const onAbort = (): void => {
      if (tts !== undefined) safeClose(tts);
      deadlineReject?.(new ProviderFailure(this.id, 'timeout'));
    };

    try {
      tts = this.ttsFactory({ agent: this.getAgent() });
      const deadline = new Promise<never>((_, reject) => {
        deadlineReject = reject;
        timer = setTimeout(() => {
          timedOut = true;
          safeClose(tts);
          reject(new ProviderFailure(this.id, 'timeout'));
        }, this.timeoutMs);
        timer.unref?.();
      });
      signal.addEventListener('abort', onAbort, { once: true });
      if (signal.aborted) onAbort();

      const voice = VOICES[request.language] ?? DEFAULT_VOICE;
      const ratePct = Math.round((request.rate - 1) * 100);
      const rate = `${ratePct >= 0 ? '+' : ''}${ratePct}%`;

      await Promise.race([
        tts.setMetadata(voice, OUTPUT_FORMAT.AUDIO_24KHZ_48KBITRATE_MONO_MP3, {
          wordBoundaryEnabled: true,
          sentenceBoundaryEnabled: false,
        }),
        deadline,
      ]);

      const streams = tts.toStream(escapeText(request.text), { rate });
      const collected = await Promise.race([
        collectEdgeStreams(streams.audioStream, streams.metadataStream),
        deadline,
      ]);
      const audio = Buffer.concat(collected.audioChunks);
      const timings = parseTimings(collected.metadataChunks);
      const durationMs = timings.reduce(
        (maximum, timing) => Math.max(maximum, timing.startMs + timing.durationMs),
        0,
      );

      if (audio.length === 0) {
        throw new ProviderFailure(this.id, 'edge_failure');
      }

      return {
        provider: this.id,
        model: EDGE_MODEL,
        voice,
        routingVersion: EDGE_ROUTING_VERSION,
        audio,
        durationMs,
        timings,
      };
    } catch (error) {
      if (error instanceof ProviderFailure) throw error;
      throw new ProviderFailure(
        this.id,
        timedOut || signal.aborted ? 'timeout' : 'edge_failure',
      );
    } finally {
      if (timer !== undefined) clearTimeout(timer);
      signal.removeEventListener('abort', onAbort);
      safeClose(tts);
    }
  }
}

function defaultTtsFactory(options: { agent?: Agent }): EdgeTtsClient {
  return new MsEdgeTTS({ agent: options.agent });
}

/** Proxy support retained from the original façade. */
function getProxyAgent(): Agent | undefined {
  const proxy =
    process.env.https_proxy ||
    process.env.HTTPS_PROXY ||
    process.env.http_proxy ||
    process.env.HTTP_PROXY;
  if (!proxy) return undefined;

  try {
    const module = require('https-proxy-agent') as {
      HttpsProxyAgent?: new (value: string) => Agent;
    };
    if (typeof module.HttpsProxyAgent !== 'function') return undefined;
    return new module.HttpsProxyAgent(proxy);
  } catch {
    console.warn('[TTS] 检测到代理设置但 https-proxy-agent 不可用，将直连');
    return undefined;
  }
}

function validateRequest(
  request: ProviderRequest,
  signal: AbortSignal,
): void {
  if (
    request === null ||
    typeof request !== 'object' ||
    typeof request.text !== 'string' ||
    request.text.length === 0 ||
    typeof request.language !== 'string' ||
    typeof request.rate !== 'number' ||
    !Number.isFinite(request.rate) ||
    !isAbortSignal(signal)
  ) {
    throw new ProviderFailure('edge', 'edge_failure');
  }
  if (signal.aborted) throw new ProviderFailure('edge', 'timeout');
}

function isAbortSignal(value: unknown): value is AbortSignal {
  return (
    value !== null &&
    typeof value === 'object' &&
    typeof (value as AbortSignal).aborted === 'boolean' &&
    typeof (value as AbortSignal).addEventListener === 'function' &&
    typeof (value as AbortSignal).removeEventListener === 'function'
  );
}

interface CollectedStreams {
  readonly audioChunks: Buffer[];
  readonly metadataChunks: Buffer[];
}

function collectEdgeStreams(
  audioStream: Readable,
  metadataStream: Readable | null,
): Promise<CollectedStreams> {
  return new Promise((resolve, reject) => {
    let settled = false;
    let audioEnded = false;
    const audioChunks: Buffer[] = [];
    const metadataChunks: Buffer[] = [];

    const swallowAudioError = (): void => undefined;
    const swallowMetadataError = (): void => undefined;
    const onAudioData = (chunk: Buffer | string): void => {
      audioChunks.push(toBuffer(chunk));
    };
    const onMetadataData = (chunk: Buffer | string): void => {
      metadataChunks.push(toBuffer(chunk));
    };
    const onAudioEnd = (): void => {
      audioEnded = true;
      settle(null);
    };
    const onAudioClose = (): void => {
      if (!audioEnded) settle(new Error('Edge audio stream closed before end'));
    };
    const onAudioError = (error: Error): void => settle(error);
    const onMetadataError = (): void => {
      // Audio remains usable when optional word-boundary metadata fails.
    };

    const cleanup = (): void => {
      audioStream.removeListener('data', onAudioData);
      audioStream.removeListener('end', onAudioEnd);
      audioStream.removeListener('close', onAudioClose);
      audioStream.removeListener('error', onAudioError);
      // Keep a terminal no-op listener while MsEdgeTTS closes/destroys streams;
      // this prevents a late destroy error from becoming an uncaught event.
      audioStream.on('error', swallowAudioError);
      if (metadataStream) {
        metadataStream.removeListener('data', onMetadataData);
        metadataStream.removeListener('error', onMetadataError);
        metadataStream.on('error', swallowMetadataError);
      }
    };

    function settle(error: Error | null): void {
      if (settled) return;
      settled = true;
      cleanup();
      if (error) reject(error);
      else resolve({ audioChunks, metadataChunks });
    }

    audioStream.on('data', onAudioData);
    audioStream.once('end', onAudioEnd);
    audioStream.once('close', onAudioClose);
    audioStream.once('error', onAudioError);
    if (metadataStream) {
      metadataStream.on('data', onMetadataData);
      metadataStream.once('error', onMetadataError);
    }
  });
}

function toBuffer(chunk: Buffer | string): Buffer {
  return typeof chunk === 'string' ? Buffer.from(chunk, 'utf8') : Buffer.from(chunk);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object';
}

function safeClose(tts: EdgeTtsClient | undefined): void {
  if (!tts) return;
  try {
    tts.close();
  } catch {
    // Cleanup must not replace the synthesis result or provider failure.
  }
}
