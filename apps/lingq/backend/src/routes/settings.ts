/**
 * Settings API Routes
 * Handles immersion mode settings per language.
 */

import { Router, Request, Response } from 'express';
import {
  getImmersionSettings,
  setImmersionSettings,
  checkImmersionEligibility,
  getOrCreateImmersionDefinition,
} from '../services/immersion-service';
import {
  capabilityStatus,
  getAdapters,
  getProviderConfig,
  setProviderConfig,
  reloadAiConfig,
  maskKey,
  providerKeyFromEnv,
} from '../ai';
import type { ProviderConfig, ProviderStatus, AiAdapter } from '../ai/types';
import { LOCAL_CHAT_ID } from '../ai/local-chat';
import { egressMode, getLastEgress } from '../ai/egress';
import { TargetLanguage } from '../types';
import { requireAuth } from '../middleware/auth';
import { rateLimiter } from '../middleware/rate-limit';

const router = Router();
router.use(requireAuth);

/**
 * GET /api/settings/immersion/:language/definition?word=... — Target-language
 * definition composed only of words the learner already knows.
 *
 * Returns `{ definition: null }` when the meaning can't be expressed within that
 * vocabulary; the client then shows "暂无沉浸式释义" instead of falling back to
 * Chinese, which would defeat immersion.
 */
router.get('/immersion/:language/definition', rateLimiter('immersion-definition'), async (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const word = req.query.word as string;
    if (!word) {
      return res.status(400).json({ error: '缺少词汇 (word)', message: '缺少词汇 (word)' });
    }

    const definition = await getOrCreateImmersionDefinition(word, language, req.user?.id);
    return res.json({ word, language, definition });
  } catch (error: any) {
    const msg = '获取沉浸式释义失败: ' + (error.message || '未知错误');
    return res.status(500).json({ error: msg, message: msg });
  }
});

router.get('/immersion/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const settings = getImmersionSettings(language, req.user?.id);
    const eligibility = checkImmersionEligibility(language, req.user?.id);

    return res.json({ ...settings, ...eligibility });
  } catch (error: any) {
    return res.status(500).json({ error: '获取沉浸模式设置失败: ' + (error.message || '未知错误') });
  }
});

router.put('/immersion/:language', (req: Request, res: Response) => {
  try {
    const language = req.params.language as TargetLanguage;
    const { enabled, threshold } = req.body;

    if (enabled === undefined) {
      return res.status(400).json({ error: '缺少启用状态参数 (enabled)' });
    }

    if (threshold === undefined || typeof threshold !== 'number' || threshold < 0 || threshold > 100) {
      return res.status(400).json({ error: '阈值无效，必须为 0-100 的数字 (threshold)' });
    }

    const result = setImmersionSettings(language, enabled, threshold, req.user?.id);
    if (!result.success) {
      return res.status(400).json({ error: result.error, gap: result.gap });
    }
    const settings = getImmersionSettings(language, req.user?.id);
    return res.json(settings);
  } catch (error: any) {
    return res.status(500).json({ error: '更新沉浸模式设置失败: ' + (error.message || '未知错误') });
  }
});


/* ---------------- AI 提供方配置 ---------------- */

// 各 provider 在设置页暴露的可编辑字段（ProviderStatus.fields 的来源）。
// AiAdapter 契约里没有 fields，registry/config 也不持有它，所以口径收在这里：
// apiKey 恒在（有 env key 的 provider 才值得露出），其余按各家的真实配置键给。
const AI_PROVIDER_FIELDS: Record<string, string[]> = {
  deepseek: ['apiKey'],
  ark: ['apiKey'],
  stepfun: ['apiKey', 'ttsVoice', 'ttsModel', 'asrModel', 'baseUrl'],
  transcriptapi: ['apiKey'],
  'msedge-tts': [], // Edge Read Aloud 免密钥，无可填字段
};

const canonicalProviderId = (id: string): string =>
  String(id ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');

const aiProviderFields = (id: string): string[] => {
  const known = AI_PROVIDER_FIELDS[canonicalProviderId(id)];
  if (known) return [...known];
  // 未登记的 provider：有 env key 就给一个 apiKey 输入框，否则无可填字段。
  return providerKeyFromEnv(id) ? ['apiKey'] : [];
};

/** isConfigured() 探测失败按未配置处理，不让单个 adapter 拖垮整张表（同 registry 口径）。 */
function safeIsConfigured(adapter: AiAdapter): boolean {
  try {
    return adapter.isConfigured() === true;
  } catch {
    return false;
  }
}

// 完整 key 绝不进响应：ProviderStatus 只带 maskKey() 的掩码，
// 不把 getProviderConfig 的原始配置节透传出去。
function providerStatus(adapter: AiAdapter): ProviderStatus {
  if (adapter.id === LOCAL_CHAT_ID) {
    return {
      id: adapter.id, label: adapter.label, capabilities: adapter.capabilities, configured: safeIsConfigured(adapter),
      enabled: true, serverManaged: true, fields: [], maskedKey: '', fromEnv: false,
    };
  }
  const config = getProviderConfig(adapter.id);
  const envName = providerKeyFromEnv(adapter.id);
  const apiKey = typeof config.apiKey === 'string' ? config.apiKey : '';
  return {
    id: adapter.id,
    label: adapter.label,
    capabilities: adapter.capabilities,
    configured: safeIsConfigured(adapter),
    enabled: config.enabled !== false,
    maskedKey: apiKey ? maskKey(apiKey) : '',
    fromEnv: !!envName && !!(process.env[envName] ?? '').trim(),
    fields: aiProviderFields(adapter.id),
  };
}

/**
 * 出站诊断视图（第二批）：当前出口模式 + 最近一次出站结果，供设置页展示
 * 「真实错误码」而不是被守卫文案带偏。新增字段，不改 providers/capabilities 语义。
 *
 * 回环 host 不外泄：local-chat 的隐私回归（local-chat.test.ts）禁止设置响应出现
 * 127.0.0.1 / 本地模型地址。本地模型属于服务器自管配置，这里统一显示 'local'；
 * 外部 host（api.stepfun.com 等）原样展示，完整 key 依旧绝不出现在响应里。
 */
function egressStatus() {
  const mode = egressMode();
  const last = getLastEgress();
  if (!last) return { mode, last: null };
  const loopback = /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/.test(last.host);
  return {
    mode,
    last: {
      route: last.route,
      ok: last.ok,
      causeCode: last.causeCode ?? null,
      host: loopback ? 'local' : last.host,
      at: last.at,
    },
  };
}

router.get('/ai', (_req: Request, res: Response) => {
  try {
    return res.json({
      providers: getAdapters().map(providerStatus),
      capabilities: capabilityStatus(),
      egress: egressStatus(),
    });
  } catch (error: any) {
    const msg = '读取 AI 提供方配置失败: ' + (error.message || '未知错误');
    return res.status(500).json({ error: msg, message: msg });
  }
});

router.put('/ai/providers/:id', (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '');
    if (id === LOCAL_CHAT_ID) return res.status(403).json({ error: '本地模型由服务器环境配置' });
    const body = req.body as ProviderConfig | undefined;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: '请求体必须是 JSON 对象' });
    }
    const adapter = getAdapters().find((a: AiAdapter) => a.id === id);
    if (!adapter) {
      return res.status(404).json({ error: `未知的 AI 提供方: ${id}` });
    }

    // apiKey 空串表示保持不变——与 course/config.saveConfig 同口径，
    // 避免设置页每次保存都把已存的 key 清空（config 层的空串是「显式清空」，
    // 那个口径只给直接调 setProviderConfig 的调用方用）。
    const patch: ProviderConfig = { ...body };
    if (typeof patch.apiKey === 'string' && !patch.apiKey.trim()) {
      delete patch.apiKey;
    }

    setProviderConfig(id, patch);
    reloadAiConfig();

    // 保存后重新读盘组装状态：调用方拿到的是最新掩码与 enabled，不是请求回显。
    return res.json(providerStatus(adapter));
  } catch (error: any) {
    const msg = '保存 AI 提供方配置失败: ' + (error.message || '未知错误');
    return res.status(500).json({ error: msg, message: msg });
  }
});

router.post('/ai/providers/:id/test', async (req: Request, res: Response) => {
  try {
    const id = String(req.params.id || '');
    const adapter = getAdapters().find((a: AiAdapter) => a.id === id);
    if (!adapter) {
      return res.status(404).json({ error: `未知的 AI 提供方: ${id}` });
    }
    if (!adapter.testConnection) {
      return res.json({ ok: false, message: '该提供方不支持测试连接' });
    }
    const result = await adapter.testConnection();
    return res.json({ ok: !!result.ok, message: result.message || '' });
  } catch (error: any) {
    const msg = '测试连接失败: ' + (error.message || '未知错误');
    return res.status(502).json({ ok: false, error: msg, message: msg });
  }
});

export default router;
