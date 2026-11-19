/**
 * Reading Aids API Route
 * Provides endpoint for computing reading aid metadata for lesson tokens.
 * Validates: Requirements 10.1, 10.5, 10.6, 10.7
 */

import { Router, Request, Response } from 'express';
import { getLessonWithTokens } from '../services/lesson-service';
import { getWordsForLesson } from '../services/vocabulary-service';
import { computeReadingAids } from '../services/reading-aid-service';
import { getMorphemeLookup } from '../services/morpheme-lookup';
import { ReadingAidType, WordLevel } from '../types';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

/** All valid reading aid types for filtering unknown values */
const VALID_AID_TYPES: Set<string> = new Set([
  'levelColor',
  'bionic',
  'morpheme',
  'furigana',
  'posHighlight',
  'jyutping',
  'romanization',
]);

/**
 * GET /api/lessons/:id/reading-aids
 * Query params:
 *   aids - comma-separated list of ReadingAidType values
 * Response: ReadingAidMetadata[]
 *
 * Error cases:
 *   404 - lesson not found
 *   200 with slim response - empty aids array (position, text, level only)
 */
router.get('/lessons/:id/reading-aids', (req: Request, res: Response) => {
  try {
    const lessonId = req.params.id as string;

    // Look up the lesson by ID (includes tokens)
    const lesson = getLessonWithTokens(lessonId, req.user?.id);
    if (!lesson) {
      return res.status(404).json({ error: '课程未找到' });
    }

    // Parse aids query parameter (comma-separated)
    const aidsParam = (req.query.aids as string) || '';
    const requestedAids = aidsParam
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    // Filter out unknown aid types — only keep valid ReadingAidType values
    const validAids = requestedAids.filter((aid) =>
      VALID_AID_TYPES.has(aid)
    ) as ReadingAidType[];

    // If aids array is empty after filtering → return slim response (position, text, level only)
    if (validAids.length === 0) {
      // Get word levels to compute the level for each token
      const wordStatuses = getWordsForLesson(lessonId, req.user?.id);
      const wordLevels = new Map<string, WordLevel>();
      for (const ws of wordStatuses) {
        wordLevels.set(ws.text, ws.level);
      }

      const slimResponse = lesson.tokens.map((token) => ({
        position: token.position,
        text: token.text,
        level: wordLevels.get(token.text) ?? 1,
      }));

      return res.json(slimResponse);
    }

    // Get the user's word levels for this lesson's language
    const wordStatuses = getWordsForLesson(lessonId, req.user?.id);
    const wordLevels = new Map<string, WordLevel>();
    for (const ws of wordStatuses) {
      wordLevels.set(ws.text, ws.level);
    }

    // Get morpheme lookup for German/Italian
    const morphemeLookup = getMorphemeLookup();

    // Compute reading aids metadata
    const result = computeReadingAids(
      lesson.tokens,
      wordLevels,
      validAids,
      lesson.language,
      morphemeLookup
    );

    return res.json(result);
  } catch (error: any) {
    return res.status(500).json({ error: '获取阅读辅助数据失败: ' + (error.message || '未知错误') });
  }
});

export default router;
