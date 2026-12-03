/**
 * Statistics API Routes
 * Handles vocabulary distribution and lesson progress stats.
 */

import { Router, Request, Response } from 'express';
import { getKnownWordsCount, getLessonProgress, getVocabularyDistribution, getAhaMetrics } from '../services/statistics-service';
import { getListeningSeconds, recordListeningTime } from '../services/listening-service';
import { TargetLanguage, isTargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

router.post('/listening', (req: Request, res: Response) => {
  const { eventId, language, deltaSec } = req.body || {};
  if (typeof eventId !== 'string' || !eventId.trim() || eventId.length > 128) {
    return res.status(400).json({ error: 'eventId 无效' });
  }
  if (typeof language !== 'string' || !isTargetLanguage(language)) {
    return res.status(400).json({ error: '不支持的目标语言' });
  }
  if (typeof deltaSec !== 'number' || !Number.isInteger(deltaSec) || deltaSec < 1 || deltaSec > 300) {
    return res.status(400).json({ error: 'deltaSec 必须是 1–300 的整数' });
  }

  try {
    const listenSeconds = recordListeningTime(req.user!.id, {
      eventId: eventId.trim(),
      language: language as TargetLanguage,
      deltaSec,
    });
    return res.json({ listenSeconds });
  } catch (error: any) {
    return res.status(500).json({ error: '记录收听时长失败: ' + (error.message || '未知错误') });
  }
});

/**
 * GET /api/stats/seed-metrics?since=&until= — aha-loop metric aggregation
 * (PRD §11; SEED-REQ-23). Registered ahead of the `/:language` route so the
 * literal segment is not swallowed as a language code.
 */
router.get('/seed-metrics', (req: Request, res: Response) => {
  try {
    const since = typeof req.query.since === 'string' && req.query.since.trim() ? req.query.since.trim() : null;
    const until = typeof req.query.until === 'string' && req.query.until.trim() ? req.query.until.trim() : null;
    return res.json({ metrics: getAhaMetrics(req.user?.id, { since, until }) });
  } catch (error: any) {
    return res.status(500).json({ error: '获取词友指标失败: ' + (error.message || '未知错误') });
  }
});

/**
 * GET /api/stats/:language — Get vocabulary distribution and known words count
 */
router.get('/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const distribution = getVocabularyDistribution(language, req.user?.id);
    const knownWordsCount = getKnownWordsCount(language, req.user?.id);
    const listenSeconds = getListeningSeconds(language, req.user!.id);

    return res.json({
      distribution,
      knownWordsCount,
      listenSeconds,
    });
  } catch (error: any) {
    return res.status(500).json({ error: '获取统计数据失败: ' + (error.message || '未知错误') });
  }
});

router.get('/lessons/:lessonId', (req: Request, res: Response) => {
  try {
    const lessonId = req.params.lessonId as string;
    const progress = getLessonProgress(lessonId, req.user?.id);
    return res.json(progress);
  } catch (error: any) {
    return res.status(500).json({ error: '获取课程进度失败: ' + (error.message || '未知错误') });
  }
});


export default router;
