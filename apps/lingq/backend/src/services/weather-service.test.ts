/**
 * 学习页天气服务的单测：数据源分流、中文文案、降级语义与缓存纪律。
 * 全程 stub 全局 fetch（egress 走 globalThis.fetch），不出网。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getLastEgress } from '../ai/egress';
import {
  clearWeatherCaches,
  describeWeatherCode,
  getStudyWeather,
} from './weather-service';

const FORECAST_BODY = {
  latitude: 31.23,
  longitude: 121.47,
  timezone: 'Asia/Shanghai',
  current: {
    time: '2026-12-03T14:00',
    interval: 900,
    temperature_2m: 12.4,
    apparent_temperature: 10.1,
    relative_humidity_2m: 55,
    weather_code: 61,
    wind_speed_10m: 8.3,
    is_day: 1,
  },
};

type Handler = (url: string) => Response | Error | null;

function stubFetch(handler: Handler) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: unknown) => {
    const url = String(input);
    calls.push(url);
    const result = handler(url);
    if (result instanceof Error) throw result;
    return result ?? new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return calls;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  clearWeatherCaches();
});

afterEach(() => {
  vi.unstubAllGlobals();
  clearWeatherCaches();
});

describe('getStudyWeather 位置来源', () => {
  it('手动城市：先地理编码再取天气，城市名与来源都按手动口径返回', async () => {
    stubFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return json({
          results: [{
            name: '上海', admin1: '上海市', country: '中国',
            latitude: 31.2304, longitude: 121.4737, timezone: 'Asia/Shanghai',
          }],
        });
      }
      if (url.includes('api.open-meteo.com/v1/forecast')) return json(FORECAST_BODY);
      throw new Error(`unexpected upstream ${url}`);
    });

    const result = await getStudyWeather({ city: '上海' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.place).toMatchObject({ name: '上海', country: '中国', source: 'city' });
    expect(result.timezone).toBe('Asia/Shanghai');
    expect(result.weather.summary).toBe('小雨');
    expect(result.weather.icon).toBe('🌦️');
    expect(result.weather.temperatureC).toBe(12.4);
    expect(result.weather.windKph).toBe(8.3);
    expect(result.weather.isDay).toBe(true);
  });

  it('设备坐标：反查城市名成功时用城市名，来源标记为 device', async () => {
    stubFetch((url) => {
      if (url.includes('bigdatacloud.net')) return json({ city: '上海市', locality: '黄浦区', countryName: '中国' });
      if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
      throw new Error(`unexpected upstream ${url}`);
    });

    const result = await getStudyWeather({ latitude: 31.2304, longitude: 121.4737 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.place.name).toBe('上海市');
    expect(result.place.source).toBe('device');
  });

  it('设备坐标：反查失败时回落成坐标标签，天气照常返回（不整页失败）', async () => {
    stubFetch((url) => {
      if (url.includes('bigdatacloud.net')) return json({ message: 'forbidden' }, 403);
      if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
      return null;
    });

    const result = await getStudyWeather({ latitude: 31.2304, longitude: 121.4737 });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.place.name).toBe('31.23, 121.47');
    expect(result.place.source).toBe('device');
  });

  it('既无城市也无坐标时，用公网 IP 兜底定位', async () => {
    const calls = stubFetch((url) => {
      if (url.includes('ipwho.is')) {
        return json({ success: true, city: 'Tokyo', region: 'Tokyo', country: 'Japan', latitude: 35.6895, longitude: 139.6917 });
      }
      if (url.includes('/v1/forecast')) return json({ ...FORECAST_BODY, timezone: 'Asia/Tokyo' });
      throw new Error(`unexpected upstream ${url}`);
    });

    const result = await getStudyWeather({ clientIp: '203.0.113.7' });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.place).toMatchObject({ name: 'Tokyo', country: 'Japan', source: 'ip' });
    expect(calls.some(url => url.includes('ipwho.is/203.0.113.7'))).toBe(true);
  });

  it('IP 定位不可用时以 location 阶段失败返回，不抛异常', async () => {
    stubFetch((url) => {
      if (url.includes('ipwho.is')) return json({ success: false, message: 'private range' });
      return null;
    });

    const result = await getStudyWeather({ clientIp: '203.0.113.7' });

    expect(result).toMatchObject({ ok: false, stage: 'location' });
  });

  it('什么线索都没有时以 location 阶段失败返回', async () => {
    const calls = stubFetch(() => null);
    const result = await getStudyWeather({});
    expect(result).toMatchObject({ ok: false, stage: 'location' });
    expect(calls).toHaveLength(0);
  });

  it('城市名查不到时把「没有找到该城市」透给前端', async () => {
    stubFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) return json({ results: [] });
      return null;
    });

    const result = await getStudyWeather({ city: '不存在的城市' });

    expect(result).toMatchObject({ ok: false, stage: 'location', message: '没有找到该城市' });
  });
});

describe('getStudyWeather 天气降级', () => {
  it('上游 5xx 时以 weather 阶段失败返回，并保留已解析出的城市', async () => {
    stubFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return json({ results: [{ name: '上海', latitude: 31.23, longitude: 121.47, country: '中国' }] });
      }
      if (url.includes('/v1/forecast')) return json({ error: 'boom' }, 503);
      return null;
    });

    const result = await getStudyWeather({ city: '上海' });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.stage).toBe('weather');
    expect(result.place?.name).toBe('上海');
  });

  it('网络直接失败（断网/代理挂了）也只降级，不抛给路由层', async () => {
    stubFetch(() => Object.assign(new TypeError('fetch failed'), {
      cause: Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' }),
    }));

    const result = await getStudyWeather({ latitude: 31.23, longitude: 121.47 });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.stage).toBe('weather');
  });

  it('响应缺少 current 字段时按数据不完整降级', async () => {
    stubFetch((url) => {
      if (url.includes('bigdatacloud.net')) return json({ city: '上海市' });
      if (url.includes('/v1/forecast')) return json({ timezone: 'Asia/Shanghai' });
      return null;
    });

    const result = await getStudyWeather({ latitude: 31.23, longitude: 121.47 });

    expect(result).toMatchObject({ ok: false, stage: 'weather', message: '天气数据不完整' });
  });
});

describe('缓存纪律', () => {
  const geocodeAndForecast = () => stubFetch((url) => {
    if (url.includes('geocoding-api.open-meteo.com')) {
      return json({ results: [{ name: '上海', latitude: 31.23, longitude: 121.47, country: '中国' }] });
    }
    if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
    return null;
  });

  it('TTL 内重复请求命中缓存，不再出站', async () => {
    const calls = geocodeAndForecast();

    const first = await getStudyWeather({ city: '上海' });
    const second = await getStudyWeather({ city: '上海' });

    expect(first).toEqual(second);
    expect(calls.filter(url => url.includes('/v1/forecast'))).toHaveLength(1);
    expect(calls.filter(url => url.includes('geocoding-api'))).toHaveLength(1);
  });

  it('并发同键请求只出站一次（in-flight 去重）', async () => {
    const calls = geocodeAndForecast();

    const results = await Promise.all([
      getStudyWeather({ city: '上海' }),
      getStudyWeather({ city: '上海' }),
      getStudyWeather({ city: '上海' }),
    ]);

    expect(results.every(r => r.ok)).toBe(true);
    expect(calls.filter(url => url.includes('/v1/forecast'))).toHaveLength(1);
  });

  it('坐标抖动 1km 内仍命中同一份天气缓存', async () => {
    const calls = stubFetch((url) => {
      if (url.includes('bigdatacloud.net')) return json({ city: '上海市' });
      if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
      return null;
    });

    await getStudyWeather({ latitude: 31.2304, longitude: 121.4737 });
    await getStudyWeather({ latitude: 31.2309, longitude: 121.4741 });

    expect(calls.filter(url => url.includes('/v1/forecast'))).toHaveLength(1);
  });
});

describe('出站纪律', () => {
  it('天气出站不占用 getLastEgress()：设置页的出口可视化要留给 AI 排障', async () => {
    stubFetch((url) => {
      if (url.includes('geocoding-api.open-meteo.com')) {
        return json({ results: [{ name: '上海', latitude: 31.23, longitude: 121.47 }] });
      }
      if (url.includes('/v1/forecast')) return json(FORECAST_BODY);
      return null;
    });

    const result = await getStudyWeather({ city: '上海' });

    expect(result.ok).toBe(true);
    expect(getLastEgress()).toBeNull();
  });
});

describe('describeWeatherCode', () => {
  it('日夜图标分开，未知码给占位而不崩', () => {
    expect(describeWeatherCode(0, true)).toEqual({ summary: '晴', icon: '☀️' });
    expect(describeWeatherCode(0, false)).toEqual({ summary: '晴', icon: '🌙' });
    expect(describeWeatherCode(95, false).summary).toBe('雷阵雨');
    expect(describeWeatherCode(4242, true)).toEqual({ summary: '未知天气', icon: '🌡️' });
  });

  it('is_day=0 视为夜间', () => {
    stubFetch((url) => {
      if (url.includes('bigdatacloud.net')) return json({ city: '上海市' });
      if (url.includes('/v1/forecast')) {
        return json({ ...FORECAST_BODY, current: { ...FORECAST_BODY.current, is_day: 0, weather_code: 1 } });
      }
      return null;
    });

    return getStudyWeather({ latitude: 31.23, longitude: 121.47 }).then((result) => {
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.weather.icon).toBe('🌙');
      expect(result.weather.isDay).toBe(false);
    });
  });
});
