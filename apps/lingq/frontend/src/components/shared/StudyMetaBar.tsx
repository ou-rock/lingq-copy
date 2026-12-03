/**
 * 学习页元信息条：天气 + 城市 + 当前时间（LRC-1）。
 *
 * reader（pages/ReaderPage.tsx）与 course（course/views/LessonView.tsx、VideoLearnView.tsx）
 * 共用这一个组件与同一套数据层（utils/study-meta.ts）。天气接口按入口分开：
 * reader 走 /reader/api/weather，course 走 /api/weather（独立部署与经网关都能用）。
 * 样式令牌挂在共享的 styles/learning-material.css 上，两个入口都已经引入它，
 * 各自按 data-material-surface 换肤。沉浸（zen）模式不显示完整条，只在顶栏放一个小时钟
 *（见导出的 StudyMetaClock）。
 *
 * 硬约束：
 *   · 时钟只在本地跑，直接写 DOM（不 setState），断网/后端挂掉也照样每秒更新；
 *   · 天气定期刷新（10 分钟）+ 换城/重新定位时立即刷新，绝不按秒刷；
 *   · 收起态是一个固定定位的小胶囊，不参与布局，因此不挤占学习内容；
 *   · 任何失败只降级成占位文案，不抛错、不阻塞学习流程。
 */

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  type StudyWeatherOutcome,
  WEATHER_REFRESH_MS,
  fetchStudyWeather,
  formatStudyDate,
  formatStudyTime,
  geolocationGranted,
  isSamePlace,
  loadStudyMeta,
  WEATHER_ENDPOINT,
  loadStudyWeather,
  requestDevicePosition,
  resolveLearnerTimeZone,
  saveStudyMeta,
  toStoredPlace,
  type StoredPlace,
} from '../../utils/study-meta';

type Status = 'loading' | 'ready' | 'partial' | 'unavailable';

interface ViewState {
  status: Status;
  outcome: StudyWeatherOutcome | null;
}

/** 失败后的重试窗口：后端的失败缓存只有 60s，前端不该把错误挂满整个刷新间隔。 */
const FAILURE_RETRY_MS = 60_000;

const SOURCE_LABEL: Record<string, string> = {
  city: '手动指定',
  device: '设备定位',
  ip: 'IP 定位',
};

function toView(outcome: StudyWeatherOutcome): ViewState {
  if (outcome.ok) return { status: 'ready', outcome };
  if (outcome.place) return { status: 'partial', outcome };
  return { status: 'unavailable', outcome };
}

/**
 * 一次瞬时失败（后端重启、网络抖一下、撞上 429）不该把已经显示着的城市也一起抹掉：
 * 手上还有旧 place 就保留它，只把天气降级。
 */
function mergeView(previous: ViewState, outcome: StudyWeatherOutcome): ViewState {
  if (outcome.ok || outcome.place) return toView(outcome);
  const kept = previous.outcome?.place;
  if (!kept) return toView(outcome);
  return { status: 'partial', outcome: { ...outcome, place: kept } };
}

export interface StudyMetaClockProps {
  className?: string;
  /** 默认 study-meta-clock，zen 顶栏传入 study-meta-zen-clock 以免和完整条的测试钩子撞车。 */
  testId?: string;
}

/**
 * 只显示学习者时区的当前时间：每秒直接写 DOM，回到页面立刻纠正到当前值。
 * 给 reader 沉浸（zen）顶栏用；不展示天气/城市，尽量不挤占正文。
 */
export function StudyMetaClock({ className, testId = 'study-meta-clock' }: StudyMetaClockProps) {
  const timeRef = useRef<HTMLTimeElement | null>(null);
  const timeZoneRef = useRef<string>(resolveLearnerTimeZone());

  const paintClock = useCallback(() => {
    const now = new Date();
    if (timeRef.current) {
      timeRef.current.dateTime = now.toISOString();
      timeRef.current.textContent = formatStudyTime(now, timeZoneRef.current);
    }
  }, []);

  useLayoutEffect(() => {
    paintClock();
    const timer = window.setInterval(paintClock, 1000);
    return () => window.clearInterval(timer);
  }, [paintClock]);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      timeZoneRef.current = resolveLearnerTimeZone();
      paintClock();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [paintClock]);

  return (
    <time
      ref={timeRef}
      className={className ?? 'study-meta-time'}
      data-testid={testId}
      title={`学习者时区：${timeZoneRef.current}`}
    >
      --:--:--
    </time>
  );
}

export interface StudyMetaBarProps {
  /** 天气接口路径。reader 默认 /reader/api/weather；course 页传入 /api/weather。 */
  weatherEndpoint?: string;
}

export default function StudyMetaBar({ weatherEndpoint = WEATHER_ENDPOINT }: StudyMetaBarProps) {
  const endpointRef = useRef(weatherEndpoint);
  endpointRef.current = weatherEndpoint;
  const [prefs, setPrefs] = useState(loadStudyMeta);
  const [view, setView] = useState<ViewState>({ status: 'loading', outcome: null });
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');

  const timeRef = useRef<HTMLTimeElement | null>(null);
  const dateRef = useRef<HTMLTimeElement | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const aliveRef = useRef(true);
  const lastFetchRef = useRef(0);
  const timeZoneRef = useRef<string>(resolveLearnerTimeZone());
  const collapsed = prefs.collapsed;

  /* ------------------------------- 时钟：每秒 ------------------------------- */

  const paintClock = useCallback(() => {
    const now = new Date();
    const timeZone = timeZoneRef.current;
    const stamp = now.toISOString();
    if (timeRef.current) {
      timeRef.current.dateTime = stamp;
      timeRef.current.textContent = formatStudyTime(now, timeZone);
    }
    if (dateRef.current) {
      dateRef.current.dateTime = stamp;
      dateRef.current.textContent = formatStudyDate(now, timeZone);
    }
  }, []);

  // useLayoutEffect：首帧就把时间画上，不让用户看见 '--:--:--' 闪一下。
  useLayoutEffect(() => {
    paintClock();
    // 每秒重画一次文本（直接写 DOM，不触发 React 重渲染）。
    const timer = window.setInterval(paintClock, 1000);
    return () => window.clearInterval(timer);
  }, [paintClock, collapsed]);

  /* ------------------------- 天气：定期 + 事件驱动 ------------------------- */

  /**
   * 落一次结果。成功记满刷新间隔；失败只记 FAILURE_RETRY_MS，
   * 这样回到前台时能早点重试，而不是把一条错误挂满 10 分钟。
   */
  const commit = useCallback((outcome: StudyWeatherOutcome, placeToStore: StoredPlace | null) => {
    if (placeToStore) {
      saveStudyMeta({ place: placeToStore });
      setPrefs((previous) => ({ ...previous, place: placeToStore }));
    }
    lastFetchRef.current = outcome.ok
      ? Date.now()
      : Date.now() - (WEATHER_REFRESH_MS - FAILURE_RETRY_MS);
    setView((previous) => mergeView(previous, outcome));
  }, []);

  /** 取一次天气并落缓存位置。abort 掉的请求不写状态（后发者胜）。 */
  const run = useCallback(async (options: { relocate?: boolean; city?: string | null } = {}) => {
    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const current = options.city === undefined
      ? loadStudyMeta()
      : { ...loadStudyMeta(), city: options.city };
    const { outcome, placeToStore } = await loadStudyWeather(current, {
      relocate: options.relocate,
      signal: controller.signal,
      endpoint: endpointRef.current,
    });
    if (!aliveRef.current || controller.signal.aborted) return;
    commit(outcome, placeToStore);
  }, [commit]);

  /**
   * 已授权过定位时，静默核对一次位置：换了城市能自愈，且不会再弹授权框。
   * 没授权过就直接返回——绝不打断学习流程。
   * `isCancelled` 由挂载 effect 提供（StrictMode 双调用时，上一轮的链路必须自己闭嘴）；
   * 每个 await 之后都重新读一次手动城市，避免把用户刚提交的城市覆盖回自动定位。
   */
  const reconcilePlace = useCallback(async (isCancelled: () => boolean) => {
    if (loadStudyMeta().city) return;
    if (!(await geolocationGranted())) return;
    if (isCancelled() || !aliveRef.current || loadStudyMeta().city) return;

    const position = await requestDevicePosition(4000);
    if (isCancelled() || !aliveRef.current || !position) return;
    if (loadStudyMeta().city) return;
    const cached = loadStudyMeta().place;
    if (cached && isSamePlace(cached, position)) return;

    requestRef.current?.abort();
    const controller = new AbortController();
    requestRef.current = controller;
    const outcome = await fetchStudyWeather({
      latitude: position.latitude,
      longitude: position.longitude,
      signal: controller.signal,
      endpoint: endpointRef.current,
    });
    if (isCancelled() || !aliveRef.current || controller.signal.aborted) return;
    if (loadStudyMeta().city) return; // 定位期间用户换了城市：以用户的为准
    commit(outcome, toStoredPlace(outcome));
  }, [commit]);

  useEffect(() => {
    let cancelled = false;
    aliveRef.current = true;
    void (async () => {
      await run();
      if (!cancelled) await reconcilePlace(() => cancelled);
    })();
    const timer = window.setInterval(() => {
      if (!cancelled && document.visibilityState === 'visible') void run();
    }, WEATHER_REFRESH_MS);
    return () => {
      cancelled = true;
      aliveRef.current = false;
      window.clearInterval(timer);
      requestRef.current?.abort();
    };
  }, [run, reconcilePlace]);

  // 离开页面再回来：时间立刻纠正到当前值（不等下一秒），过期的天气顺手补一次。
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      timeZoneRef.current = resolveLearnerTimeZone();
      paintClock();
      if (Date.now() - lastFetchRef.current >= WEATHER_REFRESH_MS) void run();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [paintClock, run]);

  /* --------------------------------- 交互 --------------------------------- */

  const toggleCollapsed = useCallback(() => {
    const next = !collapsed;
    saveStudyMeta({ collapsed: next });
    setPrefs((previous) => ({ ...previous, collapsed: next }));
  }, [collapsed]);

  const openEditor = useCallback(() => {
    setDraft(loadStudyMeta().city ?? '');
    setEditing(true);
  }, []);

  const submitCity = useCallback(async () => {
    const city = draft.trim().slice(0, 60);
    if (!city) return;
    setEditing(false);
    saveStudyMeta({ city });
    setPrefs((previous) => ({ ...previous, city }));
    setView({ status: 'loading', outcome: null });
    await run({ city }); // 换城立即刷新
  }, [draft, run]);

  const useCurrentPlace = useCallback(async () => {
    setEditing(false);
    saveStudyMeta({ city: null, place: null });
    setPrefs((previous) => ({ ...previous, city: null, place: null }));
    setView({ status: 'loading', outcome: null });
    await run({ city: null, relocate: true }); // 位置变化立即刷新
  }, [run]);

  /* --------------------------------- 渲染 --------------------------------- */

  const { outcome, status } = view;
  const place = outcome?.place ?? null;
  const weather = outcome && outcome.ok ? outcome.weather : null;
  const placeTitle = place
    ? [place.name, place.region, place.country].filter(Boolean).join(' · ')
    : '未获取到位置';
  // 后端已经把可操作的原因写进 message（例如「没有找到该城市」），按失败阶段挂到对应槽位。
  const failureMessage = outcome && !outcome.ok ? outcome.message : null;
  const locationHint = status === 'unavailable' ? failureMessage : null;
  const weatherHint = status === 'partial' ? failureMessage : null;
  const fetchedAtLabel = (() => {
    if (!outcome || !outcome.ok) return null;
    const stamp = new Date(outcome.fetchedAt);
    return Number.isNaN(stamp.getTime()) ? null : `更新于 ${stamp.toLocaleTimeString('zh-CN')}`;
  })();
  const weatherTitle = weather
    ? [
      weather.summary,
      `气温 ${weather.temperatureC.toFixed(1)}°C`,
      weather.apparentTemperatureC === null ? null : `体感 ${weather.apparentTemperatureC.toFixed(1)}°C`,
      weather.humidity === null ? null : `湿度 ${weather.humidity}%`,
      weather.windKph === null ? null : `风 ${weather.windKph} km/h`,
      fetchedAtLabel,
    ].filter(Boolean).join(' · ')
    : status === 'loading' ? '正在获取天气…' : (failureMessage || '天气暂时不可用');

  if (collapsed) {
    return (
      <button
        type="button"
        className="study-meta study-meta-pill"
        data-testid="study-meta"
        onClick={toggleCollapsed}
        aria-expanded={false}
        title={`${weatherTitle} · ${placeTitle} · 点击展开`}
      >
        <span className="study-meta-icon" aria-hidden="true">{weather ? weather.icon : '🌡️'}</span>
        {weather && (
          <span className="study-meta-temp">{`${Math.round(weather.temperatureC)}°C`}</span>
        )}
        <time ref={timeRef} className="study-meta-time" data-testid="study-meta-clock">--:--:--</time>
      </button>
    );
  }

  return (
    <div className="study-meta study-meta-bar" data-testid="study-meta">
      <span className="study-meta-weather" data-testid="study-meta-weather" title={weatherTitle}>
        {status === 'loading' && !weather && (
          <>
            <span className="study-meta-icon" aria-hidden="true">⏳</span>
            <span>正在获取天气…</span>
          </>
        )}
        {weather && (
          <>
            <span className="study-meta-icon" aria-hidden="true">{weather.icon}</span>
            <span className="study-meta-temp">{`${Math.round(weather.temperatureC)}°C`}</span>
            <span>{weather.summary}</span>
          </>
        )}
        {!weather && status !== 'loading' && (
          <>
            <span className="study-meta-icon" aria-hidden="true">🌡️</span>
            <span>天气暂不可用</span>
            {weatherHint && <small className="study-meta-detail">{weatherHint}</small>}
          </>
        )}
      </span>

      <span className="study-meta-sep" aria-hidden="true">·</span>

      <span className="study-meta-place" data-testid="study-meta-city" title={placeTitle}>
        <span className="study-meta-icon" aria-hidden="true">📍</span>
        {place ? place.name : '位置未获取'}
        {place && (
          <small className="study-meta-source">{SOURCE_LABEL[place.source] || '自动定位'}</small>
        )}
        {locationHint && <small className="study-meta-detail">{locationHint}</small>}
      </span>

      <span className="study-meta-sep" aria-hidden="true">·</span>

      <span className="study-meta-clock" title={`学习者时区：${timeZoneRef.current}`}>
        <time ref={dateRef} className="study-meta-date">--</time>
        <time ref={timeRef} className="study-meta-time" data-testid="study-meta-clock">--:--:--</time>
      </span>

      <span className="study-meta-actions">
        <button type="button" onClick={openEditor} title="手动指定城市">换城市</button>
        <button
          type="button"
          onClick={() => {
            setView({ status: 'loading', outcome: null });
            void run({ relocate: true });
          }}
          title="按当前位置重新获取"
        >
          重新定位
        </button>
        <button
          type="button"
          onClick={toggleCollapsed}
          aria-expanded
          title="收起天气与时间"
          data-testid="study-meta-toggle"
        >
          收起 ✕
        </button>
      </span>

      {editing && (
        <form
          className="study-meta-editor"
          onSubmit={(event) => {
            event.preventDefault();
            void submitCity();
          }}
        >
          <input
            type="text"
            value={draft}
            maxLength={60}
            autoFocus
            placeholder="输入城市名，例如 上海 / Tokyo / Berlin"
            aria-label="城市名"
            onChange={(event) => setDraft(event.target.value)}
            // 阅读页有全局快捷键，输入时不能让它们抢走按键。
            onKeyDown={(event) => event.stopPropagation()}
          />
          <button type="submit" disabled={!draft.trim()}>确定</button>
          <button type="button" onClick={() => setEditing(false)}>取消</button>
          <button type="button" onClick={() => void useCurrentPlace()} title="清除手动城市，回到自动定位">
            用我的位置
          </button>
        </form>
      )}
    </div>
  );
}
