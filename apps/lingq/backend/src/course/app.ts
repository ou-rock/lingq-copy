// course 域应用工厂（原 apps/immerso/server/index.js 的新位置）。
//
// 这次合并只换「被挂载模块的来源」：shell/server.mjs 依旧 app.use('/course', courseApp)，
// 只是从 import apps/immerso/server/index.js（ESM 源码）改为 createRequire 加载
// dist/course/app.js 的 createCourseApp 命名导出（CJS 产物）。对外 URL、鉴权语义、
// 响应契约全部不变——course 仍然完全无鉴权，且不进入 reader 的 /api 会话命名空间。
//
// 为什么 course 不挂进 reader 的 src/server.ts：那个文件有 app.use('/api', requireSession)，
// 整个 /api 命名空间被会话关闭；course 挂进去要么全 401，要么把无鉴权的课程/进度/语音
// 接口暴露进 lingq web 进程（:3001），而且同一进程会出现两个 course app 实例
//（模块级 progress cache、TTS 缓存目录、Router 单例各一份，互相串味）。
//
// 模块系统：TypeScript → CommonJS，因此入口判定用 require.main === module
//（import.meta.url 在 module=commonjs 下是 TS1343 编译错误）。
import querystring from 'node:querystring';
import { servePublicCatalog } from './public-catalog';
import express, { type Express, type Request, type Response, type NextFunction } from 'express';
import { withCourseOwner } from './lib/account-context';
import { courseApi } from './routes/api';
import weatherRouter from '../routes/weather';
import { PUBLIC_DIR, CONTENT_DIR, SHARED_DIR, assertStaticRoots } from './paths';

const WRAPPED_HANDLERS = new WeakSet<Function>();
const PATCHED_ROUTERS = new WeakSet<object>();

/**
 * 给 Router 已注册及后续注册的处理器打补丁，让 async rejection 与同步异常一律走 next(err)。
 *
 * 为什么必须同时扫描 router.stack：
 * routes/api.ts 在模块 import 期就已经把全部端点注册进 courseApi.stack；若只改写
 * router.get/post 等注册方法，对已入栈的处理器完全无效，未捕获的 async 抛错会让请求
 * 永久挂起（res 不结束）并触发 Node unhandledRejection。
 *
 * 幂等保护：createCourseApp() 在测试中会被反复调用，WeakSet 保证同一处理器和 Router
 * 只包装一次，不会叠出多层闭包。
 */
export function wrapAsyncHandlers(router: {
  stack?: Array<{
    handle?: Function;
    route?: { stack?: Array<{ handle?: Function }> };
  }>;
  get: Function;
  post: Function;
  put: Function;
  patch: Function;
  delete: Function;
}): void {
  const guard = (handler: unknown): unknown => {
    if (typeof handler !== 'function') return handler;
    // 4 参数是 Express 错误中间件 (err, req, res, next)，保持原签名不包装
    if (handler.length > 3 || WRAPPED_HANDLERS.has(handler)) return handler;
    const wrapped = (req: Request, res: Response, next: NextFunction) => {
      try {
        const ret = (handler as (r: Request, s: Response, n: NextFunction) => unknown)(req, res, next);
        if (ret && typeof (ret as PromiseLike<unknown>).then === 'function') {
          (ret as Promise<unknown>).catch(next);
        }
        return ret;
      } catch (err) {
        next(err);
        return undefined;
      }
    };
    WRAPPED_HANDLERS.add(handler);
    WRAPPED_HANDLERS.add(wrapped);
    return wrapped;
  };

  // 1) 包裹已在 stack 中注册的路由层与中间件层
  for (const layer of router.stack || []) {
    if (layer.route?.stack) {
      for (const routeLayer of layer.route.stack) {
        if (typeof routeLayer.handle === 'function') {
          routeLayer.handle = guard(routeLayer.handle) as Function;
        }
      }
    } else if (typeof layer.handle === 'function') {
      layer.handle = guard(layer.handle) as Function;
    }
  }

  // 2) 包裹后续动态注册的路由方法（单次打补丁）
  if (!PATCHED_ROUTERS.has(router)) {
    PATCHED_ROUTERS.add(router);
    for (const method of ['get', 'post', 'put', 'patch', 'delete'] as const) {
      const original = (router as unknown as Record<string, Function>)[method].bind(router);
      (router as unknown as Record<string, Function>)[method] = (...args: unknown[]) =>
        original(...args.map((a) => (Array.isArray(a) ? a.map(guard) : guard(a))));
    }
  }
}

const requestTimeoutMs = () => Number(process.env.COURSE_REQUEST_TIMEOUT_MS) || 45_000;
export const COURSE_JSON_LIMIT = '8mb';
/** 构造 course 应用（可被测试反复调用，每次返回全新实例）。 */
export function createCourseApp(resolveOwner?: (req: Request) => Promise<string | null>): Express {
  // 静态资产缺失时显式失败：默认值靠 __dirname 上溯回 apps/immerso，仓库搬移或
  // backend 被单独打包后会失效，静默 404 比启动报错难查得多。
  assertStaticRoots();

  const app = express();

  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  // express 4 默认 query parser 是 extended，express 5（course 原运行时）默认 simple。
  // course 的路由只用扁平参数（q/courseId/limit/video/input/channel/captionsOnly），
  // 但显式固定成 simple 才能与迁移前的解析行为逐字节一致，避免默认值静默漂移。
  app.set('query parser', 'simple');

  // ── Express 4 迁移补丁一：查询参数自行解析 ────────────────────────────
  // 两个问题一次解决：
  //   1. req.query 会丢。Express 4 的 req.query 由内置中间件设置
  //      （application.js:151 `this._router.use(query(...))`），course 应用独立监听时
  //      正常；但被 langRock 网关以 app.use('/course', courseApp) 挂载后，实测到路由里
  //      req.query 已是 undefined。随后 `const { q } = req.query` 抛 TypeError，
  //      而 async 路由的 rejection 会带走整个网关进程（见补丁二）。
  //   2. app.set('query parser','simple') 实际无效。内置中间件在 lazyrouter() 时
  //      就捕获了默认的 extended(qs)，之后改 setting 只改 'query parser fn'，
  //      不会再影响已挂载的中间件——不自己解析就无法与迁移前（Express 5 默认 simple）
  //      逐字节一致。
  // 这里一律按 req.url 重新解析成扁平对象（querystring = Express 5 的 simple 口径），
  // 让独立监听与网关挂载两种方式行为完全相同。course 的路由只用扁平参数
  // （q/courseId/limit/video/input/channel/captionsOnly），不依赖嵌套 query。
  app.use((req: Request, _res: Response, next: NextFunction) => {
    const mark = req.url.indexOf('?');
    Object.defineProperty(req, 'query', {
      value: mark >= 0 ? querystring.parse(req.url.slice(mark + 1)) : {},
      writable: true,
      configurable: true,
    });
    next();
  });

  app.use(express.json({ limit: COURSE_JSON_LIMIT }));

  // ── 退出兜底：请求级悬挂超时保护 ──────────────────────────────────────
  // 若下游异步链路意外未 settle 且未抛错，到时主动以 504 收尾，绝不让客户端连接永久挂死。
  app.use('/api', (_req: Request, res: Response, next: NextFunction) => {
    const ms = requestTimeoutMs();
    const timer = setTimeout(() => {
      if (res.headersSent || res.writableEnded || res.destroyed) return;
      res.status(504).json({ error: 'request timeout' });
    }, ms);
    timer.unref?.();
    const clear = () => clearTimeout(timer);
    res.once('finish', clear);
    res.once('close', clear);
    next();
  });

  // ── Express 4 迁移补丁二：async 路由的 rejection 兜底 ─────────────────
  // Express 4 不接管 async 处理器的 rejection。wrapAsyncHandlers 直接扫描
  // courseApi.stack 中已注册的处理器并兜底同步/异步抛错，一律交由 JSON 错误中间件收口。
  wrapAsyncHandlers(courseApi);

  app.use(servePublicCatalog);
  // LRC-1：与 reader 共用同一套天气路由。独立部署时前端打 /api/weather；
  // 经网关挂载后由 course.html 的适配器改写成 /course/api/weather。
  // 必须挂在 resolveOwner 与 courseApi 之前：天气是公开元信息，不依赖课程账户。
  app.use('/api/weather', weatherRouter);
  if (resolveOwner) {
    app.use('/api', (req: Request, res: Response, next: NextFunction) => {
      // The public catalog and its offline cache are shared across all sessions.
      if (req.method === 'GET' && /^\/courses(?:\/[^/]+)?\/?$/.test(req.path)) return next();
      res.set('Cache-Control', 'private, no-store');
      res.vary('Cookie');
      res.vary('Authorization');
      resolveOwner(req).then(id => withCourseOwner(id, next), next);
    });
  }

  app.use('/api', courseApi);

  // 内容资源与代码逻辑分离：URL 路径不变，磁盘位置各自独立。
  //   /data/*   → apps/immerso/content   只读内容资源（课程/对话/词库 JSON）
  //   /shared/* → apps/immerso/shared    前后端共用的代码模块（难度梯度）
  app.use('/data', express.static(CONTENT_DIR));
  app.use('/shared', express.static(SHARED_DIR));
  app.use(express.static(PUBLIC_DIR));

  // 末级 404 仍是普通中间件，信封 { error:'not found', path } 逐字保留。
  app.use((req: Request, res: Response) => {
    res.status(404).json({ error: 'not found', path: req.path });
  });

  // JSON 错误中间件：同步/异步抛错不再落到 express 默认 HTML 错误页（会泄露栈）。
  // err.code 带 'HTTP_' 前缀时取其后状态码，其余回落 500；headersSent 时收尾连接不再写头。
  // 错误体刻意不含 path 与栈——那是 404 中间件的信封，不是错误现场。
  app.use((err: Error & { code?: string; status?: number; type?: string }, _req: Request, res: Response, _next: NextFunction) => {
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (err.type === 'entity.too.large' || err.status === 413) {
      res.status(413).json({ error: '课程包太大，请将 JSON 控制在 8MB 以内', code: 'PACK_TOO_LARGE' });
      return;
    }
    const raw = err.code?.startsWith('HTTP_') ? err.code.slice(5) : undefined;
    const status = Number(raw) || err.status || 500;
    res.status(status).json({ error: status >= 500 ? 'internal error' : 'request failed' });
  });

  return app;
}

export default createCourseApp;

// 直接运行（而非被 import）时才监听端口。
if (require.main === module) {
  const PORT = Number(process.env.PORT || 3210);
  createCourseApp().listen(PORT, () => {
    console.log(`沉浸语 Immerso 已启动: http://localhost:${PORT}`);
  });
}
