/**
 * Web Content Discovery API Routes
 * Handles user discovery sources, discovery task runs, inbox filtering, and 1-click lesson import.
 */

import { Router, Request, Response } from 'express';
import {
  createSource,
  listSources,
  updateSourceUrl,
  deleteSource,
  runDiscoveryTask,
  listInbox,
  markInboxStatus,
  importFromInbox,
  clearOldInboxItems,
  SourceType,

  InboxStatus,
} from '../services/discovery-service';
import { TargetLanguage, isTargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';

const router = Router();

// All discovery endpoints require authentication
router.use(requireAuth);

/**
 * GET /api/discovery/sources — List discovery sources for current user
 */
router.get('/sources', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const language = req.query.language as TargetLanguage | undefined;
    const sources = listSources(userId, language);
    return res.json(sources);
  } catch (error: any) {
    return res.status(500).json({ error: '获取发现源失败: ' + (error.message || '未知错误') });
  }
});

/**
 * POST /api/discovery/sources — Create a new discovery source
 * Body: { name, type: 'keyword'|'rss'|'site', config, language }
 */
router.post('/sources', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const { name, type, config, language } = req.body;

    if (!name || !type || !config || !language) {
      return res.status(400).json({ error: '缺少必要参数: name, type, config, language' });
    }

    const source = createSource(name, type as SourceType, config, language as TargetLanguage, userId);
    return res.status(201).json(source);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '创建发现源失败' });
  }
});

router.patch('/sources/:id/url', (req: Request, res: Response) => {
  try {
    if (!updateSourceUrl(req.params.id as string, req.user!.id, req.body?.url)) {
      return res.status(404).json({ error: '发现源未找到' });
    }
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '保存网址失败' });
  }
});

/**
 * DELETE /api/discovery/sources/:id — Delete a discovery source
 */
router.delete('/sources/:id', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;
    deleteSource(id, userId);
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(404).json({ error: error.message || '删除失败' });
  }
});

/**
 * POST /api/discovery/sources/:id/run — Trigger content discovery task
 */
router.post('/sources/:id/run', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;
    const task = await runDiscoveryTask(id, userId);
    return res.json(task);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '触发发现任务失败' });
  }
});

/**
 * GET /api/discovery/inbox — List inbox items
 * Query params: language, status (unread|imported|archived)
 */
router.get('/inbox', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const language = req.query.language as TargetLanguage | undefined;
    const status = req.query.status as InboxStatus | undefined;

    const items = listInbox(userId, language, status);
    return res.json(items);
  } catch (error: any) {
    return res.status(500).json({ error: '获取收件箱失败: ' + (error.message || '未知错误') });
  }
});

/**
 * POST /api/discovery/inbox/clear-unread — Archive unread items for the selected language to prevent piling up
 */
router.post('/inbox/clear-unread', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const language = req.query.language;
    if (typeof language !== 'string' || !isTargetLanguage(language)) {
      return res.status(400).json({ error: '请选择要归档的语言' });
    }
    const count = clearOldInboxItems(userId, language as TargetLanguage);
    return res.json({ success: true, count });
  } catch (error: any) {
    return res.status(500).json({ error: '清空未读推荐失败: ' + (error.message || '未知错误') });
  }
});


/**
 * PUT /api/discovery/inbox/:id/status — Mark inbox item status
 * Body: { status: 'unread' | 'archived' }
 */
router.put('/inbox/:id/status', (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;
    const { status } = req.body;

    if (!status || !['unread', 'imported', 'archived'].includes(status)) {
      return res.status(400).json({ error: '无效的状态参数' });
    }

    markInboxStatus(id, userId, status as InboxStatus);
    return res.json({ success: true });
  } catch (error: any) {
    return res.status(404).json({ error: error.message || '更新失败' });
  }
});

/**
 * POST /api/discovery/inbox/:id/import — 1-Click import from inbox to formal lesson
 */
router.post('/inbox/:id/import', async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const id = req.params.id as string;
    const lesson = await importFromInbox(id, userId);
    return res.status(201).json(lesson);
  } catch (error: any) {
    return res.status(400).json({ error: error.message || '导入失败' });
  }
});

export default router;
