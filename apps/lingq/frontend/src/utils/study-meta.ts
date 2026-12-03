/**
 * 学习页元信息（天气 / 城市 / 时间）的共用数据层——reader 与 course 两个学习页都走这里，
 * 因此不可能各说一套（LRC-1）。
 *
 * 口径：
 *   · 时间：完全在本地按「学习者时区」跑，不依赖后端、不依赖网络，每秒刷新；
 *   · 天气/城市：前端只打自己的后端（再去 Open-Meteo 等免密钥源），不直连第三方，也不持有任何密钥；
 *     reader 页走 `GET /reader/api/weather`，course 页走 `GET /api/weather`
 *     （独立部署即该路径；经网关时由 course 挂载适配器改写成 /course/api/weather）；
 *   · 位置：手动城市 > 上次解析出的位置（localStorage 缓存） > 设备定位 > 后端 IP 兜底；
 *   · 天气不按秒刷新：挂载时取一次，之后每 10 分钟一次，页面重新可见且已过期时补一次，
 *     手动换城/重新定位时立即刷新；
 *   · 任何失败都只降级为占位文案，绝不抛给页面（学习流程不受影响）。
 */

import { clientDegraded } from './client-log';

/** 网关下 reader 后端的天气接口。 */
export const READER_WEATHER_ENDPOINT = '/reader/api/weather';
/**
 * course 应用自身的天气接口。源码里不写网关前缀：独立部署就是 /api/weather，
 * 经网关时由 course.html 的挂载适配器统一加上 /course。
 */
export const COURSE_WEATHER_ENDPOINT = '/api/weather';
/** 未声明入口时默认走 reader，避免误打到不存在的路径。 */
export const WEATHER_ENDPOINT = READER_WEATHER_ENDPOINT;
/** 天气定期刷新间隔（毫秒）。时间每秒刷新，天气绝不。 */
export const WEATHER_REFRESH_MS = 10 * 60 * 1000;
/** 上次自动定位结果的可用期；超过就在下次加载时重新定位。 */
export const PLACE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** 背景重定位时，位移超过这个角度（约 5.5km）才认为「换了地方」并刷新天气。 */
export const PLACE_MOVE_EPSILON = 0.05;
const STORAGE_KEY = 'langrock.study-meta';

export type LocationSource = 'city' | 'device' | 'ip';

export interface StudyPlace {
  name: string;
  region?: string | null;
  country?: string | null;
  latitude: number | null;
  longitude: number | null;
  source: LocationSource;
}

export interface StudyWeather {
  summary: string;
  icon: string;
  temperatureC: number;
  apparentTemperatureC: number | null;
  humidity: number | null;
  windKph: number | null;
  isDay: boolean;
}

/** 自动定位结果，缓存到 localStorage，让下次进页面立刻有城市可显示。 */
export interface StoredPlace {
  name: string;
  region?: string | null;
  country?: string | null;
  latitude: number;
  longitude: number;
  source: 'device' | 'ip';
  at: number;
}

export interface StudyMetaPrefs {
  collapsed: boolean;
  /** 手动指定的城市名；null 表示「跟随当前位置」。 */
  city: string | null;
  place: StoredPlace | null;
}

export type StudyWeatherOutcome =
  | { ok: true; place: StudyPlace; weather: StudyWeather; fetchedAt: string }
  | { ok: false; message: string; place?: StudyPlace };

const DEFAULT_PREFS: StudyMetaPrefs = { collapsed: false, city: null, place: null };

/* --------------------------------- 偏好存储 --------------------------------- */

function isStoredPlace(value: unknown): value is StoredPlace {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.name === 'string' && !!candidate.name.trim()
    && typeof candidate.latitude === 'number' && Number.isFinite(candidate.latitude)
    && typeof candidate.longitude === 'number' && Number.isFinite(candidate.longitude)
    && (candidate.source === 'device' || candidate.source === 'ip');
}

export function loadStudyMeta(): StudyMetaPrefs {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFS };
    return {
      collapsed: parsed.collapsed === true,
      city: typeof parsed.city === 'string' && parsed.city.trim() ? parsed.city.trim().slice(0, 60) : null,
      place: isStoredPlace(parsed.place) ? parsed.place : null,
    };
  } catch (err) {
    clientDegraded('study_meta', 'load_prefs', 'storage_unavailable', err);
    return { ...DEFAULT_PREFS };
  }
}

export function saveStudyMeta(patch: Partial<StudyMetaPrefs>): StudyMetaPrefs {
  const next: StudyMetaPrefs = { ...loadStudyMeta(), ...patch };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch (err) {
    // 存不下也要继续用内存里的值：收起状态最坏情况是刷新后回到展开态。
    clientDegraded('study_meta', 'save_prefs', 'storage_unavailable', err);
  }
  return next;
}

/* ---------------------------------- 时钟 ---------------------------------- */

const timeFormatters = new Map<string, Intl.DateTimeFormat>();
const dateFormatters = new Map<string, Intl.DateTimeFormat>();

/** 学习者自己的时区（浏览器/系统设置），拿不到时回落 UTC。 */
export function resolveLearnerTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

function formatter(
  cache: Map<string, Intl.DateTimeFormat>,
  timeZone: string,
  options: Intl.DateTimeFormatOptions,
): Intl.DateTimeFormat {
  const key = `${timeZone}|${JSON.stringify(options)}`;
  const hit = cache.get(key);
  if (hit) return hit;
  let created: Intl.DateTimeFormat;
  try {
    created = new Intl.DateTimeFormat('zh-CN', { ...options, timeZone });
  } catch {
    // 极端环境下时区名不被识别：退回浏览器默认时区，时间仍然按学习者本地跑。
    created = new Intl.DateTimeFormat('zh-CN', options);
  }
  cache.set(key, created);
  return created;
}

/** 24 小时制 HH:MM:SS；hourCycle 显式写死，避免个别 ICU 把午夜渲染成 24:00:00。 */
export function formatStudyTime(date: Date, timeZone: string): string {
  return formatter(timeFormatters, timeZone, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).format(date);
}

/** MM/DD 周X —— 收起态不显示，只留在展开态。 */
export function formatStudyDate(date: Date, timeZone: string): string {
  return formatter(dateFormatters, timeZone, {
    month: '2-digit', day: '2-digit', weekday: 'short',
  }).format(date);
}

/* --------------------------------- 设备定位 --------------------------------- */

export interface DevicePosition {
  latitude: number;
  longitude: number;
}

/**
 * 请求一次设备定位。不可用 / 被拒 / 超时一律返回 null（调用方随后走后端 IP 兜底）。
 * maximumAge 让已授权的设备直接回缓存位置，避免每次进页面都等 GPS。
 */
export function requestDevicePosition(timeoutMs = 8000): Promise<DevicePosition | null> {
  return new Promise((resolve) => {
    const geolocation = typeof navigator !== 'undefined' ? navigator.geolocation : undefined;
    if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
      resolve(null);
      return;
    }
    let settled = false;
    let watchdog: ReturnType<typeof setTimeout> | null = null;
    const finish = (value: DevicePosition | null) => {
      if (settled) return;
      settled = true;
      if (watchdog) clearTimeout(watchdog);
      resolve(value);
    };
    // 有些浏览器在拒绝授权时既不回调 success 也不回调 error，这里兜一层。
    watchdog = setTimeout(() => finish(null), timeoutMs + 500);
    try {
      geolocation.getCurrentPosition(
        (position) => {
          const { latitude, longitude } = position.coords;
          if (typeof latitude === 'number' && typeof longitude === 'number'
            && Number.isFinite(latitude) && Number.isFinite(longitude)) {
            finish({ latitude, longitude });
            return;
          }
          finish(null);
        },
        () => finish(null),
        { enableHighAccuracy: false, timeout: timeoutMs, maximumAge: 10 * 60 * 1000 },
      );
    } catch {
      finish(null);
    }
  });
}

/**
 * 用户此前是否已经授权过定位。用于「已经授权就不打扰、静默纠正城市」：
 * 只有返回 true 时才会在后台再问一次位置，绝不主动弹授权框。
 */
export async function geolocationGranted(): Promise<boolean> {
  const permissions = typeof navigator !== 'undefined'
    ? (navigator as Navigator & { permissions?: { query?: (desc: { name: string }) => Promise<{ state: string }> } }).permissions
    : undefined;
  if (!permissions || typeof permissions.query !== 'function') return false;
  try {
    const status = await permissions.query({ name: 'geolocation' });
    return status?.state === 'granted';
  } catch {
    return false;
  }
}

/* -------------------------------- 天气数据源 -------------------------------- */

export interface StudyWeatherQuery {
  city?: string | null;
  latitude?: number | null;
  longitude?: number | null;
  signal?: AbortSignal;
  /** 覆盖默认的天气接口路径；course 页传入 COURSE_WEATHER_ENDPOINT。 */
  endpoint?: string;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** 后端返回的形状在这里一次性收口；任何缺字段都降级成 ok:false，不让脏数据流进 UI。 */
export function normalizeWeatherPayload(payload: unknown): StudyWeatherOutcome {
  if (!payload || typeof payload !== 'object') {
    return { ok: false, message: '天气服务返回了无法识别的内容' };
  }
  const body = payload as Record<string, unknown>;
  const rawPlace = body.place as Record<string, unknown> | undefined;
  const placeName = rawPlace ? text(rawPlace.name) : null;
  const place: StudyPlace | undefined = rawPlace && placeName
    ? {
      name: placeName,
      region: text(rawPlace.admin1),
      country: text(rawPlace.country),
      latitude: num(rawPlace.latitude),
      longitude: num(rawPlace.longitude),
      source: rawPlace.source === 'city' || rawPlace.source === 'ip' ? rawPlace.source : 'device',
    }
    : undefined;

  if (body.ok !== true) {
    return {
      ok: false,
      message: text(body.message) || (body.stage === 'location' ? '未能确定当前位置' : '天气暂时不可用'),
      ...(place ? { place } : {}),
    };
  }

  const rawWeather = body.weather as Record<string, unknown> | undefined;
  const temperatureC = num(rawWeather?.temperatureC);
  const summary = text(rawWeather?.summary);
  if (!place || !rawWeather || temperatureC === null || !summary) {
    return { ok: false, message: '天气数据不完整', ...(place ? { place } : {}) };
  }

  return {
    ok: true,
    place,
    weather: {
      summary,
      icon: text(rawWeather.icon) || '🌡️',
      temperatureC,
      apparentTemperatureC: num(rawWeather.apparentTemperatureC),
      humidity: num(rawWeather.humidity),
      windKph: num(rawWeather.windKph),
      isDay: rawWeather.isDay !== false,
    },
    fetchedAt: text(body.fetchedAt) || new Date().toISOString(),
  };
}

export function buildWeatherUrl(query: StudyWeatherQuery, endpoint: string = WEATHER_ENDPOINT): string {
  const params = new URLSearchParams();
  const city = typeof query.city === 'string' ? query.city.trim() : '';
  if (city) params.set('city', city.slice(0, 60));
  if (typeof query.latitude === 'number' && Number.isFinite(query.latitude)
    && typeof query.longitude === 'number' && Number.isFinite(query.longitude)) {
    params.set('lat', query.latitude.toFixed(4));
    params.set('lon', query.longitude.toFixed(4));
  }
  const search = params.toString();
  return search ? `${endpoint}?${search}` : endpoint;
}

/** 取一次天气。永不抛异常；被中止时返回 message:'aborted'，调用方据此忽略。 */
export async function fetchStudyWeather(query: StudyWeatherQuery): Promise<StudyWeatherOutcome> {
  try {
    const response = await fetch(buildWeatherUrl(query, query.endpoint ?? WEATHER_ENDPOINT), {
      ...(query.signal ? { signal: query.signal } : {}),
      headers: { Accept: 'application/json' },
    });
    if (!response.ok) {
      if (response.status === 429) return { ok: false, message: '天气查询过于频繁，稍后自动重试' };
      return { ok: false, message: `天气服务不可用（HTTP ${response.status}）` };
    }
    return normalizeWeatherPayload(await response.json().catch(() => null));
  } catch (err) {
    if (query.signal?.aborted) return { ok: false, message: 'aborted' };
    clientDegraded('study_meta', 'fetch_weather', 'network_unavailable', err);
    return { ok: false, message: '天气服务不可用（网络）' };
  }
}

/* --------------------------------- 位置编排 --------------------------------- */

export interface StudyMetaSnapshot {
  outcome: StudyWeatherOutcome;
  /** 本次解析出的自动定位结果；null 表示不需要更新缓存。 */
  placeToStore: StoredPlace | null;
}

export function placeIsFresh(place: StoredPlace | null, now: number = Date.now()): boolean {
  return !!place && typeof place.at === 'number' && now - place.at < PLACE_MAX_AGE_MS;
}

/** 把成功结果里的自动定位（device/ip）转成可缓存的位置；手动城市不进这个缓存。 */
export function toStoredPlace(outcome: StudyWeatherOutcome): StoredPlace | null {
  if (!outcome.ok) return null;
  const { source, latitude, longitude } = outcome.place;
  if (source !== 'device' && source !== 'ip') return null;
  if (latitude === null || longitude === null) return null;
  return {
    name: outcome.place.name,
    region: outcome.place.region,
    country: outcome.place.country,
    latitude,
    longitude,
    source,
    at: Date.now(),
  };
}

/**
 * 按优先级解析位置并取天气：
 *   手动城市 → 缓存的自动定位（未过期） → 设备定位 → 后端 IP 兜底。
 * `relocate` 为真时跳过缓存，强制重新定位（「重新定位」按钮）。
 */
export async function loadStudyWeather(
  prefs: StudyMetaPrefs,
  options: { relocate?: boolean; signal?: AbortSignal; endpoint?: string } = {},
): Promise<StudyMetaSnapshot> {
  const { signal, endpoint } = options;

  if (prefs.city) {
    return { outcome: await fetchStudyWeather({ city: prefs.city, signal, endpoint }), placeToStore: null };
  }

  if (!options.relocate && placeIsFresh(prefs.place)) {
    const cached = prefs.place as StoredPlace;
    return {
      outcome: await fetchStudyWeather({
        latitude: cached.latitude, longitude: cached.longitude, signal, endpoint,
      }),
      placeToStore: null,
    };
  }

  const position = await requestDevicePosition();
  if (signal?.aborted) return { outcome: { ok: false, message: 'aborted' }, placeToStore: null };

  if (position) {
    const outcome = await fetchStudyWeather({
      latitude: position.latitude, longitude: position.longitude, signal, endpoint,
    });
    return { outcome, placeToStore: toStoredPlace(outcome) };
  }

  // 设备定位不可用/被拒：交给后端用请求 IP 兜底（内网或回环时后端会直接说定位失败）。
  const outcome = await fetchStudyWeather({ signal, endpoint });
  return { outcome, placeToStore: toStoredPlace(outcome) };
}

/** 两个位置是否算「同一个地方」（约 5.5km 以内）。 */
export function isSamePlace(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): boolean {
  return Math.abs(a.latitude - b.latitude) <= PLACE_MOVE_EPSILON
    && Math.abs(a.longitude - b.longitude) <= PLACE_MOVE_EPSILON;
}
