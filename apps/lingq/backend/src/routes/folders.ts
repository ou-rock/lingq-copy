/**
 * Folder API — reader library organization (manual folders).
 * Per-user isolation via COALESCE(user_id, ''). A lesson belongs to at most one folder.
 */
import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { getDatabase } from '../db/database';
import { requireAuth } from '../middleware/auth';

const router = Router();
router.use(requireAuth);

interface FolderRow {
  id: string;
  name: string;
  position: number;
  lesson_count: number;
}

// GET /api/folders — list the learner's folders (with lesson counts)
router.get('/', (req: Request, res: Response) => {
  const owner = req.user!.id;
  const rows = getDatabase().prepare(
    `SELECT f.id, f.name, f.position,
            (SELECT COUNT(*) FROM lessons l
               WHERE l.folder_id = f.id AND COALESCE(l.user_id, '') = COALESCE(f.user_id, '')) AS lesson_count
       FROM folders f
       WHERE COALESCE(f.user_id, '') = COALESCE(?, '')
       ORDER BY f.position, f.created_at`
  ).all(owner) as FolderRow[];
  return res.json({
    items: rows.map((r) => ({ id: r.id, name: r.name, position: r.position, lessonCount: r.lesson_count })),
  });
});

// POST /api/folders — create
router.post('/', (req: Request, res: Response) => {
  const owner = req.user!.id;
  const name = String(req.body?.name ?? '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: '文件夹名称不能为空' });
  const db = getDatabase();
  const nextPos =
    ((db.prepare("SELECT COALESCE(MAX(position), 0) AS p FROM folders WHERE COALESCE(user_id, '') = COALESCE(?, '')")
      .pluck().get(owner) as number) ?? 0) + 1;
  const id = randomUUID();
  db.prepare('INSERT INTO folders (id, user_id, name, position) VALUES (?, ?, ?, ?)').run(id, owner, name, nextPos);
  return res.status(201).json({ id, name, position: nextPos, lessonCount: 0 });
});

// PATCH /api/folders/:id — rename
router.patch('/:id', (req: Request, res: Response) => {
  const owner = req.user!.id;
  const name = String(req.body?.name ?? '').trim().slice(0, 60);
  if (!name) return res.status(400).json({ error: '文件夹名称不能为空' });
  const r = getDatabase()
    .prepare("UPDATE folders SET name = ? WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')")
    .run(name, req.params.id, owner);
  if (!r.changes) return res.status(404).json({ error: '文件夹未找到' });
  return res.json({ id: req.params.id, name });
});

// DELETE /api/folders/:id — delete and unfile its lessons (never delete lessons)
router.delete('/:id', (req: Request, res: Response) => {
  const owner = req.user!.id;
  const db = getDatabase();
  const run = db.transaction(() => {
    db.prepare("UPDATE lessons SET folder_id = NULL WHERE folder_id = ? AND COALESCE(user_id, '') = COALESCE(?, '')")
      .run(req.params.id, owner);
    return db.prepare("DELETE FROM folders WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')")
      .run(req.params.id, owner);
  });
  if (!run().changes) return res.status(404).json({ error: '文件夹未找到' });
  return res.json({ deleted: true });
});

// PUT /api/folders/lesson/:lessonId — move a lesson into a folder (folderId null/'' = unfile)
router.put('/lesson/:lessonId', (req: Request, res: Response) => {
  const owner = req.user!.id;
  const raw = req.body?.folderId;
  const folderId = raw === null || raw === '' || raw === undefined ? null : String(raw);
  if (folderId) {
    const ok = getDatabase()
      .prepare("SELECT 1 FROM folders WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')")
      .get(folderId, owner);
    if (!ok) return res.status(404).json({ error: '目标文件夹未找到' });
  }
  const r = getDatabase()
    .prepare("UPDATE lessons SET folder_id = ? WHERE id = ? AND COALESCE(user_id, '') = COALESCE(?, '')")
    .run(folderId, req.params.lessonId, owner);
  if (!r.changes) return res.status(404).json({ error: '课程未找到' });
  return res.json({ lessonId: req.params.lessonId, folderId });
});

export default router;
