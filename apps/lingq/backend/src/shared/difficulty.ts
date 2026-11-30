// 课程侧难度 / 书写显示 / 语调预设（原 apps/immerso/shared/difficulty.js 的新位置）。
//
// 原文件是浏览器侧 ESM 门面（内部 import packages/shared/index.js 的 curriculum
// 命名空间），backend 是 TypeScript + CommonJS：静态 import 那个 ESM 门面不可行
// （createRequire 需要 import.meta.url，module=commonjs 下被禁；reader 的 src 也没有
// 引用 apps/immerso 的先例）。这里按共享内核的运行时真实形态直接取 curriculum
// 命名空间，取值与原 ESM 门面逐字一致，且不把跨 App 的 ESM 源码拖进 tcs 的 rootDir 编译域。
//
// 唯一消费者是 src/course/routes/api.ts 的 POST /progress/settings，该处以动态 import
// 按需加载本模块（保留原 ESM 门面「用到才加载」的形态，且避开 top-level await 禁令）。
import * as sharedNs from '@langrock/shared';

/** 难度预设（设计文档 2.2）：语速 + 辅助标识。 */
export interface DifficultyPreset {
  label: string;
  speed: number;
  hints: boolean;
  desc: string;
}

/** 日语书写显示档位预设（F-40）。 */
export interface KanaModePreset {
  label: string;
  desc: string;
  forceFurigana: boolean;
  kanaOnly: boolean;
}

/** 语调变体预设（F-03）：StepFun 经 instruction 承载，浏览器语音无此参数。 */
export interface TonePreset {
  label: string;
  desc: string;
  instruction: string;
}

/** @langrock/shared 的 curriculum 命名空间形态（与 packages/shared/curriculum.js 一致）。 */
interface CurriculumKernel {
  DIFFICULTIES: Record<string, DifficultyPreset>;
  KANA_MODES: Record<string, KanaModePreset>;
  TONES: Record<string, TonePreset>;
}

// 共享内核的运行时出口是聚合对象（packages/shared/index.js：
// module.exports = { languages, srs, contract, curriculum, theme, applyTheme }），
// 而其 index.d.ts 只声明扁平命名导出——扁平 import 只能用于类型层，运行期取不到值。
// 与 src/course/lib/srs.ts 取 srs 命名空间是同款做法（不动共享内核类型文件）。
const { curriculum } = sharedNs as unknown as { curriculum: CurriculumKernel };

/** 三档难度梯度（设计文档 2.2）：同一份底层语料按难度切换语速与辅助标识。 */
export const DIFFICULTIES = curriculum.DIFFICULTIES;

/** 书写显示三档（F-40，设计文档「日语适配」）。 */
export const KANA_MODES = curriculum.KANA_MODES;

/** 语调变体（F-03）：neutral / polite。 */
export const TONES = curriculum.TONES;
