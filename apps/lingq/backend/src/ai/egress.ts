// 统一出站层（egress）：AI/课程后端所有出站 fetch 的唯一出口策略。
//
// 为什么需要这一层（两个已确诊的设计缺陷）：
//   1. 出口策略分裂——10 个出站调用点里只有 tts-service / msedge-tts 读 HTTPS_PROXY，
//      其余原生 fetch 直连。本机网络把 api.stepfun.com DNS 劫持到内网地址、直连 TLS
//      被重置（ECONNRESET），同一台机器上「有的 AI 功能通、有的不通」。
//   2. 错误文案误导——网络层失败被上游守卫报成「不支持语言」，把排查方向带偏。
//      归一后的网络错误必须带 cause.code（ECONNRESET/ENOTFOUND/…）与本次实际出口。
//
// LANGROCK_EGRESS 三种模式（每次调用现读，改 env 不用重启，与 ai/config 同口径）：
//   direct（默认）——不附加 per-request dispatcher，跟随全局 dispatcher。默认全局
//     就是直连；若进程被外部 preload 注入过全局代理（setGlobalDispatcher，如
//     lingq-proxy-preload.cjs 的临时路径），这里不覆盖全局，注入仍然生效。
//   proxy —— per-request EnvHttpProxyAgent，读 HTTPS_PROXY/HTTP_PROXY/NO_PROXY。
//     NO_PROXY 里的 127.0.0.1/localhost 由 EnvHttpProxyAgent 内部放行直连，
//     进程内自调用（本地模型等）不会被绕进代理。
//   auto —— 先直连，仅网络层失败（非超时、非 HTTP 错误）时改走代理重试一次，
//     并记录本次实际出口（getLastEgress + 结构化日志）。未配代理 env 时等价 direct。
//
// 稳定性第一：默认 direct，不做隐式探测切换；未知模式值一律按 direct 兜底。
// 超时统一兜底：调用方自带 signal 时原样尊重（各 adapter 的超时口径不变），
// 没带时补 LANGROCK_EGRESS_TIMEOUT_MS（默认 30s，与 BUG-FA-27-01 的口径一致）。

import { log } from '../logging';

export type EgressMode = 'direct' | 'proxy' | 'auto';
/** 本次请求实际走的出口（auto 模式下可能与 mode 不同）。 */
export type EgressRoute = 'direct' | 'proxy';

export interface EgressRecord {
  mode: EgressMode;
  route: EgressRoute;
  host: string;
  /** 网络层是否拿到响应（HTTP 4xx/5xx 也算 true——那是上游语义错误，不是出口问题）。 */
  ok: boolean;
  causeCode?: string;
  at: number;
}

// 最近一次出站记录：供设置页展示「当前出口 + 连通性 + 真实错误码」（第二批接入）。
let lastEgress: EgressRecord | null = null;
export function getLastEgress(): EgressRecord | null {
  return lastEgress;
}

export function egressMode(): EgressMode {
  const v = String(process.env.LANGROCK_EGRESS || '').trim().toLowerCase();
  return v === 'proxy' || v === 'auto' ? v : 'direct';
}

const timeoutMs = () => Number(process.env.LANGROCK_EGRESS_TIMEOUT_MS) || 30_000;

function proxyEnvPresent(): boolean {
  const e = process.env;
  return Boolean(e.HTTPS_PROXY || e.https_proxy || e.HTTP_PROXY || e.http_proxy);
}

// EnvHttpProxyAgent 在构造时快照代理 env，所以按 env 签名缓存；签名变了就重建。
// 旧 agent 用 close()（优雅关闭，等在途请求完成）而不是 destroy()，避免掐断
// 换 env 瞬间仍在飞的请求。undici 用动态 import：direct（默认）路径不依赖它，
// 只有真正要走代理时才加载。
let proxyAgentCache: { sig: string; agent: { close: () => Promise<void> } } | null = null;
async function getProxyAgent() {
  const e = process.env;
  const sig = [e.HTTPS_PROXY, e.https_proxy, e.HTTP_PROXY, e.http_proxy, e.NO_PROXY, e.no_proxy].join('|');
  if (proxyAgentCache && proxyAgentCache.sig === sig) return proxyAgentCache.agent;
  const { EnvHttpProxyAgent } = await import('undici');
  const agent = new EnvHttpProxyAgent();
  if (proxyAgentCache) void proxyAgentCache.agent.close().catch(() => {});
  proxyAgentCache = { sig, agent };
  return agent;
}

/** 超时/主动中止不是网络层故障：原样上抛，保留各 adapter 既有的超时文案分支。 */
function isAbort(err: any): boolean {
  return err?.name === 'AbortError' || err?.name === 'TimeoutError';
}

function hostOf(url: string | URL): string {
  try {
    return new URL(String(url)).host;
  } catch {
    return String(url).slice(0, 80);
  }
}

// 错误归一：参照 ai/adapters/transcriptapi.ts 的先例（把 err.cause.code 带进
// 用户可见文案）。cause 保留原始 cause 链（带 code 的系统错误），下游既有的
// `err?.cause?.code` 读法不变；code='NETWORK' 与 transcriptapi 的归一口径一致。
function networkError(err: any, route: EgressRoute, host: string) {
  const causeCode: string = err?.cause?.code || err?.code || '';
  const detail = causeCode || err?.cause?.message || err?.message || 'fetch failed';
  return Object.assign(
    new Error(
      `出站网络层失败（出口=${route}，host=${host}，${detail}）。`
      + '请检查网络/代理设置（LANGROCK_EGRESS、HTTPS_PROXY）；与 API Key 或语言支持无关。',
    ),
    { code: 'NETWORK', egress: route, causeCode: causeCode || undefined, cause: err?.cause ?? err },
  );
}

async function run(
  url: string | URL,
  init: RequestInit,
  route: EgressRoute,
  host: string,
  record: boolean,
): Promise<Response> {
  const mode = egressMode();
  try {
    // 走 globalThis.fetch：既有测试以 stub fetch 断网，per-request dispatcher 经
    // init 传入（undici 约定），不覆盖全局 dispatcher，与外部 preload 注入共存。
    const res = await globalThis.fetch(url, init);
    if (record) lastEgress = { mode, route, host, ok: true, at: Date.now() };
    return res;
  } catch (err: any) {
    if (isAbort(err)) {
      if (record) lastEgress = { mode, route, host, ok: false, causeCode: err?.name, at: Date.now() };
      throw err;
    }
    const normalized = networkError(err, route, host);
    if (record) lastEgress = { mode, route, host, ok: false, causeCode: normalized.causeCode, at: Date.now() };
    throw normalized;
  }
}

export interface EgressOptions {
  /**
   * 是否把本次出站写进 `getLastEgress()`（设置页「出口可视化」读的就是那一个全局槽）。
   * 默认 true。高频、且与 AI 连通性诊断无关的出站（例如学习页每 10 分钟一次的天气轮询）
   * 应传 false——否则那个槽会长期停在天气域名上，真正排查 AI 出口时看到的是误导信息。
   * 出口模式/代理/超时/错误归一/EXTERNAL_* 日志一律不受影响。
   */
  recordLast?: boolean;
}

/**
 * 统一出站 fetch。签名与原生 fetch 兼容（string | URL + RequestInit），
 * 调用方只需把 `fetch(` 换成 `egressFetch(`，请求体/超时/HTTP 错误处理全部不变。
 */
export async function egressFetch(
  url: string | URL,
  init: RequestInit = {},
  options: EgressOptions = {},
): Promise<Response> {
  const mode = egressMode();
  const host = hostOf(url);
  const record = options.recordLast !== false;
  // 调用方自带 signal 时原样尊重；没带时补统一超时兜底。
  const baseInit: RequestInit = { ...init, signal: init.signal ?? AbortSignal.timeout(timeoutMs()) };

  if (mode === 'proxy') {
    const dispatcher = await getProxyAgent();
    return run(url, { ...baseInit, dispatcher } as RequestInit, 'proxy', host, record);
  }

  if (mode === 'auto' && proxyEnvPresent()) {
    try {
      return await run(url, baseInit, 'direct', host, record);
    } catch (err: any) {
      // 仅网络层失败才换出口：超时/中止与 HTTP 错误不重试（重试无益且放大延迟）。
      if (isAbort(err) || err?.code !== 'NETWORK') throw err;
      // 日志字段走 production-log 的封闭 Fields 口径；host/causeCode 等细节
      // 记录在 getLastEgress() 与归一错误里（设置页第二批从那里取）。
      log.warn('OPERATION_DEGRADED', {
        operation: 'egress-fetch',
        component: 'egress',
        reason: 'direct-network-failure-retry-proxy',
      });
      const dispatcher = await getProxyAgent();
      return run(url, { ...baseInit, dispatcher } as RequestInit, 'proxy', host, record);
    }
  }

  // direct（默认），以及未配代理 env 的 auto：不附加 dispatcher，跟随全局。
  return run(url, baseInit, 'direct', host, record);
}