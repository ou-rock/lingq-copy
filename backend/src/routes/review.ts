/**
 * Review API Routes
 * Handles flashcard review operations: get due cards, process results, get queue size.
 */

import { Router, Request, Response } from 'express';
import { getDueCards, processReview, getQueueSize } from '../services/review-service';
import { TargetLanguage, ReviewResult } from '../types';

const router = Router();

/**
 * GET /api/review/:language — Get due flashcards
 */
router.get('/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const cards = getDueCards(language);
    return res.json(cards);
  } catch (error: any) {
    return res.status(500).json({ error: '获取复习卡片失败: ' + (error.message || '未知错误') });
  }
});

/**
 * POST /api/review/:word/result — Process review result
 * Body: { language, result: 'remembered' | 'forgotten' }
 */
router.post('/:word/result', (req: Request, res: Response) => {
  try {
    const word = decodeURIComponent(req.params.word as string);
    const { language, result } = req.body;

    if (!language) {
      return res.status(400).json({ error: '缺少语言参数 (language)' });
    }

    if (!result || !['remembered', 'forgotten'].includes(result)) {
      return res.status(400).json({ error: '复习结果无效，必须为 remembered 或 forgotten' });
    }

    processReview(word, language as TargetLanguage, result as ReviewResult);
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: '处理复习结果失败: ' + (error.message || '未知错误') });
  }
});

/**
 * GET /api/review/:language/count — Get queue size
 */
router.get('/:language/count', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const count = getQueueSize(language);
    return res.json({ count });
  } catch (error: any) {
    return res.status(500).json({ error: '获取复习队列大小失败: ' + (error.message || '未知错误') });
  }
});

export default router;
