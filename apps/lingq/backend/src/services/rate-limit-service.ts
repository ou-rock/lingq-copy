import { getDatabase } from '../db/database';

export const AI_ENDPOINT_KEYS = ['writing-feedback', 'lesson-simplify', 'lesson-generate', 'phrase-scan', 'immersion-definition'] as const;
export type AiEndpointKey = typeof AI_ENDPOINT_KEYS[number];
export interface RateLimitResult { allowed: boolean; retryAfterSeconds: number; }

const WINDOW_MS = Number(process.env.AI_RATE_WINDOW_MS || 60_000);
const WINDOW_LIMIT = Number(process.env.AI_RATE_WINDOW_LIMIT || 8);
const DAILY_LIMIT = Number(process.env.AI_DAILY_LIMIT || 80);
const windows = new Map<string, number[]>();
const pending = new Map<string, number>();

function today(): string { return new Date().toISOString().slice(0, 10); }
function key(userId: string, endpoint: AiEndpointKey): string { return `${userId}:${endpoint}`; }

export function checkAiRateLimit(userId: string, endpoint: AiEndpointKey, now = Date.now()): RateLimitResult {
  const windowKey = key(userId, endpoint);
  const kept = (windows.get(windowKey) || []).filter((time) => now - time < WINDOW_MS);
  windows.set(windowKey, kept);
  const pendingCount = pending.get(windowKey) || 0;
  if (kept.length + pendingCount >= WINDOW_LIMIT) {
    const retryAt = kept[0] ? Math.ceil((kept[0] + WINDOW_MS - now) / 1000) : Math.ceil(WINDOW_MS / 1000);
    return { allowed: false, retryAfterSeconds: Math.max(1, retryAt) };
  }
  const quota = getDatabase().prepare(`SELECT request_count FROM daily_ai_quota
    WHERE user_id = ? AND endpoint_key = ? AND usage_date = ?`).get(userId, endpoint, today()) as { request_count: number } | undefined;
  if ((quota?.request_count || 0) + pendingCount >= DAILY_LIMIT) return { allowed: false, retryAfterSeconds: 86_400 };
  return { allowed: true, retryAfterSeconds: 0 };
}

export function reserveAiRateLimit(userId: string, endpoint: AiEndpointKey, now = Date.now()): RateLimitResult {
  const result = checkAiRateLimit(userId, endpoint, now);
  if (result.allowed) {
    const windowKey = key(userId, endpoint);
    pending.set(windowKey, (pending.get(windowKey) || 0) + 1);
  }
  return result;
}

function releasePending(userId: string, endpoint: AiEndpointKey): void {
  const windowKey = key(userId, endpoint);
  const remaining = (pending.get(windowKey) || 0) - 1;
  if (remaining > 0) pending.set(windowKey, remaining);
  else pending.delete(windowKey);
}

export function recordAiUsage(userId: string, endpoint: AiEndpointKey, now = Date.now()): void {
  releasePending(userId, endpoint);
  const windowKey = key(userId, endpoint);
  windows.set(windowKey, [...(windows.get(windowKey) || []).filter((time) => now - time < WINDOW_MS), now]);
  getDatabase().prepare(`INSERT INTO daily_ai_quota (user_id, endpoint_key, usage_date, request_count, updated_at)
    VALUES (?, ?, ?, 1, datetime('now')) ON CONFLICT(user_id, endpoint_key, usage_date)
    DO UPDATE SET request_count = request_count + 1, updated_at = datetime('now')`).run(userId, endpoint, today());
}

export function cancelAiRateLimitReservation(userId: string, endpoint: AiEndpointKey): void { releasePending(userId, endpoint); }
export function resetAiRateLimitsForTests(): void { windows.clear(); pending.clear(); }
