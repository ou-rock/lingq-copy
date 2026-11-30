// reader 模块（原 LingQ）服务桥接：shell 直接导入 reader 后端构建产物（dist，CJS），
// 复用其课程导入与复习调度逻辑——不重写、不改写，只做语种映射与容错。
//
// 为什么直接导入而不是走 HTTP：reader 的导入/复习接口需要登录态（多用户体系），
// 而 shell 是受信内部服务；导入 dist 模块可让它以服务身份直接落库，
// 同时完全复用 reader 的分词/建课/调度实现。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import shared from '../../packages/shared/index.js';
import { mergeSubtitleSentences, stripSrtTimestamps } from './srt.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// reader 的运行期状态目录由 backend/src/runtime-paths.ts 统一解析：未设置
// LINGQ_DATA_DIR 时按「相对模块位置」落到仓库根 var/reader/，与 cwd 无关。
// 历史上这里被迫在 require dist 之前强制注入 LINGQ_DATA_DIR=<repo>/apps/lingq/data，
// 因为旧默认值是 process.cwd()/data——shell 的 cwd 会把库建到 shell/data/，
// 与 reader 自己的库分裂。默认值改为模块相对后不再需要该补丁；
// Electron 打包版仍由 desktop/main.cjs 显式指向 userData。

// 语种映射统一走共享内核注册表（packages/shared/languages.js）——
// 不再维护本地 LANG_MAP；无对应 reader 语种时返回 null，由调用方显式报错。
export const toLingqLang = (code) => shared.languages.toTargetLanguage(code);

let importService = null;
let reviewService = null;
let tokenizerService = null;
let llmClient = null;
let loadError = null;
let initPromise = null;

function loadLingqServices() {
  if (importService || loadError) return;
  try {
    const distDir = path.resolve(__dirname, '..', '..', 'apps', 'lingq', 'backend', 'dist');
    importService = require(path.join(distDir, 'services', 'import-service.js'));
    reviewService = require(path.join(distDir, 'services', 'review-service.js'));
    tokenizerService = require(path.join(distDir, 'tokenizers', 'tokenizer-service.js'));
    try {
      llmClient = require(path.join(distDir, 'services', 'llm-client.js'));
    } catch {
      llmClient = null;
    }
  } catch (err) {
    loadError = err;
  }
}

// 初始化分词器（Kuromoji 字典加载，需时约数百毫秒）；幂等，重复调用返回同一 Promise。
// 注意：必须走模块级 initializeTokenizers——import-service 内部用的是同一模块单例，
// 自行 new 的实例无法替它完成初始化。
export function ensureLingqReady() {
  loadLingqServices();
  if (loadError) return Promise.reject(loadError);
  if (!initPromise) {
    initPromise = tokenizerService.initializeTokenizers()
      .catch((err) => { initPromise = null; throw err; });
  }
  return initPromise;
}

export function lingqAvailable() {
  loadLingqServices();
  return !loadError;
}

export function lingqLoadError() {
  loadLingqServices();
  return loadError ? String(loadError.message || loadError) : null;
}

// 以纯文本创建 reader 课程（自动分词 + 入库）。lang 接受 course 码（ja/de/zh）
// 或 reader 语种（japanese/german/...）。归属来自已验证的阅读器会话。
export async function createLingqLesson({ text, lang = 'ja', title, userId }) {
  if (!userId) throw new Error('创建阅读课需要已登录的成员');
  await ensureLingqReady();
  if (!importService) {
    throw new Error(`reader 服务不可用（dist 未构建？）：${lingqLoadError()}`);
  }
  const language = shared.languages.isTargetLanguage(lang) ? lang : toLingqLang(lang);
  if (!language) {
    throw new Error(`不支持的语种：${lang}（支持 ${shared.languages.LANGUAGES.map((l) => l.code).join('/')}）`);
  }
  const lesson = importService.importText(String(text || ''), language, title || undefined, userId);
  return lesson;
}

const SUBTITLE_REFINE_SYSTEM = `你是专业的语言学习文本整理编辑。请把截断的视频字幕片段整理成完整、通顺、长度适中的句子。

要求：
1. 严格保留原文的语言、内容和原意，不要翻译、不要删减、不要扩写或总结。
2. 切分标准：每句话表达一个完整的意思即可，句子不需要太长（日语/中文单句一般约 15-45 字；若一句话包含多个独立意思，请在语义完整处自然拆成两句）。
3. 将被字幕截断的半句自然拼接，并补全准确的句末标点（如「。」「？」「！」等）与必要的句内逗号。
4. 去除任何时间戳、序号或无意义的换行；每句占一行，只输出整理后的正文，不要添加标题、编号、引号或说明。`;

/**
 * 将截断的字幕片段（[{text, start, duration}]）整理为无时间戳、通顺完整的阅读文本。
 * 优先调用 LLM 分块断句加标点；LLM 不可用或单块失败时自动降级为确定性规则拼接。
 */
export async function refineSubtitleText(sentences, lang = 'ja') {
  const isCjk = ['ja', 'zh', 'japanese', 'cantonese'].includes(String(lang || 'ja').toLowerCase());
  const cleanCues = (sentences || [])
    .map((s) => (typeof s === 'string' ? s : String(s?.text || '')))
    .flatMap((t) => stripSrtTimestamps(t))
    .map((t) => t.trim())
    .filter(Boolean);
  if (!cleanCues.length) return '';

  loadLingqServices();
  if (!llmClient?.chat) {
    return mergeSubtitleSentences(sentences, lang);
  }

  // 按 ~400 字符分块，兼顾上下文完整、推理模型 token 预算与并发速度
  const chunks = [];
  let buf = [];
  let len = 0;
  for (const cue of cleanCues) {
    if (len + cue.length > 400 && buf.length > 0) {
      chunks.push(buf);
      buf = [];
      len = 0;
    }
    buf.push(cue);
    len += cue.length + 1;
  }
  if (buf.length) chunks.push(buf);

  const CONCURRENCY = 3;
  const refinedParts = new Array(chunks.length);
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (chunk, offset) => {
        const idx = i + offset;
        const rawBlock = chunk.join('\n');
        const rawChars = chunk.join('').length;
        try {
          const res = await llmClient.chat({
            system: SUBTITLE_REFINE_SYSTEM,
            user: `语言：${lang}\n原始字幕片段：\n${rawBlock}`,
            tier: 'flash',
            maxTokens: 4096,
            temperature: 0.1,
            timeoutMs: 45_000,
            label: 'SubtitleRefine',
          });
          const out = String(res?.content || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .join('\n');
          // 防御：若输出异常过短（< 原文 60%），退回确定性规则拼接
          if (out && out.replace(/\s+/g, '').length >= rawChars * 0.6) {
            refinedParts[idx] = out;
          } else {
            refinedParts[idx] = mergeSubtitleSentences(chunk, lang);
          }
        } catch {
          refinedParts[idx] = mergeSubtitleSentences(chunk, lang);
        }
      })
    );
  }
  const merged = refinedParts.filter(Boolean).join('\n').trim() || mergeSubtitleSentences(sentences, lang);
  return merged
    .replace(/([。！？!?])(?![」』）)\s\n])/g, '$1\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}

// reader 到期复习闪卡（按语种，可选用户）。
export function lingqDueCards(lang = 'ja', userId) {
  if (!userId) return [];
  loadLingqServices();
  if (!reviewService) return [];
  const language = shared.languages.isTargetLanguage(lang) ? lang : toLingqLang(lang);
  if (!language) return [];
  try {
    return reviewService.getDueCards(language, userId) || [];
  } catch {
    return [];
  }
}
