// course 域 TypeScript 类型（从 public/js 时代的 JSDoc 隐式结构显式化）。
// 只收视图/API 实际消费的字段；JSON 源（content/*.json）可能带更多字段，
// 读取侧按需断言，不做运行时校验（与迁移前的宽松口径一致）。

export interface FuriganaSegment {
  text?: string;
  kana?: string;
}

/** choice 题的 answer 是选项下标（number）；build/dictation/cloze 的 answer 是文本（string）。 */
export type ScreenAnswer = string | number;

/** 文本类屏幕的最小形状（match 配对等非 Screen 结构也按此渲染）。 */
export interface TextLike {
  text?: string;
  kana?: string;
  furigana?: FuriganaSegment[];
}

export interface CourseScene {
  scene?: string;
  sceneImage?: string;
  sceneAlt?: string;
}

export interface Screen extends CourseScene {
  type: string; // intro | choice | speak | build | match | dictation | cloze
  text?: string;
  kana?: string;
  phonetic?: string;
  gender?: 'm' | 'f' | 'n';
  furigana?: FuriganaSegment[];
  prompt?: { kind?: string; text?: string };
  answer?: ScreenAnswer;
  options?: (CourseScene & { text?: string })[];
  pairs?: (CourseScene & { text?: string })[];
  words?: string[];
}

export type CourseLevel = 'A1' | 'A2' | 'B1' | 'B2' | 'C1';
export type CourseLessonLevels = Record<string, { level: CourseLevel; from?: CourseLevel }>;
export interface Lesson {
  id: string;
  title: string;
  screenCount?: number;
  shard?: string;
  supplemental?: boolean;
  screens?: Screen[];
}

export interface Unit {
  id?: string;
  title: string;
  kind?: 'core' | 'book';
  level?: CourseLevel;
  lessons: Lesson[];
}

export interface StorySentence extends CourseScene {
  text: string;
}

export interface Story extends CourseScene {
  id: string;
  title: string;
  supplemental?: boolean;
  sentences: StorySentence[];
}

export interface Course {
  id: string;
  flag?: string;
  name: string;
  nativeName?: string;
  tagline?: string;
  accent?: string;
  speechLang?: string;
  units?: Unit[];
  stories?: Story[];
  storiesShard?: string;
  scenesShard?: string;
  audioShard?: string;
  levels?: CourseLessonLevels;
}

export interface Phrase {
  id?: string;
  courseId: string;
  text: string;
  scene?: string;
  lang?: string;
  addedAt?: string;
}

export interface ReviewItem {
  id: string;
  courseId: string;
  text: string;
  scene?: string;
  lang?: string;
  review?: { box?: number; due?: number };
}

export interface Stats {
  streak: number;
  xp: number;
  dailyGoal: number;
  todayCount: number;
  lastActive?: string;
  today?: string;
}

export interface Settings {
  hints: boolean;
  speechRate: number;
  voiceURI: string | null;
  difficulty: string;
  kanaMode: string;
  tone: string;
  ttsVoices: Record<string, string>;
  /** 每日课程数：设置页经 /api/progress/settings 下发，服务端落 stats.dailyGoal。 */
  dailyGoal?: number;
}

export interface Progress {
  lessons: Record<string, { score: number }>;
  phrases: Phrase[];
  review: Record<string, { box?: number; due?: number; seen?: number; lapsed?: number }>;
  videoSessions: unknown[];
  stats: Stats;
  settings?: Partial<Settings>;
}

export interface LibraryVideo {
  videoId: string;
  title?: string;
  author?: string;
  duration?: string;
  views?: number | string;
  thumbnail?: string;
  publishedAt?: string;
  hasTargetCaptions?: boolean;
  targetCaptionsAsrOnly?: boolean;
  captionLangs?: string[];
}

export interface LibrarySearchResult {
  videos?: LibraryVideo[];
  total?: number;
  withTarget?: number;
  filtered?: boolean;
  cached?: boolean;
}

export interface TranscriptSentence {
  text: string;
  start: number | null;
  duration?: number;
}

export interface Transcript {
  videoId?: string;
  title?: string;
  author?: string;
  lang?: string;
  cached?: boolean;
  sentences: TranscriptSentence[];
}

/** 缺口条目类型：word=单词，chunk=真实语境里的多词表达。 */
export type GapKind = 'word' | 'chunk';

export interface PlanWord {
  key: string;
  surface: string;
  kind?: GapKind;
  count: number;
  /** 综合得分（频次^0.7 × 词性权重 × 语气词惩罚 × reader 词级惩罚）。 */
  score?: number;
  /** 主要词性；chunk 固定为 'phrase'。 */
  pos?: string;
  /** reader 词级：0=词库未见过，1=见过但未学会，2/3=学习中，4=已掌握，5=已忽略。 */
  readerLevel?: number;
  /** 词级词汇覆盖熟悉度 0-1（向后兼容旧字段名 understands）。 */
  understands?: number;
  /** 诚实口径：词/词段级词汇覆盖熟悉度 0-1。 */
  vocabCoverage?: number;
  /** 该花多大精力：skip / light / normal / intensive。 */
  effort?: string;
  effortConfidence?: number;
  /** 判定来源：jev=真模型；heuristic=降级；cache=命中缓存。 */
  jevSource?: string;
  /** 组成该条目的内容词（chunk 为其所含内容词）。 */
  tokens?: string[];
  /** 入选理由，可直接展示。 */
  reason?: string;
  clips?: { start: number; end?: number; sentenceIndex: number }[];
}

/** 覆盖率账目：每一项都可解释，避免「理解度」变成黑盒数字。 */
export interface PlanStats {
  tokenTotal?: number;
  knownTokens?: number;
  unknownTokenCount?: number;
  unknownTokens?: number;
  knownFromReader?: number;
  knownFromCourse?: number;
  ignoredTokens?: number;
  functionTokens?: number;
  fillerTokens?: number;
  chunkCount?: number;
  tokenizer?: 'mecab' | 'space' | 'rule';
}

export interface GrammarPattern {
  id: string;
  label: string;
  level: number;
  count: number;
}

export interface TextDemandProfile {
  version: string;
  lang: 'ja' | 'de';
  grammarPatterns: GrammarPattern[];
  syntaxDemand: number;
  discourseDemand: number;
  speechCps: number | null;
  domains: string[];
  domainDemand: number;
  domainBrief?: string[];
  source: 'jev' | 'stepfun' | 'llm' | 'local-chat' | 'heuristic';
}

export type DimensionBasis = 'observed' | 'text_prior';
export type ComprehensionDimensionKey = 'vocab' | 'grammar' | 'discourse' | 'domain';

export interface ComprehensionProfile {
  overall: number;
  dimensions: {
    vocab: { blocking: number; basis: DimensionBasis; observations: number; coverage: number };
    grammar: { blocking: number; basis: DimensionBasis; observations: number; unseenPatterns: string[]; patternCoverage: number };
    discourse: { blocking: number; basis: DimensionBasis; observations: number; speechCps: number | null; comfortCps: number };
    domain: { blocking: number; basis: DimensionBasis; observations: number; domains: string[]; familiarity: number };
  };
  primaryBottleneck: ComprehensionDimensionKey;
}

export interface GistQuiz {
  id: string;
  lang: 'ja' | 'de';
  question: string;
  options: [string, string, string, string];
  source: 'llm' | 'heuristic';
  cached: boolean;
}

export interface GistQuizGradeResult {
  correct: boolean;
  answerIndex: number;
  explanation: string;
  y: 0 | 1;
}

export interface LibraryPlan {
  video?: { videoId?: string; title?: string; author?: string };
  captionWarning?: string | null;
  /** reader 侧事实源是否可用（词库 + 真实分词器）。 */
  reader?: { available?: boolean; error?: string | null; wordCount?: number };
  /** Jev 词级词汇熟悉度判定的可用性与成本账目。 */
  jev?: {
    available?: boolean;
    error?: string | null;
    model?: string | null;
    usage?: { input_tokens?: number; output_tokens?: number } | null;
    knownSent?: number;
    knownTruncated?: boolean;
  };
  /** 无词库文本客观需求侧（跨用户共享缓存）。 */
  textDemand?: TextDemandProfile;
  /** 四维合取 IRT 综合理解度与主瓶颈诊断。 */
  comprehensionProfile?: ComprehensionProfile;
  analysis?: {
    coverageBefore?: number;
    coverageAfter?: number;
    keyWords?: PlanWord[];
    alreadyUnderstood?: PlanWord[];
    sentences?: TranscriptSentence[];
    stats?: PlanStats;
    grammarPatterns?: GrammarPattern[];
    speechCps?: number | null;
  };
  session?: { rewatchCompleted?: boolean } | null;
  pack?: {
    kind?: string;
    version?: number;
    exportedAt?: string;
    source?: 'pack' | 'pack-recomputed' | string;
  };
}

export interface VocabWord {
  id?: string;
  text: string;
  kana?: string;
  gender?: 'm' | 'f' | 'n';
  domain: string;
  scene?: string;
  speechLang?: string;
}

export interface VocabBank {
  domains: Record<string, string>;
  languages: Record<string, { words: VocabWord[] }>;
}

/** 视频学习会话上报（含 Phase 1–3 负样本校准信号与 1-tap 回执/残差归因/主旨微测）。 */
export interface VideoSessionPayload {
  videoId: string;
  courseId: string;
  words: {
    key: string;
    text: string;
    understands?: number;
    vocabCoverage?: number;
    effort?: string;
    jevSource?: string;
  }[];
  initialCoverage: number;
  targetCoverage: number;
  rewatchCompleted: boolean;
  introMarks?: Record<string, 'known' | 'unknown'>;
  clozeResults?: Array<{ key: string; surface: string; ok: boolean; speechCps?: number | null; predicted?: number | null }>;
  quizResults?: Array<{ key: string; surface: string; ok: boolean; predicted?: number | null }>;
  rewatchMode?: 'off' | 'captions' | 'lookup';
  rewatchRating?: number;
  attribution?: string[];
  gistQuiz?: { correct: boolean; selectedIndex?: number };
  grammarPatterns?: Array<{ id: string; label: string; level: number }>;
  domains?: string[];
  speechCps?: number | null;
  predictedOverall?: number | null;
}
