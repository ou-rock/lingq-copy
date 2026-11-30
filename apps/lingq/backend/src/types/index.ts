/**
 * Core TypeScript interfaces and types for LingQ Language Learner
 * Validates: Requirements 2.1, 4.2
 */

// The shared CommonJS entry groups these functions under languages.
const { languages } = require('@langrock/shared') as {
  languages: Pick<typeof import('@langrock/shared'), 'TARGET_LANGUAGES' | 'toTargetLanguage' | 'toCourseCode' | 'isTargetLanguage'>;
};
const { TARGET_LANGUAGES, toTargetLanguage, toCourseCode, isTargetLanguage } = languages;

// ─── Enums & Literal Types ─────────────────────────────────────────────────────

/** Supported file formats for import */
export type FileFormat = 'srt' | 'ass' | 'txt' | 'epub';

/**
 * Supported target languages。
 * 定义已上提至共享内核 @langrock/shared（packages/shared/languages.js）——
 * 与 course 侧语种码（ja/de/zh）的映射是同一份注册表；此处 re-export 保持既有 import 路径。
 */
export type TargetLanguage = (typeof TARGET_LANGUAGES)[number];
export { toTargetLanguage, toCourseCode, isTargetLanguage };

/** Word mastery level (1=new, 2=learning, 3=near mastery, 4=known, 5=ignored) */
export type WordLevel = 1 | 2 | 3 | 4 | 5;

/** Cognitive fluency spectrum compatible with WordLevel 1..5 */
export type FluencyStage = 'blind' | 'recognizable' | 'fluent' | 'active';

/** Material closure lifecycle stage */
export type ClosureStage = 0 | 1 | 2 | 3;

/** Optional 3-second closure self-rating */
export type ClosureSelfRating = 'gist' | 'smooth' | 'hard';

/** Review outcome */
export type ReviewResult = 'remembered' | 'forgotten';

// ─── Core Data Structures ───────────────────────────────────────────────────────

/** A single token produced by the tokenizer */
export interface Token {
  text: string;
  position: number;
  sentenceIndex: number;
  reading?: string;
  partOfSpeech?: string;
  baseForm?: string;
  startTime?: number;
  endTime?: number;
}


/** A single subtitle entry with timing and text */
export interface SubtitleEntry {
  index: number;
  startTime: string;
  endTime: string;
  text: string;
}

/** Tracks the learning status of a word */
export interface WordStatus {
  text: string;
  language: TargetLanguage;
  level: WordLevel;
  definition?: string;
  createdAt: string;
  updatedAt: string;
}

/** A flashcard for spaced repetition review */
export interface Flashcard {
  word: string;
  language: TargetLanguage;
  definition: string;
  contextSentence: string;
  level: WordLevel;
  nextReviewDate: string;
}

/** Progress information for a single lesson */
export interface LessonProgress {
  lessonId: string;
  title: string;
  language: TargetLanguage;
  totalWords: number;
  knownWords: number;
  progress: number;
}

/** Vocabulary distribution across levels */
export interface VocabDistribution {
  level1: number;
  level2: number;
  level3: number;
  level4: number;
  total: number;
}

export const MATERIAL_LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2', 'unknown'] as const;
export type MaterialLevel = (typeof MATERIAL_LEVELS)[number];
export const MATERIAL_SOURCES = ['manual', 'file', 'web', 'html', 'ai', 'unknown'] as const;
export type MaterialSource = (typeof MATERIAL_SOURCES)[number];

/** A lesson (imported learning unit) */
export interface Lesson {
  id: string;
  title: string;
  language: TargetLanguage;
  content: string;
  importedAt: string;
  sourceUrl?: string;
  audioUrl?: string;
  source?: MaterialSource;
  level?: MaterialLevel;
}



/** A phrase created by selecting consecutive tokens */
export interface Phrase {
  id: string;
  text: string;
  language: TargetLanguage;
  lessonId: string;
  startPosition: number;
  endPosition: number;
  level: WordLevel;
}

/** Settings for immersion mode per language */
export interface ImmersionSettings {
  language: TargetLanguage;
  enabled: boolean;
  threshold: number;
}

// ─── Service Interfaces ─────────────────────────────────────────────────────────

/** Subtitle parser interface for SRT/ASS formats */
export interface SubtitleParser {
  parse(content: string): SubtitleEntry[];
  format(entries: SubtitleEntry[]): string;
}

/** Tokenizer interface for splitting text into tokens */
export interface Tokenizer {
  tokenize(text: string): Token[];
}

// ─── Constants ──────────────────────────────────────────────────────────────────

/**
 * Fixed review intervals in days mapped by word level.
 * Level 1 → 1 day, Level 2 → 3 days, Level 3 → 7 days, Level 4 → 15 days
 * Validates: Requirements 4.2
 */
export const REVIEW_INTERVALS: Record<WordLevel, number> = {
  1: 1,
  2: 3,
  3: 7,
  4: 15,
  5: 0, // ignored — never reviewed
};

/**
 * Color mapping for word levels in the reader.
 * Level 1 → blue (new word), Level 2 → yellow (learning),
 * Level 3 → light yellow (near mastery), Level 4 → none (known)
 * Validates: Requirements 2.1
 */
export const LEVEL_COLORS: Record<WordLevel, string> = {
  1: 'blue',
  2: 'yellow',
  3: 'lightyellow',
  4: 'none',
  5: 'none', // ignored
};

// ─── Reading Aid Types ──────────────────────────────────────────────────────────

/** All supported reading aid types */
export type ReadingAidType =
  | 'levelColor'
  | 'bionic'
  | 'morpheme'
  | 'furigana'
  | 'posHighlight'
  | 'jyutping'
  | 'romanization';

/** Level color annotation — highlights token background by word level */
export interface LevelColorAnnotation {
  type: 'levelColor';
  color: string;
}

/** Bionic reading annotation — bolds first N characters */
export interface BionicAnnotation {
  type: 'bionic';
  boldCount: number;
}

/** Morpheme annotation — shows word root/affix boundaries */
export interface MorphemeAnnotation {
  type: 'morpheme';
  morphemes: string[];
  opacity: number;
}

/** Furigana annotation — shows hiragana reading above kanji */
export interface FuriganaAnnotation {
  type: 'furigana';
  reading: string;
  opacity: number;
}

/** Part-of-speech annotation — underlines token with POS color */
export interface PosAnnotation {
  type: 'posHighlight';
  color: string | null;
}

/** Jyutping annotation — shows Cantonese romanization with tone colors */
export interface JyutpingAnnotation {
  type: 'jyutping';
  syllables: { text: string; tone: number; color: string }[];
  opacity: number;
}

/** Romanization annotation — shows romanized text (e.g. Korean) */
export interface RomanizationAnnotation {
  type: 'romanization';
  text: string;
  opacity: number;
}

/** Union of all aid annotation types */
export type AidAnnotation =
  | LevelColorAnnotation
  | BionicAnnotation
  | MorphemeAnnotation
  | FuriganaAnnotation
  | PosAnnotation
  | JyutpingAnnotation
  | RomanizationAnnotation;

/** Metadata for a single token's reading aids */
export interface ReadingAidMetadata {
  position: number;
  text: string;
  level: WordLevel;
  aids: Partial<Record<ReadingAidType, AidAnnotation>>;
}

// ─── Progressive Reading & AI Closure Types ─────────────────────────────────────

export interface WordFluencyMeta {
  fluencyStage: FluencyStage;
  silentExposures: number;
  lookupCount: number;
  seedPriority: number;
  seedContext?: string;
  seedLessonId?: string;
}

export interface LookedUpWordSignal {
  word: string;
  baseForm?: string;
  count: number;
  expandedDetail?: boolean;
  sentenceIndex?: number;
}

export interface ReadingTrajectoryInput {
  sentencesPerPage?: number;
  visitedPages: number[];
  dwellMsPerPage?: Record<string, number>;
  lookedUpWords: LookedUpWordSignal[];
  translatedSentences: number[];
  silentPassedWords?: string[];
  readAlongUsed?: boolean;
  playbackRate?: number;
}

export interface CarryOverSeed {
  word: string;
  baseForm?: string;
  reading?: string;
  definition?: string;
  sentence: string;
  fluencyStage: FluencyStage;
  reason: string;
  score: number;
}

export interface SilentPassCandidate {
  word: string;
  baseForm?: string;
  previousExposures: number;
  nextExposures: number;
  willPromoteToFluent: boolean;
  isSeedReencounter: boolean;
}

export interface VocabSnapshot {
  totalContentWords: number;
  blind: number;
  recognizable: number;
  fluent: number;
  active: number;
  parked: number;
  estimatedUnderstanding: number;
  baselineFluentRatio: number;
  parkedWords: string[];
  blockerWords: string[];
}

export interface RevisitStatus {
  previousStage: 1 | 2 | 3;
  closedAt: string;
  previousUnderstanding: number;
  currentUnderstanding: number;
  deltaUnderstanding: number;
  previousBlockerCount: number;
  currentBlockerCount: number;
  parkedTotal: number;
  parkedNowMastered: number;
  revisitReady: boolean;
  suggestedNextStage: 2 | 3 | null;
}

export interface LessonClosureSummary {
  id: string;
  lessonId: string;
  stage: 1 | 2 | 3;
  closedAt: string;
  selfRating: ClosureSelfRating | null;
  pagesRead: number;
  totalPages: number;
  frictionRate: number;
  estimatedUnderstanding: number;
  aiSummary: string;
  carryOverWords: CarryOverSeed[];
  revisitReady: boolean;
  deltaUnderstanding: number;
  currentUnderstanding: number;
  currentBlockerCount: number;
  previousBlockerCount: number;
  parkedTotal: number;
  parkedNowMastered: number;
  suggestedNextStage: 2 | 3 | null;
}

export interface ClosurePreviewResponse {
  lessonId: string;
  pagesRead: number;
  totalPages: number;
  effectiveReadPages: number[];
  frictionRate: number;
  sentenceTranslateRate: number;
  readCoverageRatio: number;
  estimatedUnderstanding: number;
  recommendedStage: 1 | 2 | 3;
  aiSummary: string;
  silentPass: SilentPassCandidate[];
  parked: string[];
  carryOver: CarryOverSeed[];
  maxCarryOver: number;
  snapshot: VocabSnapshot;
}

export interface ClosureCommitRequest {
  stage: 1 | 2 | 3;
  trajectory: ReadingTrajectoryInput;
  selfRating?: ClosureSelfRating | null;
  carryOverWords?: string[];
  silentPassWords?: string[];
  parkedWords?: string[];
  gistQuizCorrect?: boolean | null;
  aiSummary?: string;
  /** Offline/queued aha events replayed with this commit (SEED-REQ-11). */
  pendingAhaEvents?: PendingAhaEvent[];
}

export interface ClosureCommitResponse {
  closure: LessonClosureSummary;
  promotedWords: string[];
  demotedWords: string[];
  seedWords: string[];
  parkedCount: number;
  /** PRD §6.5 effective-closure verdict (SEED-REQ-12). */
  effectiveClosure: boolean;
  /** Aha events replayed from the offline queue during this commit. */
  replayedAhaCount: number;
  /** PRD §7.2 stage-upgrade BOSS gate verdict (SEED-REQ-21, advisory). */
  bossGate: {
    passed: boolean;
    targetStage: 1 | 2 | 3;
    grantedStage: 1 | 2 | 3;
    reason?: 'gist-quiz' | 'self-rating' | 'consecutive';
    message?: string;
  };
}

export interface FocusBlockerPage {
  pageIndex: number;
  blockers: string[];
  blockerScores: Record<string, number>;
  reencounterSeeds: Array<{ word: string; seedContext?: string; seedLessonId?: string }>;
}

export interface FocusBlockersResponse {
  lessonId: string;
  sentencesPerPage: number;
  totalPages: number;
  pages: FocusBlockerPage[];
  allBlockers: string[];
  allReencounterSeeds: Array<{ word: string; seedContext?: string; seedLessonId?: string }>;
  source?: 'jev' | 'stepfun' | 'local-chat' | 'llm' | 'heuristic';
  recomputing?: boolean;
  computedAt?: string | null;
  vocabVersion?: number;
  algoVersion?: string;
}

export interface LessonBlockerEntry {
  word: string;
  understands: number;
  calibratedUnderstands: number;
  impact: number;
  effort?: string;
  seriesCount?: number;
  partsAppeared?: number;
}

export interface LessonBlockersResponse {
  lessonId: string;
  status: 'ready' | 'heuristic_fallback';
  recomputing: boolean;
  source: 'jev' | 'stepfun' | 'local-chat' | 'llm' | 'heuristic';
  model: string | null;
  vocabVersion: number;
  algoVersion: string;
  ruleVersion: string;
  computedAt: string | null;
  blockers: LessonBlockerEntry[];
  seriesInfo?: {
    totalParts: number;
    cleanChars: number;
    impactLimit: number;
  };
  calibration?: {
    bias: number;
    effectiveBias: number;
    samples: number;
  };
}

export interface MicroActivationCard {
  word: string;
  reading?: string;
  gloss: string;
  originalSentence: string;
  freshSentence: string;
  clozeSentence: string;
  freshTranslation: string;
  source: 'llm' | 'heuristic';
}

// ─── Seed companion (词友) lifecycle types (PRD §8, SRS SEED-REQ-01~24) ───────

/** Six-state seed lifecycle whitelist (server-side validated, no DB CHECK). */
export const SEED_STATES = ['carried', 'awaiting', 'reunion', 'consolidating', 'captured', 'retired'] as const;
export type SeedState = (typeof SEED_STATES)[number];

/** Aha event channel whitelist: toast (user-visible) | silent (journal only). */
export const AHA_CHANNELS = ['toast', 'silent'] as const;
export type AhaChannel = (typeof AHA_CHANNELS)[number];

/** Journal (词友记) query state: carrying covers awaiting/reunion/consolidating. */
export const SEED_JOURNAL_STATES = ['carrying', 'captured'] as const;
export type SeedJournalState = (typeof SEED_JOURNAL_STATES)[number];

export function isSeedState(value: unknown): value is SeedState {
  return typeof value === 'string' && (SEED_STATES as readonly string[]).includes(value);
}

export function isAhaChannel(value: unknown): value is AhaChannel {
  return typeof value === 'string' && (AHA_CHANNELS as readonly string[]).includes(value);
}

/** Seed states that still wait for a reunion (i.e. "carrying" companions). */
export const SEED_CARRYING_STATES: readonly SeedState[] = ['awaiting', 'reunion', 'consolidating'];

/** Offline/queued aha event replayed through closure commit (SEED-REQ-11). */
export interface PendingAhaEvent {
  word: string;
  lessonId: string;
  pageIndex: number;
  metCount: number;
  channel?: AhaChannel;
}

export interface SeedCaptureRequest {
  word: string;
  lessonId: string;
  pageIndex: number;
  metCount: number;
  channel?: AhaChannel;
}

export interface SeedLineage {
  word: string;
  language: string;
  originLessonId: string;
  originLessonTitle: string | null;
  originSentence: string | null;
  carriedAt: string;
  reunionLessonId: string | null;
  reunionAt: string | null;
  capturedAt: string | null;
  reunionCount: number;
  seedMetCount: number;
}

export type SeedCaptureResponse =
  | { captured: true; lineage: SeedLineage }
  | { captured: false; reason: string };

export interface CompanionItem {
  word: string;
  language: string;
  state: SeedState;
  originLessonId: string;
  originLessonTitle: string | null;
  originSentence: string | null;
  carriedAt: string;
  seedMetCount: number;
  reunionCount: number;
  reunionLessonId?: string | null;
  reunionAt?: string | null;
  capturedAt?: string | null;
  recentReunions: Array<{ lessonId: string; lessonTitle: string | null; firedAt: string }>;
}

export interface CompanionsResponse {
  items: CompanionItem[];
}

export interface LessonSeedItem {
  word: string;
  seedState: SeedState;
  seedCarriedAt: string;
  seedMetCount: number;
  seedContext?: string;
  seedLessonId: string;
  originLessonTitle?: string;
}

export interface LessonSeedsResponse {
  lessonId: string;
  seeds: LessonSeedItem[];
}
