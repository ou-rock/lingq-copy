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
import { listLessons, getLessonWithTokens, deleteLesson } from '../services/lesson-service';
import { FileFormat, TargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rate-limit';

const router = Router();
router.use(requireAuth);

const MAX_UPLOAD_BYTES = 10 * 1024 * 1024;
const MAX_TEXT_FIELD_BYTES = 2 * 1024 * 1024;
const SUPPORTED_FORMATS = new Set<FileFormat>(['srt', 'ass', 'txt', 'epub']);
const SUPPORTED_LANGUAGES = new Set<TargetLanguage>([
  'cantonese',
  'japanese',
  'german',
  'italian',
  'korean',
]);
const ALLOWED_MIME_TYPES: Record<FileFormat, Set<string>> = {
  srt: new Set(['application/octet-stream', 'application/x-subrip', 'text/plain', 'text/srt']),
  ass: new Set(['application/octet-stream', 'text/plain', 'text/x-ass', 'text/x-ssa']),
  txt: new Set(['application/octet-stream', 'text/plain']),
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
    parts: 5,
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

function validateFormat(value: unknown): FileFormat {
  if (typeof value !== 'string' || !SUPPORTED_FORMATS.has(value as FileFormat)) {
    throw new Error('不支持的文件格式。支持的格式：srt, ass, txt, epub');
  }
  return value as FileFormat;
}

function validateTitle(value: unknown): string | undefined {
  if (value === undefined || value === '') return undefined;
  if (typeof value !== 'string') throw new Error('标题格式无效');
  const title = value.trim();
  if (title.length > 100) throw new Error('标题不能超过 100 个字符');
  return title || undefined;
}

function validateUploadedFile(file: Express.Multer.File, format: FileFormat): void {
  const separator = file.originalname.lastIndexOf('.');
  const extension = separator >= 0
    ? file.originalname.slice(separator + 1).toLowerCase()
    : '';

  if (extension !== format) {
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
router.post('/import-url', async (req: Request, res: Response) => {
  try {
    const url = readStringField(req.body?.url);
    if (!url) return res.status(400).json({ error: '请输入网页地址' });
    const language = validateLanguage(req.body?.language);
    const title = validateTitle(req.body?.title);

    const { importFromUrl } = await import('../services/web-importer-service');
    const lesson = await importFromUrl(url, language, title, req.user?.id);
    return res.status(201).json(lesson);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '导入失败' });
  }
});

/**
 * POST /api/lessons/import-youtube — Import a lesson from a YouTube video URL
 * Body: { url: string, language: TargetLanguage, title?: string }
 *
 * Fetches the original-language and (best-effort) Chinese caption tracks via
 * TranscriptAPI, aligns them by cue order, and persists as a normal lesson
 * with translationPairs = [{ de: original, en: chinese }, ...].
 */
router.post('/import-youtube', async (req: Request, res: Response) => {
  try {
    const url = readStringField(req.body?.url);
    if (!url) return res.status(400).json({ error: '请输入 YouTube 视频链接' });
    const language = validateLanguage(req.body?.language);
    const title = validateTitle(req.body?.title);

    const { importYouTubeLesson } = await import('../services/youtube-importer-service');
    const lesson = await importYouTubeLesson(url, language, title, req.user?.id);
    return res.status(201).json(lesson);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || 'YouTube 导入失败' });
  }
});

/**
 * POST /api/lessons — Import a lesson
 * Supports file upload (multipart) or text body (JSON).
 * Body fields: format (srt/ass/txt/epub), language, title (optional), text (for paste mode)
 * File upload field: file
 */
router.post('/', receiveSingleFile, async (req: Request, res: Response) => {
  try {
    const format = validateFormat(req.body?.format);
    const language = validateLanguage(req.body?.language);
    const title = validateTitle(req.body?.title);
    const text = readStringField(req.body?.text);
    const userId = req.user?.id;

    // File upload mode
    if (req.file) {
      validateUploadedFile(req.file, format);
      const { importFileParts } = await import('../services/import-service');
      const lessons = await importFileParts(
        req.file.buffer,
        format,
        language,
        title,
        userId
      );
      // Long imports are split into parts. The first lesson is returned as
      // before for compatibility, with the split reported alongside it.
      return res.status(201).json({ ...lessons[0], partCount: lessons.length });
    }

    // Text paste mode
    if (text) {
      if (format !== 'txt') {
        return res.status(400).json({ error: '粘贴文本仅支持 txt 格式' });
      }
      const [{ importTextParts }, { initializeTokenizer }] = await Promise.all([
        import('../services/import-service'),
        import('../tokenizers/tokenizer-service'),
      ]);
      await initializeTokenizer(language);
      const lessons = importTextParts(text, language, title, userId);
      return res.status(201).json({ ...lessons[0], partCount: lessons.length });
    }

    return res.status(400).json({ error: '请提供文件或文本内容' });
  } catch (error: any) {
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
  try {
    const language = req.query.language as TargetLanguage | undefined;
    const sort = req.query.sort as 'date' | 'progress' | undefined;

    const lessons = listLessons(language, sort, req.user?.id);
    return res.json(lessons);
  } catch (error: any) {
    return res.status(500).json({ error: '获取课程列表失败: ' + (error.message || '未知错误') });
  }
});

router.get('/:id', (req: Request, res: Response) => {
  try {
    const id = req.params.id as string;
    const lesson = getLessonWithTokens(id, req.user?.id);
    if (!lesson) {
      return res.status(404).json({ error: '课程未找到' });
    }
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
