import { Router, Request, Response } from 'express';
import { requireAuth } from '../middleware/auth';
import {
  ClosureError,
  answerLessonClosureGistQuiz,
  commitLessonClosure,
  generateMicroActivationCards,
  getLatestClosureWithRevisit,
  getLessonClosureGistQuiz,
  previewLessonClosure,
} from '../services/closure-service';
import {
  getLessonBlockers,
  getUnifiedFocusBlockers,
  requestManualBlockerRecompute,
} from '../services/blocker-snapshot-service';
import {
  SeedServiceError,
  captureSeed,
  getLessonSeeds,
  isSeedAhaEnabled,
  listCompanions,
} from '../services/seed-service';
import type {
  ClosureCommitRequest,
  PendingAhaEvent,
  ReadingTrajectoryInput,
} from '../types';
import { isAhaChannel } from '../types';

const router = Router();
router.use(requireAuth);

function parseTrajectory(raw: unknown): ReadingTrajectoryInput {
  const body = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const visitedPages = Array.isArray(body.visitedPages)
    ? body.visitedPages.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0)
    : [0];
  const dwellMsPerPage: Record<string, number> = {};
  if (body.dwellMsPerPage && typeof body.dwellMsPerPage === 'object' && !Array.isArray(body.dwellMsPerPage)) {
    for (const [k, v] of Object.entries(body.dwellMsPerPage as Record<string, unknown>)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) dwellMsPerPage[k] = n;
    }
  }
  const lookedUpWords = Array.isArray(body.lookedUpWords)
    ? body.lookedUpWords
        .filter((x): x is Record<string, unknown> => Boolean(x && typeof x === 'object'))
        .map((x) => ({
          word: String(x.word || '').trim(),
          ...(typeof x.baseForm === 'string' && x.baseForm.trim() ? { baseForm: x.baseForm.trim() } : {}),
          count: Math.max(1, Number(x.count) || 1),
          expandedDetail: Boolean(x.expandedDetail),
          ...(Number.isInteger(Number(x.sentenceIndex)) ? { sentenceIndex: Number(x.sentenceIndex) } : {}),
        }))
        .filter((x) => x.word.length > 0)
    : [];
  const translatedSentences = Array.isArray(body.translatedSentences)
    ? body.translatedSentences.map((n) => Number(n)).filter((n) => Number.isInteger(n) && n >= 0)
    : [];
  const silentPassedWords = Array.isArray(body.silentPassedWords)
    ? body.silentPassedWords.map((w) => String(w || '').trim()).filter(Boolean)
    : undefined;
  const sentencesPerPage = Number(body.sentencesPerPage);

  return {
    ...(Number.isInteger(sentencesPerPage) && sentencesPerPage >= 4 ? { sentencesPerPage } : {}),
    visitedPages: visitedPages.length > 0 ? visitedPages : [0],
    ...(Object.keys(dwellMsPerPage).length > 0 ? { dwellMsPerPage } : {}),
    lookedUpWords,
    translatedSentences,
    ...(silentPassedWords ? { silentPassedWords } : {}),
    ...(typeof body.readAlongUsed === 'boolean' ? { readAlongUsed: body.readAlongUsed } : {}),
    ...(Number.isFinite(Number(body.playbackRate)) ? { playbackRate: Number(body.playbackRate) } : {}),
  };
}

function handleError(res: Response, error: unknown, fallbackMessage: string) {
  if (error instanceof ClosureError) {
    return res.status(error.status).json({ error: error.message });
  }
  if (error instanceof SeedServiceError) {
    return res.status(error.status).json({ error: error.message });
  }
  const msg = error instanceof Error ? error.message : '未知错误';
  return res.status(500).json({ error: `${fallbackMessage}: ${msg}` });
}

/** Parse the offline aha queue carried by a closure commit (SEED-REQ-11). */
function parsePendingAhaEvents(raw: unknown): PendingAhaEvent[] {
  if (!Array.isArray(raw)) return [];
  const events: PendingAhaEvent[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const word = String(rec.word || '').trim();
    const lessonId = String(rec.lessonId || '').trim();
    if (!word || !lessonId) continue;
    const pageIndex = Number(rec.pageIndex);
    const metCount = Number(rec.metCount);
    const channel = isAhaChannel(rec.channel) ? rec.channel : undefined;
    events.push({
      word,
      lessonId,
      pageIndex: Number.isInteger(pageIndex) && pageIndex >= 0 ? pageIndex : 0,
      metCount: Number.isInteger(metCount) && metCount >= 0 ? metCount : 0,
      ...(channel ? { channel } : {}),
    });
  }
  return events;
}

// ─── Seed companion endpoints (PRD §9) ───────────────────────────────────────

router.post('/seeds/capture', (req: Request, res: Response) => {
  if (!isSeedAhaEnabled()) {
    return res.status(503).json({ error: '词友啊哈功能未开启' });
  }
  try {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const pageIndex = Number(body.pageIndex);
    const metCount = Number(body.metCount);
    const channel = isAhaChannel(body.channel) ? body.channel : undefined;
    const result = captureSeed(
      {
        word: String(body.word || '').trim(),
        lessonId: String(body.lessonId || '').trim(),
        pageIndex: Number.isInteger(pageIndex) ? pageIndex : -1,
        metCount: Number.isInteger(metCount) ? metCount : -1,
        ...(channel ? { channel } : {}),
      },
      req.user?.id
    );
    return res.json(result);
  } catch (error) {
    return handleError(res, error, '词友收服失败');
  }
});

router.get('/seeds/companions', (req: Request, res: Response) => {
  if (!isSeedAhaEnabled()) {
    return res.status(503).json({ error: '词友啊哈功能未开启' });
  }
  try {
    const language = typeof req.query.language === 'string' && req.query.language.trim()
      ? req.query.language.trim()
      : null;
    const stateParam = typeof req.query.state === 'string' && req.query.state.trim()
      ? req.query.state.trim()
      : 'carrying';
    if (stateParam !== 'carrying' && stateParam !== 'captured') {
      return res.status(400).json({ error: 'state 参数仅支持 carrying | captured' });
    }
    return res.json(listCompanions(req.user?.id, { language, state: stateParam }));
  } catch (error) {
    return handleError(res, error, '获取词友记失败');
  }
});

router.get('/lessons/:id/seeds', (req: Request, res: Response) => {
  if (!isSeedAhaEnabled()) {
    return res.json({ lessonId: req.params.id, seeds: [] });
  }
  try {
    const id = req.params.id as string;
    return res.json(getLessonSeeds(id, req.user?.id));
  } catch (error) {
    return handleError(res, error, '获取本篇词友失败');
  }
});

router.get('/lessons/:id/blockers', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    return res.json(getLessonBlockers(id, req.user?.id));
  } catch (error) {
    return handleError(res, error, '获取卡点快照失败');
  }
});

router.post('/lessons/:id/blockers/recompute', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    return res.json(requestManualBlockerRecompute(id, req.user?.id));
  } catch (error) {
    return handleError(res, error, '触发卡点重算失败');
  }
});

router.get('/lessons/:id/focus-blockers', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const perPage = req.query.sentencesPerPage ? Number(req.query.sentencesPerPage) : undefined;
    return res.json(getUnifiedFocusBlockers(id, req.user?.id, perPage, { enqueueIfNeeded: true, touchLastRead: true }));
  } catch (error) {
    return handleError(res, error, '计算聚焦卡点失败');
  }
});

router.get('/lessons/:id/closure/latest', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const closure = getLatestClosureWithRevisit(id, req.user?.id);
    return res.json({ closure });
  } catch (error) {
    return handleError(res, error, '获取结案快照失败');
  }
});

router.post('/lessons/:id/closure/preview', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const trajectory = parseTrajectory(req.body);
    return res.json(previewLessonClosure(id, req.user?.id, trajectory));
  } catch (error) {
    return handleError(res, error, '生成结案预览失败');
  }
});

router.post('/lessons/:id/closure/commit', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const stage = Number(body.stage);
    if (![1, 2, 3].includes(stage)) {
      return res.status(400).json({ error: '结案阶段 stage 必须为 1、2 或 3' });
    }
    const payload: ClosureCommitRequest = {
      stage: stage as 1 | 2 | 3,
      trajectory: parseTrajectory(body.trajectory ?? body),
      selfRating: (body.selfRating ?? null) as ClosureCommitRequest['selfRating'],
      ...(Array.isArray(body.carryOverWords)
        ? { carryOverWords: body.carryOverWords.map((w) => String(w || '').trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(body.silentPassWords)
        ? { silentPassWords: body.silentPassWords.map((w) => String(w || '').trim()).filter(Boolean) }
        : {}),
      ...(Array.isArray(body.parkedWords)
        ? { parkedWords: body.parkedWords.map((w) => String(w || '').trim()).filter(Boolean) }
        : {}),
      ...(typeof body.gistQuizCorrect === 'boolean' ? { gistQuizCorrect: body.gistQuizCorrect } : {}),
      ...(typeof body.aiSummary === 'string' ? { aiSummary: body.aiSummary } : {}),
      ...(Array.isArray(body.pendingAhaEvents)
        ? { pendingAhaEvents: parsePendingAhaEvents(body.pendingAhaEvents) }
        : {}),
    };
    return res.status(201).json(commitLessonClosure(id, req.user?.id, payload));
  } catch (error) {
    return handleError(res, error, '提交阶段结案失败');
  }
});

router.post('/lessons/:id/closure/micro-activation', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const rawSeeds = Array.isArray(req.body?.seeds) ? req.body.seeds : [];
    const seeds = rawSeeds
      .filter((s: unknown): s is Record<string, unknown> => Boolean(s && typeof s === 'object'))
      .map((s: Record<string, unknown>) => ({
        word: String(s.word || '').trim(),
        ...(typeof s.reading === 'string' ? { reading: s.reading.trim() } : {}),
        ...(typeof s.gloss === 'string' ? { gloss: s.gloss.trim() } : {}),
        ...(typeof s.sentence === 'string' ? { sentence: s.sentence.trim() } : {}),
      }))
      .filter((s: { word: string }) => s.word.length > 0);
    const cards = await generateMicroActivationCards(id, req.user?.id, seeds);
    return res.json({ cards });
  } catch (error) {
    return handleError(res, error, '生成微活用卡失败');
  }
});

router.get('/lessons/:id/closure/gist-quiz', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const quiz = await getLessonClosureGistQuiz(id, req.user?.id);
    return res.json({ quiz });
  } catch (error) {
    return handleError(res, error, '获取主旨微测失败');
  }
});

router.post('/lessons/:id/closure/gist-quiz/answer', async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const selectedIndex = Number(req.body?.selectedIndex);
    const result = await answerLessonClosureGistQuiz(id, req.user?.id, selectedIndex);
    return res.json(result);
  } catch (error) {
    return handleError(res, error, '提交主旨微测失败');
  }
});

export default router;
