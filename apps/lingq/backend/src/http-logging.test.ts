import express from 'express';
import request from 'supertest';
import { afterEach, expect, it, vi } from 'vitest';
import { httpErrorResponse, log, measureExternal, measureSql, requestLogging } from './logging';

function fixture() {
  vi.stubEnv('LOG_LEVEL', 'debug');
  vi.stubEnv('LOG_SLOW_SQL_MS', '60000');
  vi.stubEnv('LOG_SLOW_EXTERNAL_MS', '60000');
  const rows: Record<string, any>[] = [];
  for (const method of ['debug', 'info', 'warn', 'error'] as const) {
    vi.spyOn(console, method).mockImplementation(line => rows.push(JSON.parse(line)));
  }
  const app = express();
  app.use(requestLogging(log, { mounts: ['/api'], quietRoutes: ['/health'] }));
  app.use(express.json());
  const router = express.Router();
  router.post('/items/:id', async (req, res) => {
    for (let i = 0; i < req.body.reads; i++) measureSql('get', () => i);
    await measureExternal('jisho', 'lookup', async noteStatus => {
      await new Promise(resolve => setImmediate(resolve));
      noteStatus(200);
    });
    log.debug('OPERATION_TRACE', { operation: 'read-item' });
    res.sendStatus(req.body.status);
  });
  app.use('/api', router);
  app.get('/disconnect', (_req, res) => res.destroy());
  app.get('/health', (_req, res) => res.sendStatus(200));
  app.use(httpErrorResponse);
  return { app, rows };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it('correlates concurrent service and HTTP events with independent server-generated IDs', async () => {
  const { app, rows } = fixture();
  const statuses = [201, 401, 503];
  const responses = await Promise.all(statuses.map((status, i) => request(app)
    .post('/api/items/private-marker?key=private-marker')
    .set('authorization', 'Bearer private-marker')
    .set('x-request-id', 'private-marker')
    .send({ status, reads: i + 1, text: 'private-marker' })));
  const ids = responses.map(response => response.headers['x-request-id']);
  expect(new Set(ids).size).toBe(3);
  for (let i = 0; i < statuses.length; i++) {
    expect(ids[i]).toMatch(/^[\da-f-]{36}$/);
    const related = rows.filter(row => row.requestId === ids[i]);
    expect(related.map(row => row.code)).toEqual([
      ...Array(i + 1).fill('SQL_COMPLETED'), 'EXTERNAL_COMPLETED', 'OPERATION_TRACE',
      ['HTTP_COMPLETED', 'HTTP_REJECTED', 'HTTP_FAILED'][i],
    ]);
    expect(related.at(-1)).toMatchObject({
      method: 'POST', route: '/api/items/:id', status: statuses[i], durationMs: expect.any(Number),
      sqlCount: i + 1, sqlDurationMs: expect.any(Number), externalCount: 1, externalDurationMs: expect.any(Number),
      level: ['info', 'warn', 'fail'][i], code: ['HTTP_COMPLETED', 'HTTP_REJECTED', 'HTTP_FAILED'][i],
    });
  }
  expect(JSON.stringify(rows)).not.toContain('private-marker');
});

it('keeps parser errors, unknown paths and cancelled requests out of diagnostic text', async () => {
  const { app, rows } = fixture();
  await request(app).get('/health').expect(200);
  expect(rows).toHaveLength(0);
  await request(app).get('/private-marker').expect(404);
  await request(app).post('/api/items/private-marker').type('json').send('{"private-marker":}').expect(400);
  await expect(request(app).get('/disconnect')).rejects.toThrow();
  expect(rows.map(row => row.code)).toEqual(['HTTP_REJECTED', 'HTTP_REJECTED', 'HTTP_ABORTED']);
  expect(rows[0].route).toBe('unmatched');
  expect(rows[2]).not.toHaveProperty('status');
  for (const row of rows) expect(row).toMatchObject({ sqlCount: 0, sqlDurationMs: 0, externalCount: 0, externalDurationMs: 0 });
  expect(JSON.stringify(rows)).not.toContain('private-marker');
});
