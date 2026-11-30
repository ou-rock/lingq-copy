'use strict';
// langRock 统一语种注册表——reader（LingQ）、course（Immerso）、shell 三侧的唯一事实源。
//
// 它取代了融合前分散在 5 处、且互相不一致的定义：
//   - apps/lingq/backend/src/types/index.ts 的 TargetLanguage 联合类型
//   - integration/lib/lingq-bridge.mjs 的 LANG_MAP（en→german 的妥协映射）
//   - apps/immerso 各视图里重复的 SPEECH_LANG / LANG_LABEL / LANG_OPTIONS
//   - shell server.mjs 的 LANG_LABEL
//   - apps/immerso/content/courses.json 的 courseId
//
// 约定：
//   code   = course 侧语种码（ja/de/zh，Immerso courseId 同款）
//   target = reader 侧语种（LingQ TargetLanguage 枚举成员）
const TARGET_LANGUAGES = ['cantonese', 'japanese', 'german', 'italian', 'korean'];

// course code → reader target（融合前 LANG_MAP 的纠正版：无匹配时返回 null，由调用方显式报错，
// 而不是像旧桥接层那样把 en 静默映射成 german）
const COURSE_TO_TARGET = { ja: 'japanese', de: 'german', zh: 'cantonese' };
const TARGET_TO_COURSE = { japanese: 'ja', german: 'de', cantonese: 'zh' };

const LANGUAGES = [
  { code: 'ja', label: '日语', english: 'Japanese', speechLang: 'ja-JP', target: 'japanese' },
  { code: 'de', label: '德语', english: 'German', speechLang: 'de-DE', target: 'german' },
  { code: 'zh', label: '粤语', english: 'Cantonese', speechLang: 'zh-HK', target: 'cantonese' },
];

function baseCode(code) {
  return String(code || '').split('-')[0].toLowerCase();
}

function toTargetLanguage(code) {
  return COURSE_TO_TARGET[baseCode(code)] || null;
}

function toCourseCode(target) {
  return TARGET_TO_COURSE[String(target || '')] || null;
}

function findLang(code) {
  const base = baseCode(code);
  return LANGUAGES.find((l) => l.code === base) || null;
}

function langLabel(code) {
  const lang = findLang(code);
  return lang ? lang.label : String(code || '');
}

function speechLang(code) {
  const lang = findLang(code);
  return lang ? lang.speechLang : 'ja-JP';
}

function isCourseCode(code) {
  return findLang(code) !== null;
}

function isTargetLanguage(target) {
  return TARGET_LANGUAGES.includes(String(target || ''));
}

exports.TARGET_LANGUAGES = TARGET_LANGUAGES;
exports.COURSE_TO_TARGET = COURSE_TO_TARGET;
exports.TARGET_TO_COURSE = TARGET_TO_COURSE;
exports.LANGUAGES = LANGUAGES;
exports.toTargetLanguage = toTargetLanguage;
exports.toCourseCode = toCourseCode;
exports.findLang = findLang;
exports.langLabel = langLabel;
exports.speechLang = speechLang;
exports.isCourseCode = isCourseCode;
exports.isTargetLanguage = isTargetLanguage;
