// 开发代理：把 /reader/* 请求原样转发给 reader 的开发进程（reader-api :3001 / reader-web :5173）。
// 生产模式不走这里——reader 以 dist 产物进程内挂载（见 server.mjs）。
import http from 'node:http';

// 点检期请求日志：默认关闭，LANGROCK_DEBUG_HTTP=1 才输出（避免刷屏）。
const debugHttp = process.env.LANGROCK_DEBUG_HTTP === '1';

// 上游瞬时错误（连接被重置/管道断）：开发进程（尤其 vite）会周期性重置空闲 keep-alive
// 连接，此时请求本身是好的——重试一次即可，不该把瞬时抖动当成 502 报给用户。
// 「悬挂」（连接不报错但迟迟没有响应）也按这类开发抖动处理，见 UPSTREAM_TIMEOUT_MS。
const TRANSIENT = new Set(['ECONNRESET', 'EPIPE', 'ECONNABORTED']);
const isTransient = (err) => TRANSIENT.has(err?.code) || err?.cause?.code === 'UND_ERR_SOCKET';

// 上游响应超时（首字节）：连接挂着不报错时（vite/ts-node-dev 重置空闲 keep-alive 后的
// 重用竞态），没有这层兜底请求会永远挂住——表现为前端验权 spinner 卡死到手动刷新（F-04）。
// 超时后销毁本次尝试，走下方既有 error 路径：GET/HEAD 换一条新连接重试一次，其余 502。
// reader-api 冷启动编译很慢时可用 LANGROCK_PROXY_UPSTREAM_TIMEOUT_MS 调大。
const upstreamTimeoutMs = Number(process.env.LANGROCK_PROXY_UPSTREAM_TIMEOUT_MS) || 45_000;

export function devProxy({ target, rewrite, forwardClient = false }) {
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new Error(`devProxy target 非法: ${target}`);
  }

  return function proxy(req, res, next) {
    const path = rewrite ? rewrite(req.url) : req.url;
    let attempts = 0;
    const tag = `[proxy] ${req.method} ${path}`;
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
    let bodyBytes = 0;

    // 入口日志：确认请求到达代理时声明了多少字节（content-length / chunked）
    if (debugHttp) console.log(`${tag} → in (cl=${req.headers['content-length'] ?? '-'} te=${req.headers['transfer-encoding'] ?? '-'} ct=${req.headers['content-type'] ?? '-'})`);

    // 请求流事件：前置中间件若已读干 req，这里只会看到 end(0B)
    req.on('data', (chunk) => { bodyBytes += chunk.length; });
    if (debugHttp) {
      req.on('end', () => { if (hasBody) console.log(`${tag} req stream end (${bodyBytes}B)`); });
      req.on('aborted', () => console.log(`${tag} req stream ABORTED (${bodyBytes}B)`));
      req.on('error', (err) => console.log(`${tag} req stream error: ${err.message}`));
      res.on('finish', () => console.log(`${tag} ← out ${res.statusCode}`));
    }

    const headers = { ...req.headers, host: url.host };
    if (forwardClient) {
      // Record the observed peer and original Host before reversing the proxy.
      // Preserve earlier hops so local-only routes can reject non-local chains.
      headers['x-forwarded-for'] = [req.headers['x-forwarded-for'], req.socket.remoteAddress || 'unknown'].filter(Boolean).join(', ');
      headers['x-forwarded-host'] = [req.headers['x-forwarded-host'], req.headers.host || 'unknown'].filter(Boolean).join(', ');
    }
    const send = () => {
      attempts += 1;
      const upstream = http.request(
        {
          hostname: url.hostname,
          port: url.port || 80,
          path,
          method: req.method,
          headers,
        },
        (upstreamRes) => {
          if (debugHttp) console.log(`${tag} ← upstream ${upstreamRes.statusCode}`);
          clearTimeout(upstreamTimer); // 已收到响应头，不再计时（流式 body 不受影响）
          res.writeHead(upstreamRes.statusCode || 502, upstreamRes.headers);
          upstreamRes.pipe(res);
        },
      );
      // 上游 15s 内没有任何响应：销毁本次尝试并带上错误码，交给下方 error 路径处理
      const upstreamTimer = setTimeout(() => {
        upstream.destroy(
          Object.assign(new Error(`上游响应超时（>${upstreamTimeoutMs}ms 无响应）`), {
            code: 'UPSTREAM_TIMEOUT',
          }),
        );
      }, upstreamTimeoutMs);
      upstream.on('close', () => clearTimeout(upstreamTimer));
      upstream.on('finish', () => { if (debugHttp && hasBody) console.log(`${tag} upstream request flushed (${bodyBytes}B forwarded)`); });
      upstream.on('error', (err) => {
        // 悬挂超时与连接重置同属开发抖动：GET/HEAD 重试一次换条新连接，照样不误伤真挂
        const retryable = (isTransient(err) || err?.code === 'UPSTREAM_TIMEOUT')
          && attempts < 2
          && !res.headersSent
          && (req.method === 'GET' || req.method === 'HEAD'); // 有请求体的方法重试会丢 body，不重试
        if (retryable) {
          send(); // 瞬时抖动/悬挂：原样重试一次（vite/reader-api 真挂时重试仍失败，照样 502）
          return;
        }
        if (res.destroyed || res.writableEnded) return; // 客户端已断开：没什么可回的
        if (!res.headersSent) {
          res.status(502).json({
            error: {
              code: 'UPSTREAM_UNREACHABLE',
              message: `开发代理目标不可达：${target}（${err.message}）。请确认对应开发进程已启动。`,
            },
          });
        } else {
          res.end();
        }
      });
      req.pipe(upstream);
    };

    send();
  };
}

// WebSocket（Vite HMR）升级转发。
export function devUpgradeProxy(target) {
  let url;
  try {
    url = new URL(target);
  } catch {
    throw new Error(`devUpgradeProxy target 非法: ${target}`);
  }
  return function upgrade(req, socket, head) {
    const upstream = http.request({
      hostname: url.hostname,
      port: url.port || 80,
      path: req.url,
      method: req.method,
      headers: { ...req.headers, host: url.host },
    });
    upstream.on('upgrade', (upstreamRes, upstreamSocket, upstreamHead) => {
      socket.write(
        `HTTP/1.1 101 Switching Protocols\r\n` +
          Object.entries(upstreamRes.headers)
            .map(([k, v]) => `${k}: ${v}`)
            .join('\r\n') +
          '\r\n\r\n',
      );
      if (upstreamHead?.length) socket.write(upstreamHead);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
    });
    upstream.on('error', () => socket.destroy());
    if (head?.length) upstream.write(head);
    req.pipe(upstream);
  };
}
