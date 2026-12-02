// 第二批：GET /api/settings/ai 新增 egress 字段（出口模式 + 最近一次出站结果）。
// 回归三件事：新增字段不破坏既有 providers/capabilities 形状；真实错误码可见；
// 回环 host 与完整 key 绝不外泄（local-chat.test.ts 的隐私口径）。
import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import app from '../server';
import { getDatabase, closeDatabase } from '../db/database';
import { createUser, createSession } from '../services/auth-service';
import { SESSION_COOKIE_NAME } from '../middleware/auth';
import { egressFetch } from '../ai/egress';

const ENV_KEYS = [
  'LANGROCK_EGRESS', 'HTTPS_PROXY', 'https_proxy', 'HTTP_PROXY', 'http_proxy', 'NO_PROXY', 'no_proxy',
] as const;
const originalEnv: Record<string, string | undefined> = {};
for (const k of ENV_KEYS) originalEnv[k] = process.env[k];

function networkFailure(code: string) {
  return Object.assign(new TypeError('fetch failed'), {
    cause: Object.assign(new Error(`simulated ${code}`), { code }),
  });
}

let cookie = '';

beforeEach(() => {
  for (const k of ENV_KEYS) delete process.env[k];
  // 凭据纪律：假 key + 不存在的配置文件，绝不读真实 var/ai.json / stepfun.json。
  vi.stubEnv('AI_CONFIG_PATH', '/tmp/lingq-settings-egress-absent-ai.json');
  vi.stubEnv('STEPFUN_CONFIG_PATH', '/tmp/lingq-settings-egress-absent-stepfun.json');
  vi.stubEnv('STEPFUN_API_KEY', 'sk-fixture-secret-value');
  vi.stubEnv('LANGROCK_LOCAL_CHAT_BASE_URL', '');
  getDatabase(':memory:');
  const account = createUser('settings-egress-user', 'fixture-password-123');
  cookie = SESSION_COOKIE_NAME + '=' + createSession(account.id);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  closeDatabase();
});

afterAll(() => {
  for (const k of ENV_KEYS) {
    if (originalEnv[k] === undefined) delete process.env[k];
    else process.env[k] = originalEnv[k];
  }
});

const getAi = () => request(app).get('/api/settings/ai').set('Cookie', cookie);

describe('GET /settings/ai 的 egress 字段', () => {
  it('尚未出站：mode=direct、last=null，既有字段形状不变，完整 key 不外泄', async () => {
    const res = await getAi().expect(200);
    expect(Array.isArray(res.body.providers)).toBe(true);
    expect(Array.isArray(res.body.capabilities)).toBe(true);
    expect(res.body.egress).toEqual({ mode: 'direct', last: null });
    expect(res.text).not.toContain('sk-fixture-secret-value');
  });

  it('proxy 模式出过站：记录 mode/route/ok/host/at', async () => {
    process.env.LANGROCK_EGRESS = 'proxy';
    process.env.HTTPS_PROXY = 'http://127.0.0.1:12334';
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    await egressFetch('https://api.stepfun.com/v1/audio/speech');
    const res = await getAi().expect(200);
    expect(res.body.egress.mode).toBe('proxy');
    expect(res.body.egress.last).toMatchObject({
      route: 'proxy', ok: true, causeCode: null, host: 'api.stepfun.com',
    });
    expect(typeof res.body.egress.last.at).toBe('number');
  });

  it('网络层失败：设置页能看到真实错误码（不再被守卫文案带偏）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw networkFailure('ECONNRESET'); }));
    await egressFetch('https://api.stepfun.com/v1/audio/speech').catch(() => {});
    const res = await getAi().expect(200);
    expect(res.body.egress.last).toMatchObject({
      route: 'direct', ok: false, causeCode: 'ECONNRESET', host: 'api.stepfun.com',
    });
  });

  it('回环 host 统一显示 local：设置响应不出现 127.0.0.1（local-chat 隐私口径）', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
    await egressFetch('http://127.0.0.1:8080/v1/chat/completions');
    const res = await getAi().expect(200);
    expect(res.body.egress.last.host).toBe('local');
    expect(res.text).not.toMatch(/127\.0\.0\.1/);
  });

  it('未登录仍是 401（requireAuth 口径不变）', async () => {
    await request(app).get('/api/settings/ai').expect(401);
  });
});