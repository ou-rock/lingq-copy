/**
 * TTS API Routes
 *
 * Server-side speech synthesis with word-level timings, so read-along behaves
 * identically in every browser instead of depending on each engine's
 * SpeechSynthesis `boundary` behaviour.
 *
 * This router owns two boundaries the synthesis layer must be able to trust:
 *
 * 1. Strict POST input validation. The client may send only `text`, `language`
 *    and an optional `rate`. Any attempt to steer routing (`provider`, `model`,
 *    `voice`) or clone a voice is rejected before synthesis. All rejections use
 *    the existing non-disclosing `{ error, message }` 400 shape.
 * 2. Authorized audio reads with full single-Range semantics. A missing,
 *    malformed or unauthorized identifier collapses to one non-disclosing 404;
 *    an unsatisfiable, multiple or malformed Range answers 416 with
 *    a `bytes` unit Content-Range naming the full size.
 */

import { Router, Request, Response, NextFunction } from 'express';
import fs from 'fs';
import { synthesize, getCachedAudioPath } from '../services/tts-service';
import { TargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';
import {
  TARGET_LANGUAGES,
  MAX_TTS_CODEPOINTS,
  MIN_TTS_CODEPOINTS,
} from '../services/tts/tts-types';

const router = Router();
router.use(requireAuth);

/** One shape for every client-facing validation error; no internal detail. */
function badRequest(res: Response, message: string): Response {
  return res.status(400).json({ error: message, message });
}

const TARGET_LANGUAGE_SET = new Set<string>(TARGET_LANGUAGES);

/**
 * Client fields that would let a caller steer routing or clone a voice. The
 * frozen routing manifest is the only authority for model/voice, so any of
 * these present in the body is a hard 400 rather than a silently ignored key.
 */
const FORBIDDEN_KEYS = [
  'provider',
  'model',
  'voice',
  'voiceClone',
  'voice_clone',
  'voiceCloning',
  'referenceAudio',
  'reference_audio',
  'speaker',
  'speakerId',
];

/** Strip leading/trailing Unicode whitespace only; interior text is untouched. */
function trimUnicode(value: string): string {
  return value.replace(/^\p{White_Space}+/u, '').replace(/\p{White_Space}+$/u, '');
}

/** Count length by Unicode code point, matching the synthesis layer. */
function countCodePoints(value: string): number {
  return Array.from(value).length;
}

/**
 * POST /api/tts — Synthesize text, returning an audio URL plus word timings.
 * Body: { text: string, language: TargetLanguage, rate?: number }
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as Record<string, unknown>;

    for (const key of FORBIDDEN_KEYS) {
      if (Object.prototype.hasOwnProperty.call(body, key)) {
        return badRequest(res, '不允许覆盖语音路由');
      }
    }

    if (typeof body.text !== 'string') {
      return badRequest(res, '缺少朗读文本 (text)');
    }
    const text = trimUnicode(body.text);
    if (text.length === 0) {
      return badRequest(res, '朗读内容为空');
    }
    const codePoints = countCodePoints(text);
    if (codePoints < MIN_TTS_CODEPOINTS) {
      return badRequest(res, '朗读内容为空');
    }
    if (codePoints > MAX_TTS_CODEPOINTS) {
      return badRequest(res, `朗读内容过长（${codePoints} 字符，上限 ${MAX_TTS_CODEPOINTS}）`);
    }

    if (typeof body.language !== 'string' || !TARGET_LANGUAGE_SET.has(body.language)) {
      return badRequest(res, '不支持的目标语言');
    }
    const language = body.language as TargetLanguage;

    // rate is optional; when absent it defaults to 1. When present it must be a
    // finite number in (0.5, 2]. A provided-but-invalid rate is rejected rather
    // than silently coerced, so the client cannot smuggle NaN/Infinity through.
    let rate = 1;
    if (body.rate !== undefined) {
      if (typeof body.rate !== 'number' || !Number.isFinite(body.rate) || body.rate <= 0.5 || body.rate > 2) {
        return badRequest(res, '无效的朗读速率');
      }
      rate = body.rate;
    }

    const result = await synthesize(text, language, rate);
    return res.json(result);
  } catch (error) {
    const status = (error as { status?: number })?.status ?? 500;
    if (status === 500) {
      // Opaque: the synthesis layer already sanitizes retryable failures into
      // its own typed error; anything reaching here as 500 is unexpected.
      const message = '语音合成失败';
      return res.status(500).json({ error: message, message });
    }
    const message = (error as { message?: string })?.message ?? '请求处理失败';
    return res.status(status).json({ error: message, message });
  }
});

/** Parsed, satisfiable single byte range, or a typed rejection. */
type RangeResult =
  | { kind: 'full' }
  | { kind: 'range'; start: number; end: number }
  | { kind: 'unsatisfiable' };

/**
 * Parse a single HTTP byte range against a known size.
 *
 * Accepts exactly one of `start-end`, `start-`, `-suffix`. Multiple ranges,
 * a non-`bytes=` unit, a syntactically malformed spec, or any range that does
 * not overlap the resource are all reported so the caller can answer 416.
 */
function parseSingleRange(header: string, size: number): RangeResult {
  if (!header.startsWith('bytes=')) return { kind: 'unsatisfiable' };
  const spec = header.slice('bytes='.length);
  if (spec.includes(',')) return { kind: 'unsatisfiable' }; // multiple ranges

  const match = /^(\d*)-(\d*)$/.exec(spec);
  if (!match) return { kind: 'unsatisfiable' };
  const [, rawStart, rawEnd] = match;
  if (rawStart === '' && rawEnd === '') return { kind: 'unsatisfiable' };

  let start: number;
  let end: number;
  if (rawStart === '') {
    // `-suffix`: the last N bytes.
    const suffix = Number(rawEnd);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { kind: 'unsatisfiable' };
    start = Math.max(size - suffix, 0);
    end = size - 1;
  } else if (rawEnd === '') {
    // `start-`: from start to the end of the resource.
    start = Number(rawStart);
    end = size - 1;
  } else {
    start = Number(rawStart);
    end = Number(rawEnd);
    if (end > size - 1) end = size - 1; // clamp an over-long end
  }

  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start >= size ||
    end < start
  ) {
    return { kind: 'unsatisfiable' };
  }
  return { kind: 'range', start, end };
}

/**
 * GET /api/tts/audio/:file — Serve a cached MP3.
 *
 * The key is a hash of the input, so a hit is immutable and can be cached hard.
 * A missing/malformed/unauthorized key returns one non-disclosing 404.
 */
router.get('/audio/:file', (req: Request, res: Response, next: NextFunction) => {
  const file = req.params.file as string;
  const full = getCachedAudioPath(file);
  if (!full) {
    return res.status(404).json({ error: '音频不存在', message: '音频不存在' });
  }

  let size: number;
  try {
    size = fs.statSync(full).size;
  } catch {
    // Raced deletion or unreadable entry: same non-disclosing 404.
    return res.status(404).json({ error: '音频不存在', message: '音频不存在' });
  }

  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Accept-Ranges', 'bytes');

  const rangeHeader = req.headers.range;
  if (typeof rangeHeader === 'string' && rangeHeader.length > 0) {
    const parsed = parseSingleRange(rangeHeader, size);
    if (parsed.kind === 'unsatisfiable') {
      res.setHeader('Content-Range', `bytes */${size}`);
      return res.status(416).end();
    }
    if (parsed.kind === 'range') {
      const { start, end } = parsed;
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      const stream = fs.createReadStream(full, { start, end });
      stream.on('error', next);
      return stream.pipe(res);
    }
  }

  res.setHeader('Content-Length', String(size));
  const stream = fs.createReadStream(full);
  stream.on('error', next);
  return stream.pipe(res);
});

export default router;
