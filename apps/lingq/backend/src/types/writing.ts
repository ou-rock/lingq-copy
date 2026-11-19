import type { TargetLanguage } from './index';

export const WRITING_DIMENSIONS = [
  'DIM-LITERAL',
  'DIM-ORDER',
  'DIM-REGISTER',
  'DIM-COLLOCATION',
  'DIM-MORPHOLOGY',
] as const;

export type FeedbackDimension = typeof WRITING_DIMENSIONS[number];
export type ExerciseMode = 'progressive' | 'contrastive' | 'proposed';

export interface FeedbackItem {
  id?: string;
  dimension: FeedbackDimension;
  sourceFragment: string;
  sourceStart: number | null;
  sourceEnd: number | null;
  suggestion: string;
  explanation: string;
}

export interface FeedbackResult {
  feedback: FeedbackItem[];
  provider?: string;
  model?: string;
}

export interface PromptContext {
  lessonId?: string;
  lessonTitle?: string;
  requiredWords?: string[];
}

export interface WritingLevel {
  knownWordCount: number;
  lessonCount: number;
  recommendedDifficulty: 'starter' | 'developing' | 'advanced';
}

export interface WritingRecord {
  id: string;
  userId: string;
  mode: ExerciseMode;
  language: TargetLanguage;
  draft: string;
  promptContext: PromptContext | null;
  feedback: FeedbackItem[];
  createdAt: string;
}

export interface WritingCollectionItem {
  id: string;
  sourceRecordId: string;
  language: TargetLanguage;
  expression: string;
  dimension: FeedbackDimension;
  createdAt: string;
}

export interface ProgressivePrompt {
  id: string;
  type: 'fill-blank' | 'imitation' | 'substitution';
  language: TargetLanguage;
  instruction: string;
  template: string;
  hint: string;
}

export interface ProposedPrompt {
  id: string;
  language: TargetLanguage;
  prompt: string;
  context: PromptContext;
}

export interface GradingResult {
  record: WritingRecord;
  isCorrect?: boolean;
  recommendation?: string;
}
