// @vitest-environment jsdom
/**
 * 学习页元信息条（StudyMetaBar）组件回归：
 * reader 与 course 共用这一个组件，所以「一致的表现」在这里一次性守住——
 * 天气/城市/时间三件套、时间每秒走、收起态持久化、换城立即刷新、失败只降级不卡死。
 */
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import StudyMetaBar, { StudyMetaClock } from './StudyMetaBar';
import { COURSE_WEATHER_ENDPOINT, WEATHER_ENDPOINT, WEATHER_REFRESH_MS, formatStudyTime, resolveLearnerTimeZone } from '../../utils/study-meta';

const STORAGE_KEY = 'langrock.study-meta';
/** 期望值跟着本机时区走，测试因此在任何 TZ（本地 UTC+8 / CI UTC）下都成立。 */
const expectedClock = (iso: string) => formatStudyTime(new Date(iso), resolveLearnerTimeZone());

const okPayload = {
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
};

let root: Root;
let host: HTMLDivElement;
const urls: string[] = [];

/** 装 fetch 桩：默认成功；传 payload/status 可模拟降级。 */
function stubWeather(payload: unknown = okPayload, status = 200) {
  urls.length = 0;
  vi.stubGlobal('fetch', vi.fn(async (input: unknown) => {
    urls.push(String(input));
    return new Response(JSON.stringify(payload), {
      status,
      headers: { 'content-type': 'application/json' },
    });
  }));
}

async function mount(props: { weatherEndpoint?: string } = {}) {
  await act(async () => {
    root.render(<StudyMetaBar {...props} />);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function settle(ms = 0) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function click(selector: string) {
  const target = host.querySelector<HTMLElement>(selector);
  if (!target) throw new Error(`找不到元素：${selector}`);
  act(() => {
    target.click();
  });
}

const clockText = () => host.querySelector('[data-testid="study-meta-clock"]')?.textContent ?? '';

beforeEach(() => {
  localStorage.clear();
  urls.length = 0;
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-03T06:00:00.000Z'));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  // 组件在没有定位能力的浏览器里也必须能跑：直接判定为「无设备定位」。
  Object.defineProperty(navigator, 'geolocation', { configurable: true, value: undefined });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe('三件套展示', () => {
  it('同时显示天气、城市与时间', async () => {
    stubWeather();
    await mount();

    const text = host.textContent ?? '';
    expect(text).toContain('晴');
    expect(text).toContain('12°C');
    expect(text).toContain('上海');
    expect(clockText()).toBe(expectedClock('2026-12-03T06:00:00.000Z'));
    expect(urls).toEqual([WEATHER_ENDPOINT]);
  });

  it('时间按学习者时区每秒更新', async () => {
    stubWeather();
    await mount();

    const first = clockText();
    await settle(1000);
    const second = clockText();
    await settle(1000);

    expect(first).not.toBe(second);
    expect(second).not.toBe(clockText());
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('天气不按秒刷新：一秒一次的是时间，天气要等刷新间隔', async () => {
    stubWeather();
    await mount();
    expect(urls).toHaveLength(1);

    await settle(5000);
    expect(urls).toHaveLength(1);

    await settle(WEATHER_REFRESH_MS);
    expect(urls).toHaveLength(2);
  });

  it('页面重新可见时立刻纠正时间，不停在旧值', async () => {
    stubWeather();
    await mount();

    // 模拟标签页被冻结 90 秒后回到前台。
    vi.setSystemTime(new Date('2026-12-03T06:01:30.000Z'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
    await settle(1000);
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });

    expect(clockText()).toBe(formatStudyTime(new Date(), resolveLearnerTimeZone()));
  });
});

describe('降级', () => {
  it('天气接口挂掉时给出占位，时间照跑', async () => {
    stubWeather({ ok: false, stage: 'weather', message: '上游返回 HTTP 503', place: okPayload.place });
    await mount();

    const text = host.textContent ?? '';
    expect(text).toContain('天气暂不可用');
    expect(text).toContain('上海'); // 城市仍然展示
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('连位置都拿不到时只提示位置未获取，页面不卡死', async () => {
    stubWeather({ ok: false, stage: 'location', message: '未能确定当前位置' });
    await mount();

    expect(host.textContent).toContain('位置未获取');
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('接口返回无法识别的内容（例如网关 404 页面）也只降级', async () => {
    stubWeather({});
    await mount();

    expect(host.textContent).toContain('天气暂不可用');
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('定期刷新撞上瞬时失败时，不把已经显示着的城市一起抹掉', async () => {
    stubWeather();
    await mount();
    expect(host.textContent).toContain('上海');

    // 10 分钟后的定期刷新正好赶上后端重启/网络抖动，且响应里没有 place。
    stubWeather({ ok: false, stage: 'weather', message: '上游返回 HTTP 503' });
    await settle(WEATHER_REFRESH_MS);

    expect(host.textContent).toContain('上海');        // 城市保留
    expect(host.textContent).toContain('天气暂不可用'); // 只降级天气
    expect(host.textContent).toContain('上游返回 HTTP 503'); // 原因可见，不是黑箱
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
  });

  it('城市查不到时把后端给的可操作原因显示出来', async () => {
    stubWeather({ ok: false, stage: 'location', message: '没有找到该城市' });
    await mount();

    expect(host.textContent).toContain('位置未获取');
    expect(host.textContent).toContain('没有找到该城市');
  });
});

describe('收起', () => {
  it('收起后变成小胶囊，只留图标/气温/时间，且状态写入 localStorage', async () => {
    stubWeather();
    await mount();
    expect(host.querySelector('.study-meta-bar')).not.toBeNull();

    click('[data-testid="study-meta-toggle"]');
    await settle();

    expect(host.querySelector('.study-meta-bar')).toBeNull();
    expect(host.querySelector('.study-meta-pill')).not.toBeNull();
    expect(host.textContent).not.toContain('上海');
    expect(clockText()).toMatch(/^\d{2}:\d{2}:\d{2}$/);
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').collapsed).toBe(true);
  });

  it('收起状态在重新挂载（刷新）后仍保持，时间不停在旧值', async () => {
    stubWeather();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ collapsed: true }));
    await mount();

    expect(host.querySelector('.study-meta-pill')).not.toBeNull();
    expect(clockText()).toBe(expectedClock('2026-12-03T06:00:00.000Z'));
    await settle(1000);
    expect(clockText()).toBe(expectedClock('2026-12-03T06:00:01.000Z'));
  });

  it('点胶囊可以展开回来', async () => {
    stubWeather();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ collapsed: true }));
    await mount();

    click('.study-meta-pill');
    await settle();

    expect(host.querySelector('.study-meta-bar')).not.toBeNull();
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').collapsed).toBe(false);
  });
});

describe('手动指定城市', () => {
  it('换城市后立即用新城市重新请求，并持久化', async () => {
    stubWeather();
    await mount();
    expect(urls).toEqual([WEATHER_ENDPOINT]);

    // 打开编辑器 → 输入城市 → 提交
    act(() => {
      host.querySelectorAll<HTMLElement>('.study-meta-actions button')[0].click();
    });
    await settle();
    const input = host.querySelector<HTMLInputElement>('.study-meta-editor input');
    expect(input).not.toBeNull();
    await act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value')?.set;
      setValue?.call(input, 'Tokyo');
      input!.dispatchEvent(new Event('input', { bubbles: true }));
    });

    stubWeather({
      ...okPayload,
      place: { ...okPayload.place, name: 'Tokyo', country: 'Japan', source: 'city' },
    });
    await act(async () => {
      host.querySelector<HTMLFormElement>('.study-meta-editor')!
        .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(urls.at(-1)).toBe(`${WEATHER_ENDPOINT}?city=Tokyo`);
    expect(host.textContent).toContain('Tokyo');
    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').city).toBe('Tokyo');
  });

  it('已指定城市时，重新挂载直接按城市请求（不再走设备定位）', async () => {
    stubWeather({
      ...okPayload,
      place: { ...okPayload.place, name: 'Tokyo', source: 'city' },
    });
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ city: 'Tokyo' }));
    await mount();

    expect(urls).toEqual([`${WEATHER_ENDPOINT}?city=Tokyo`]);
    expect(host.textContent).toContain('Tokyo');
    expect(host.textContent).toContain('手动指定');
  });

  it('「用我的位置」清掉手动城市并立即重新定位', async () => {
    stubWeather();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ city: 'Tokyo' }));
    await mount();

    act(() => {
      host.querySelectorAll<HTMLElement>('.study-meta-actions button')[0].click();
    });
    await settle();
    await act(async () => {
      Array.from(host.querySelectorAll<HTMLElement>('.study-meta-editor button'))
        .find((button) => button.textContent === '用我的位置')!.click();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}').city).toBeNull();
    expect(urls.at(-1)).toBe(WEATHER_ENDPOINT);
  });
});

describe('course 入口走 /api/weather', () => {
  it('传入 course 端点后不再打 /reader/api/weather', async () => {
    stubWeather();
    await mount({ weatherEndpoint: COURSE_WEATHER_ENDPOINT });
    expect(urls).toEqual([COURSE_WEATHER_ENDPOINT]);
    expect(host.textContent).toContain('上海');
  });
});

describe('沉浸模式小时钟（StudyMetaClock）', () => {
  it('只显示时间，没有天气/城市条，且每秒更新、回到页面立刻纠正', async () => {
    await act(async () => {
      root.render(<StudyMetaClock testId="study-meta-zen-clock" />);
      await vi.advanceTimersByTimeAsync(0);
    });

    const clock = () => host.querySelector('[data-testid="study-meta-zen-clock"]')?.textContent ?? '';
    expect(clock()).toBe(expectedClock('2026-12-03T06:00:00.000Z'));
    expect(host.textContent).not.toContain('天气');
    expect(host.textContent).not.toContain('上海');
    expect(host.querySelector('[data-testid="study-meta"]')).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(clock()).toBe(expectedClock('2026-12-03T06:00:01.000Z'));

    vi.setSystemTime(new Date('2026-12-03T06:05:00.000Z'));
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(clock()).toBe(expectedClock('2026-12-03T06:05:00.000Z'));
  });
});

