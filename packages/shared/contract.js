'use strict';
// langRock 统一 API 契约——所有接口规范的本体。
// docs/API.md 由本文件生成口径编写；shell 启动时用它做路由自检（漏注册即报错）。
//
// 命名空间（单一 origin，唯一网关，模块不得自监听端口）：
//   /health                 网关健康检查（不版本化）
//   /reader/*               reader 模块（原 LingQ，含其 /reader/api/* 与前端产物）
//   /course/*               course 模块（原 Immerso，含其 /course/api/* 与前端产物）
//   /api/v1/*               跨模块统一能力（shell 提供）
//   /api/bridge/*           旧桥接路径，一版本内别名到 /api/v1/*，随后移除
const API_VERSION = 'v1';

const MODULES = {
  reader: { mount: '/reader', name: '阅读沉浸', origin: 'LingQ' },
  course: { mount: '/course', name: '互动课程', origin: 'Immerso' },
  shell: { mount: '/', name: 'langRock 门户', origin: 'langRock' },
};

const ROUTES = [
  { method: 'GET', path: '/api/v1/meta', module: 'shell', purpose: '平台元信息：名称、版本、契约路由表、模块挂载点' },
  { method: 'GET', path: '/api/v1/status', module: 'shell', purpose: '双模块健康状态与能力矩阵' },
  { method: 'GET', path: '/api/v1/dashboard', module: 'shell', purpose: '统一学习仪表盘：reader 统计 + course 进度 + 连续学习' },
  { method: 'GET', path: '/api/v1/review/today', module: 'shell', purpose: '统一今日复习：reader SRS 到期卡 + course Leitner 到期词' },
  { method: 'POST', path: '/api/v1/import/youtube', module: 'shell', purpose: 'YouTube 字幕 → 断句清洗 → reader 课程（返回阅读器链接）' },
  { method: 'POST', path: '/api/v1/tts', module: 'shell', purpose: '统一语音合成（course 侧 StepFun 优先，reader msedge 兜底）' },
  { method: 'GET', path: '/api/v1/search', module: 'shell', purpose: 'YouTube 语料搜索（course 侧字幕语种富化）' },
];

// 统一错误信封：{ error: { code, message, ... } }，HTTP 状态码一致。
function errorEnvelope(status, code, message, extra) {
  return { status, body: { error: { code, message, ...(extra || {}) } } };
}

function routeKey(method, path) {
  return `${method.toUpperCase()} ${path}`;
}

function contractRoutes() {
  return ROUTES.map((r) => ({ ...r }));
}

exports.API_VERSION = API_VERSION;
exports.MODULES = MODULES;
exports.ROUTES = ROUTES;
exports.errorEnvelope = errorEnvelope;
exports.routeKey = routeKey;
exports.contractRoutes = contractRoutes;
