// @langrock/shared/curriculum 深导入的类型声明。
//
// 为什么深导入而不是聚合入口 '@langrock/shared'：聚合入口 index.js 会 require
// srs.js → ts-fsrs（Node 专用依赖），拖进浏览器产物即违反 design W10 的
// 「产物 grep 无 ts-fsrs」。curriculum.js 本身零 require，可安全进包。
//
// packages/shared 是纯 CJS 且没有逐模块 d.ts，故在此补齐声明；
// 运行时解析靠 workspace hoist（apps/lingq/node_modules/@langrock/shared →
// packages/shared），frontend 不新增依赖声明（U5 裁决）。
declare module '@langrock/shared/curriculum' {
  export interface DifficultyPreset {
    label: string;
    speed: number;
    hints: boolean;
    desc: string;
  }
  export interface KanaModePreset {
    label: string;
    desc: string;
    forceFurigana: boolean;
    kanaOnly: boolean;
  }
  export interface TonePreset {
    label: string;
    desc: string;
    instruction: string;
  }
  export const DIFFICULTIES: Record<string, DifficultyPreset>;
  export const SPEED_OPTIONS: number[];
  export const KANA_MODES: Record<string, KanaModePreset>;
  export const TONES: Record<string, TonePreset>;
  export function difficultyPreset(difficulty: string): DifficultyPreset;
  export function difficultyOptions(): (DifficultyPreset & { key: string })[];
  export function kanaModePreset(kanaMode: string): KanaModePreset;
  export function kanaModeOptions(): (KanaModePreset & { key: string })[];
  export function tonePreset(tone: string): TonePreset;
  export function toneOptions(): (TonePreset & { key: string })[];
  export const SCREEN_TYPES: string[];
  export const UNIT_KINDS: ('core' | 'book')[];
  export const COURSE_LEVELS: string[];
  export const GENDERS: ('m' | 'f' | 'n')[];
  export function isBookUnit(unit: { kind?: string } | null | undefined): boolean;
  export function isOptionalLesson(lesson: { supplemental?: boolean } | null | undefined, unit?: { kind?: string } | null | undefined): boolean;
}
