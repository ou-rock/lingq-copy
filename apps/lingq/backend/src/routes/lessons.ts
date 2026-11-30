/**
 * Lesson API Routes
 * Handles lesson import (file upload and text paste), listing, retrieval, and deletion.
 */

/**
 * Lesson API Routes
 * Handles lesson import (file upload and text paste), listing, retrieval, and deletion.
 */

import { Router, Request, Response, NextFunction } from 'express';
import multer from 'multer';
import { createHash } from 'node:crypto';
import { getDatabase } from '../db/database';
import { importRequest, isImportConflict, replayImport } from '../services/import-receipt';
import { listLessons, getLessonWithTokens, deleteLesson, touchLessonRead } from '../services/lesson-service';
import {
  CLOSURE_STAGE_FILTERS,
  ClosureStageFilter,
  countLessonsByLanguage,
  getRecentLessons,
  LessonCursorError,
  listLessonSummaries,
} from '../services/lesson-summary';
import { FileFormat, Lesson, MATERIAL_LEVELS, MATERIAL_SOURCES, MaterialLevel, MaterialSource, TargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rate-limit';

const router = Router();
router.use(requireAuth);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_FIELD_BYTES = 2 * 1024 * 1024;
type LessonInputFormat = FileFormat | 'html';
const SUPPORTED_FORMATS = new Set<LessonInputFormat>(['srt', 'ass', 'txt', 'epub', 'html']);
const SUPPORTED_LANGUAGES = new Set<TargetLanguage>([
  'cantonese',
  'japanese',
  'german',
  'italian',
  'korean',
]);
const ALLOWED_MIME_TYPES: Record<LessonInputFormat, Set<string>> = {
  srt: new Set(['application/octet-stream', 'application/x-subrip', 'text/plain', 'text/srt']),
  ass: new Set(['application/octet-stream', 'text/plain', 'text/x-ass', 'text/x-ssa']),
  txt: new Set(['application/octet-stream', 'text/plain']),
  html: new Set(['text/html', 'application/xhtml+xml', 'application/octet-stream']),
  epub: new Set([
    'application/epub+zip',
    'application/octet-stream',
    'application/x-zip-compressed',
    'application/zip',
  ]),
};

// Uploads stay in memory only for the duration of parsing. Explicit limits
// prevent a LAN client from exhausting process memory.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: MAX_UPLOAD_BYTES,
    files: 1,
    fields: 4,
    fieldSize: MAX_TEXT_FIELD_BYTES,
    // Busboy emits partsLimit when the final allowed part finishes.
    parts: 6,
  },
});

function receiveSingleFile(req: Request, res: Response, next: NextFunction): void {
  upload.single('file')(req, res, (error: unknown) => {
    if (!error) {
      next();
      return;
    }

    if (error instanceof multer.MulterError) {
      if (error.code === 'LIMIT_FILE_SIZE') {
        res.status(413).json({ error: '文件过大，单个文件不能超过 10 MB' });
        return;
      }
      if (error.code === 'LIMIT_FIELD_VALUE') {
        res.status(413).json({ error: '粘贴文本过大，不能超过 2 MB' });
        return;
      }
      res.status(400).json({ error: '上传内容不符合要求，请只提交一个受支持的文件' });
      return;
    }

    res.status(400).json({ error: '无法读取上传内容' });
  });
}

function readStringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function validateLanguage(value: unknown): TargetLanguage {
  if (typeof value !== 'string' || !SUPPORTED_LANGUAGES.has(value as TargetLanguage)) {
    throw new Error('不支持的目标语言');
  }
  return value as TargetLanguage;
}

function validateFormat(value: unknown): LessonInputFormat {
  if (typeof value !== 'string' || !SUPPORTED_FORMATS.has(value as LessonInputFormat)) {
    throw new Error('不支持的文件格式。支持的格式：srt, ass, txt, epub, html');
  }
  return value as LessonInputFormat;
}

function optionalChoice<T extends string>(value: unknown, choices: readonly T[], message: string): T | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value === 'string' && (choices as readonly string[]).includes(value)) return value as T;
  throw new Error(message);
}

function validateLevel(value: unknown): MaterialLevel | undefined {
  return optionalChoice(value, MATERIAL_LEVELS, '素材级别无效');
}

function validateSource(value: unknown): MaterialSource | undefined {
  return optionalChoice(value, MATERIAL_SOURCES, '素材来源无效');
}

function readSearch(value: unknown): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value !== 'string' || value.length > 200) throw new Error('搜索词无效或超过 200 个字符');
  return value.trim();
}

function sendCreated(res: Response, lessons: Lesson[]): Response {
  return res.status(201).json({ ...lessons[0], partCount: lessons.length });
}

const pendingImports = new Map<string, { signature: string; finished: Promise<void> }>();

async function identifyImport(req: Request, res: Response, next: NextFunction): Promise<void> {
  const key = req.get('Idempotency-Key');
  if (key === undefined || !req.user) return next();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(key)) {
    res.status(400).json({ error: '导入请求标识无效' });
    return;
  }
  const fields = ['format', 'language', 'title', 'level', 'url', 'prompt', 'text'];
  const hash = createHash('sha256').update(JSON.stringify([req.path, fields.map(field => req.body?.[field]),
    req.file?.originalname, req.file?.mimetype]));
  if (req.file) hash.update(req.file.buffer);
  const receipt = { key, owner: req.user.id, signature: hash.digest('hex') };
  const pendingKey = JSON.stringify([receipt.owner, key]);
  // Coalesce identical in-flight submissions before expensive URL extraction or
  // AI generation. The durable receipt also protects retries across processes.
  let active;
  while ((active = pendingImports.get(pendingKey))) {
    if (active.signature !== receipt.signature) {
      res.status(409).json({ error: '导入请求标识已用于其他内容' });
      return;
    }
    await active.finished;
    if (res.destroyed) return;
  }
  try {
    const previous = replayImport(getDatabase(), receipt);
    if (previous) { sendCreated(res, previous); return; }
  } catch (error) {
    if (!isImportConflict(error)) return next(error);
    res.status(409).json({ error: (error as Error).message });
    return;
  }
  let resolve!: () => void;
  const finished = new Promise<void>(done => { resolve = done; });
  pendingImports.set(pendingKey, { signature: receipt.signature, finished });
  const release = () => {
    res.off('finish', release);
    res.off('close', release);
    pendingImports.delete(pendingKey);
    resolve();
  };
  res.once('finish', release);
  res.once('close', release);
  importRequest.run(receipt, next);
}

function validateTitle(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new Error('标题格式无效');
  const title = value.trim();
  if (title.length > 100) throw new Error('标题不能超过 100 个字符');
  return title || undefined;
}

function validateUploadedFile(file: Express.Multer.File, format: LessonInputFormat): void {
  const separator = file.originalname.lastIndexOf('.');
  const extension = separator >= 0
    ? file.originalname.slice(separator + 1).toLowerCase()
    : '';

  if (extension !== format && !(format === 'html' && extension === 'htm')) {
    throw new Error(`文件扩展名必须与所选格式一致（.${format}）`);
  }

  const mimeType = (file.mimetype || '').split(';', 1)[0].trim().toLowerCase();
  if (mimeType && !ALLOWED_MIME_TYPES[format].has(mimeType)) {
    throw new Error(`文件内容类型与 .${format} 格式不匹配`);
  }

  if (file.buffer.length === 0) {
    throw new Error('文件内容为空，无法创建课程');
  }

  if (format === 'epub') {
    // EPUB is a ZIP container and must begin with a local-file header.
    if (
      file.buffer.length < 4 ||
      file.buffer[0] !== 0x50 ||
      file.buffer[1] !== 0x4b ||
      file.buffer[2] !== 0x03 ||
      file.buffer[3] !== 0x04
    ) {
      throw new Error('EPUB 文件结构无效');
    }
    return;
  }

  // Text-based imports must not contain NUL bytes, a strong indication that a
  // binary file was renamed to a supported extension.
  const sample = file.buffer.subarray(0, Math.min(file.buffer.length, 8192));
  if (sample.includes(0)) {
    throw new Error('文本文件包含二进制内容，无法导入');
  }
}

/**
 * POST /api/lessons/import-url — Import a lesson from a web URL
 * Body: { url: string, language: TargetLanguage, title?: string }
 */
router.post('/import-url', identifyImport, async (req: Request, res: Response) => {
  try {
    const url = readStringField(req.body?.url);
    if (!url) return res.status(400).json({ error: '请输入网页地址' });
    const language = validateLanguage(req.body?.language);
    const title = validateTitle(req.body?.title);
    const level = validateLevel(req.body?.level);

    const { importFromUrlParts } = await import('../services/web-importer-service');
    return sendCreated(res, await importFromUrlParts(url, language, title, req.user?.id, level));
  } catch (error: any) {
    return res.status(isImportConflict(error) ? 409 : 400).json({ error: error.message || '导入失败' });
  }
});

/** Generate an original reading and save it to the same private catalog. */
router.post('/generate', identifyImport, rateLimiter('lesson-generate'), async (req: Request, res: Response) => {
  const { generateMaterial, MAX_MATERIAL_PROMPT_LENGTH } = await import('../services/material-generation-service');
  let language: TargetLanguage;
  let title: string | undefined;
  let level: MaterialLevel | undefined;
  const prompt = readStringField(req.body?.prompt)?.trim();
  try {
    language = validateLanguage(req.body?.language);
    title = validateTitle(req.body?.title);
    level = validateLevel(req.body?.level);
    if (!prompt || prompt.length > MAX_MATERIAL_PROMPT_LENGTH) {
      throw new Error(`请输入素材主题，长度不能超过 ${MAX_MATERIAL_PROMPT_LENGTH} 个字符`);
    }
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }

  try {
    return sendCreated(res, await generateMaterial(prompt, language, title, req.user?.id, level));
  } catch (error) {
    if (isImportConflict(error)) return res.status(409).json({ error: (error as Error).message });
    return res.status(502).json({ error: 'AI 素材生成失败，请检查 AI 服务的配置或稍后重试' });
  }
});

/**
 * POST /api/lessons — Import a lesson
 * Supports file upload (multipart) or text body (JSON).
 * Body fields: format (srt/ass/txt/epub/html), language, title, level, text (for paste mode)
 * File upload field: file
 */
router.post('/', receiveSingleFile, identifyImport, async (req: Request, res: Response) => {
  try {
    const format = validateFormat(req.body?.format);
    const language = validateLanguage(req.body?.language);
    const title = validateTitle(req.body?.title);
    const level = validateLevel(req.body?.level);
    const text = readStringField(req.body?.text);
    const userId = req.user?.id;
    if (req.file) validateUploadedFile(req.file, format);

    if (format === 'html') {
      const html = req.file?.buffer.toString('utf8') ?? text;
      if (!html?.trim()) return res.status(400).json({ error: '请提供 HTML 文件或源码' });
      const { importHtmlParts } = await import('../services/web-importer-service');
      try {
        return sendCreated(res, await importHtmlParts(html, language, title, userId, level));
      } catch (error) {
        return res.status(isImportConflict(error) ? 409 : 400).json({ error: (error as Error).message || '无法读取 HTML 内容' });
      }
    }

    if (req.file) {
      const { importFileParts } = await import('../services/import-service');
      return sendCreated(res, await importFileParts(req.file.buffer, format, language, title, userId, level));
    }

    if (text) {
      if (format !== 'txt') {
        return res.status(400).json({ error: '粘贴内容仅支持 txt 或 html 格式' });
      }
      const { saveMaterialText } = await import('../services/import-service');
      return sendCreated(res, await saveMaterialText(text, language, title, userId, { source: 'manual', level }));
    }

    return res.status(400).json({ error: '请提供文件或文本内容' });
  } catch (error: any) {
    if (isImportConflict(error)) return res.status(409).json({ error: error.message });
    if (
      error.message?.includes('不支持') ||
      error.message?.includes('无效') ||
      error.message?.includes('不匹配') ||
      error.message?.includes('扩展名') ||
      error.message?.includes('不能超过') ||
      error.message?.includes('二进制') ||
      error.message?.includes('文件内容为空')
    ) {
      return res.status(400).json({ error: error.message });
    }
    return res.status(500).json({ error: '导入失败: ' + (error.message || '未知错误') });
  }
});

router.get('/', (req: Request, res: Response) => {
  let language: TargetLanguage | undefined;
  let filters: { source?: MaterialSource; level?: MaterialLevel; q?: string };
  try {
    language = req.query.language ? validateLanguage(req.query.language) : undefined;
    filters = {
      source: validateSource(req.query.source),
      level: validateLevel(req.query.level),
      q: readSearch(req.query.q),
    };
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  try {
    const sort = req.query.sort === 'progress' ? 'progress' : 'date';
    return res.json(listLessons(language, sort, req.user?.id, filters));
  } catch (error: any) {
    return res.status(500).json({ error: '获取课程列表失败: ' + (error.message || '未知错误') });
  }
});

router.get('/counts', (req: Request, res: Response) => {
  res.json(countLessonsByLanguage(req.user!.id));
});

router.get('/summary', (req: Request, res: Response) => {
  let filters;
  let closureStage: ClosureStageFilter | undefined;
  try {
    filters = { language: req.query.language ? validateLanguage(req.query.language) : undefined,
      source: validateSource(req.query.source), level: validateLevel(req.query.level), q: readSearch(req.query.q) };
    closureStage = optionalChoice(req.query.closureStage, CLOSURE_STAGE_FILTERS, '结案阶段筛选无效');
    if (req.query.cursor !== undefined && typeof req.query.cursor !== 'string') throw new Error('翻页参数无效');
    if (req.query.limit !== undefined && (typeof req.query.limit !== 'string' || !/^\d+$/.test(req.query.limit)))
      throw new Error('每页数量无效');
  } catch (error) {
    return res.status(400).json({ error: (error as Error).message });
  }
  try {
    const folderId = typeof req.query.folderId === 'string' && req.query.folderId ? req.query.folderId : undefined;
    return res.json(listLessonSummaries(req.user!.id, { ...filters, closureStage, sort: req.query.sort === 'progress' ? 'progress' : 'date',
      folderId, cursor: req.query.cursor as string | undefined, limit: req.query.limit === undefined ? undefined : Number(req.query.limit) }));
  } catch (error) {
    if (error instanceof LessonCursorError) return res.status(error.status).json({ error: error.message });
    throw error;
  }
});

router.get('/recent', (req: Request, res: Response) => {
  const raw = req.query.limit === undefined ? 8 : Number(req.query.limit);
  return res.json({ items: getRecentLessons(req.user!.id, Number.isFinite(raw) ? raw : 8) });
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const lesson = getLessonWithTokens(id, req.user?.id);
    if (!lesson) {
      return res.status(404).json({ error: '课程未找到' });
    }
    touchLessonRead(id, req.user?.id);
    return res.json(lesson);
  } catch (error: any) {
    return res.status(500).json({ error: '获取课程失败: ' + (error.message || '未知错误') });
  }
});

router.post('/:id/simplify', rateLimiter('lesson-simplify'), async (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const { simplifyLesson } = await import('../services/rewrite-service');
    const result = await simplifyLesson(id, req.user?.id);
    return res.status(result.reused ? 200 : 201).json({
      ...result.lesson,
      knownWordCount: result.knownWordCount,
      truncated: result.truncated,
      reused: result.reused,
      outputRatio: result.outputRatio,
      usage: result.usage,
    });
  } catch (error: any) {
    const status = error?.status || 500;
    const message = error?.message || '未知错误';
    return res.status(status).json({
      error: status === 500 ? 'AI 改写失败: ' + message : message,
      message: status === 500 ? 'AI 改写失败: ' + message : message,
    });
  }
});

router.delete('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const deleted = deleteLesson(id, req.user?.id);
    if (!deleted) {
      return res.status(404).json({ error: '课程未找到' });
    }
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(500).json({ error: '删除课程失败: ' + (error.message || '未知错误') });
  }
});

export default router;
