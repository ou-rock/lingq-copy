// ai 层的唯一出口：类型契约 + 配置 + 注册表 + 全部 adapter 的注册。
//
// 业务方只 import 这里（或 ai/capabilities/*），永不 import 具体 adapter——
// 换 provider 只改这一个文件，调用方一行不动。
//
// 注册顺序即优先级：deepseek 先于 ark（与 services/llm-client 的主用/备用口径一致），
// 其余 tts / asr / 字幕 provider 依次在后。
//
// 注意：adapter 与 capability 实现由各自文件提供，本文件只做「重新导出 + 注册」，
// 不含任何逻辑。

export * from './types';
export * from './config';
export * from './registry';

// 能力出口：业务方调 ai.chat() / ai.tts() / ai.asr()，不直接 import capabilities/*。
export { chat } from './capabilities/chat';
export { tts } from './capabilities/tts';
export { asr } from './capabilities/asr';

import { registerAdapter } from './registry';
import { deepseekAdapter } from './adapters/deepseek';
import { arkAdapter } from './adapters/ark';
import { msEdgeTtsAdapter } from './adapters/msedge-tts';
import { stepfunAdapter } from './adapters/stepfun';
import { transcriptApiAdapter } from './adapters/transcriptapi';

// 顺序 = 优先级，见文件头。
registerAdapter(deepseekAdapter);
registerAdapter(arkAdapter);
registerAdapter(msEdgeTtsAdapter);
registerAdapter(stepfunAdapter);
registerAdapter(transcriptApiAdapter);
