'use strict';

const { createHistogram, monitorEventLoopDelay, performance } = require('node:perf_hooks');

const maxMicros = 86_400_000_000;
const round = (value) => Math.round(value * 1000) / 1000;
const durationQuantile = (histogram, percentile, unit) =>
  histogram.count ? round(histogram.percentile(percentile) / unit) : undefined;

function requestCounts() {
  return {
    count: 0,
    rejectedCount: 0,
    failedCount: 0,
    abortedCount: 0,
    latency: createHistogram({ highest: maxMicros, figures: 2 }),
  };
}

function recordRequest(stats, duration, status, aborted) {
  stats.count++;
  if (aborted) stats.abortedCount++;
  else if (status >= 500) stats.failedCount++;
  else if (status >= 400) stats.rejectedCount++;
  stats.latency.record(Math.min(maxMicros, Math.max(1, Math.round(duration * 1000))));
}

function fields(stats) {
  const { latency, ...counts } = stats;
  return {
    ...counts,
    p50Ms: durationQuantile(latency, 50, 1000),
    p95Ms: durationQuantile(latency, 95, 1000),
    p99Ms: durationQuantile(latency, 99, 1000),
  };
}

function createPerformanceWindow(log) {
  if (/^(0|off|false)$/i.test(process.env.OBS_ENABLED || '')) return undefined;
  if (process.env.OBS_LOG_LEVEL === 'silent') return undefined;
  const setting = Number(process.env.OBS_WINDOW_MS || 60_000);
  const intervalMs = Number.isSafeInteger(setting) && setting >= 100 && setting <= 2_147_483_647
    ? setting : 60_000;
  let aggregate = requestCounts();
  const routes = new Map();
  let inFlight = 0;
  let peakInFlight = 0;
  let since = 0;
  let loop;
  let timer;
  let dependencies = newDependencyCounts();

  function newDependencyCounts() {
    return {
      sqlCount: 0, sqlDurationMs: 0, sqlFailedCount: 0,
      externalCount: 0, externalDurationMs: 0, externalFailedCount: 0,
    };
  }

  function flush() {
    const now = performance.now();
    const durationMs = round(now - since);
    if (aggregate.count || inFlight || dependencies.sqlCount || dependencies.externalCount) {
      log.info('METRICS_WINDOW', {
        ...fields(aggregate),
        ...dependencies,
        durationMs,
        requestsPerSecond: durationMs > 0 ? round(aggregate.count * 1000 / durationMs) : 0,
        inFlight,
        peakInFlight,
        eventLoopP95Ms: durationQuantile(loop, 95, 1e6),
        eventLoopP99Ms: durationQuantile(loop, 99, 1e6),
      });
      for (const { route, method, stats } of routes.values()) {
        log.info('METRICS_ROUTE', { route, method, durationMs, ...fields(stats) });
      }
    }
    since = now;
    aggregate = requestCounts();
    dependencies = newDependencyCounts();
    routes.clear();
    peakInFlight = inFlight;
    loop.reset();
  }

  function begin() {
    if (!timer) {
      since = performance.now();
      loop = monitorEventLoopDelay({ resolution: 20 });
      loop.enable();
      timer = setInterval(flush, intervalMs);
      timer.unref();
    }
    inFlight++;
    peakInFlight = Math.max(peakInFlight, inFlight);
  }

  function complete(method, route, duration, status, aborted) {
    inFlight--;
    recordRequest(aggregate, duration, status, aborted);
    const key = method + ' ' + route;
    if (!routes.has(key)) {
      if (routes.size >= 100) return;
      routes.set(key, { method, route, stats: requestCounts() });
    }
    recordRequest(routes.get(key).stats, duration, status, aborted);
  }

  function dependency(kind, duration, failed) {
    dependencies[kind + 'Count']++;
    dependencies[kind + 'DurationMs'] += duration;
    if (failed) dependencies[kind + 'FailedCount']++;
  }

  return { begin, complete, dependency };
}

module.exports = { createPerformanceWindow };
