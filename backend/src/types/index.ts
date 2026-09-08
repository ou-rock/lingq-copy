/**
 * Core TypeScript interfaces and types for LingQ Language Learner
 * Validates: Requirements 2.1, 4.2
 */

// ─── Enums & Literal Types ─────────────────────────────────────────────────────

/** Supported file formats for import */
export type FileFormat = 'srt' | 'ass' | 'txt' | 'epub';

/** Supported target languages */
export type TargetLanguage = 'cantonese' | 'japanese' | 'german' | 'italian' | 'korean';

/** Word mastery level (1=new, 2=learning, 3=near mastery, 4=known, 5=ignored) */
export type WordLevel = 1 | 2 | 3 | 4 | 5;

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

/** A lesson (imported learning unit) */
export interface Lesson {
  id: string;
  title: string;
  language: TargetLanguage;
  content: string;
  importedAt: string;
  sourceUrl?: string;
  audioUrl?: string;
  /** JSON string of BilingualPair[] — line-aligned DE/EN reference translations. */
  translationPairs?: string;
  videoId?: string;
  sourceChannelId?: string;
  /** JSON string: { source: string; target?: string } — caption track languages used. */
  captionTrackLanguages?: string;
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
