// Shell API 契约自检：共享内核 contract.ROUTES 中的每一条路由都必须真实注册。
// 任何「改了 shared 契约但忘了在 server 注册」（或反之）的情况都会在此失败——
// 这是 langRock「契约先行」的守门测试，由 scripts/test-all.mjs 调用。
import { once } from 'node:events';
import shared from '../../packages/shared/index.js';
import { createApp, setShellBase } from '../server.mjs';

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

server.close();

if (failures.length) {
  process.stderr.write('\n契约自检失败：\n');
  for (const f of failures) process.stderr.write(`  ✗ ${f}\n`);
  process.exit(1);
}
process.stdout.write(`\n契约自检通过：${shared.contract.ROUTES.length} 条 /api/v1 路由全部注册\n`);
