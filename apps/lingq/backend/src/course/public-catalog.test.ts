import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'course-public-audio-'));
beforeAll(() => {
  vi.stubEnv('TTS_CACHE_DIR', scratch);
  vi.stubEnv('IMMERSO_DATA_DIR', scratch);
  vi.stubEnv('STEPFUN_CONFIG_PATH', path.join(scratch, 'config.json'));
  vi.stubEnv('STEPFUN_API_KEY', 'test-fixture');
  vi.stubGlobal('fetch', () => { throw new Error('Unexpected external call'); });
});
afterAll(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); fs.rmSync(scratch, { recursive: true, force:true }); });

it('共享网关对公开教材和私有文本的 TTS 都返回 private；独立部署只允许发布原句的默认发音缓存', async () => {
  const { createCourseApp } = await import('./app');
  const { capabilities, DEFAULT_TTS_VOLUME } = await import('./stepfun');
  const { PUBLIC_DIR } = await import('./paths');
  const dir = path.join(PUBLIC_DIR, 'data', 'catalog');
  const manifest = JSON.parse(fs.readFileSync(path.join(dir,'manifest.json'),'utf8'));
  const course = manifest.courses.find((c: {id: string}) => c.id === 'ja');
  const [published] = JSON.parse(fs.readFileSync(path.join(dir,'objects',course.audioShard + '.json'),'utf8'));
  const privateText = 'personal utterance fixture';
  const standalone = createCourseApp();
  const mounted = createCourseApp(async () => 'member-probe');
  for (const text of [published, privateText]) {
    const key = createHash('sha1').update(`${capabilities().models.tts}|ja-JP|1||neutral|vol=${DEFAULT_TTS_VOLUME}|${text}`).digest('hex');
    fs.writeFileSync(path.join(scratch,key+'.mp3'), Buffer.from('synthetic-audio'));
    for (const app of [standalone, mounted]) {
      const res = await request(app).post('/api/tts').send({ text, lang:'ja-JP', speed:1 }).expect(200);
      if (app === standalone && text === published) {
        expect(res.headers['x-course-public-audio']).toBe('published');
        expect(res.headers['cache-control']).toContain('public');
      } else {
        expect(res.headers['x-course-public-audio']).toBeUndefined();
        expect(res.headers['cache-control']).toBe('private, no-store');
      }
    }
  }
});
