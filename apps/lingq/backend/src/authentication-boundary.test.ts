/**
 * Live-server authorization boundary regression tests.
 *
 * These exercise the actual server wiring rather than individual routers: a
 * service method accepting an optional user id must never become a public API
 * simply because a route forgot to add its own middleware.
 */

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { closeDatabase, getDatabase } from './db/database';
import { createSession, createUser } from './services/auth-service';
import app from './server';

describe('authenticated data boundary', () => {
  let directory = '';

  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), 'lingq-auth-boundary-'));
    getDatabase(path.join(directory, 'test.db'));
  });

  afterEach(() => {
    closeDatabase();
    fs.rmSync(directory, { recursive: true, force: true });
  });

  it('does not expose lessons when an account exists but the request has no session', async () => {
    createUser('boundary_admin', 'password123', 'admin');
    const response = await request(app).get('/api/lessons');

    expect(response.status).toBe(401);
  });

  it('keeps every data route closed before first-admin setup', async () => {
    const before = getDatabase()
      .prepare('SELECT COUNT(*) AS count FROM lessons')
      .get() as { count: number };

    const protectedReads = await Promise.all([
      request(app).get('/api/lessons'),
      request(app).get('/api/vocabulary/german'),
      request(app).get('/api/discovery/sources?language=german'),
    ]);
    const importResponse = await request(app)
      .post('/api/lessons')
      .send({ format: 'txt', language: 'german', text: 'Unauthenticated lesson' });
    const after = getDatabase()
      .prepare('SELECT COUNT(*) AS count FROM lessons')
      .get() as { count: number };

    expect(protectedReads.map((response) => response.status)).toEqual([401, 401, 401]);
    expect(importResponse.status).toBe(401);
    expect(after.count).toBe(before.count);
  });

  it('rejects a state-changing cross-origin cookie request', async () => {
    const user = createUser('boundary_owner', 'password123', 'admin');
    const token = createSession(user.id);
    const response = await request(app)
      .post('/api/lessons')
      .set('Cookie', `lingq_session=${token}`)
      .set('Origin', 'https://attacker.invalid')
      .send({ format: 'txt', language: 'german', text: 'Sicherer Text.' });

    expect(response.status).toBe(403);
  });

  it('accepts a loopback-proxied Tailscale/LAN request whose X-Forwarded-Host matches Origin while still rejecting cross-origin origins', async () => {
    const user = createUser('tailnet_owner', 'password123', 'admin');
    const token = createSession(user.id);

    const allowed = await request(app)
      .post('/api/lessons')
      .set('Cookie', `langrock_session=${token}`)
      .set('Host', '127.0.0.1:3001')
      .set('X-Forwarded-Host', 'desktop-cgnhi5v.tail5c56ca.ts.net')
      .set('Origin', 'https://desktop-cgnhi5v.tail5c56ca.ts.net')
      .send({ format: 'txt', language: 'german', title: 'iPad Test', text: 'Hallo Welt.' });

    expect(allowed.status).toBe(201);

    const blocked = await request(app)
      .post('/api/lessons')
      .set('Cookie', `langrock_session=${token}`)
      .set('Host', '127.0.0.1:3001')
      .set('X-Forwarded-Host', 'desktop-cgnhi5v.tail5c56ca.ts.net')
      .set('Origin', 'https://attacker.invalid')
      .send({ format: 'txt', language: 'german', text: 'Boeser Text.' });

    expect(blocked.status).toBe(403);
  });

  it('requires a session on every remaining user-scoped API surface', async () => {
    createUser('boundary_all_routes', 'password123', 'admin');

    const paths = [
      '/api/vocabulary/german',
      '/api/review/german',
      '/api/stats/german',
      '/api/settings/immersion/german',
      '/api/lessons/not-owned/reading-aids',
      '/api/tts/audio/not-owned.mp3',
    ];

    for (const url of paths) {
      const response = await request(app).get(url);
      expect(response.status, url).toBe(401);
    }
  });
});
