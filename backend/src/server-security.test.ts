import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import app from './server';
import { closeDatabase, getDatabase } from './db/database';
import { SESSION_COOKIE_NAME } from './middleware/auth';
import { createSession, createUser } from './services/auth-service';

describe('LAN server security baseline', () => {
  let dbPath: string;
  let authCookie: string;

  beforeEach(() => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-server-security-'));
    dbPath = path.join(tempDir, 'test.db');
    getDatabase(dbPath);
    const user = createUser('security-admin', 'password123', 'admin');
    authCookie = `${SESSION_COOKIE_NAME}=${createSession(user.id)}`;
  });

  afterEach(() => {
    closeDatabase();
    if (dbPath && fs.existsSync(dbPath)) {
      fs.unlinkSync(dbPath);
      fs.rmdirSync(path.dirname(dbPath));
    }
  });

  it('does not enable cross-origin API access and reduces fingerprinting', async () => {
    const response = await request(app)
      .get('/health')
      .set('Origin', 'http://untrusted.example')
      .expect(200);

    expect(response.headers['access-control-allow-origin']).toBeUndefined();
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('DENY');
  });

  it('rejects uploads larger than 10 MB with a JSON 413 response', async () => {
    const response = await request(app)
      .post('/api/lessons')
      .set('Cookie', authCookie)
      .field('format', 'txt')
      .field('language', 'german')
      .attach('file', Buffer.alloc(10 * 1024 * 1024 + 1, 0x61), {
        filename: 'large.txt',
        contentType: 'text/plain',
      })
      .expect(413);

    expect(response.body.error).toContain('10 MB');
  });

  it('rejects a file whose extension does not match the declared format', async () => {
    const response = await request(app)
      .post('/api/lessons')
      .set('Cookie', authCookie)
      .field('format', 'srt')
      .field('language', 'german')
      .attach('file', Buffer.from('plain text'), {
        filename: 'renamed.txt',
        contentType: 'text/plain',
      })
      .expect(400);

    expect(response.body.error).toContain('扩展名');
  });

  it('rejects binary content disguised as a text import', async () => {
    const response = await request(app)
      .post('/api/lessons')
      .set('Cookie', authCookie)
      .field('format', 'txt')
      .field('language', 'german')
      .attach('file', Buffer.from([0x41, 0x00, 0x42]), {
        filename: 'binary.txt',
        contentType: 'text/plain',
      })
      .expect(400);

    expect(response.body.error).toContain('二进制');
  });
});
