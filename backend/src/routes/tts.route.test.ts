/**
 * TTS route contract: strict POST validation and full single-Range audio
 * serving. Synthesis itself is stubbed so these tests exercise the route
 * boundary (validation, status codes, Range math) without touching a real
 * provider, network, or MP3 pipeline.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Stub the synthesis façade before importing the app, so the route's POST
// handler resolves deterministically and the GET handler reads a real temp
// file we control.
let AUDIO_FILE = '';
vi.mock('../services/tts-service', () => ({
  synthesize: vi.fn(async (text: string, language: string, rate: number) => ({
    audioUrl: '/api/tts/audio/deadbeefdeadbeefdeadbeefdeadbeef.mp3',
    timings: [{ text, startMs: 0, durationMs: 100 }],
    cached: false,
    voice: 'stub-voice',
    audioBytes: 3,
    provider: 'edge',
    _echo: { language, rate },
  })),
  getCachedAudioPath: vi.fn((file: string) => {
    if (!/^[a-f0-9]{32}\.mp3$/.test(file)) return null;
    return AUDIO_FILE || null;
  }),
}));

import request from 'supertest';
import app from '../server';
import { closeDatabase, getDatabase } from '../db/database';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { createSession, createUser } from '../services/auth-service';

const VALID_KEY = 'a'.repeat(32);

describe('TTS routes', () => {
  let dbPath: string;
  let cookie: string;
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-tts-route-'));
    dbPath = path.join(tempDir, 'test.db');
    getDatabase(dbPath);
    const user = createUser('tts-admin', 'password123', 'admin');
    cookie = `${SESSION_COOKIE_NAME}=${createSession(user.id)}`;
    // A 10-byte audio body so Range math has room.
    AUDIO_FILE = path.join(tempDir, `${VALID_KEY}.mp3`);
    fs.writeFileSync(AUDIO_FILE, Buffer.from('0123456789'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(tempDir, { recursive: true, force: true });
    AUDIO_FILE = '';
  });

  describe('POST /api/tts validation', () => {
    it('401s before validation when unauthenticated', async () => {
      await request(app).post('/api/tts').send({ text: 'x', language: 'japanese' }).expect(401);
    });

    it('accepts a minimal valid request', async () => {
      const res = await request(app)
        .post('/api/tts')
        .set('Cookie', cookie)
        .send({ text: 'こんにちは', language: 'japanese' })
        .expect(200);
      expect(res.body.provider).toBe('edge');
      expect(res.body.audioUrl).toMatch(/\.mp3$/);
    });

    it('rejects an empty / whitespace-only text', async () => {
      await request(app).post('/api/tts').set('Cookie', cookie)
        .send({ text: '   ', language: 'japanese' }).expect(400);
    });

    it('rejects a missing / non-string text', async () => {
      await request(app).post('/api/tts').set('Cookie', cookie)
        .send({ language: 'japanese' }).expect(400);
      await request(app).post('/api/tts').set('Cookie', cookie)
        .send({ text: 123, language: 'japanese' }).expect(400);
    });

    it('rejects an unsupported language', async () => {
      await request(app).post('/api/tts').set('Cookie', cookie)
        .send({ text: 'x', language: 'klingon' }).expect(400);
    });

    it('rejects an out-of-range or non-finite rate', async () => {
      for (const rate of [0.5, 2.1, 0, -1, Number.NaN, Number.POSITIVE_INFINITY, 'fast']) {
        await request(app).post('/api/tts').set('Cookie', cookie)
          .send({ text: 'x', language: 'japanese', rate }).expect(400);
      }
    });

    it('accepts boundary rates just inside (0.5, 2]', async () => {
      for (const rate of [0.51, 1, 2]) {
        await request(app).post('/api/tts').set('Cookie', cookie)
          .send({ text: 'x', language: 'japanese', rate }).expect(200);
      }
    });

    it('rejects any routing / voice-cloning override key', async () => {
      for (const key of ['provider', 'model', 'voice', 'voiceClone', 'referenceAudio', 'speaker']) {
        const res = await request(app).post('/api/tts').set('Cookie', cookie)
          .send({ text: 'x', language: 'japanese', [key]: 'anything' }).expect(400);
        expect(res.body.error).toContain('路由');
      }
    });

    it('rejects text over the code-point limit', async () => {
      const huge = '字'.repeat(5000);
      await request(app).post('/api/tts').set('Cookie', cookie)
        .send({ text: huge, language: 'japanese' }).expect(400);
    });
  });

  describe('GET /api/tts/audio/:file range serving', () => {
    it('404s a malformed key without disclosing why', async () => {
      const res = await request(app).get('/api/tts/audio/not-a-key.mp3').set('Cookie', cookie).expect(404);
      expect(res.body).toEqual({ error: '音频不存在', message: '音频不存在' });
    });

    it('serves the full body with Accept-Ranges', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`).set('Cookie', cookie).expect(200);
      expect(res.headers['accept-ranges']).toBe('bytes');
      expect(res.headers['content-length']).toBe('10');
    });

    it('serves start-end', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=2-5').expect(206);
      expect(res.headers['content-range']).toBe('bytes 2-5/10');
      expect(res.headers['content-length']).toBe('4');
    });

    it('serves start- (open-ended)', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=7-').expect(206);
      expect(res.headers['content-range']).toBe('bytes 7-9/10');
    });

    it('serves -suffix (last N bytes)', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=-3').expect(206);
      expect(res.headers['content-range']).toBe('bytes 7-9/10');
    });

    it('clamps an over-long end', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=8-100').expect(206);
      expect(res.headers['content-range']).toBe('bytes 8-9/10');
    });

    it('416s an unsatisfiable start', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=100-200').expect(416);
      expect(res.headers['content-range']).toBe('bytes */10');
    });

    it('416s multiple ranges', async () => {
      const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
        .set('Cookie', cookie).set('Range', 'bytes=0-1,3-4').expect(416);
      expect(res.headers['content-range']).toBe('bytes */10');
    });

    it('416s a malformed range', async () => {
      for (const r of ['bytes=abc', 'bytes=-', 'items=0-1', 'bytes=5-2']) {
        const res = await request(app).get(`/api/tts/audio/${VALID_KEY}.mp3`)
          .set('Cookie', cookie).set('Range', r).expect(416);
        expect(res.headers['content-range']).toBe('bytes */10');
      }
    });
  });
});
