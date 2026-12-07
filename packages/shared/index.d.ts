// @langrock/shared 类型声明（手写，零构建）。
export type TargetLanguage = 'cantonese' | 'japanese' | 'german' | 'italian' | 'korean';
export type CourseCode = 'ja' | 'de' | 'zh';

export interface LangInfo {
  code: CourseCode;
  label: string;
  english: string;
  speechLang: string;
  target: TargetLanguage;
}

export declare const TARGET_LANGUAGES: TargetLanguage[];
export declare const COURSE_TO_TARGET: Record<string, TargetLanguage>;
export declare const TARGET_TO_COURSE: Record<string, CourseCode>;
export declare const LANGUAGES: LangInfo[];
export declare function toTargetLanguage(code: string): TargetLanguage | null;
export declare function toCourseCode(target: string): CourseCode | null;
export declare function findLang(code: string): LangInfo | null;
export declare function langLabel(code: string): string;
export declare function speechLang(code: string): string;
export declare function isCourseCode(code: string): boolean;
export declare function isTargetLanguage(target: string): boolean;

/** FSRS 复习卡（F-33：Leitner → FSRS）。due/last_review 为 epoch ms。 */
export interface FsrsCard {
  due: number;
  last_review: number;
  stability: number;
  difficulty: number;
  reps: number;
  lapses: number;
  state: number;
  /** 学习态步数索引（FSRS 毕业进度，必须随卡持久化，否则永远毕不了业） */
  learning_steps: number;
}

/** 存量 Leitner 条目（迁移前形态；grade/isDue/masteryOf 均兼容）。 */
export interface LegacyReviewState {
  box: number;
  due: number;
  seen: number;
  lapsed: number;
}

export declare const BOX_INTERVALS_DAYS: number[];
export declare function intervalForBox(box: number): number;
export declare const MASTERY_KNOWN_DAYS: number;
export declare const MASTERY_MASTERED_DAYS: number;
export declare const STATE: { NEW: number; LEARNING: number; REVIEW: number };
/** 熟练度（稳定度天数）：FSRS 卡取 stability，存量 Leitner 取 box 对应间隔。 */
export declare function masteryOf(item: Partial<FsrsCard & LegacyReviewState> | null | undefined): number;
export declare function grade(item: Partial<FsrsCard & LegacyReviewState> | null | undefined, correct: boolean, now?: number): FsrsCard;
export declare function isDue(item: Partial<FsrsCard & LegacyReviewState> | null | undefined, now?: number): boolean;
export interface DifficultyPreset {
  label: string;
  speed: number;
  hints: boolean;
  desc: string;
}

export declare const DIFFICULTIES: Record<'easy' | 'medium' | 'hard', DifficultyPreset>;
export declare const SPEED_OPTIONS: number[];
export type KanaMode = 'standard' | 'furigana' | 'kana-only';
export interface KanaModePreset {
  label: string;
  desc: string;
  forceFurigana: boolean;
  kanaOnly: boolean;
}
export declare const KANA_MODES: Record<KanaMode, KanaModePreset>;
export declare function difficultyPreset(difficulty: string): DifficultyPreset;
export declare function difficultyOptions(): Array<DifficultyPreset & { key: string }>;
export declare function kanaModePreset(kanaMode: string): KanaModePreset;
export declare function kanaModeOptions(): Array<KanaModePreset & { key: KanaMode }>;
export type Tone = 'neutral' | 'polite';
export interface TonePreset {
  label: string;
  desc: string;
  instruction: string;
}
export declare const TONES: Record<Tone, TonePreset>;
export declare function tonePreset(tone: string): TonePreset;
export declare function toneOptions(): Array<TonePreset & { key: Tone }>;
export type ScreenType = 'intro' | 'choice' | 'speak' | 'build' | 'match' | 'dictation' | 'cloze';
export type UnitKind = 'core' | 'book';
export type CefrLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1' | 'C2';
export type NounGender = 'm' | 'f' | 'n';
export declare const SCREEN_TYPES: ScreenType[];
export declare const UNIT_KINDS: UnitKind[];
export declare const COURSE_LEVELS: CefrLevel[];
export declare const GENDERS: NounGender[];
export declare function isBookUnit(unit: { kind?: string } | null | undefined): boolean;
export declare function isOptionalLesson(lesson: { supplemental?: boolean } | null | undefined, unit?: { kind?: string } | null | undefined): boolean;

export interface ThemeColors {
  primary: string;
  primaryHover: string;
  primaryLight: string;
  bgPrimary: string;
  bgSecondary: string;
  textPrimary: string;
  textSecondary: string;
  border: string;
  success: string;
  warning: string;
  danger: string;
  levelNew: string;
  levelLearning: string;
  levelNearMastery: string;
  phrase: string;
}

export interface Theme {
  brand: string;
  colors: ThemeColors;
  courseDark: Record<string, string>;
  course: Record<string, string>;
  fonts: Record<string, string>;
  radius: Record<string, string>;
}

export declare const theme: Theme;
export declare function applyTheme(root?: { style: { setProperty(k: string, v: string): void } }): void;

export type ApiModule = 'reader' | 'course' | 'shell';
export interface ContractRoute {
  method: string;
  path: string;
  module: ApiModule;
  purpose: string;
}

export declare const API_VERSION: string;
export declare const MODULES: Record<ApiModule, { mount: string; name: string; origin: string }>;
export declare const ROUTES: ContractRoute[];
export declare function errorEnvelope(status: number, code: string, message: string, extra?: Record<string, unknown>): { status: number; body: { error: Record<string, unknown> } };
export declare function routeKey(method: string, path: string): string;
export declare function contractRoutes(): ContractRoute[];
