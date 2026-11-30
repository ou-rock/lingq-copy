'use strict';

const { randomUUID } = require('node:crypto');
const { STATUS_CODES } = require('node:http');
const { AsyncLocalStorage } = require('node:async_hooks');
const { dependencyLabels, isRequestId } = require('./production-log.js');
const { createPerformanceWindow } = require('./performance-window.cjs');
const requestContext = new AsyncLocalStorage();

function threshold(value, fallback) {
  if (!value?.trim()) return fallback;
  const ms = Number(value);
  return Number.isFinite(ms) && ms >= 0 && ms <= Number.MAX_SAFE_INTEGER ? ms : fallback;
}

function milliseconds(nanoseconds) {
  return Math.round(Number(nanoseconds) / 1000) / 1000;
}

function emit(log, level, code, fields) {
  try {
    const result = log[level](code, fields);
    if (result && typeof result.then === 'function') Promise.resolve(result).catch(() => {});
  } catch {
    // Observing a request must preserve the result, even with a custom logger.
  }
}

function recordDependency(context, kind, component, operation, start, failed, statusCode) {
  const elapsed = process.hrtime.bigint() - start;
  const timing = context[kind];
  context.performance?.dependency(kind, milliseconds(elapsed), failed);
  if (!context.closed) {
    timing.count++;
    timing.elapsed += elapsed;
  }
  const fields = {
    ...dependencyLabels(kind, component, operation), requestId: context.requestId,
    durationMs: milliseconds(elapsed),
  };
  if (statusCode !== undefined) fields.statusCode = statusCode;
  const prefix = kind === 'sql' ? 'SQL_' : 'EXTERNAL_';
  if (failed) emit(context.log, 'fail', prefix + 'FAILED', fields);
  else if (Number(elapsed) / 1e6 >= timing.slowMs) emit(context.log, 'warn', prefix + 'SLOW', fields);
  else emit(context.log, 'debug', prefix + 'COMPLETED', fields);
}

function measureSql(operation, callback) {
  const context = requestContext.getStore();
  if (!context || context.closed) return callback();
  const start = process.hrtime.bigint();
  let failed = true;
  try {
    const result = callback();
    failed = false;
    return result;
  } finally {
    recordDependency(context, 'sql', undefined, operation, start, failed);
  }
}

const noop = () => {};
function measureExternal(component, operation, callback) {
  const context = requestContext.getStore();
  if (!context || context.closed) return callback(noop, noop);
  return timeExternal(context, component, operation, callback);
}

async function timeExternal(context, component, operation, callback) {
  const start = process.hrtime.bigint();
  let statusCode;
  let failed = false;
  function noteStatus(status) {
    if (Number.isInteger(status) && status >= 100 && status <= 599) {
      statusCode = status;
      if (status >= 400) failed = true;
    }
  }
  try {
    return await callback(noteStatus, () => { failed = true; });
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    recordDependency(context, 'external', component, operation, start, failed, statusCode);
  }
}

// Express route.path is the application's registered template. baseUrl can
// contain parameter VALUES, so only emit mount names from the caller's list.
function requestLogging(log, { mounts = [], quietRoutes = [], acceptRequestId = false } = {}) {
  const performance = createPerformanceWindow(log);
  return (req, res, next) => {
    performance?.begin();
    const candidate = acceptRequestId && req.headers['x-request-id'];
    const requestId = isRequestId(candidate) ? candidate : randomUUID();
    const start = process.hrtime.bigint();
    const context = {
      requestId, log, performance, closed: false,
      sql: { count: 0, elapsed: 0n, slowMs: threshold(process.env.LOG_SLOW_SQL_MS, 100) },
      external: { count: 0, elapsed: 0n, slowMs: threshold(process.env.LOG_SLOW_EXTERNAL_MS, 1000) },
    };
    res.locals.requestId = requestId;
    res.setHeader('X-Request-Id', requestId);

    function record() {
      context.closed = true;
      res.removeListener('finish', record);
      res.removeListener('close', record);
      const mount = mounts.find(name => name === req.baseUrl) || '';
      const template = req.route?.path;
      const route = typeof template === 'string' && template.startsWith('/')
        ? mount + (template === '/' && mount ? '' : template)
        : mount || 'unmatched';
      const status = res.statusCode;
      const completed = res.writableFinished;
      const durationMs = milliseconds(process.hrtime.bigint() - start);
      performance?.complete(req.method, route, durationMs, status, !completed);
      // Static responses, the desktop SPA and frequent probes need no success row.
      if (completed && status < 400 && (!req.route || template === '*' || quietRoutes.includes(route))) return;
      const fields = {
        method: req.method, route, requestId,
        durationMs,
        sqlCount: context.sql.count, sqlDurationMs: milliseconds(context.sql.elapsed),
        externalCount: context.external.count, externalDurationMs: milliseconds(context.external.elapsed),
      };
      if (completed || res.headersSent) fields.status = status;
      if (!completed) emit(log, 'warn', 'HTTP_ABORTED', fields);
      else if (status >= 500) emit(log, 'fail', 'HTTP_FAILED', fields);
      else if (status >= 400) emit(log, 'warn', 'HTTP_REJECTED', fields);
      else emit(log, 'info', 'HTTP_COMPLETED', fields);
    }
    res.once('finish', record);
    res.once('close', record);
    requestContext.run(context, next);
  };
}

// An unhandled parser/handler error otherwise reaches Express finalhandler,
// which writes its stack (potentially including request data) to stderr.
function httpErrorResponse(error, req, res, _next) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  const candidate = error.status || error.statusCode;
  const status = Number.isInteger(candidate) && candidate >= 400 && candidate <= 599 ? candidate : 500;
  res.status(status).json({ error: STATUS_CODES[status] || 'Request failed' });
}

function startHttpService(log, port, listen, onReady) {
  function failed() {
    log.fail('SERVICE_FAILED', { operation: 'listen', port });
    process.exitCode = 1;
  }
  let server;
  try {
    server = listen();
  } catch {
    failed();
    return;
  }
  server.once('error', failed);
  server.once('listening', () => {
    log.info('SERVICE_STARTED', { port: server.address().port });
    onReady?.();
  });
  server.once('close', () => log.info('SERVICE_STOPPED'));
}

module.exports = {
  requestLogging, httpErrorResponse, startHttpService, measureSql, measureExternal,
  currentRequestId: () => requestContext.getStore()?.requestId,
};
