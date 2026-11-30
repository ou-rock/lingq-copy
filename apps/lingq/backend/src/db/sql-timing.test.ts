import Database from 'better-sqlite3';
import express from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { createLogger } from '../../../shared/production-log';
import { httpErrorResponse, requestLogging } from '../logging';
import { closeDatabase, getDatabase } from './database';

function fixture() {
  vi.stubEnv('LOG_LEVEL', 'debug');
  const rows: { code: string; requestId: string; operation?: string }[] = [];
  const log = createLogger('lingq-api', { sink: line => { rows.push(JSON.parse(line)); } });
  const app = express();
  app.use(requestLogging(log, { mounts: [], quietRoutes: [] }));
  const db = getDatabase(':memory:');
  expect(db.exec('CREATE TABLE private_marker (value TEXT UNIQUE)')).toBe(db);
  return { app, db, rows };
}

afterEach(() => {
  closeDatabase();
  vi.unstubAllEnvs();
});

it('attributes shared native statements to the request executing each read or write', async () => {
  const { app, db, rows } = fixture();
  const read = db.prepare('SELECT value FROM private_marker WHERE value = ?');
  expect(read.database).toBe(db);
  expect(read.pluck().bind('private-bound-value')).toBe(read);
  const insert = db.prepare('INSERT INTO private_marker VALUES (?)');
  const write = db.transaction((value: string) => insert.run(value));
  let startWrite!: () => void;
  let resumeRead!: () => void;
  const reading = new Promise<void>(resolve => { startWrite = resolve; });
  const written = new Promise<void>(resolve => { resumeRead = resolve; });
  app.get('/read', async (_req, res) => {
    const before = read.get() ?? null;
    startWrite();
    await written;
    res.json({ before, after: read.all() });
  });
  app.post('/write', async (_req, res) => {
    await reading;
    try {
      const result = write.immediate('private-bound-value');
      res.json({ changes: result.changes, value: read.get() });
    } finally {
      resumeRead();
    }
  });
  const [reader, writer] = await Promise.all([request(app).get('/read'), request(app).post('/write')]);
  expect(reader.body).toEqual({ before: null, after: ['private-bound-value'] });
  expect(writer.body).toEqual({ changes: 1, value: 'private-bound-value' });
  expect(reader.headers['x-request-id']).not.toBe(writer.headers['x-request-id']);
  for (const [response, operations] of [[reader, ['get', 'all']], [writer, ['run', 'get']]] as const) {
    const events = rows.filter(row => row.requestId === response.headers['x-request-id']);
    expect(events.slice(0, -1).map(row => row.operation)).toEqual(operations);
    expect(events.at(-1)).toMatchObject({
      code: 'HTTP_COMPLETED', sqlCount: operations.length, sqlDurationMs: expect.any(Number),
    });
  }
  expect(JSON.stringify(rows)).not.toMatch(/private_marker|private-bound-value/);
});

it('counts failed native calls, preserving SQLite errors and rollback', async () => {
  const { app, db, rows } = fixture();
  const insert = db.prepare('INSERT INTO private_marker VALUES (?)');
  app.post('/duplicate', (_req, res, next) => {
    try {
      db.transaction(() => {
        insert.run('secret-value');
        insert.run('secret-value');
      })();
      res.sendStatus(201);
    } catch (error) {
      if (error instanceof Database.SqliteError && error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
        res.sendStatus(409);
      } else {
        next(error);
      }
    }
  });
  app.get('/invalid', (_req, res) => {
    db.pragma('foreign_keys', { simple: true });
    db.exec('DELETE FROM private_marker');
    db.prepare('SELECT missing_private_column FROM private_marker');
    res.end();
  });
  app.use(httpErrorResponse);
  const duplicate = await request(app).post('/duplicate').expect(409);
  expect(db.prepare('SELECT COUNT(*) FROM private_marker').pluck().get()).toBe(0);
  const invalid = await request(app).get('/invalid').expect(500);
  for (const [response, code, operations] of [
    [duplicate, 'HTTP_REJECTED', ['run', 'run']],
    [invalid, 'HTTP_FAILED', ['pragma', 'exec', 'prepare']],
  ] as const) {
    const events = rows.filter(row => row.requestId === response.headers['x-request-id']);
    expect(events.slice(0, -1).map(row => row.operation)).toEqual(operations);
    expect(events.at(-2)?.code).toBe('SQL_FAILED');
    expect(events.at(-1)).toMatchObject({ code, sqlCount: operations.length });
  }
  expect(JSON.stringify(rows)).not.toMatch(/private_marker|missing_private_column|secret-value/);
});
