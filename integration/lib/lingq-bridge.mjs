// LingQ 服务桥接：融合层直接导入 LingQ 后端构建产物（dist，CJS），
// 复用其课程导入与复习调度逻辑——不重写、不改写，只做语言码映射与容错。
//
// 为什么直接导入而不是走 HTTP：LingQ 的导入/复习接口需要登录态（多用户体系），
// 而融合层是受信内部服务；导入 dist 模块可让它以服务身份直接落库，
// 同时完全复用 LingQ 的分词/建课/调度实现。
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

// LingQ 的 TargetLanguage 枚举与 Immerso 语种码的映射
export const LANG_MAP = { ja: 'japanese', de: 'german', zh: 'cantonese', en: 'german' };
export const toLingqLang = (code) => LANG_MAP[String(code || '').split('-')[0]] || 'japanese';

let importService = null;
let reviewService = null;
let loadError = null;

function loadLingqServices() {
  if (importService || loadError) return;
  try {
    const distDir = path.resolve(__dirname, '..', '..', 'apps', 'lingq', 'backend', 'dist');
    importService = require(path.join(distDir, 'services', 'import-service.js'));
    reviewService = require(path.join(distDir, 'services', 'review-service.js'));
  } catch (err) {
    loadError = err;
  }
}

export function lingqAvailable() {
  loadLingqServices();
  return !loadError;
}

export function lingqLoadError() {
  loadLingqServices();
  return loadError ? String(loadError.message || loadError) : null;
}

// 以纯文本创建 LingQ 课程（自动分词 + 入库）。userId 可选（LingQ 多用户）。
export function createLingqLesson({ text, lang = 'ja', title, userId }) {
  loadLingqServices();
  if (!importService) {
    throw new Error(`LingQ 服务不可用（dist 未构建？）：${lingqLoadError()}`);
  }
  const language = toLingqLang(lang);
  const lesson = importService.importText(String(text || ''), language, title || undefined, userId || undefined);
  return lesson;
}

// LingQ 到期复习闪卡（按语种，可选用户）。
export function lingqDueCards(lang = 'ja', userId) {
  loadLingqServices();
  if (!reviewService) return [];
  try {
    return reviewService.getDueCards(toLingqLang(lang), userId || undefined) || [];
  } catch {
    return [];
  }
}
