'use strict';
// langRock 统一课程难度规范——三档梯度的唯一事实源。
// 融合前定义在 apps/immerso/shared/difficulty.js（ESM，仅 course 侧可用）；
// 现上提至共享内核，reader/shell 消费同一份预设。原文件改为门面 re-export。
const DIFFICULTIES = {
  easy: {
    label: '简单',
    speed: 0.75,
    hints: true,
    desc: '慢速 0.75× 音频 + 振假名/名词性别色标 + 选择题配对',
  },
  medium: {
    label: '中等',
    speed: 1.0,
    hints: false,
    desc: '常速 1.0× 音频 + 隐藏辅助标识 + 听写/完形填空',
  },
  hard: {
    label: '困难',
    speed: 1.2,
    hints: false,
    desc: '快读 1.2× 音频 + 无图无提示 + 自由跟读',
  },
};

const SPEED_OPTIONS = [0.75, 1.0, 1.2];

// 日语书写显示三档（F-40，设计文档「日语适配」）：
//   standard   标准——按难度出振假名（默认，既有行为）
//   furigana   振假名常显——不受难度/hints 影响，始终给汉字标注读音
//   kana-only  纯假名——课文全文用假名显示（零汉字，入门友好）；
//               注意：只改「显示」，跟读/听写的输入评判仍用原文（sameText 已兼容假名写法）
const KANA_MODES = {
  standard: { label: '标准', desc: '按难度显示振假名', forceFurigana: false, kanaOnly: false },
  furigana: { label: '振假名', desc: '始终显示振假名，不受难度影响', forceFurigana: true, kanaOnly: false },
  'kana-only': { label: '纯假名', desc: '全文用假名显示（零汉字，入门友好）', forceFurigana: false, kanaOnly: true },
};

function difficultyPreset(difficulty) {
  return DIFFICULTIES[difficulty] || DIFFICULTIES.easy;
}

// 设置里展示用的难度选项（含当前语速/辅助状态）。
function difficultyOptions() {
  return Object.entries(DIFFICULTIES).map(([key, d]) => ({ key, ...d }));
}

// 书写显示档位预设；非法值回落 standard（与 difficultyPreset 同口径）。
function kanaModePreset(kanaMode) {
  return KANA_MODES[kanaMode] || KANA_MODES.standard;
}

// 书写显示档位选项（设置页按钮用）。
function kanaModeOptions() {
  return Object.entries(KANA_MODES).map(([key, m]) => ({ key, ...m }));
}

// 语调变体（F-03，设计文档 audio_variants 的 speed+tone 双维度）：
// StepFun TTS 经 instruction 承载；浏览器语音合成无此参数，降级时按自然语调播放。
const TONES = {
  neutral: { label: '自然', desc: '中性自然语调', instruction: '' },
  polite: { label: '亲切', desc: '礼貌亲切，语速更舒缓', instruction: '语气礼貌亲切、语速舒缓，像对朋友说话一样自然' },
};

function tonePreset(tone) {
  return TONES[tone] || TONES.neutral;
}

// 语调选项（设置页按钮用）。
function toneOptions() {
  return Object.entries(TONES).map(([key, t]) => ({ key, ...t }));
}

// ── course-pack ↔ Langrock 标准内容契约常量（零外部依赖，可安全进前后端与导入器） ──
const SCREEN_TYPES = ['intro', 'choice', 'speak', 'build', 'match', 'dictation', 'cloze'];
const UNIT_KINDS = ['core', 'book'];
const COURSE_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const GENDERS = ['m', 'f', 'n'];

function isBookUnit(unit) {
  return Boolean(unit && unit.kind === 'book');
}

function isOptionalLesson(lesson, unit) {
  return Boolean((lesson && lesson.supplemental) || isBookUnit(unit));
}

exports.DIFFICULTIES = DIFFICULTIES;
exports.SPEED_OPTIONS = SPEED_OPTIONS;
exports.KANA_MODES = KANA_MODES;
exports.TONES = TONES;
exports.SCREEN_TYPES = SCREEN_TYPES;
exports.UNIT_KINDS = UNIT_KINDS;
exports.COURSE_LEVELS = COURSE_LEVELS;
exports.GENDERS = GENDERS;
exports.difficultyPreset = difficultyPreset;
exports.difficultyOptions = difficultyOptions;
exports.kanaModePreset = kanaModePreset;
exports.kanaModeOptions = kanaModeOptions;
exports.tonePreset = tonePreset;
exports.toneOptions = toneOptions;
exports.isBookUnit = isBookUnit;
exports.isOptionalLesson = isOptionalLesson;
