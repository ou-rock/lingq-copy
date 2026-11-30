// Adapter 注册表：谁在场、谁能干什么、某个能力现在能不能用。
//
// 三条纪律：
//   1. 注册表只放元数据，不放实现。执行由 ai/capabilities/* 按 adapter.id 分发。
//   2. 「没有 provider」是正常状态，不是异常。capabilityStatus() 对无 provider 的
//      能力返回空 availableProviders，绝不抛错——调用方据此决定按钮禁用还是降级。
//   3. 顺序即优先级。index.ts 的注册顺序就是主用/备用顺序（deepseek 先于 ark，
//      与 services/llm-client 的口径一致），不要在这里排序。
//
// 业务方只依赖 ai/index.ts 的出口，永不 import 具体 adapter。

import {
  AiAdapter,
  Capability,
  CapabilityDescriptor,
  CapabilityStatus,
} from './types';
import { localChatSelected, LOCAL_CHAT_ID } from './local-chat';

/** 按注册顺序存放；getAdapters() 返回副本，外部改动不会渗透进来。 */
const adapters: AiAdapter[] = [];

/** 登记一个 adapter。重复登记同一个 id 会忽略（后注册的不覆盖先注册的）。 */
export function registerAdapter(adapter: AiAdapter): void {
  if (!adapter || typeof adapter.id !== 'string' || !adapter.id) return;
  if (adapters.some((a) => a.id === adapter.id)) return;
  adapters.push(adapter);
}

/** 全部已注册 adapter（含未配置凭据的），按注册顺序。 */
export function getAdapters(): AiAdapter[] {
  const local = localChatSelected();
  return adapters.filter(a => a.id === LOCAL_CHAT_ID ? local : !(local && a.capabilities.includes('chat')));
}

/**
 * 某个能力当前可用的 adapter，按优先级顺序。
 *
 * 过滤条件：声明了该能力 + isConfigured() 为真（无凭据 = 不参与，也不报错）；
 * 传了 lang 时再过一遍 supportsLanguage（不声明视为全支持）。
 */
export function adaptersFor(capability: Capability, lang?: string): AiAdapter[] {
  return getAdapters().filter((a) => {
    if (!a.capabilities.includes(capability)) return false;
    let configured = false;
    try {
      configured = a.isConfigured() === true;
    } catch {
      // 凭据探测本身失败（配置损坏等）按未配置处理，不让单个 adapter 拖垮整张表。
      return false;
    }
    if (!configured) return false;
    if (lang && typeof a.supportsLanguage === 'function') {
      try {
        // 必须把 capability 传进去：同一 adapter 的不同能力语种支持可能不同
        // （StepFun ASR 仅中/英，TTS 含日），漏传会把不支持的组合选进来。
        if (!a.supportsLanguage(lang, capability)) return false;
      } catch {
        return false;
      }
    }
    return true;
  });
}

/**
 * 能力描述表：关键性 + 降级形态。types.ts 只定义了形状，这里给出口径，
 * 前端面板与 capabilityStatus() 都从这里取，避免两处各写一份。
 *
 * 关键性判断依据：AI 是增强层，不是地基。阅读、复习、生词本在无 AI 时必须照常工作，
 * 所以五个能力全是 enhancement；差别在降级到哪。
 */
const CAPABILITY_DESCRIPTORS: CapabilityDescriptor[] = [
  {
    id: 'chat',
    criticality: 'enhancement',
    degradation: {
      kind: 'disabled',
      notice: 'AI 功能暂不可用：改写、翻译、短语扫描需要配置 LLM 提供方，阅读与复习不受影响',
    },
  },
  {
    id: 'tts',
    criticality: 'enhancement',
    degradation: {
      kind: 'browser',
      notice: '服务端语音不可用，已改用浏览器语音合成：无词级时间轴，跟读高亮可能不跟随',
    },
  },
  {
    id: 'asr',
    criticality: 'enhancement',
    degradation: {
      kind: 'browser',
      notice: '服务端语音识别不可用，已改用浏览器语音识别：仅部分浏览器支持，且不上传评分',
    },
  },
  {
    id: 'dictionary',
    criticality: 'enhancement',
    degradation: {
      kind: 'local',
      notice: 'AI 释义暂不可用，已改用本地词典与外部词典链接',
    },
  },
  {
    id: 'romanize',
    criticality: 'enhancement',
    degradation: {
      kind: 'local',
      notice: '罗马字转写暂不可用，已改用本地注音规则',
    },
  },
  {
    id: 'transcript',
    criticality: 'enhancement',
    degradation: {
      kind: 'disabled',
      notice: '字幕采集不可用：可手动导入 .srt / .ass / .epub / .txt，或直接粘贴文本',
    },
  },
];

/**
 * 每个能力的可用性快照，供前端决定按钮禁用还是可点。
 *
 * 对每个 Capability 返回一条；无可用 provider 时 availableProviders 是空数组
 * ——这是正常状态（没配 key 的首启就是这个样子），不抛错。
 */
export function capabilityStatus(): CapabilityStatus[] {
  return CAPABILITY_DESCRIPTORS.map((descriptor) => ({
    capability: descriptor.id,
    criticality: descriptor.criticality,
    degradation: descriptor.degradation,
    availableProviders: adaptersFor(descriptor.id).map((a) => a.id),
  }));
}

/**
 * LLM 提供方的一句话摘要，用于启动日志。
 *
 * 输出口径与 services/llm-client.ts 的 describeProviders 逐字一致
 * （「主用 X，备用 Y」/「仅 X（未配置备用）」/「未配置任何 LLM 提供方」），
 * 换到 ai 层不该让日志变形。
 */
export function describeProviders(): string {
  const list = adaptersFor('chat');
  if (list.length === 0) return '未配置任何 LLM 提供方';
  const [primary, ...rest] = list;
  return rest.length
    ? `主用 ${primary.label}，备用 ${rest.map((p) => p.label).join(' / ')}`
    : `仅 ${primary.label}（未配置备用）`;
}
