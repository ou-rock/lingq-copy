/**
 * course 独立应用挂载同一套 GET /api/weather（Claude 的 weather 路由，不是另一套实现）。
 * 覆盖：无需会话、独立部署路径、带 resolveOwner 时仍公开、跨站拒绝、未破坏既有 404 信封。
 * 全程 stub fetch，不出网；不读真实凭据文件。
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import type { Express } from 'express';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'course-weather-mount-'));
process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
process.env.AI_CONFIG_PATH = path.join(tmpDir, 'ai.json');
process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
process.env.IMMERSO_DATA_DIR = path.join(tmpDir, 'runtime');
delete process.env.STEPFUN_API_KEY;
delete process.env.TRANSCRIPT_API_KEY;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const FORECAST_BODY = {
  timezone: 'Asia/Shanghai',
  current: {
    time: '2026-12-03T14:00',
    temperature_2m: 12.4,
    apparent_temperature: 10.1,
    relative_humidity_2m: 55,
    weather_code: 0,
    wind_speed_10m: 8.3,
    is_day: 1,
  },
};

function stubUpstream() {
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    if (url.includes('geocoding-api.open-meteo.com')) {
      return json({ results: [{ name: '上海', country: '中国', latitude: 31.23, longitude: 121.47 }] });
    }
    if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
    throw new Error(`unexpected upstream: ${url}`);
  }));
}

let standalone: Express;
let mounted: Express;

beforeAll(async () => {
  const { createCourseApp } = await import('./app');
  standalone = createCourseApp();
  mounted = createCourseApp(async () => 'member-probe');
});

beforeEach(async () => {
  const { clearWeatherCaches } = await import('../services/weather-service');
  const { resetWeatherThrottle } = await import('../routes/weather');
  clearWeatherCaches();
  resetWeatherThrottle();
  stubUpstream();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

describe('course 独立应用 GET /api/weather', () => {
  it('根路径直开、没有会话也能读到天气', async () => {
    const res = await request(standalone).get('/api/weather').query({ city: '上海' }).expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.place).toMatchObject({ name: '上海', source: 'city' });
    expect(res.body.weather.summary).toBe('晴');
    expect(res.body.source).toBe('open-meteo');
    expect(res.headers['cache-control']).toMatch(/private/);
  });

  it('即使挂了 resolveOwner 也仍然公开（不要求课程账户）', async () => {
    const res = await request(mounted).get('/api/weather').query({ city: '上海' }).expect(200);
    expect(res.body.ok).toBe(true);
    expect(res.body.weather.summary).toBe('晴');
  });

  it('跨站发起的读取被拒', async () => {
    const res = await request(standalone)
      .get('/api/weather')
      .query({ city: '上海' })
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);
    expect(res.body.error).toBe('禁止跨站请求');
  });

  it('未带位置时只降级、不打外部网络（回环 IP 不外发）', async () => {
    const res = await request(standalone).get('/api/weather').expect(200);
    expect(res.body.ok).toBe(false);
    expect(res.body.stage).toBe('location');
    expect(vi.mocked(fetch)).not.toHaveBeenCalled();
  });

  it('未注册路径仍是原来的 404 信封', async () => {
    const res = await request(standalone).get('/api/definitely-not-a-route').expect(404);
    expect(res.body).toEqual({ error: 'not found', path: '/api/definitely-not-a-route' });
  });
});
