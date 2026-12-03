// @vitest-environment jsdom
/**
 * 学习页元信息数据层（utils/study-meta.ts）单测：
 * URL 组装、后端响应收口、时区格式化、偏好持久化、位置优先级编排。
 * 全程 stub fetch 与 geolocation，不出网、不弹授权。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PLACE_MAX_AGE_MS,
  COURSE_WEATHER_ENDPOINT,
  WEATHER_ENDPOINT,
  buildWeatherUrl,
  fetchStudyWeather,
  formatStudyDate,
  formatStudyTime,
  isSamePlace,
  loadStudyMeta,
  loadStudyWeather,
  normalizeWeatherPayload,
  placeIsFresh,
  requestDevicePosition,
  resolveLearnerTimeZone,
  saveStudyMeta,
  toStoredPlace,
} from './study-meta';

const STORAGE_KEY = 'langrock.study-meta';

const okPayload = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  timezone: 'Asia/Shanghai',
  fetchedAt: '2026-12-03T06:00:00.000Z',
  place: {
    name: '上海', admin1: '上海市', country: '中国',
    latitude: 31.2304, longitude: 121.4737, source: 'device',
  },
  weather: {
    code: 0, summary: '晴', icon: '☀️', temperatureC: 12.4,
    apparentTemperatureC: 10.1, humidity: 55, windKph: 8.3, isDay: true,
    observedAt: '2026-12-03T14:00',
  },
  ...overrides,
});

function stubFetch(body: unknown = okPayload(), status = 200) {
  const urls: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    urls.push(String(input));
    return new Response(JSON.stringify(body), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }));
  return urls;
}

function stubGeolocation(coords: { latitude: number; longitude: number } | null) {
  const calls: unknown[] = [];
  Object.defineProperty(navigator, 'geolocation', {
    configurable: true,
    value: {
      getCurrentPosition: (
        onSuccess: (position: { coords: { latitude: number; longitude: number } }) => void,
        onError: () => void,
        options?: unknown,
      ) => {
        calls.push(options);
        if (coords) onSuccess({ coords });
        else onError();
      },
    },
  });
  return calls;
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('buildWeatherUrl', () => {
  it('手动城市只带 city，坐标只带 lat/lon（保留 4 位小数）', () => {
    expect(buildWeatherUrl({ city: '上海' })).toBe(`${WEATHER_ENDPOINT}?city=%E4%B8%8A%E6%B5%B7`);
    expect(buildWeatherUrl({ latitude: 31.2304, longitude: 121.4737 }))
      .toBe(`${WEATHER_ENDPOINT}?lat=31.2304&lon=121.4737`);
    expect(buildWeatherUrl({})).toBe(WEATHER_ENDPOINT);
  });

  it('非有限坐标不会被拼进 query（防脏数据打到上游）', () => {
    expect(buildWeatherUrl({ latitude: Number.NaN, longitude: 121.47 })).toBe(WEATHER_ENDPOINT);
  });

  it('默认走 reader 后端；传入 course 端点时不硬走 /reader/...', () => {
    expect(buildWeatherUrl({ city: 'Tokyo' })).toBe(`${WEATHER_ENDPOINT}?city=Tokyo`);
    expect(buildWeatherUrl({ city: 'Tokyo' }, COURSE_WEATHER_ENDPOINT))
      .toBe(`${COURSE_WEATHER_ENDPOINT}?city=Tokyo`);
  });
});

describe('normalizeWeatherPayload', () => {
  it('完整响应收成 UI 直接可用的形状', () => {
    const result = normalizeWeatherPayload(okPayload());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.place).toMatchObject({ name: '上海', region: '上海市', country: '中国', source: 'device' });
    expect(result.weather).toMatchObject({ summary: '晴', icon: '☀️', temperatureC: 12.4, isDay: true });
    expect(result.fetchedAt).toBe('2026-12-03T06:00:00.000Z');
  });

  it('后端降级响应（ok:false + place）保留城市，只标记天气不可用', () => {
    const result = normalizeWeatherPayload({
      ok: false, stage: 'weather', message: '上游返回 HTTP 503',
      place: okPayload().place,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toBe('上游返回 HTTP 503');
    expect(result.place?.name).toBe('上海');
  });

  it('空对象 / 缺字段 / 非对象都不会流进 UI', () => {
    expect(normalizeWeatherPayload({}).ok).toBe(false);
    expect(normalizeWeatherPayload(null).ok).toBe(false);
    expect(normalizeWeatherPayload('天气').ok).toBe(false);
    expect(normalizeWeatherPayload({ ok: true, place: okPayload().place }).ok).toBe(false);
  });
});

describe('时钟格式化（学习者时区）', () => {
  const instant = new Date('2026-12-03T00:00:05.000Z');

  it('按传入时区渲染，24 小时制午夜是 00:00:05 而不是 24:00:05', () => {
    expect(formatStudyTime(instant, 'UTC')).toBe('00:00:05');
    expect(formatStudyTime(instant, 'Asia/Shanghai')).toBe('08:00:05');
    expect(formatStudyTime(new Date('2026-12-03T13:04:05.000Z'), 'Europe/Berlin')).toBe('14:04:05');
  });

  it('日期段带月日与星期', () => {
    const label = formatStudyDate(instant, 'Asia/Shanghai');
    expect(label).toContain('12');
    expect(label).toContain('03');
    expect(label).toContain('周四');
  });

  it('拿不到时区时回落 UTC，不抛异常', () => {
    expect(typeof resolveLearnerTimeZone()).toBe('string');
    expect(() => formatStudyTime(instant, 'Not/AZone')).not.toThrow();
  });
});

describe('偏好持久化', () => {
  it('收起状态与手动城市写入后能读回（刷新后仍保持）', () => {
    saveStudyMeta({ collapsed: true, city: '  Tokyo  ' });
    expect(loadStudyMeta()).toMatchObject({ collapsed: true, city: 'Tokyo' });
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}').collapsed).toBe(true);
  });

  it('内容损坏 / 缺字段时回落默认值，不抛异常', () => {
    localStorage.setItem(STORAGE_KEY, '{ 不是 JSON');
    expect(loadStudyMeta()).toEqual({ collapsed: false, city: null, place: null });

    localStorage.setItem(STORAGE_KEY, JSON.stringify({ collapsed: 'yes', city: 42, place: { name: 'x' } }));
    expect(loadStudyMeta()).toEqual({ collapsed: false, city: null, place: null });
  });

  it('缓存位置必须带有限坐标与合法来源，否则丢弃', () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      place: { name: '上海', latitude: 31.23, longitude: 121.47, source: 'device', at: Date.now() },
    }));
    expect(loadStudyMeta().place?.name).toBe('上海');

    localStorage.setItem(STORAGE_KEY, JSON.stringify({
      place: { name: '上海', latitude: 'x', longitude: 121.47, source: 'device', at: Date.now() },
    }));
    expect(loadStudyMeta().place).toBeNull();
  });

  it('placeIsFresh 以 PLACE_MAX_AGE_MS 为界', () => {
    const now = Date.now();
    const place = { name: '上海', latitude: 31.2, longitude: 121.4, source: 'device' as const, at: now };
    expect(placeIsFresh(place, now)).toBe(true);
    expect(placeIsFresh({ ...place, at: now - PLACE_MAX_AGE_MS - 1 }, now)).toBe(false);
    expect(placeIsFresh(null, now)).toBe(false);
  });

  it('toStoredPlace 只缓存自动定位，手动城市不进位置缓存', () => {
    const device = normalizeWeatherPayload(okPayload());
    expect(toStoredPlace(device)?.source).toBe('device');

    const manual = normalizeWeatherPayload(okPayload({
      place: { ...okPayload().place, source: 'city' },
    }));
    expect(toStoredPlace(manual)).toBeNull();

    expect(toStoredPlace({ ok: false, message: 'x' })).toBeNull();
  });

  it('isSamePlace 用约 5.5km 容差判断是否换了地方', () => {
    expect(isSamePlace({ latitude: 31.2304, longitude: 121.4737 }, { latitude: 31.24, longitude: 121.48 })).toBe(true);
    expect(isSamePlace({ latitude: 31.2304, longitude: 121.4737 }, { latitude: 35.68, longitude: 139.69 })).toBe(false);
  });
});

describe('fetchStudyWeather', () => {
  it('HTTP 非 2xx 降级为可读文案，不抛异常', async () => {
    stubFetch({ error: 'boom' }, 503);
    const result = await fetchStudyWeather({ city: '上海' });
    expect(result).toMatchObject({ ok: false, message: '天气服务不可用（HTTP 503）' });
  });

  it('429 单独文案（限流会自愈，不是故障）', async () => {
    stubFetch({ error: 'slow down' }, 429);
    const result = await fetchStudyWeather({ city: '上海' });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.message).toContain('过于频繁');
  });

  it('网络异常降级为网络不可用', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }));
    const result = await fetchStudyWeather({ city: '上海' });
    expect(result).toMatchObject({ ok: false, message: '天气服务不可用（网络）' });
  });

  it('可以改打 course 的 /api/weather（独立部署不经网关）', async () => {
    const urls = stubFetch();
    const result = await fetchStudyWeather({ city: '上海', endpoint: COURSE_WEATHER_ENDPOINT });
    expect(result.ok).toBe(true);
    expect(urls).toEqual([`${COURSE_WEATHER_ENDPOINT}?city=%E4%B8%8A%E6%B5%B7`]);
  });
});

describe('requestDevicePosition', () => {
  it('浏览器没有 geolocation 时返回 null，不抛异常', async () => {
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined });
    await expect(requestDevicePosition(50)).resolves.toBeNull();
  });

  it('授权成功回坐标，拒绝回 null', async () => {
    stubGeolocation({ latitude: 31.23, longitude: 121.47 });
    await expect(requestDevicePosition(50)).resolves.toEqual({ latitude: 31.23, longitude: 121.47 });

    stubGeolocation(null);
    await expect(requestDevicePosition(50)).resolves.toBeNull();
  });

  it('getCurrentPosition 直接抛异常也只降级为 null', async () => {
    Object.defineProperty(navigator, 'geolocation', {
      configurable: true,
      value: { getCurrentPosition: () => { throw new Error('blocked'); } },
    });
    await expect(requestDevicePosition(50)).resolves.toBeNull();
  });
});

describe('loadStudyWeather 位置优先级', () => {
  it('手动城市优先：只用 city 请求，且不碰设备定位', async () => {
    const urls = stubFetch();
    const geoCalls = stubGeolocation({ latitude: 1, longitude: 2 });

    const snapshot = await loadStudyWeather({ collapsed: false, city: '上海', place: null });

    expect(urls).toEqual([`${WEATHER_ENDPOINT}?city=%E4%B8%8A%E6%B5%B7`]);
    expect(geoCalls).toHaveLength(0);
    expect(snapshot.placeToStore).toBeNull(); // 手动城市不写进自动定位缓存
  });

  it('有未过期的自动定位缓存：直接用坐标，不再请求设备定位', async () => {
    const urls = stubFetch();
    const geoCalls = stubGeolocation({ latitude: 1, longitude: 2 });
    const place = {
      name: '上海', latitude: 31.2304, longitude: 121.4737,
      source: 'device' as const, at: Date.now(),
    };

    const snapshot = await loadStudyWeather({ collapsed: false, city: null, place });

    expect(urls).toEqual([`${WEATHER_ENDPOINT}?lat=31.2304&lon=121.4737`]);
    expect(geoCalls).toHaveLength(0);
    expect(snapshot.outcome.ok).toBe(true);
  });

  it('无缓存时走设备定位，并把结果写回缓存供下次秒开', async () => {
    const urls = stubFetch();
    const geoCalls = stubGeolocation({ latitude: 31.2304, longitude: 121.4737 });

    const snapshot = await loadStudyWeather({ collapsed: false, city: null, place: null });

    expect(geoCalls).toHaveLength(1);
    expect(urls).toEqual([`${WEATHER_ENDPOINT}?lat=31.2304&lon=121.4737`]);
    expect(snapshot.placeToStore).toMatchObject({ name: '上海', source: 'device' });
  });

  it('设备定位不可用时退到后端 IP 兜底（不带任何参数）', async () => {
    const urls = stubFetch();
    stubGeolocation(null);

    const snapshot = await loadStudyWeather({ collapsed: false, city: null, place: null });

    expect(urls).toEqual([WEATHER_ENDPOINT]);
    expect(snapshot.outcome.ok).toBe(true);
  });

  it('relocate 时忽略未过期缓存，重新定位（「重新定位」按钮）', async () => {
    const urls = stubFetch();
    stubGeolocation({ latitude: 35.6895, longitude: 139.6917 });
    const place = {
      name: '上海', latitude: 31.2304, longitude: 121.4737,
      source: 'device' as const, at: Date.now(),
    };

    await loadStudyWeather({ collapsed: false, city: null, place }, { relocate: true });

    expect(urls).toEqual([`${WEATHER_ENDPOINT}?lat=35.6895&lon=139.6917`]);
  });

  it('缓存过期时自动重新定位', async () => {
    const urls = stubFetch();
    stubGeolocation({ latitude: 35.6895, longitude: 139.6917 });
    const stale = {
      name: '上海', latitude: 31.2304, longitude: 121.4737,
      source: 'device' as const, at: Date.now() - PLACE_MAX_AGE_MS - 1000,
    };

    await loadStudyWeather({ collapsed: false, city: null, place: stale });

    expect(urls).toEqual([`${WEATHER_ENDPOINT}?lat=35.6895&lon=139.6917`]);
  });

  it('定位失败时返回可用的占位信息，绝不抛给页面', async () => {
    stubFetch({ ok: false, stage: 'location', message: '未能确定当前位置' });
    stubGeolocation(null);

    const snapshot = await loadStudyWeather({ collapsed: false, city: null, place: null });

    expect(snapshot.outcome.ok).toBe(false);
    expect(snapshot.placeToStore).toBeNull();
  });

  it('传入 endpoint 后按该路径请求（course 页走 /api/weather）', async () => {
    const urls = stubFetch();
    await loadStudyWeather(
      { collapsed: false, city: '上海', place: null },
      { endpoint: COURSE_WEATHER_ENDPOINT },
    );
    expect(urls).toEqual([`${COURSE_WEATHER_ENDPOINT}?city=%E4%B8%8A%E6%B5%B7`]);
  });
});
