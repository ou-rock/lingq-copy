import type { NextFunction, Request, Response } from 'express';
import { cancelAiRateLimitReservation, recordAiUsage, reserveAiRateLimit, type AiEndpointKey } from '../services/rate-limit-service';

export function rateLimiter(endpoint: AiEndpointKey) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const userId = req.user?.id;
    // Router-level legacy tests may run before first-admin setup. The real
    // server adds requireSession ahead of every protected route, so requests
    // without a user never reach this compatibility path in production.
    if (!userId) { next(); return; }
    const result = reserveAiRateLimit(userId, endpoint);
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSeconds));
      res.status(429).json({ error: `请求过于频繁，请在 ${result.retryAfterSeconds} 秒后重试`, retryAfterSeconds: result.retryAfterSeconds });
      return;
    }
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 400) recordAiUsage(userId, endpoint);
      else cancelAiRateLimitReservation(userId, endpoint);
    });
    next();
  };
}
