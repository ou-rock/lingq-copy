/**
 * GET /api/weather 的路由回归：公开挂载点、参数校验、跨站拒绝、限流与降级语义。
 * 全程 stub 全局 fetch，不出网；不读真实 var/ai.json（凭据纪律）。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import app from '../server';
import { closeDatabase, getDatabase } from '../db/database';
import { clearWeatherCaches } from '../services/weather-service';
import { isPublicIp, resetWeatherThrottle, resolveClientIp, WEATHER_RATE_LIMIT } from './weather';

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

function stubUpstream(handler?: (url: string) => Response | null) {
  const calls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    const custom = handler?.(url) ?? null;
    if (custom) return custom;
    if (url.includes('geocoding-api.open-meteo.com')) {
      return json({ results: [{ name: '上海', country: '中国', latitude: 31.23, longitude: 121.47 }] });
    }
    if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
    return json({});
  }));
  return calls;
}

beforeEach(() => {
  vi.stubEnv('AI_CONFIG_PATH', '/tmp/lingq-weather-route-absent-ai.json');
  vi.stubEnv('STEPFUN_CONFIG_PATH', '/tmp/lingq-weather-route-absent-stepfun.json');
  getDatabase(':memory:');
  clearWeatherCaches();
  resetWeatherThrottle();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  clearWeatherCaches();
  resetWeatherThrottle();
  closeDatabase();
});

describe('GET /api/weather 挂载点与鉴权', () => {
  it('没有会话也能读到天气——course 学习页在首管注册前也要能显示', async () => {
    stubUpstream();
    // 刻意不建任何用户：requireSession 之前挂载，因此不该 401。
    const res = await request(app).get('/api/weather').query({ city: '上海' }).expect(200);

    expect(res.body.ok).toBe(true);
    expect(res.body.place).toMatchObject({ name: '上海', source: 'city' });
    expect(res.body.weather.summary).toBe('晴');
    expect(res.body.timezone).toBe('Asia/Shanghai');
    expect(res.body.source).toBe('open-meteo');
  });

  it('跨站发起的读取被拒（防第三方页面把本机当天气代理）', async () => {
    stubUpstream();
    const res = await request(app)
      .get('/api/weather')
      .query({ city: '上海' })
      .set('Sec-Fetch-Site', 'cross-site')
      .expect(403);

    expect(res.body.error).toBeTruthy();
  });
});

describe('GET /api/weather 参数校验', () => {
  it('坐标越界 → 400，不出站', async () => {
    const calls = stubUpstream();
    await request(app).get('/api/weather').query({ lat: '999', lon: '121.47' }).expect(400);
    expect(calls).toHaveLength(0);
  });

  it('只给经度不给纬度 → 400', async () => {
    stubUpstream();
    await request(app).get('/api/weather').query({ lon: '121.47' }).expect(400);
  });

  it('城市名带控制字符 → 400（不进上游 query，也不进日志）', async () => {
    stubUpstream();
    await request(app).get('/api/weather').query({ city: 'Shanghai\nX' }).expect(400);
  });

  it('设备坐标直接可用：不再出站做 IP 定位', async () => {
    const calls = stubUpstream((url) => {
      if (url.includes('bigdatacloud.net')) return json({ city: '上海市' });
      return null;
    });

    const res = await request(app)
      .get('/api/weather')
      .query({ lat: '31.2304', lon: '121.4737' })
      .expect(200);

    expect(res.body.place).toMatchObject({ name: '上海市', source: 'device' });
    expect(calls.some(url => url.includes('ipwho.is'))).toBe(false);
  });
});

describe('GET /api/weather 降级语义', () => {
  it('定位失败也是 200 + ok:false，而不是 5xx（学习页照常可用）', async () => {
    stubUpstream((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) return json({ results: [] });
      return null;
    });

    const res = await request(app).get('/api/weather').query({ city: ' nowhere ' }).expect(200);

    expect(res.body).toMatchObject({ ok: false, stage: 'location' });
    expect(typeof res.body.message).toBe('string');
  });

  it('上游断网时同样降级为 200 + ok:false', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw Object.assign(new TypeError('fetch failed'), {
        cause: Object.assign(new Error('simulated'), { code: 'ECONNREFUSED' }),
      });
    }));

    const res = await request(app).get('/api/weather').query({ lat: '31.23', lon: '121.47' }).expect(200);

    expect(res.body.ok).toBe(false);
    expect(res.body.stage).toBe('weather');
  });
});

describe('GET /api/weather IP 兜底与限流', () => {
  it('回环 socket + X-Forwarded-For 公网 IP → 用转发地址定位（开发态经 shell 反代）', async () => {
    const calls = stubUpstream((url) => {
      if (url.includes('ipwho.is')) {
        return json({ success: true, city: 'Tokyo', country: 'Japan', latitude: 35.69, longitude: 139.69 });
      }
      return null;
    });

    const res = await request(app)
      .get('/api/weather')
      .set('X-Forwarded-For', '203.0.113.7')
      .expect(200);

    expect(res.body.place).toMatchObject({ name: 'Tokyo', source: 'ip' });
    expect(calls.some(url => url.includes('ipwho.is/203.0.113.7'))).toBe(true);
  });

  it('超出每 IP 限流额度 → 429', async () => {
    stubUpstream();

    for (let i = 0; i < WEATHER_RATE_LIMIT; i += 1) {
      await request(app).get('/api/weather').query({ city: '上海' }).expect(200);
    }
    await request(app).get('/api/weather').query({ city: '上海' }).expect(429);
  });
});

describe('IP 判定', () => {
  it('公网 / 内网 / 回环分得清楚，内网 IP 不会被送去第三方定位', () => {
    expect(isPublicIp('203.0.113.7')).toBe(true);
    expect(isPublicIp('8.8.8.8')).toBe(true);
    expect(isPublicIp('127.0.0.1')).toBe(false);
    expect(isPublicIp('::1')).toBe(false);
    expect(isPublicIp('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicIp('192.168.1.20')).toBe(false);
    expect(isPublicIp('10.0.0.5')).toBe(false);
    expect(isPublicIp('172.16.0.1')).toBe(false);
    expect(isPublicIp('172.32.0.1')).toBe(true);
    expect(isPublicIp('169.254.1.1')).toBe(false);
    expect(isPublicIp('fd12:3456::1')).toBe(false);
    expect(isPublicIp('2001:db8::1')).toBe(true);
    expect(isPublicIp('不是 IP')).toBe(false);
  });

  it('Tailscale 的 CGNAT 段、组播/保留段、未指定地址都算内网（不外发给 ipwho.is）', () => {
    expect(isPublicIp('100.64.0.1')).toBe(false);
    expect(isPublicIp('100.127.255.254')).toBe(false);
    expect(isPublicIp('100.63.0.1')).toBe(true);
    expect(isPublicIp('100.128.0.1')).toBe(true);
    expect(isPublicIp('224.0.0.1')).toBe(false);
    expect(isPublicIp('255.255.255.255')).toBe(false);
    expect(isPublicIp('198.18.0.1')).toBe(false);
    expect(isPublicIp('0.0.0.0')).toBe(false);
    expect(isPublicIp('::')).toBe(false);
    expect(isPublicIp('fe80::1')).toBe(false);
  });

  it('语法不成立的一律不当地址（挡掉把任意字符串塞进上游 URL 路径）', () => {
    expect(isPublicIp('hello:world')).toBe(false);
    expect(isPublicIp('8.8.8.8; DROP')).toBe(false);
    expect(isPublicIp('999.1.1.1')).toBe(false);
    expect(isPublicIp('')).toBe(false);
  });

  it('socket 已是公网地址时忽略 X-Forwarded-For，位置不可被请求方伪造', () => {
    const req = {
      ip: '203.0.113.9',
      socket: { remoteAddress: '203.0.113.9' },
      get: (header: string) => (header.toLowerCase() === 'x-forwarded-for' ? '198.51.100.1' : undefined),
    };
    // 结构上只需要 ip / socket / get，这里按 Express Request 使用。
    expect(resolveClientIp(req as never)).toBe('203.0.113.9');
  });

  it('XFF 只允许跳过回环跳：反代追加的真实客户端可用，请求方自己写的一律不信', () => {
    const withXff = (xff: string, socket = '127.0.0.1') => ({
      ip: socket,
      socket: { remoteAddress: socket },
      get: (header: string) => (header.toLowerCase() === 'x-forwarded-for' ? xff : undefined),
    }) as never;

    // Tailscale Serve / shell 反代：真实客户端 + 追加的回环 peer。
    expect(resolveClientIp(withXff('203.0.113.7, 127.0.0.1'))).toBe('203.0.113.7');
    expect(resolveClientIp(withXff('203.0.113.7'))).toBe('203.0.113.7');
    // LAN 客户端：最右的非回环跳是内网地址 → 不定位（而不是回头采信攻击者写的公网 IP）。
    expect(resolveClientIp(withXff('8.8.8.8, 192.168.1.50'))).toBeNull();
    expect(resolveClientIp(withXff('192.168.1.50'))).toBeNull();
    // 纯回环：无从定位。
    expect(resolveClientIp(withXff('127.0.0.1'))).toBeNull();
  });
});

describe('响应头与限流额度', () => {
  it('private, no-store：URL 相同而响应随客户端 IP 变化，不许被前置共享缓存存下', async () => {
    stubUpstream();
    const res = await request(app).get('/api/weather').query({ city: '上海' }).expect(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
  });

  it('参数非法的请求不吃限流额度', async () => {
    stubUpstream();
    for (let i = 0; i < WEATHER_RATE_LIMIT + 5; i += 1) {
      await request(app).get('/api/weather').query({ lat: '999' }).expect(400);
    }
    await request(app).get('/api/weather').query({ city: '上海' }).expect(200);
  });
});
