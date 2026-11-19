import { Router, type Request, type Response } from 'express';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rate-limit';
import type { TargetLanguage } from '../types';
import { WRITING_DIMENSIONS, type ExerciseMode, type FeedbackDimension, type PromptContext } from '../types/writing';
import { createContrastivePrompt, createProgressivePrompt, createProposedPrompt, gradeExercise } from '../services/exercise-service';
import { deleteWritingRecord, deleteWritingRecords, getWritingRecord, listWritingRecords } from '../services/writing-record-service';
import { addWritingCollectionItem, deleteWritingCollectionItem, listWritingCollectionItems } from '../services/writing-collection-service';
import { getWritingStatistics } from '../services/writing-statistics-service';

const router = Router();
router.use(requireAuth);
const LANGUAGES = new Set<TargetLanguage>(['cantonese', 'japanese', 'german', 'italian', 'korean']);
const MODES = new Set<ExerciseMode>(['progressive', 'contrastive', 'proposed']);
const MAX_DRAFT_LENGTH = 1000;

function language(value: unknown): TargetLanguage {
  if (typeof value !== 'string' || !LANGUAGES.has(value as TargetLanguage)) throw Object.assign(new Error('不支持的目标语言'), { status: 400 });
  return value as TargetLanguage;
}
function text(value: unknown, label: string, maxLength = MAX_DRAFT_LENGTH): string {
  if (typeof value !== 'string' || !value.trim()) throw Object.assign(new Error(`请输入${label}`), { status: 400 });
  if (value.length > maxLength) throw Object.assign(new Error(`${label}不能超过 ${maxLength} 个字符`), { status: 400 });
  return value.trim();
}
function context(value: unknown): PromptContext | null {
  if (value === undefined || value === null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Object.assign(new Error('题目语境无效'), { status: 400 });
  const raw = value as Record<string, unknown>;
  const output: PromptContext = {};
  if (raw.lessonId !== undefined) output.lessonId = text(raw.lessonId, '课程标识', 100);
  return output;
}
function writeError(res: Response, error: unknown): Response {
  const status = (error as { status?: number }).status || 500;
  const message = status >= 500 ? '写作服务暂时不可用，请稍后重试' : (error as Error).message;
  return res.status(status).json({ error: message, message });
}

router.get('/progressive/prompt', rateLimiter('writing-feedback'), (req, res) => {
  try { res.json(createProgressivePrompt(language(req.query.language))); } catch (error) { writeError(res, error); }
});
router.get('/contrastive/prompt', rateLimiter('writing-feedback'), (req, res) => {
  try { res.json(createContrastivePrompt(language(req.query.language))); } catch (error) { writeError(res, error); }
});
router.get('/proposed/prompt', rateLimiter('writing-feedback'), (req, res) => {
  try { res.json(createProposedPrompt(language(req.query.language), req.user!.id, context({ lessonId: req.query.lessonId }) || {})); } catch (error) { writeError(res, error); }
});

async function submit(mode: ExerciseMode, req: Request, res: Response): Promise<void> {
  try {
    const draft = text(req.body?.draft, mode === 'contrastive' ? '中文意图' : '草稿');
    const result = await gradeExercise(req.user!.id, mode, language(req.body?.language), draft,
      req.body?.immersionOn === true, context(req.body?.context));
    res.status(201).json(result);
  } catch (error) { writeError(res, error); }
}
router.post('/progressive/submit', rateLimiter('writing-feedback'), (req, res) => void submit('progressive', req, res));
router.post('/contrastive/submit', rateLimiter('writing-feedback'), (req, res) => void submit('contrastive', req, res));
router.post('/proposed/submit', rateLimiter('writing-feedback'), (req, res) => void submit('proposed', req, res));

router.get('/records', (req, res) => { try { res.json(listWritingRecords(req.user!.id, language(req.query.language))); } catch (error) { writeError(res, error); } });
router.get('/records/:id', (req, res) => {
  const record = getWritingRecord(req.params.id, req.user!.id);
  if (!record) { res.status(404).json({ error: '练习记录未找到' }); return; }
  res.json(record);
});
router.delete('/records/:id', (req, res) => {
  if (!deleteWritingRecord(req.params.id, req.user!.id)) { res.status(404).json({ error: '练习记录未找到' }); return; }
  res.status(204).end();
});
router.delete('/records', (req, res) => {
  const ids = req.body?.ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 100 || ids.some((id) => typeof id !== 'string' || id.length > 100)) { res.status(400).json({ error: '请选择 1–100 条有效记录' }); return; }
  res.json({ deleted: deleteWritingRecords(ids, req.user!.id) });
});

router.post('/collection', (req, res) => {
  try {
    const dimension = req.body?.dimension;
    if (!WRITING_DIMENSIONS.includes(dimension as FeedbackDimension)) throw Object.assign(new Error('反馈维度无效'), { status: 400 });
    const item = addWritingCollectionItem(req.user!.id, text(req.body?.sourceRecordId, '来源记录标识', 100), language(req.body?.language), text(req.body?.expression, '表达', 300), dimension as FeedbackDimension);
    res.status(201).json(item);
  } catch (error) { writeError(res, error); }
});
router.get('/collection', (req, res) => { try { res.json(listWritingCollectionItems(req.user!.id, language(req.query.language))); } catch (error) { writeError(res, error); } });
router.delete('/collection/:id', (req, res) => {
  if (!deleteWritingCollectionItem(req.params.id, req.user!.id)) { res.status(404).json({ error: '收藏未找到' }); return; }
  res.status(204).end();
});
router.get('/stats', (req, res) => { try { res.json(getWritingStatistics(req.user!.id, language(req.query.language))); } catch (error) { writeError(res, error); } });

export default router;
