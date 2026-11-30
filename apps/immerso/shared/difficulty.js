// 三档难度梯度（设计文档 2.2）：同一份底层语料按难度切换语速与辅助标识。
// 前后端共用：服务端把 difficulty 落地为 speechRate/hints 预设，播放器据此渲染。
//
// 定义已上提至共享内核 @langrock/shared（packages/shared/curriculum.js）——
// reader/shell 消费同一份预设。本文件仅作 ESM 门面，保持 course 侧既有 import 路径不变。
import shared from '../../../packages/shared/index.js';

export const DIFFICULTIES = shared.curriculum.DIFFICULTIES;
export const SPEED_OPTIONS = shared.curriculum.SPEED_OPTIONS;
export const KANA_MODES = shared.curriculum.KANA_MODES;
export const difficultyPreset = shared.curriculum.difficultyPreset;
export const difficultyOptions = shared.curriculum.difficultyOptions;
export const kanaModePreset = shared.curriculum.kanaModePreset;
export const kanaModeOptions = shared.curriculum.kanaModeOptions;
export const TONES = shared.curriculum.TONES;
export const tonePreset = shared.curriculum.tonePreset;
export const toneOptions = shared.curriculum.toneOptions;
