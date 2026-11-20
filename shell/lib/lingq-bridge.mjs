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
let loadError = null;
let initPromise = null;

function loadLingqServices() {
  if (importService || loadError) return;
  try {
    const distDir = path.resolve(__dirname, '..', '..', 'apps', 'lingq', 'backend', 'dist');
    importService = require(path.join(distDir, 'services', 'import-service.js'));
    reviewService = require(path.join(distDir, 'services', 'review-service.js'));
    tokenizerService = require(path.join(distDir, 'tokenizers', 'tokenizer-service.js'));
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
