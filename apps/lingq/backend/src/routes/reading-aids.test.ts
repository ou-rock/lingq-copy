/**
 * Unit tests for the reading-aids API route.
 * Tests: valid request, 404, empty aids, unknown aid types, mix of valid/invalid.
 * Validates: Requirements 10.1, 10.5, 10.6, 10.7
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import { getDatabase, closeDatabase } from '../db/database';
import app from '../server';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';

function getTempDbPath(): string {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-reading-aids-route-test-'));
  return path.join(tmpDir, 'test.db');
}

describe('GET /api/lessons/:id/reading-aids', () => {
  let dbPath: string;
  let authCookie: string;
  const LESSON_ID = 'test-lesson-001';

  beforeEach(() => {
    dbPath = getTempDbPath();
    const db = getDatabase(dbPath);
    const user = createUser('reading-user', 'password123');
    authCookie = `${SESSION_COOKIE_NAME}=${createSession(user.id)}`;

    // Seed a lesson
    db.prepare(
      'INSERT INTO lessons (id, user_id, title, language, content, imported_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(LESSON_ID, user.id, 'Test German Lesson', 'german', 'Hallo Welt gut', '2024-01-01 10:00:00');

    // Seed tokens for the lesson
    db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)'
    ).run(LESSON_ID, 'Hallo', 0, 0);
    db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)'
    ).run(LESSON_ID, 'Welt', 1, 0);
    db.prepare(
      'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index) VALUES (?, ?, ?, ?)'
    ).run(LESSON_ID, 'gut', 2, 0);

    // Seed word levels
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(user.id, 'Hallo', 'german', 1, '2024-01-01 10:00:00', '2024-01-01 10:00:00');
    db.prepare(
      'INSERT INTO words (user_id, text, language, level, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)'
    ).run(user.id, 'Welt', 'german', 2, '2024-01-01 10:00:00', '2024-01-01 10:00:00');
    // 'gut' has no word entry — should be treated as Level 1
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      const dir = path.dirname(dbPath);
      if (fs.existsSync(dir)) {
        fs.rmdirSync(dir);
      }
    }
  });

  it('should return 200 with ReadingAidMetadata array for valid request with known aids', async () => {
    const res = await request(app)
      .get(`/api/lessons/${LESSON_ID}/reading-aids?aids=levelColor,bionic`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);

    // Check structure of each metadata object
    for (const item of res.body) {
      expect(item).toHaveProperty('position');
      expect(item).toHaveProperty('text');
      expect(item).toHaveProperty('level');
      expect(item).toHaveProperty('aids');
      expect(typeof item.position).toBe('number');
      expect(typeof item.text).toBe('string');
      expect([1, 2, 3, 4]).toContain(item.level);
    }

    // First token: 'Hallo' at position 0, level 1
    expect(res.body[0].text).toBe('Hallo');
    expect(res.body[0].position).toBe(0);
    expect(res.body[0].level).toBe(1);
    expect(res.body[0].aids.levelColor).toBeDefined();

    // Second token: 'Welt' at position 1, level 2
    expect(res.body[1].text).toBe('Welt');
    expect(res.body[1].position).toBe(1);
    expect(res.body[1].level).toBe(2);
  });

  it('should return 404 with error message for non-existent lesson', async () => {
    const res = await request(app)
      .get('/api/lessons/non-existent-id/reading-aids?aids=levelColor')
      .set('Cookie', authCookie)
      .expect(404);

    expect(res.body).toEqual({ error: '课程未找到' });
  });

  it('should return 200 with slim response (position, text, level only) when aids is empty', async () => {
    const res = await request(app)
      .get(`/api/lessons/${LESSON_ID}/reading-aids?aids=`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);

    // Slim response: only position, text, level — no aids field
    for (const item of res.body) {
      expect(item).toHaveProperty('position');
      expect(item).toHaveProperty('text');
      expect(item).toHaveProperty('level');
      expect(item).not.toHaveProperty('aids');
    }

    // Token without a word entry defaults to level 1
    const gutToken = res.body.find((t: any) => t.text === 'gut');
    expect(gutToken).toBeDefined();
    expect(gutToken.level).toBe(1);
  });

  it('should return 200 with slim response when aids query param is not provided', async () => {
    const res = await request(app)
      .get(`/api/lessons/${LESSON_ID}/reading-aids`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);

    // Slim response: no aids field
    for (const item of res.body) {
      expect(item).toHaveProperty('position');
      expect(item).toHaveProperty('text');
      expect(item).toHaveProperty('level');
      expect(item).not.toHaveProperty('aids');
    }
  });

  it('should filter out unknown aid types silently and return slim response when all are unknown', async () => {
    const res = await request(app)
      .get(`/api/lessons/${LESSON_ID}/reading-aids?aids=unknownType,anotherFake,notReal`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);

    // All unknown aids → treated as empty → slim response (no aids field)
    for (const item of res.body) {
      expect(item).toHaveProperty('position');
      expect(item).toHaveProperty('text');
      expect(item).toHaveProperty('level');
      expect(item).not.toHaveProperty('aids');
    }
  });

  it('should process only valid aids when given a mix of valid and invalid aid types', async () => {
    const res = await request(app)
      .get(`/api/lessons/${LESSON_ID}/reading-aids?aids=levelColor,fakeAid,bionic,invalidType`)
      .set('Cookie', authCookie)
      .expect(200);

    expect(Array.isArray(res.body)).toBe(true);
    expect(res.body).toHaveLength(3);

    // Should have full response with aids field (since valid aids exist)
    for (const item of res.body) {
      expect(item).toHaveProperty('position');
      expect(item).toHaveProperty('text');
      expect(item).toHaveProperty('level');
      expect(item).toHaveProperty('aids');
    }

    // levelColor should be present for level 1 and 2 tokens
    const halloToken = res.body.find((t: any) => t.text === 'Hallo');
    expect(halloToken.aids.levelColor).toBeDefined();
    expect(halloToken.aids.levelColor.color).toBe('#6cb0ff'); // Level 1 = blue

    const weltToken = res.body.find((t: any) => t.text === 'Welt');
    expect(weltToken.aids.levelColor).toBeDefined();
    expect(weltToken.aids.levelColor.color).toBe('#ffe100'); // Level 2 = yellow

    // bionic should be present for level 1 and 2 tokens
    expect(halloToken.aids.bionic).toBeDefined();
    expect(weltToken.aids.bionic).toBeDefined();
  });
});
