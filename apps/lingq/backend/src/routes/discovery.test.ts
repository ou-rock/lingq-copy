/**
 * Web Discovery & Inbox Test Suite
 * Tests source management, SSRF protection, URL deduplication, 1-click lesson import, and multi-user isolation.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { getDatabase, closeDatabase } from '../db/database';
import discoveryRouter from './discovery';
import authRouter from './auth';
import { attachUserContext } from '../middleware/auth';
import { createUser, createSession } from '../services/auth-service';
import { computeUrlHash, createSource, runDiscoveryTask } from '../services/discovery-service';

function makeApp() {
  const app = express();
  app.use(express.json());
  app.use(attachUserContext);
  app.use('/api/auth', authRouter);
  app.use('/api/discovery', discoveryRouter);
  return app;
}

describe('Web Discovery & Inbox System', () => {
  let dbPath: string;
  let userA: { id: string; cookie: string };
  let userB: { id: string; cookie: string };

  beforeEach(() => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-disc-test-'));
    dbPath = path.join(dir, 'test.db');
    getDatabase(dbPath);

    const uA = createUser('disc_user_a', 'password123', 'admin');
    const tokenA = createSession(uA.id);
    userA = { id: uA.id, cookie: `lingq_session=${tokenA}` };

    const uB = createUser('disc_user_b', 'password123', 'member');
    const tokenB = createSession(uB.id);
    userB = { id: uB.id, cookie: `lingq_session=${tokenB}` };
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) fs.rmdirSync(dir);
    }
  });

  it('normalizes URL and computes consistent SHA-256 hash', () => {
    const hash1 = computeUrlHash('https://example.com/article/1/');
    const hash2 = computeUrlHash('HTTPS://EXAMPLE.COM/article/1/#section2');
    expect(hash1).toBe(hash2);
  });

  it('allows creating discovery sources for authenticated user', async () => {
    const app = makeApp();
    const res = await request(app)
      .post('/api/discovery/sources')
      .set('Cookie', userA.cookie)
      .send({
        name: 'German News',
        type: 'site',
        config: { url: 'https://example.com/news' },
        language: 'german',
      });

    expect(res.status).toBe(201);
    expect(res.body.name).toBe('German News');
    expect(res.body.userId).toBe(userA.id);
  });

  it('requires an article URL to create a keyword source', async () => {
    const app = makeApp();
    const source = { name: 'Lesen', type: 'keyword', config: { query: 'Lesen' }, language: 'german' };
    const rejected = await request(app).post('/api/discovery/sources').set('Cookie', userA.cookie).send(source);
    expect(rejected.status).toBe(400);
    expect(rejected.body.error).toContain('网址');
    const config = { query: 'Lesen', url: 'https://example.com/lesen' };
    const saved = await request(app).post('/api/discovery/sources').set('Cookie', userA.cookie).send({ ...source, config });
    expect(saved.status).toBe(201);
    expect(saved.body.config).toEqual(config);
  });

  it('repairs a saved keyword source in place while keeping its original query', async () => {
    const app = makeApp();
    const url = 'https://example.com/lesen';
    getDatabase().prepare('INSERT INTO discovery_sources (id, user_id, type, name, config, language) VALUES (?, ?, ?, ?, ?, ?)')
      .run('legacy-keyword', userA.id, 'keyword', 'Lesen', JSON.stringify({ query: 'Lesen' }), 'german');
    const repaired = await request(app).patch('/api/discovery/sources/legacy-keyword/url').set('Cookie', userA.cookie).send({ url });
    expect(repaired.status).toBe(200);
    const sources = await request(app).get('/api/discovery/sources').set('Cookie', userA.cookie);
    expect(sources.body).toMatchObject([{ id: 'legacy-keyword', config: { query: 'Lesen', url } }]);
  });

  it('rejects intranet URLs due to SSRF protection', async () => {
    const app = makeApp();
    const res = await request(app)
      .post('/api/discovery/sources')
      .set('Cookie', userA.cookie)
      .send({
        name: 'Intranet Feed',
        type: 'rss',
        config: { url: 'http://192.168.1.1/feed.xml' },
        language: 'german',
      });

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('局域网地址');
  });

  it('isolates discovery sources and inbox items between users', async () => {
    const app = makeApp();
    await request(app)
      .post('/api/discovery/sources')
      .set('Cookie', userA.cookie)
      .send({
        name: 'Source User A',
        type: 'site',
        config: { url: 'https://example.com/a' },
        language: 'german',
      });

    const resB = await request(app)
      .get('/api/discovery/sources')
      .set('Cookie', userB.cookie);

    expect(resB.status).toBe(200);
    expect(resB.body.length).toBe(0);
  });

  it('supports 1-click import from inbox into formal lesson', async () => {
    const app = makeApp();
    const db = getDatabase();

    // Create a mock inbox item directly in DB for testing 1-click import
    const inboxId = 'inbox-123';
    const urlHash = computeUrlHash('https://example.com/story');
    const now = new Date().toISOString();

    const src = createSource('Story Feed', 'site', { url: 'https://example.com/feed' }, 'german', userA.id);

    db.prepare(`
      INSERT INTO discovery_inbox (id, user_id, source_id, url, url_hash, title, summary, difficulty_level, language, content, status, created_at)
      VALUES (?, ?, ?, 'https://example.com/story', ?, 'Imported Story', 'Summary text', 'A1-A2', 'german', 'Ein einfacher Text zum Lernen.', 'unread', ?)
    `).run(inboxId, userA.id, src.id, urlHash, now);

    // Perform 1-click import
    const res = await request(app)
      .post(`/api/discovery/inbox/${inboxId}/import`)
      .set('Cookie', userA.cookie);

    expect(res.status).toBe(201);
    expect(res.body.title).toBe('Imported Story');
    expect(res.body.language).toBe('german');
    expect(res.body.id).toBeDefined();

    // Verify inbox item status updated to 'imported' with lesson_id
    const updatedInbox = db
      .prepare('SELECT status, lesson_id FROM discovery_inbox WHERE id = ?')
      .get(inboxId) as any;

    expect(updatedInbox.status).toBe('imported');
    expect(updatedInbox.lesson_id).toBe(res.body.id);

    // Verify lesson tokens were created
    const tokens = db
      .prepare('SELECT COUNT(*) as count FROM lesson_tokens WHERE lesson_id = ?')
      .get(res.body.id) as any;
    expect(tokens.count).toBeGreaterThan(0);
  });

  it('prevents User B from 1-click importing User A inbox item', async () => {
    const app = makeApp();
    const db = getDatabase();

    const inboxId = 'inbox-user-a';
    const urlHash = computeUrlHash('https://example.com/private-story');
    const now = new Date().toISOString();
    const src = createSource('Private Feed', 'site', { url: 'https://example.com/feed' }, 'german', userA.id);

    db.prepare(`
      INSERT INTO discovery_inbox (id, user_id, source_id, url, url_hash, title, summary, difficulty_level, language, content, status, created_at)
      VALUES (?, ?, ?, 'https://example.com/private-story', ?, 'Private Story', 'Summary', 'B1-B2', 'german', 'Geheimer Inhalt', 'unread', ?)
    `).run(inboxId, userA.id, src.id, urlHash, now);

    const res = await request(app)
      .post(`/api/discovery/inbox/${inboxId}/import`)
      .set('Cookie', userB.cookie);

    expect(res.status).toBe(400);
    expect(res.body.error).toContain('未找到');
  });
});
