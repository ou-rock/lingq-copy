/**
 * Settings API Routes
 * Handles immersion mode settings per language.
 */

import { Router, Request, Response } from 'express';
import {
  getImmersionSettings,
  setImmersionSettings,
  checkImmersionEligibility,
  getOrCreateImmersionDefinition,
} from '../services/immersion-service';
import { TargetLanguage } from '../types';

const router = Router();

/**
 * GET /api/settings/immersion/:language/definition?word=... — Target-language
 * definition composed only of words the learner already knows.
 *
 * Returns `{ definition: null }` when the meaning can't be expressed within that
 * vocabulary; the client then shows "暂无沉浸式释义" instead of falling back to
 * Chinese, which would defeat immersion.
 */
router.get('/immersion/:language/definition', async (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const word = req.query.word as string;
    if (!word) {
      return res.status(400).json({ error: '缺少词汇 (word)', message: '缺少词汇 (word)' });
    }

    const definition = await getOrCreateImmersionDefinition(word, language);
    return res.json({ word, language, definition });
  } catch (error: any) {
    const msg = '获取沉浸式释义失败: ' + (error.message || '未知错误');
    return res.status(500).json({ error: msg, message: msg });
  }
});

/**
 * GET /api/settings/immersion/:language — Get immersion settings
 */
router.get('/immersion/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const settings = getImmersionSettings(language);
    const eligibility = checkImmersionEligibility(language);

    return res.json({ ...settings, ...eligibility });
  } catch (error: any) {
    return res.status(500).json({ error: '获取沉浸模式设置失败: ' + (error.message || '未知错误') });
  }
});

/**
 * PUT /api/settings/immersion/:language — Update immersion settings
 * Body: { enabled, threshold }
 */
router.put('/immersion/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const { enabled, threshold } = req.body;

    if (enabled === undefined) {
      return res.status(400).json({ error: '缺少启用状态参数 (enabled)' });
    }

    if (threshold === undefined || typeof threshold !== 'number' || threshold < 0 || threshold > 100) {
      return res.status(400).json({ error: '阈值无效，必须为 0-100 的数字 (threshold)' });
    }

    const result = setImmersionSettings(language, enabled, threshold);
    if (!result.success) {
      return res.status(400).json({ error: result.error, gap: result.gap });
    }
    const settings = getImmersionSettings(language);
    return res.json(settings);
  } catch (error: any) {
    return res.status(500).json({ error: '更新沉浸模式设置失败: ' + (error.message || '未知错误') });
  }
});

export default router;
