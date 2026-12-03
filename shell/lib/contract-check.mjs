// Shell API 契约自检：共享内核 contract.ROUTES 中的每一条路由都必须真实注册。
// 任何「改了 shared 契约但忘了在 server 注册」（或反之）的情况都会在此失败——
// 这是 langRock「契约先行」的守门测试，由 scripts/test-all.mjs 调用。
import { once } from 'node:events';
import shared from '../../packages/shared/index.js';
import { createApp, setShellBase } from '../server.mjs';

// 路径参数比较：:id 与 {id} 视为同一参数（Express 5 也接受 {id} / {*path}）。
// 比较前去掉重复斜杠与末尾斜杠，再把 {name} 统一成 :name。
export function normalizeRoutePath(routePath) {
  return String(routePath || '')
    .replace(/\{(\*?)([^}]+)\}/g, ':$1$2')
    .replace(/\/+/g, '/')
    .replace(/\/$/, '') || '/';
}

export function routeKeyOf(method, routePath) {
  return `${String(method || '').toUpperCase()} ${normalizeRoutePath(routePath)}`;
}

export function pathVariants(routePath) {
  const normalized = normalizeRoutePath(routePath);
  const curly = normalized.replace(/:(\*?)([A-Za-z0-9_]+)/g, '{$1$2}');
  return [...new Set([routePath, normalized, curly])];
}

export function listExpressRoutes(app, prefixFilter = '/api/v1') {
  const router = app.router || app._router;
  const found = [];
  const seen = new Set();
  function joinPrefix(prefix, part) {
    if (!part || part === '/') return prefix || '/';
    const left = prefix === '/' ? '' : prefix || '';
    const right = String(part).startsWith('/') ? part : `/${part}`;
    return normalizeRoutePath(`${left}${right}`);
  }
  function layerMount(layer) {
    if (typeof layer.path === 'string') return layer.path;
    const src = String(layer.regexp || '');
    const match = src.match(/\^\\?\/((?:\\\/|[^$()[\]+*?]+)+)/);
    if (!match) return '';
    return `/${match[1].replace(/\\\//g, '/').replace(/\\(.)/g, '$1')}`;
  }
  function walk(stack, prefix) {
    if (!stack) return;
    for (const layer of stack) {
      if (layer.route) {
        const full = joinPrefix(prefix, layer.route.path);
        const methods = Object.keys(layer.route.methods || {}).filter((m) => layer.route.methods[m]);
        for (const method of methods) {
          const key = routeKeyOf(method, full);
          if (seen.has(key)) continue;
          if (full === prefixFilter || full.startsWith(`${prefixFilter}/`)) {
            seen.add(key);
            found.push({ method: method.toUpperCase(), path: normalizeRoutePath(full) });
          }
        }
      }
      const handle = layer.handle;
      if (handle && Array.isArray(handle.stack)) {
        walk(handle.stack, joinPrefix(prefix, layerMount(layer)));
      }
    }
  }
  walk(router && router.stack, '');
  return found.sort((a, b) => routeKeyOf(a.method, a.path).localeCompare(routeKeyOf(b.method, b.path)));
}

export function scanServerV1Routes(source) {
  const routes = [];
  const re = /\bv1\.(get|post|put|patch|delete|all)\(\s*(['"])([^'"]+)\2/g;
  for (const match of source.matchAll(re)) {
    const sub = match[3].startsWith('/') ? match[3] : `/${match[3]}`;
    routes.push({ method: match[1].toUpperCase(), path: normalizeRoutePath(`/api/v1${sub}`) });
  }
  return routes;
}

export function missingFromContract(registered, contractRoutes) {
  const keys = new Set(contractRoutes.map((r) => routeKeyOf(r.method, r.path)));
  return registered.filter((r) => !keys.has(routeKeyOf(r.method, r.path)));
}

export function missingFromApiDoc(contractRoutes, markdown) {
  return contractRoutes.filter((r) => !pathVariants(r.path).some((variant) => markdown.includes(variant)));
}


const app = createApp();
const server = app.listen(0);
await once(server, 'listening');
const port = server.address().port;
setShellBase(`http://127.0.0.1:${port}`);

const failures = [];
for (const route of shared.contract.ROUTES) {
  let status = 0;
  let body = '';
  try {
    const res = await fetch(`http://127.0.0.1:${port}${route.path}`, {
      method: route.method,
      headers: { 'content-type': 'application/json' },
      body: route.method === 'POST' ? '{}' : undefined,
      signal: AbortSignal.timeout(10000),
    });
    status = res.status;
    body = (await res.text()).slice(0, 120);
  } catch (err) {
    failures.push(`${route.method} ${route.path} → 请求失败：${err.message}`);
    continue;
  }
  if (status === 404) {
    failures.push(`${route.method} ${route.path} → 404 未注册（契约与实现脱节）`);
  } else {
    process.stdout.write(`✓ ${route.method} ${route.path} → ${status}\n`);
  }
}

// 静态路由健康（BUG-FA-02 回归）：sendFile 成功后再落 404 handler 会抛
// ERR_HTTP_HEADERS_SENT 并污染连接——这里断言静态路由 200、复用连接后续请求正常、
// 服务端零 clientError。
{
  const staticPaths = ['/manifest.webmanifest', '/sw.js', '/index.html', '/shared/theme.js', '/ipad/', '/ipad/manifest.webmanifest', '/'];
  // BUG-FA-02 回归：res.sendFile(p, next) 的成功回调也会调 next()，响应发出后落入
  // 404 handler 抛 ERR_HTTP_HEADERS_SENT（打到 stderr）并污染连接。捕获 stderr 断言干净。
  let captured = '';
  const origWrite = process.stderr.write.bind(process.stderr);
  process.stderr.write = (chunk, ...rest) => { captured += String(chunk); return origWrite(chunk, ...rest); };
  for (const p of staticPaths) {
    const res = await fetch(`http://127.0.0.1:${port}${p}`);
    if (res.status !== 200) failures.push(`${p} → ${res.status}（静态路由应 200）`);
    else process.stdout.write(`✓ ${p} → 200\n`);
    await res.arrayBuffer();
  }
  await new Promise((r) => setTimeout(r, 400));
  process.stderr.write = origWrite;
  if (/ERR_HTTP_HEADERS_SENT|Cannot set headers after they are sent/.test(captured)) {
    failures.push(`静态路由响应后再次写响应（ERR_HTTP_HEADERS_SENT）：${captured.slice(0, 200)}`);
  } else {
    process.stdout.write('✓ 静态路由无「响应后重复写」错误（BUG-FA-02 回归）\n');
  }
  // undici 默认连接复用：旧 bug 会在此处连接错乱
  const after = await fetch(`http://127.0.0.1:${port}/api/v1/meta`);
  if (after.status !== 200) failures.push(`keep-alive 复用连接后续请求 → ${after.status}`);
  else process.stdout.write('✓ keep-alive 复用连接后续请求正常\n');

  const miss = await fetch(`http://127.0.0.1:${port}/api/v1/definitely-not-a-route`);
  const missBody = await miss.json().catch(() => ({}));
  if (miss.status !== 404 || missBody?.error?.code !== 'NOT_FOUND') {
    failures.push(`404 信封异常 → ${miss.status} ${JSON.stringify(missBody)}`);
  } else process.stdout.write('✓ 404 统一错误信封正常\n');

  const clientErrors = [];
  server.on('clientError', (err, socket) => {
    clientErrors.push(String(err.message || err));
    socket.destroy();
  });
  await new Promise((r) => setTimeout(r, 300));
  if (clientErrors.length) failures.push(`服务端 clientError：${clientErrors.join('; ')}`);
}


// 反向：server 已注册的 /api/v1/* 必须出现在 contract.ROUTES 中。
// 优先从 express（v5: app.router.stack）枚举；枚举为空或不完整时退回静态扫描 server.mjs。
{
  const { readFileSync } = await import('node:fs');
  const { fileURLToPath } = await import('node:url');
  const { dirname, join } = await import('node:path');
  const serverSource = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../server.mjs'), 'utf8');
  let registered = listExpressRoutes(app);
  const scanned = scanServerV1Routes(serverSource);
  if (registered.length < scanned.length) {
    process.stdout.write(`（路由枚举 ${registered.length} 条，少于静态扫描 ${scanned.length} 条，改用静态扫描）\n`);
    registered = scanned;
  }
  const extra = missingFromContract(registered, shared.contract.ROUTES);
  for (const route of extra) {
    failures.push(`${route.method} ${route.path} → 已注册但不在契约中`);
  }
  if (extra.length === 0) process.stdout.write(`✓ 已注册的 /api/v1 路由均在契约中（${registered.length}）\n`);

  const apiDocPath = join(dirname(fileURLToPath(import.meta.url)), '../../docs/API.md');
  const apiDoc = readFileSync(apiDocPath, 'utf8');
  const undocumented = missingFromApiDoc(shared.contract.ROUTES, apiDoc);
  for (const route of undocumented) {
    failures.push(`${route.method} ${route.path} → 契约路由未写入 API 文档`);
  }
  if (undocumented.length === 0) process.stdout.write(`✓ 契约路由均已写入 docs/API.md\n`);
}

server.close();

if (failures.length) {
  process.stderr.write('\n契约自检失败：\n');
  for (const f of failures) process.stderr.write(`  ✗ ${f}\n`);
  process.exit(1);
}
process.stdout.write(`\n契约自检通过：${shared.contract.ROUTES.length} 条 /api/v1 路由全部注册\n`);
