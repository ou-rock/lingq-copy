// PWA 资源的服务端可达性（原 apps/immerso/tests/pwa.test.js 中唯一与 course 服务端耦合的用例）。
//
// 其余 PWA 断言（manifest 字段、图标 PNG、Service Worker 行为、index.html 接线）都是纯前端
// 检查，仍留在 apps/immerso/tests/pwa.test.js 用 node:test 跑；只有「经 course 应用伺服」
// 这一条随服务端合并搬进 backend（原实现 import '../server/index.js'）。
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// store.ts 在 import 期快照运行期路径，env 必须先于动态 import 设好。
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-pwa-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');

type PathsModule = typeof import('./paths');

let app: Express;
let publicDir: string;

beforeAll(async () => {
  const paths = await import('./paths') as PathsModule;
  publicDir = paths.PUBLIC_DIR;
  const { createCourseApp } = await import('./app');
  app = createCourseApp();
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
  for (const k of ['PROGRESS_STORE_PATH', 'STEPFUN_CONFIG_PATH', 'LIBRARY_CACHE_DIR', 'TTS_CACHE_DIR', 'IMMERSO_DATA_DIR']) {
    delete process.env[k];
  }
});

describe('course 应用：PWA 资源', () => {
  it('服务端可访问 PWA 资源（外壳清单逐项 200）', async () => {
    const src = fs.readFileSync(path.join(publicDir, 'sw.js'), 'utf8');
    const shell = JSON.parse(src.match(/const SHELL_ASSETS = (\[[\s\S]*?\]);/)![1]);
    for (const asset of shell) {
      const res = await request(app).get(asset);
      expect(res.status, `${asset} 应可访问（HTTP ${res.status}）`).toBe(200);
    }
    const sw = await request(app).get('/sw.js');
    expect(sw.headers['content-type']).toMatch(/javascript/);
    const manifest = await request(app).get('/manifest.webmanifest');
    expect(manifest.headers['content-type']).toMatch(/manifest/);
  });
});
