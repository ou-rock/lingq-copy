/**
 * 学习页元信息接口：GET /api/weather —— 天气 + 城市。
 *
 * 挂载位置：
 *   · reader：在 `app.use('/api', requireSession)` 之前（见 server.ts），网关下即 /reader/api/weather；
 *   · course 独立应用：同样挂在 /api/weather（见 course/app.ts），根路径直开时也能用。
 * 设计取舍：
 *   · 响应里没有任何用户数据，只有公开天气与城市名；
 *   · 经网关时 course 学习页在「首管尚未注册」也可访问（shell 的 resolveCourseOwner 此时给 null），
 *     若挂在会话边界之后，那一态下经网关打 /reader/api/weather 会 401；
 *   · 上游域名写死在服务里，query 只能是数字坐标或短城市名，不构成 SSRF 跳板。
 * 因此这里自带三道闸：
 *   1. 拒绝跨站发起的读取（防第三方页面把本机当天气代理）；
 *   2. 每 IP 限流，且**限流键只取 socket 地址、绝不取 X-Forwarded-For**——XFF 可由请求方
 *      自由伪造，拿它当限流键等于没有限流；
 *   3. `Cache-Control: private, no-store`——IP 兜底时所有人请求的 URL 完全相同而响应随
 *      客户端 IP 变化，任何前置共享缓存都不许存。
 *
 * 降级语义：定位失败 / 天气失败都返回 **200 + { ok: false, stage, message }**，
 * 前端据此展示占位并继续跑本地时钟；只有参数非法（400）与超频（429）才是错误状态码。
 */

import { isIP } from 'node:net';
import { Request, Response, Router } from 'express';
import { getStudyWeather } from '../services/weather-service';

const router = Router();

const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 30;
const MAX_TRACKED_IPS = 500;
const hits = new Map<string, { count: number; resetAt: number }>();
export const WEATHER_RATE_LIMIT = MAX_PER_WINDOW;

function normalizeIp(value: string): string {
  return value.replace(/^::ffff:/i, '').trim();
}

/**
 * 是否是「可以拿去问第三方地理定位、也可以当作公网身份」的地址。
 * 除了常规内网段，还排除 CGNAT 100.64/10——Tailscale 全用这一段，而本仓明确支持 Tailnet
 * 访问（见 middleware/auth.ts 的 X-Forwarded-Host 分支），把 100.x.y.z 当公网会把
 * 内网地址外发给 ipwho.is。
 */
export function isPublicIp(ip: string): boolean {
  const value = normalizeIp(ip).toLowerCase();
  if (isIP(value) === 0) return false; // 语法都不成立的，一律不当地址用

  if (value.includes(':')) {
    // IPv6：回环 ::1、未指定 ::、唯一本地 fc00::/7、链路本地 fe80::/10 都算内网。
    if (value === '::' || value === '::1') return false;
    if (/^f[cd]/.test(value)) return false;
    if (/^fe[89ab]/.test(value)) return false;
    return true;
  }

  const [a, b] = value.split('.').map(Number);
  if (a === 0 || a === 10 || a === 127) return false;
  if (a === 100 && b >= 64 && b <= 127) return false;      // CGNAT / Tailscale
  if (a === 169 && b === 254) return false;                // 链路本地
  if (a === 172 && b >= 16 && b <= 31) return false;       // 内网
  if (a === 192 && b === 168) return false;                // 内网
  if (a === 198 && (b === 18 || b === 19)) return false;   // 基准测试网段
  if (a >= 224) return false;                              // 组播与保留
  return true;
}

/**
 * 解析「该拿谁的 IP 去定位」。
 * socket 已是公网地址时直接用（生产是 shell 进程内挂载，socket 就是真实客户端），
 * **并且忽略 XFF**——否则请求方可以自己指定「我在哪」。
 * socket 是内网/回环时（开发态 shell 反代、Tailscale Serve）才看 XFF：本仓的反代是
 * 「追加 socket peer」而不是覆写（shell/lib/proxy.mjs），所以从最右往左**只允许跳过回环跳**
 * （那才是自己的代理），遇到第一个非回环跳就停——再往左全是请求方自己写的，不可信。
 * 与 routes/local-scan.ts 的「每一跳都得是回环」同款威胁模型。
 */
export function resolveClientIp(req: Request): string | null {
  const socketIp = normalizeIp(req.ip || req.socket?.remoteAddress || '');
  if (isPublicIp(socketIp)) return socketIp;

  const forwarded = req.get('x-forwarded-for');
  if (!forwarded) return null;
  const hops = forwarded.split(',').map(normalizeIp);
  for (let index = hops.length - 1; index >= 0; index -= 1) {
    if (isLoopback(hops[index])) continue;
    return isPublicIp(hops[index]) ? hops[index] : null;
  }
  return null;
}

function isLoopback(value: string): boolean {
  const normalized = normalizeIp(value).toLowerCase();
  return normalized === '::1' || normalized === 'localhost' || normalized.startsWith('127.');
}

/** 限流键：只用 socket 地址，绝不采信请求头（否则轮换 XFF 就能绕过限流）。 */
function throttleKeyOf(req: Request): string {
  return normalizeIp(req.socket?.remoteAddress || req.ip || '') || 'local';
}

function throttled(key: string): boolean {
  const now = Date.now();
  const entry = hits.get(key);
  if (!entry || now > entry.resetAt) {
    if (hits.size >= MAX_TRACKED_IPS) {
      for (const [existing, value] of hits) {
        if (now > value.resetAt) hits.delete(existing);
      }
      // 全都在窗口内（异常流量）：直接清空重来，保证这张表有界。
      if (hits.size >= MAX_TRACKED_IPS) hits.clear();
    }
    hits.set(key, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count += 1;
  return entry.count > MAX_PER_WINDOW;
}

/** 测试钩子：清空限流窗口（用例之间不互相吃额度）。 */
export function resetWeatherThrottle(): void {
  hits.clear();
}

function parseCoordinate(raw: unknown, limit: number): number | null | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const value = Number(raw.trim());
  if (!Number.isFinite(value) || Math.abs(value) > limit) return undefined; // 越界＝参数非法
  return value;
}

function parseCity(raw: unknown): string | null | undefined {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  // 挡掉控制字符与换行：城市名会被拼进上游 query，也可能进访问日志。
  if (/[\u0000-\u001f\u007f]/.test(raw)) return undefined;
  return raw.trim().slice(0, 60);
}

router.get('/', async (req: Request, res: Response) => {
  // IP 兜底时 URL 完全相同而响应随客户端 IP 变化：任何共享缓存都不许存。
  res.set('Cache-Control', 'private, no-store');

  if (req.headers['sec-fetch-site'] === 'cross-site') {
    res.status(403).json({ error: '禁止跨站请求' });
    return;
  }

  const latitude = parseCoordinate(req.query.lat, 90);
  const longitude = parseCoordinate(req.query.lon, 180);
  const city = parseCity(req.query.city);
  if (latitude === undefined || longitude === undefined || city === undefined) {
    res.status(400).json({ error: '位置参数不合法' });
    return;
  }
  if ((latitude === null) !== (longitude === null)) {
    res.status(400).json({ error: '经纬度必须同时提供' });
    return;
  }

  // 参数合法才吃限流额度（否则一串 400 就能把正常用户挤出去）。
  if (throttled(throttleKeyOf(req))) {
    res.status(429).json({ error: '天气查询过于频繁，请稍后再试' });
    return;
  }

  try {
    const result = await getStudyWeather({
      city,
      latitude,
      longitude,
      clientIp: city || latitude !== null ? null : resolveClientIp(req),
    });
    res.json({ ...result, source: 'open-meteo' });
  } catch (err) {
    // 服务本身设计为不抛；真抛了也只降级为「天气不可用」，绝不影响学习页其余部分。
    res.status(200).json({
      ok: false,
      stage: 'weather',
      message: String((err as Error)?.message || err),
      source: 'open-meteo',
    });
  }
});

export default router;
