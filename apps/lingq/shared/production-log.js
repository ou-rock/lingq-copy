// Shared by Node (CommonJS), the Vite bundle and unbundled browser scripts.
(function () {
  'use strict';

  const levels = Object.freeze({ debug: 0, info: 1, warn: 2, fail: 3 });
  const httpFields = ['method', 'route', 'status', 'durationMs', 'requestId',
    'sqlCount', 'sqlDurationMs', 'externalCount', 'externalDurationMs'];
  const sqlFields = ['operation', 'durationMs', 'requestId'];
  const externalFields = ['component', 'operation', 'statusCode', 'durationMs', 'requestId'];
  const operationFields = ['component', 'operation', 'reason', 'requestId', 'statusCode', 'durationMs', 'attempt', 'count'];
  const serviceFields = ['component', 'operation', 'reason', 'port', 'count'];
  const requestMetrics = ['durationMs', 'count', 'rejectedCount', 'failedCount', 'abortedCount', 'p50Ms', 'p95Ms', 'p99Ms'];
  const windowMetrics = [...requestMetrics, 'sqlCount', 'sqlDurationMs', 'sqlFailedCount',
    'externalCount', 'externalDurationMs', 'externalFailedCount', 'requestsPerSecond',
    'inFlight', 'peakInFlight', 'eventLoopP95Ms', 'eventLoopP99Ms'];
  const clientFields = ['component', 'operation', 'reason', 'statusCode', 'requestId'];

  function event(level, message, action, fields) {
    return Object.freeze({ level, message, action, fields: Object.freeze(fields) });
  }

  const dictionary = Object.freeze({
    HTTP_COMPLETED: event('info', 'HTTP 请求已完成', '按 service 和 route 查看状态码与耗时，用 requestId 定位该次请求。', httpFields),
    HTTP_REJECTED: event('warn', 'HTTP 请求返回 4xx', '根据 status 检查身份、权限、参数或限流，按 requestId 查同一次请求的操作日志。', httpFields),
    HTTP_FAILED: event('fail', 'HTTP 请求返回 5xx', '按 requestId 检索同次请求的失败或降级事件，再检查对应组件。', httpFields),
    HTTP_ABORTED: event('warn', 'HTTP 连接在响应完成前关闭', '对照 durationMs 检查客户端取消、代理超时或服务重启。', httpFields),
    SQL_COMPLETED: event('debug', 'SQLite 操作已完成', '按 requestId 查看该请求的数据库操作次数和各次耗时。', sqlFields),
    SQL_SLOW: event('warn', 'SQLite 操作达到慢调用阈值', '用 requestId 找到 route，按 operation 定位编译、查询或写入的耗时。', sqlFields),
    SQL_FAILED: event('fail', 'SQLite 操作失败', '按 requestId 查看失败操作的类型与耗时，再核对业务处理和 HTTP 结果。', sqlFields),
    EXTERNAL_COMPLETED: event('debug', '外部调用已完成', '按 requestId 对照同次请求各依赖的 component、operation 与耗时。', externalFields),
    EXTERNAL_SLOW: event('warn', '外部调用达到慢调用阈值', '按 component 和 operation 定位慢依赖，再用 requestId 核对请求总耗时。', externalFields),
    EXTERNAL_FAILED: event('fail', '外部调用失败', '按 component、operation 和可用的 statusCode 检查上游，再确认同次请求是否重试或降级。', externalFields),
    SERVICE_STARTED: event('info', '服务已启动', '核对 service 和 port，访问服务的健康检查或主入口。', serviceFields),
    SERVICE_FAILED: event('fail', '服务启动或运行失败', '按 component、operation 与 reason 定位失败阶段，检查配置、端口或依赖。', serviceFields),
    SERVICE_STOPPED: event('info', '服务已停止', '核对停止时间、reason 与进程的退出或重启记录。', serviceFields),
    SERVICE_DEGRADED: event('warn', '服务部分能力不可用', '按 component 和 reason 检查依赖服务、配置及构建产物。', serviceFields),
    OPERATION_TRACE: event('debug', '操作产生调试记录', '结合 operation、component 以及同一 requestId 的前后事件查看执行阶段。', operationFields),
    OPERATION_COMPLETED: event('info', '操作已完成', '结合 operation 查看对应任务，按需核对 count 和 durationMs。', operationFields),
    OPERATION_DEGRADED: event('warn', '操作降级或启用了备用路径', '按 operation 和 reason 确认受影响的能力，同时检查主依赖的可用性。', operationFields),
    OPERATION_FAILED: event('fail', '操作执行失败', '按 operation、component 和 reason 排查该操作，若有 requestId 可关联 HTTP 结果。', operationFields),
    CLIENT_FAILED: event('fail', '客户端操作失败', '从 component 和 operation 定位页面功能，结合 requestId 或 statusCode 对照服务端记录。', clientFields),
    CLIENT_DEGRADED: event('warn', '客户端能力降级', '按 component、operation 和 reason 检查浏览器能力、网络及相关服务。', clientFields),
    METRICS_WINDOW: event('info', '性能窗口汇总', '比较吞吐、并发、请求耗时和事件循环延迟。', windowMetrics),
    METRICS_ROUTE: event('info', '路由性能窗口', '按路由比较请求耗时和失败次数。', ['method', 'route', ...requestMetrics]),
    DESKTOP_READY: event('info', '桌面应用已就绪', '在 desktop.log 中对照本次启动的服务、窗口与就绪记录。', serviceFields),
  });

  const methods = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'CONNECT', 'TRACE', 'OTHER']);
  const tag = /^[a-z][a-z0-9_.-]{0,63}$/i;
  const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
  const sqlOperations = ['prepare', 'get', 'all', 'run', 'exec', 'pragma'];
  const externalOperations = {
    deepseek: ['llm-chat'], ark: ['llm-chat'], 'local-chat': ['llm-chat'], jisho: ['lookup'],
    google: ['oauth-token', 'oauth-userinfo'], wechat: ['oauth-token', 'oauth-userinfo'],
    'web-importer': ['download'], 'edge-tts': ['synthesize'],
    weather: ['forecast', 'geocode', 'reverse-geocode', 'ip-locate'],
    stepfun: ['synthesize', 'transcribe', 'llm-chat'],
    transcriptapi: ['search', 'transcript', 'info', 'channel-resolve', 'channel-latest'],
    immerso: ['health', 'transcript', 'plan', 'due-reviews', 'tts', 'search'],
  };
  function dependencyLabels(kind, component, operation) {
    if (kind === 'sql') return { operation: sqlOperations.includes(operation) ? operation : 'unknown' };
    if (typeof component !== 'string' || !Object.hasOwn(externalOperations, component)) {
      return { component: 'unknown', operation: 'unknown' };
    }
    return { component, operation: externalOperations[component].includes(operation) ? operation : 'unknown' };
  }
  // Only pass registered route templates here. A URL, query or fragment fails validation.
  const route = /^(?:unmatched|unknown|static|\/|(?:\/:?[a-zA-Z][\w.-]*)+\/?)$/;
  function isString(value, pattern, maxLength) {
    return typeof value === 'string' && value.length <= maxLength && pattern.test(value) && !/\s/.test(value);
  }
  function isRequestId(value) {
    return isString(value, uuid, 36);
  }
  function integer(value, min, max) {
    return Number.isSafeInteger(value) && value >= min && value <= max;
  }
  function validField(key, value, code, component) {
    switch (key) {
      case 'method': return methods.has(value);
      case 'route': return isString(value, route, 160);
      case 'requestId': return isRequestId(value);
      case 'status':
      case 'statusCode': return integer(value, 100, 599);
      case 'port': return integer(value, 0, 65535);
      case 'p50Ms':
      case 'p95Ms':
      case 'p99Ms':
      case 'eventLoopP95Ms':
      case 'eventLoopP99Ms':
      case 'requestsPerSecond':
      case 'durationMs':
      case 'sqlDurationMs':
      case 'externalDurationMs': return Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER;
      case 'rejectedCount':
      case 'failedCount':
      case 'abortedCount':
      case 'sqlFailedCount':
      case 'externalFailedCount':
      case 'inFlight':
      case 'peakInFlight':
      case 'sqlCount':
      case 'externalCount':
      case 'count':
      case 'attempt': return integer(value, 0, Number.MAX_SAFE_INTEGER);
      case 'operation':
      case 'component':
        if (code.startsWith('SQL_')) return dependencyLabels('sql', component, value).operation === value;
        if (code.startsWith('EXTERNAL_')) return dependencyLabels('external', component, value)[key] === value;
        return isString(value, tag, 64);
      default: return isString(value, tag, 64);
    }
  }

  function minimumLevel() {
    try {
      const node = globalThis.process;
      const setting = node?.versions?.node && !globalThis.window
        ? node.env.LOG_LEVEL
        : globalThis.localStorage?.getItem('LOG_LEVEL');
      const value = setting?.toLowerCase();
      return Object.hasOwn(levels, value) ? levels[value] : levels.info;
    } catch {
      // Storage can be disabled by browser privacy settings.
      return levels.info;
    }
  }

  function consoleSink(line, level) {
    const method = level === 'fail' ? 'error' : level;
    globalThis.console[method](line);
  }

  const baseFields = new Set(['time', 'level', 'service', 'code', 'message']);
  // Only allow child output produced under the same schema into a parent sink.
  function parseLine(line) {
    if (typeof line !== 'string' || line.length > 4096) return null;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      return null;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) return null;
    for (const key of baseFields) {
      if (!Object.hasOwn(record, key)) return null;
    }
    if (typeof record.code !== 'string' || !Object.hasOwn(dictionary, record.code)) return null;
    const entry = dictionary[record.code];
    if (record.level !== entry.level || record.message !== entry.message || !isString(record.service, tag, 64)) return null;
    if (typeof record.time !== 'string' || record.time.length !== 24) return null;
    const date = new Date(record.time);
    if (!Number.isFinite(date.getTime()) || date.toISOString() !== record.time) return null;
    for (const key of Object.keys(record)) {
      if (!baseFields.has(key) && (!entry.fields.includes(key) || !validField(key, record[key], record.code, record.component))) return null;
    }
    return record;
  }

  function createLogger(service, options = {}) {
    const name = isString(service, tag, 64) ? service : 'unknown';
    const sink = options.sink ?? consoleSink;
    function emit(level, code, fields) {
      if (typeof code !== 'string' || !Object.hasOwn(dictionary, code)) return;
      const entry = dictionary[code];
      if (entry.level !== level || levels[level] < minimumLevel()) return;
      try {
        const record = { time: new Date().toISOString(), level, service: name, code, message: entry.message };
        if (fields && typeof fields === 'object') {
          const component = Object.getOwnPropertyDescriptor(fields, 'component')?.value;
          for (const key of entry.fields) {
            const property = Object.getOwnPropertyDescriptor(fields, key);
            if (property && validField(key, property.value, code, component)) record[key] = property.value;
          }
        }
        const written = sink(JSON.stringify(record), level);
        if (written && typeof written.then === 'function') {
          Promise.resolve(written).catch(() => {});
        }
      } catch {
        // A missing console or a failed diagnostic sink must not interrupt the application.
      }
    }
    return Object.freeze({
      debug: (code, fields) => emit('debug', code, fields),
      info: (code, fields) => emit('info', code, fields),
      warn: (code, fields) => emit('warn', code, fields),
      fail: (code, fields) => emit('fail', code, fields),
    });
  }

  const api = Object.freeze({ createLogger, dictionary, parseLine, dependencyLabels, isRequestId });
  globalThis.RosettaLog = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})();
