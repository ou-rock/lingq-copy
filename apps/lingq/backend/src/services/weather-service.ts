/**
 * 学习页元信息服务（天气 + 城市）——reader 与 course 两个学习页共用同一套数据来源。
 *
 * 全部数据源免密钥，且全部经统一出站层 egressFetch（LANGROCK_EGRESS 决定 direct/proxy/auto）：
 *   · Open-Meteo  /v1/forecast              当前天气（timezone=auto 顺带给出当地时区）
 *   · Open-Meteo  geocoding /v1/search      城市名 → 坐标（手动指定城市）
 *   · BigDataCloud reverse-geocode-client   坐标 → 城市名（设备定位，免密钥客户端端点）
 *   · ipwho.is/<ip>                         公网 IP → 城市（拿不到设备定位时的兜底）
 *
 * 降级纪律：任一环节失败只让「该环节」不可用，不向路由层抛异常。页面照常学习，
 * 时钟由前端本地跑，天气/城市缺失时前端展示占位（见 components/shared/StudyMetaBar.tsx）。
 * 隐私：只在设备定位不可用、且请求来自公网 IP 时，才把该 IP 交给 ipwho.is；坐标与城市名
 * 只进内存缓存，不落盘、不写进课程包、不进日志字段（日志只有 component/operation/status）。
 */

import { measureExternal } from '../logging';
import { egressFetch } from '../ai/egress';

const FORECAST_URL = 'https://api.open-meteo.com/v1/forecast';
const GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search';
const REVERSE_GEOCODE_URL = 'https://api.bigdatacloud.net/data/reverse-geocode-client';
const IP_LOCATE_URL = 'https://ipwho.is/';
const USER_AGENT = 'langRock/1.0 (study meta)';

// 单次上游调用的超时。天气是「锦上添花」的元信息，宁可快点降级也不占住请求。
const REQUEST_TIMEOUT_MS = () => Number(process.env.LANGROCK_WEATHER_TIMEOUT_MS) || 8_000;
const WEATHER_TTL_MS = () => Number(process.env.LANGROCK_WEATHER_TTL_MS) || 10 * 60 * 1000;
// 失败短缓存：上游修好后不该让用户在 10 分钟内一直看同一条失败。
const FAILURE_TTL_MS = 60 * 1000;
// 地名/IP 解析比天气稳定得多，缓存更久。
const PLACE_TTL_MS = 24 * 60 * 60 * 1000;
const IP_TTL_MS = 30 * 60 * 1000;
const MAX_CACHE_ENTRIES = 200;

export type LocationSource = 'city' | 'device' | 'ip';

export interface StudyPlace {
  name: string;
  admin1?: string | null;
  country?: string | null;
  latitude: number;
  longitude: number;
  source: LocationSource;
}

export interface StudyWeather {
  code: number;
  summary: string;
  icon: string;
  temperatureC: number;
  apparentTemperatureC: number | null;
  humidity: number | null;
  windKph: number | null;
  isDay: boolean;
  observedAt: string | null;
}

export type StudyWeatherResult =
  | { ok: true; place: StudyPlace; timezone: string | null; weather: StudyWeather; fetchedAt: string }
  | { ok: false; stage: 'location' | 'weather'; message: string; place?: StudyPlace };

export interface StudyWeatherQuery {
  /** 手动指定的城市名（优先级最高）。 */
  city?: string | null;
  /** 设备定位坐标（浏览器 geolocation）。 */
  latitude?: number | null;
  longitude?: number | null;
  /** 请求方公网 IP；仅在坐标与城市都缺失时用于兜底定位。 */
  clientIp?: string | null;
}

/* ------------------------------- 天气码文案 ------------------------------- */

// WMO weather interpretation codes（Open-Meteo current_weather.weather_code）。
// 文案与图标都在后端定稿，reader 与 course 因此不可能各说一套。
const WEATHER_CODES: Record<number, [summary: string, day: string, night: string]> = {
  0: ['晴', '☀️', '🌙'],
  1: ['大致晴朗', '🌤️', '🌙'],
  2: ['局部多云', '⛅', '☁️'],
  3: ['阴', '☁️', '☁️'],
  45: ['雾', '🌫️', '🌫️'],
  48: ['雾凇', '🌫️', '🌫️'],
  51: ['小毛毛雨', '🌦️', '🌧️'],
  53: ['毛毛雨', '🌦️', '🌧️'],
  55: ['大毛毛雨', '🌧️', '🌧️'],
  56: ['冻毛毛雨', '🌧️', '🌧️'],
  57: ['强冻毛毛雨', '🌧️', '🌧️'],
  61: ['小雨', '🌦️', '🌧️'],
  63: ['中雨', '🌧️', '🌧️'],
  65: ['大雨', '🌧️', '🌧️'],
  66: ['冻雨', '🌧️', '🌧️'],
  67: ['强冻雨', '🌧️', '🌧️'],
  71: ['小雪', '🌨️', '🌨️'],
  73: ['中雪', '🌨️', '🌨️'],
  75: ['大雪', '❄️', '❄️'],
  77: ['雪粒', '🌨️', '🌨️'],
  80: ['小阵雨', '🌦️', '🌧️'],
  81: ['阵雨', '🌧️', '🌧️'],
  82: ['强阵雨', '⛈️', '⛈️'],
  85: ['小阵雪', '🌨️', '🌨️'],
  86: ['阵雪', '❄️', '❄️'],
  95: ['雷阵雨', '⛈️', '⛈️'],
  96: ['雷阵雨伴冰雹', '⛈️', '⛈️'],
  99: ['强雷阵雨伴冰雹', '⛈️', '⛈️'],
};

export function describeWeatherCode(code: number, isDay: boolean): { summary: string; icon: string } {
  const entry = WEATHER_CODES[code];
  if (!entry) return { summary: '未知天气', icon: '🌡️' };
  return { summary: entry[0], icon: isDay ? entry[1] : entry[2] };
}

/* --------------------------------- 缓存层 --------------------------------- */

interface CacheEntry {
  value: unknown;
  expires: number;
}

const cache = new Map<string, CacheEntry>();
const pending = new Map<string, Promise<unknown>>();

function evict(now: number): void {
  if (cache.size <= MAX_CACHE_ENTRIES) return;
  for (const [key, entry] of cache) {
    if (entry.expires <= now) cache.delete(key);
  }
  // 仍然超限：按插入顺序丢最旧的（Map 保序），保证有界。
  for (const key of cache.keys()) {
    if (cache.size <= MAX_CACHE_ENTRIES) break;
    cache.delete(key);
  }
}

/** 带 TTL 与 in-flight 去重的读取；ttlFor 让成功/失败结果各走各的保鲜期。 */
async function cached<T>(key: string, ttlFor: (value: T) => number, produce: () => Promise<T>): Promise<T> {
  const now = Date.now();
  const hit = cache.get(key);
  if (hit) {
    if (hit.expires > now) return hit.value as T;
    cache.delete(key);
  }
  const flying = pending.get(key);
  if (flying) return flying as Promise<T>;

  const task = produce()
    .then((value) => {
      evict(Date.now());
      cache.set(key, { value, expires: Date.now() + ttlFor(value) });
      return value;
    })
    .finally(() => {
      pending.delete(key);
    });
  pending.set(key, task);
  return task;
}

/** 测试钩子：清空内存缓存（每个用例都要从干净状态出发）。 */
export function clearWeatherCaches(): void {
  cache.clear();
  pending.clear();
}

/* ------------------------------- 上游调用 ------------------------------- */

type Fetched = { data: Record<string, unknown> } | { error: string };

async function fetchJson(component: string, operation: string, url: string): Promise<Fetched> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS());
  try {
    return await measureExternal(component, operation, async (noteStatus, noteFailure) => {
      // 天气是每 10 分钟一次的高频出站，且与 AI 连通性诊断无关：recordLast:false 让它
      // 不占用 getLastEgress() 那个单一全局槽，免得设置页的出口可视化被天气域名长期霸占。
      const response = await egressFetch(url, {
        signal: controller.signal,
        headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      }, { recordLast: false });
      noteStatus(response.status);
      if (!response.ok) {
        noteFailure();
        return { error: `上游返回 HTTP ${response.status}` } as Fetched;
      }
      const data = await response.json().catch(() => null) as Record<string, unknown> | null;
      if (!data || typeof data !== 'object') {
        noteFailure();
        return { error: '上游返回了非 JSON 内容' } as Fetched;
      }
      return { data } as Fetched;
    });
  } catch (err) {
    // 网络失败/超时/中止一律降级：对外只说「不可用」，细节在 getLastEgress() 与日志里。
    const reason = controller.signal.aborted ? '请求超时' : String((err as Error)?.message || err);
    return { error: reason };
  } finally {
    clearTimeout(timer);
  }
}

function number(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function text(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function coordKey(latitude: number, longitude: number): string {
  // 两位小数 ≈ 1.1km，足够区分城市，又不会因为 GPS 抖动打穿缓存。
  return `${latitude.toFixed(2)},${longitude.toFixed(2)}`;
}

/* --------------------------- 城市名 → 坐标（手动） --------------------------- */

interface Geocoded {
  place: StudyPlace | null;
  error?: string;
}

async function geocodeCity(city: string): Promise<Geocoded> {
  const url = `${GEOCODE_URL}?name=${encodeURIComponent(city)}&count=1&language=zh&format=json`;
  const result = await cached<Geocoded>(
    `geocode:${city.trim().toLowerCase()}`,
    (value) => (value.place ? PLACE_TTL_MS : FAILURE_TTL_MS),
    async () => {
      const fetched = await fetchJson('weather', 'geocode', url);
      if ('error' in fetched) return { place: null, error: fetched.error };
      const results = fetched.data.results;
      const first = Array.isArray(results) ? results[0] as Record<string, unknown> : null;
      const latitude = number(first?.latitude);
      const longitude = number(first?.longitude);
      if (!first || latitude === null || longitude === null) {
        return { place: null, error: '没有找到该城市' };
      }
      return {
        place: {
          name: text(first.name) || city.trim(),
          admin1: text(first.admin1),
          country: text(first.country),
          latitude,
          longitude,
          source: 'city',
        },
      };
    },
  );
  return result;
}

/* ------------------------- 坐标 → 城市名（设备定位） ------------------------- */

async function reverseGeocode(latitude: number, longitude: number): Promise<string | null> {
  const url = `${REVERSE_GEOCODE_URL}?latitude=${encodeURIComponent(latitude.toFixed(4))}`
    + `&longitude=${encodeURIComponent(longitude.toFixed(4))}&localityLanguage=zh`;
  return cached<string | null>(
    `reverse:${coordKey(latitude, longitude)}`,
    (value) => (value ? PLACE_TTL_MS : FAILURE_TTL_MS),
    async () => {
      const fetched = await fetchJson('weather', 'reverse-geocode', url);
      if ('error' in fetched) return null;
      // BigDataCloud 客户端端点：city 可能为空（郊区/小镇），依次回落。
      return text(fetched.data.city)
        || text(fetched.data.locality)
        || text(fetched.data.principalSubdivision)
        || text(fetched.data.countryName)
        || null;
    },
  );
}

/* ------------------------------ IP → 城市（兜底） ------------------------------ */

interface IpLocated {
  place: StudyPlace | null;
  error?: string;
}

async function locateByIp(ip: string): Promise<IpLocated> {
  return cached<IpLocated>(
    `ip:${ip}`,
    (value) => (value.place ? IP_TTL_MS : FAILURE_TTL_MS),
    async () => {
      const fetched = await fetchJson('weather', 'ip-locate', `${IP_LOCATE_URL}${encodeURIComponent(ip)}`);
      if ('error' in fetched) return { place: null, error: fetched.error };
      const data = fetched.data;
      if (data.success === false) return { place: null, error: 'IP 定位不可用' };
      const latitude = number(data.latitude);
      const longitude = number(data.longitude);
      if (latitude === null || longitude === null) return { place: null, error: 'IP 定位不可用' };
      return {
        place: {
          name: text(data.city) || text(data.region) || text(data.country) || '当前位置',
          admin1: text(data.region),
          country: text(data.country),
          latitude,
          longitude,
          source: 'ip',
        },
      };
    },
  );
}

/* --------------------------------- 天气 --------------------------------- */

interface Forecast {
  weather: StudyWeather | null;
  timezone: string | null;
  /** 真正出站拿到数据的时间；命中缓存时保持原值，前端据此显示「多久之前更新」。 */
  fetchedAt: string;
  error?: string;
}

async function fetchForecast(place: StudyPlace): Promise<Forecast> {
  const params = new URLSearchParams({
    latitude: place.latitude.toFixed(4),
    longitude: place.longitude.toFixed(4),
    current: 'temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m,is_day',
    timezone: 'auto',
  });
  return cached<Forecast>(
    `forecast:${coordKey(place.latitude, place.longitude)}`,
    (value) => (value.weather ? WEATHER_TTL_MS() : FAILURE_TTL_MS),
    async () => {
      const fetchedAt = new Date().toISOString();
      const fetched = await fetchJson('weather', 'forecast', `${FORECAST_URL}?${params.toString()}`);
      if ('error' in fetched) return { weather: null, timezone: null, fetchedAt, error: fetched.error };
      const current = fetched.data.current as Record<string, unknown> | undefined;
      const code = number(current?.weather_code);
      const temperatureC = number(current?.temperature_2m);
      if (!current || code === null || temperatureC === null) {
        return {
          weather: null,
          timezone: text(fetched.data.timezone),
          fetchedAt,
          error: '天气数据不完整',
        };
      }
      const isDay = current.is_day !== 0;
      const described = describeWeatherCode(code, isDay);
      return {
        timezone: text(fetched.data.timezone),
        fetchedAt,
        weather: {
          code,
          summary: described.summary,
          icon: described.icon,
          temperatureC,
          apparentTemperatureC: number(current.apparent_temperature),
          humidity: number(current.relative_humidity_2m),
          // Open-Meteo 默认风速单位 km/h。
          windKph: number(current.wind_speed_10m),
          isDay,
          observedAt: text(current.time),
        },
      };
    },
  );
}

/* -------------------------------- 对外入口 -------------------------------- */

/**
 * 解析出学习页要展示的「城市 + 当前天气」。
 * 位置来源优先级：手动城市 > 设备坐标 > 请求方公网 IP。
 * 永不抛异常：失败以 { ok: false, stage } 返回，stage 指明是「定位」还是「天气」失败。
 */
export async function getStudyWeather(query: StudyWeatherQuery): Promise<StudyWeatherResult> {
  let place: StudyPlace | null = null;
  let locationError = '未能确定当前位置';

  const city = typeof query.city === 'string' ? query.city.trim() : '';
  if (city) {
    const geocoded = await geocodeCity(city.slice(0, 60));
    place = geocoded.place;
    if (!place) locationError = geocoded.error || '没有找到该城市';
  } else if (
    typeof query.latitude === 'number' && Number.isFinite(query.latitude)
    && typeof query.longitude === 'number' && Number.isFinite(query.longitude)
  ) {
    const name = await reverseGeocode(query.latitude, query.longitude);
    place = {
      name: name || `${query.latitude.toFixed(2)}, ${query.longitude.toFixed(2)}`,
      latitude: query.latitude,
      longitude: query.longitude,
      source: 'device',
    };
  } else if (query.clientIp) {
    const located = await locateByIp(query.clientIp);
    place = located.place;
    if (!place) locationError = located.error || 'IP 定位不可用';
  }

  if (!place) return { ok: false, stage: 'location', message: locationError };

  const forecast = await fetchForecast(place);
  if (!forecast.weather) {
    return { ok: false, stage: 'weather', message: forecast.error || '天气数据获取失败', place };
  }

  return {
    ok: true,
    place,
    timezone: forecast.timezone,
    weather: forecast.weather,
    fetchedAt: forecast.fetchedAt,
  };
}
