import { describe, expect, it } from 'vitest';
import request from 'supertest';
import app from './server';

describe('LAN server security baseline', () => {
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
