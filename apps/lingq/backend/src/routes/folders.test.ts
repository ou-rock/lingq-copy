import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import request from 'supertest';
import { getDatabase, closeDatabase } from '../db/database';
import { attachUserContext, requireSession } from '../middleware/auth';
import { createUser, createSession } from '../services/auth-service';
import lessonsRouter from './lessons';
import foldersRouter from './folders';

describe('Reader folders + recently-read', () => {
  let directory: string;
  let owner: { id: string; cookie: string };
  let otherCookie: string;
  const app = express();
  app.use(express.json({ limit: '1mb' }));
  app.use(attachUserContext);
  app.use('/api/lessons', requireSession, lessonsRouter);
  app.use('/api/folders', requireSession, foldersRouter);

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'langrock-folders-'));
    getDatabase(path.join(directory, 'reader.db'));
    const u = createUser('folder_owner', 'passphrase123', 'admin');
    owner = { id: u.id, cookie: `lingq_session=${createSession(u.id)}` };
    const o = createUser('folder_other', 'passphrase123', 'member');
    otherCookie = `lingq_session=${createSession(o.id)}`;
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  function seedLesson(id: string, title: string) {
    getDatabase().prepare(
      `INSERT INTO lessons (id, user_id, title, language, content, imported_at)
         VALUES (?, ?, ?, 'german', ?, datetime('now'))`
    ).run(id, owner.id, title, `${title} — Wir gehen am Samstag in den Park.`);
  }

  const ids = (body: any) => (body.items as { id: string }[]).map((i) => i.id).sort();

  it('creates / lists / renames / deletes folders and files lessons (summary reflects folderId)', async () => {
    seedLesson('L1', 'Park');
    seedLesson('L2', 'Wald');

    const created = await request(app).post('/api/folders').set('Cookie', owner.cookie).send({ name: '自然' }).expect(201);
    const folderId = created.body.id as string;
    expect(created.body).toMatchObject({ name: '自然', lessonCount: 0 });

    await request(app).put(`/api/folders/lesson/L1`).set('Cookie', owner.cookie).send({ folderId }).expect(200);

    const inFolder = await request(app).get('/api/lessons/summary').set('Cookie', owner.cookie).query({ folderId }).expect(200);
    expect(inFolder.body.items.map((i: any) => i.id)).toEqual(['L1']);
    expect(inFolder.body.items[0].folderId).toBe(folderId);

    const unfiled = await request(app).get('/api/lessons/summary').set('Cookie', owner.cookie).query({ folderId: 'unfiled' }).expect(200);
    expect(unfiled.body.items.map((i: any) => i.id)).toEqual(['L2']);

    const list = await request(app).get('/api/folders').set('Cookie', owner.cookie).expect(200);
    expect(list.body.items[0]).toMatchObject({ id: folderId, name: '自然', lessonCount: 1 });

    await request(app).patch(`/api/folders/${folderId}`).set('Cookie', owner.cookie).send({ name: '户外' }).expect(200);
    await request(app).delete(`/api/folders/${folderId}`).set('Cookie', owner.cookie).expect(200);

    const afterDelete = await request(app).get('/api/lessons/summary').set('Cookie', owner.cookie).query({ folderId: 'unfiled' }).expect(200);
    expect(ids(afterDelete.body)).toEqual(['L1', 'L2']);
    expect((await request(app).get('/api/folders').set('Cookie', owner.cookie).expect(200)).body.items).toEqual([]);
  });

  it('isolates folders per user', async () => {
    seedLesson('L1', 'Park');
    await request(app).post('/api/folders').set('Cookie', owner.cookie).send({ name: 'mine' }).expect(201);
    expect((await request(app).get('/api/folders').set('Cookie', otherCookie).expect(200)).body.items).toEqual([]);
    // other user cannot file owner's lesson (user-scoped) → 404
    await request(app).put('/api/folders/lesson/L1').set('Cookie', otherCookie).send({ folderId: 'nope' }).expect(404);
  });

  it('records last_read_at on open and surfaces /lessons/recent', async () => {
    seedLesson('R1', 'Erste');
    seedLesson('R2', 'Zweite');
    await request(app).get('/api/lessons/R2').set('Cookie', owner.cookie).expect(200);
    const recent = await request(app).get('/api/lessons/recent').set('Cookie', owner.cookie).expect(200);
    expect(recent.body.items.map((i: any) => i.id)).toEqual(['R2']);
    expect(recent.body.items[0].lastReadAt).toBeTruthy();
    // summary also carries lastReadAt
    const summary = await request(app).get('/api/lessons/summary').set('Cookie', owner.cookie).expect(200);
    const r2 = summary.body.items.find((i: any) => i.id === 'R2');
    expect(r2.lastReadAt).toBeTruthy();
    expect(summary.body.items.find((i: any) => i.id === 'R1').lastReadAt).toBeUndefined();
  });
});
