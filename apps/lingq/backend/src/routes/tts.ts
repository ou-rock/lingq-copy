/**
 * TTS API Routes
 * Server-side speech synthesis with word-level timings, so read-along behaves
 * identically in every browser instead of depending on each engine's
 * SpeechSynthesis `boundary` behaviour.
 */

import { Router, Request, Response } from 'express';
import fs from 'fs';
import { synthesize, getCachedAudioPath } from '../services/tts-service';
import { TargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

/**
 * POST /api/tts — Synthesize text, returning an audio URL plus word timings.
 * Body: { text: string, language: TargetLanguage, rate?: number }
 */
router.post('/', async (req: Request, res: Response) => {
  try {
    const { text, language, rate } = req.body ?? {};
    if (!text) return res.status(400).json({ error: '缺少朗读文本 (text)', message: '缺少朗读文本 (text)' });
    if (!language) return res.status(400).json({ error: '缺少目标语言 (language)', message: '缺少目标语言 (language)' });

    const parsedRate = typeof rate === 'number' && rate > 0.5 && rate <= 2 ? rate : 1;
    const result = await synthesize(text, language as TargetLanguage, parsedRate);
    const audioUrl =
      req.baseUrl && result.audioUrl.startsWith('/api/tts/')
        ? `${req.baseUrl}${result.audioUrl.slice('/api/tts'.length)}`
        : result.audioUrl;
    return res.json({ ...result, audioUrl });
  } catch (error: any) {
    const status = error?.status || 500;
    const message = status === 500
      ? '语音合成失败: ' + (error.message || '未知错误')
      : error.message;
    return res.status(status).json({ error: message, message });
  }
});

/**
 * GET /api/tts/audio/:file — Serve a cached MP3.
 * Cached files are immutable (the key is a hash of the input), so they can be
 * cached hard by the browser.
 */
router.get('/audio/:file', (req: Request, res: Response) => {
  const file = req.params.file as string;
  const full = getCachedAudioPath(file);
  if (!full) {
    return res.status(404).json({ error: '音频不存在', message: '音频不存在' });
  }

  const stat = fs.statSync(full);
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Content-Length', String(stat.size));
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  // Range support lets the audio element seek without refetching.
  res.setHeader('Accept-Ranges', 'bytes');

  const range = req.headers.range;
  if (range) {
    const match = /bytes=(\d*)-(\d*)/.exec(range);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? parseInt(match[2], 10) : stat.size - 1;
      if (start >= stat.size || end >= stat.size || start > end) {
        res.setHeader('Content-Range', `bytes */${stat.size}`);
        return res.status(416).end();
      }
      res.status(206);
      res.setHeader('Content-Range', `bytes ${start}-${end}/${stat.size}`);
      res.setHeader('Content-Length', String(end - start + 1));
      return fs.createReadStream(full, { start, end }).pipe(res);
    }
  }

  return fs.createReadStream(full).pipe(res);
});

export default router;
