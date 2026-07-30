/**
 * Statistics API Routes
 * Handles vocabulary distribution and lesson progress stats.
 */

import { Router, Request, Response } from 'express';
import { getKnownWordsCount, getLessonProgress, getVocabularyDistribution } from '../services/statistics-service';
import { TargetLanguage } from '../types';

const router = Router();

/**
 * GET /api/stats/:language — Get vocabulary distribution and known words count
 */
router.get('/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const distribution = getVocabularyDistribution(language);
    const knownWordsCount = getKnownWordsCount(language);

    return res.json({
      distribution,
      knownWordsCount,
    });
  } catch (error: any) {
    return res.status(500).json({ error: '获取统计数据失败: ' + (error.message || '未知错误') });
  }
});

/**
 * GET /api/stats/lessons/:lessonId — Get lesson progress
 */
router.get('/lessons/:lessonId', (req: Request, res: Response) => {
  try {
    const lessonId = req.params.lessonId as string;
    const progress = getLessonProgress(lessonId);
    return res.json(progress);
  } catch (error: any) {
    return res.status(500).json({ error: '获取课程进度失败: ' + (error.message || '未知错误') });
  }
});

export default router;
