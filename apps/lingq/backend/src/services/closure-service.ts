import { v4 as uuidv4 } from 'uuid';
import { getDatabase, type Database } from '../db/database';
import { getCachedWordDefinitions } from './translation-cache';
import { chat } from './llm-client';
import { extractGrammarPatterns, type GrammarToken } from '../course/lib/grammar-patterns';
import { inferDomainsFromText, type TextDemandProfile } from '../course/comprehension';
import { withCourseOwner } from '../course/lib/account-context';
import { loadLearnerProfile, recordGrammarExposure } from '../course/lib/learner-profile';
import { applyComprehensionFeedback, computeComprehensionProfile } from '../course/lib/irt-comprehension';
import { recordCalibrationSamples } from '../course/lib/calibration';
import { getOrCreateGistQuiz, gradeGistQuiz, toPublicGistQuiz, type PublicGistQuiz } from '../course/lib/gist-quiz';
import {
  ClosureError,
  SENTENCES_PER_PAGE_DEFAULT,
  buildPages,
  computeHeuristicFocusBlockers,
  fluencyWeight,
  getOwnedLesson,
  isContentToken,
  loadLessonTokens,
  loadUserWordsMap,
  normalizeFluencyStage,
  resolveWordRow,
  round3,
  type LessonRow,
  type PageSentence,
  type TokenRow,
  type WordDbRow,
} from './focus-blocker-heuristic';
import { getUnifiedFocusBlockers, onLessonClosed } from './blocker-snapshot-service';
import {
  markSeedsAwaitingForOtherLessons,
  computeWordLessonGaps,
  percentile75,
  recordSeedCarry,
  replayPendingAhaEvents,
  writeSeedCarried,
  writeSeedConsolidating,
  writeSeedRetired,
} from './seed-service';
import type {
  CarryOverSeed,
  ClosureCommitRequest,
  ClosureCommitResponse,
  ClosurePreviewResponse,
  ClosureSelfRating,
  FluencyStage,
  FocusBlockersResponse,
  LessonClosureSummary,
  MicroActivationCard,
  ReadingTrajectoryInput,
  SilentPassCandidate,
  TargetLanguage,
  VocabSnapshot,
  WordLevel,
} from '../types';

export { ClosureError, SENTENCES_PER_PAGE_DEFAULT, computeHeuristicFocusBlockers };
export const MIN_PAGE_DWELL_MS = 3000;
export const SILENT_PROMOTE_THRESHOLD = 2;
/** Default companions carried per lesson (PRD §9, SEED-REQ-12). */
export const SEED_DEFAULT_PER_LESSON = 3;
/** Hard cap per lesson (unchanged from the baseline, SEED-REQ-12). */
export const SEED_MAX_PER_LESSON = 5;
export const DEFAULT_CARRY_OVER_CAP = SEED_DEFAULT_PER_LESSON;
export const MAX_CARRY_OVER_CAP = SEED_MAX_PER_LESSON;
export const REVISIT_DELTA_THRESHOLD = 0.15;
/** Stage 2→3 needs a stricter ecological delta than 1→2 (PRD §7.1, SEED-REQ-21). */
export const REVISIT_DELTA_THRESHOLD_STAGE3 = 0.25;

// ─── Stage-upgrade BOSS gate (PRD §7.2 / SEED-REQ-21) ─────────────────────────

export interface StageBossGateInput {
  requestedStage: 1 | 2 | 3;
  /** Latest stage already reached for this lesson (0 = never closed). */
  prevStage: 0 | 1 | 2 | 3;
  /** Result of the single-question gist quiz, or null when not answered. */
  gistQuizCorrect: boolean | null;
  selfRating: ClosureSelfRating | null;
}

export interface StageBossGateResult {
  /** True when the requested stage may be recorded as-is. */
  passed: boolean;
  /** Stage the closure actually records. */
  grantedStage: 1 | 2 | 3;
  targetStage: 1 | 2 | 3;
  reason?: 'gist-quiz' | 'self-rating' | 'consecutive';
  message?: string;
}

const SELF_RATING_STAGE: Record<Exclude<ClosureSelfRating, null>, 1 | 2 | 3> = {
  hard: 1,
  gist: 2,
  smooth: 3,
};

/** Gentle, never punitive copy for a missed BOSS gate (PRD §7.2). */
export const BOSS_GATE_MISS_MESSAGE = '主线还没完全抓住，过两天再来';

/**
 * PRD §7.2 light gate for stage upgrades:
 *  - 1→2: the one-question gist quiz must be answered correctly;
 *  - 2→3: correct answer AND the self rating must agree with the system
 *    recommendation (or the learner already answered correctly on a previous
 *    closure of the same lesson — "two consecutive correct answers").
 *
 * A failed gate never clears progress and never blocks the closure itself: the
 * closure is simply stored at the stage already reached.
 */
export function evaluateStageBossGate(input: StageBossGateInput): StageBossGateResult {
  const { requestedStage, prevStage, gistQuizCorrect, selfRating } = input;
  // A stage that is not an upgrade is always granted as requested.
  const grantedStage: 1 | 2 | 3 = requestedStage > prevStage && prevStage >= 1
    ? (prevStage as 1 | 2 | 3)
    : requestedStage;
  const base: StageBossGateResult = { passed: true, grantedStage, targetStage: requestedStage };

  // No upgrade to validate (first closure, repeat, or a downgrade).
  if (requestedStage <= prevStage) return base;

  if (requestedStage === 2) {
    if (gistQuizCorrect !== true) {
      return { ...base, passed: false, grantedStage, reason: 'gist-quiz', message: BOSS_GATE_MISS_MESSAGE };
    }
    return base;
  }

  // requestedStage === 3
  if (gistQuizCorrect !== true) {
    return { ...base, passed: false, grantedStage, reason: 'gist-quiz', message: BOSS_GATE_MISS_MESSAGE };
  }
  const selfRatingStage = selfRating ? SELF_RATING_STAGE[selfRating] : null;
  if (selfRatingStage === 3) return base;
  return {
    ...base,
    passed: false,
    grantedStage,
    reason: selfRatingStage === null ? 'gist-quiz' : 'self-rating',
    message: BOSS_GATE_MISS_MESSAGE,
  };
}

// ─── Seed selection enhancement (SEED-REQ-14) ────────────────────────────────
// Struggle weighting and cross-lesson recurrence prediction are additive and
// independently switchable, so the baseline carry-over scoring can be restored
// by setting either weight to 0 (env override).

export const SEED_STRUGGLE_WEIGHT_CAP = 1.0;

function weightFromEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

export function struggleWeightConfig(): number {
  return weightFromEnv('SEED_STRUGGLE_WEIGHT', 1);
}

export function recurrenceWeightConfig(): number {
  return weightFromEnv('SEED_RECURRENCE_WEIGHT', 1);
}

/**
 * Predict how soon a word is likely to reappear: 0 when it has never crossed
 * lessons, up to 1 when its historical gaps are tight (a reunion is due).
 */
export function recurrenceBoostFor(
  db: Database,
  owner: string | null,
  language: TargetLanguage,
  word: string
): number {
  const gaps = computeWordLessonGaps(db, word, language, owner);
  if (gaps.length === 0) return 0;
  const median = percentile75(gaps);
  if (median <= 1) return 1;
  if (median >= 4) return 0;
  return round3((4 - median) / 3);
}

interface ClosureDbRow {
  id: string;
  lesson_id: string;
  user_id: string | null;
  stage: number;
  closed_at: string;
  self_rating: string | null;
  pages_read: number;
  total_pages: number;
  friction_rate: number;
  sentence_translate_rate: number;
  estimated_understanding: number;
  carry_over_words_json: string;
  parked_words_json: string;
  silent_passed_words_json: string;
  vocab_snapshot_json: string;
  ai_summary: string;
  gist_quiz_correct: number | null;
  read_along_used: number;
  playback_rate: number | null;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

function formatSqlTimestampMs(ms: number): string {
  return new Date(ms).toISOString().replace('T', ' ').replace('Z', '');
}

function nowSqlTimestamp(): string {
  return formatSqlTimestampMs(Date.now());
}

function nextMonotonicClosureTimestamp(prevClosedAt?: string | null): string {
  const nowMs = Date.now();
  let candidate = formatSqlTimestampMs(nowMs);
  if (prevClosedAt && prevClosedAt >= candidate) {
    const isIsoLike = prevClosedAt.includes('T') || prevClosedAt.endsWith('Z');
    const isoPrev = isIsoLike ? prevClosedAt : `${prevClosedAt.replace(' ', 'T')}Z`;
    const parsedPrev = Date.parse(isoPrev);
    if (Number.isFinite(parsedPrev)) {
      const nextMs = Math.max(nowMs, parsedPrev + 1);
      candidate = formatSqlTimestampMs(nextMs);
      if (candidate <= prevClosedAt && isIsoLike) {
        candidate = new Date(nextMs).toISOString();
        if (candidate <= prevClosedAt) {
          candidate = new Date(Math.floor(Math.max(nowMs, parsedPrev) / 1000) * 1000 + 1000).toISOString();
        }
      }
    }
    if (candidate <= prevClosedAt) {
      candidate = `${prevClosedAt}.1`;
    }
  }
  return candidate;
}

function computeWholeLessonVocabState(
  tokens: TokenRow[],
  language: TargetLanguage,
  wordMap: Map<string, WordDbRow>
): {
  totalContentWords: number;
  blind: number;
  recognizable: number;
  fluent: number;
  active: number;
  estimatedUnderstanding: number;
  baselineFluentRatio: number;
} {
  const uniqueContent = new Map<string, string | null>();
  for (const tok of tokens) {
    if (!isContentToken(tok, language)) continue;
    const w = tok.text.trim();
    if (!uniqueContent.has(w)) uniqueContent.set(w, tok.base_form);
  }

  let blind = 0;
  let recognizable = 0;
  let fluent = 0;
  let active = 0;
  let weightSum = 0;
  let totalContentWords = 0;

  for (const [w, baseForm] of uniqueContent.entries()) {
    const row = resolveWordRow(wordMap, w, baseForm);
    if (row?.level === 5) continue;
    totalContentWords += 1;
    const stage = normalizeFluencyStage(row);
    const level = row?.level ?? 1;
    weightSum += fluencyWeight(stage, level);
    if (stage === 'active' || level >= 4) active += 1;
    else if (stage === 'fluent' || level === 3) fluent += 1;
    else if (stage === 'recognizable' || level === 2) recognizable += 1;
    else blind += 1;
  }

  const estimatedUnderstanding = totalContentWords > 0
    ? round3(clamp(weightSum / totalContentWords, 0, 1))
    : 1.0;
  const baselineFluentRatio = totalContentWords > 0
    ? round3((fluent + active) / totalContentWords)
    : 1.0;

  return {
    totalContentWords,
    blind,
    recognizable,
    fluent,
    active,
    estimatedUnderstanding,
    baselineFluentRatio,
  };
}

function resolveEffectiveReadPages(
  totalPages: number,
  pages: PageSentence[][],
  trajectory: ReadingTrajectoryInput
): number[] {
  const rawVisited = Array.isArray(trajectory.visitedPages) ? trajectory.visitedPages : [0];
  const validVisited = [...new Set(
    rawVisited
      .map((n) => Number(n))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < totalPages)
  )].sort((a, b) => a - b);

  if (validVisited.length === 0) {
    return [];
  }

  const dwellMap = trajectory.dwellMsPerPage;
  const hasDwellSignal = dwellMap && typeof dwellMap === 'object' && Object.keys(dwellMap).length > 0;
  if (!hasDwellSignal) {
    return validVisited;
  }

  const translatedSet = new Set(
    (trajectory.translatedSentences || []).map((n) => Number(n)).filter((n) => Number.isInteger(n))
  );
  const lookedAnySentence = new Set<string>();
  const lookedBySentence = new Map<number, Set<string>>();
  for (const item of trajectory.lookedUpWords || []) {
    const w = String(item?.word || '').trim();
    if (!w) continue;
    const sIdx = item?.sentenceIndex;
    if (typeof sIdx === 'number' && Number.isInteger(sIdx) && sIdx >= 0) {
      let set = lookedBySentence.get(sIdx);
      if (!set) {
        set = new Set<string>();
        lookedBySentence.set(sIdx, set);
      }
      set.add(w);
    } else {
      lookedAnySentence.add(w);
    }
  }

  const effective = validVisited.filter((pageIdx) => {
    const dwellMs = Number(dwellMap[String(pageIdx)] ?? 0);
    if (Number.isFinite(dwellMs) && dwellMs >= MIN_PAGE_DWELL_MS) return true;
    const sents = pages[pageIdx] || [];
    for (const s of sents) {
      if (translatedSet.has(s.sentenceIndex)) return true;
      const sentLooked = lookedBySentence.get(s.sentenceIndex);
      for (const tok of s.tokens) {
        const txt = tok.text.trim();
        if (lookedAnySentence.has(txt) || sentLooked?.has(txt)) return true;
      }
      if (sentLooked) {
        for (const lw of sentLooked) {
          if (s.text.includes(lw)) return true;
        }
      }
    }
    return false;
  });

  return effective;
}

function getWordDefinitionHint(
  db: Database,
  owner: string | null,
  language: TargetLanguage,
  word: string,
  baseForm?: string | null
): string | undefined {
  const row = db.prepare(
    `SELECT definition FROM word_definitions
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ? AND word_text IN (?, ?)
     ORDER BY id DESC LIMIT 1`
  ).get(owner, language, word, baseForm && baseForm !== '*' ? baseForm : word) as { definition: string } | undefined;
  if (row?.definition) return row.definition;

  const cached = getCachedWordDefinitions(language, word)
    || (baseForm && baseForm !== '*' ? getCachedWordDefinitions(language, baseForm) : null);
  return cached?.[0];
}

export function computeFocusBlockers(
  lessonId: string,
  userId?: string,
  sentencesPerPage: number = SENTENCES_PER_PAGE_DEFAULT
): FocusBlockersResponse {
  return getUnifiedFocusBlockers(lessonId, userId, sentencesPerPage, { enqueueIfNeeded: false });
}

interface ContentWordAgg {
  word: string;
  baseForm?: string;
  reading?: string;
  partOfSpeech: string | null;
  totalFreq: number;
  readFreq: number;
  inReadPages: boolean;
  inTranslatedSentence: boolean;
  bestSentence: string;
  level: number;
  fluencyStage: FluencyStage;
  silentExposures: number;
  lastSilentLessonId: string | null;
  seedPriority: number;
  seedLessonId: string | null;
  lookupCountSession: number;
  expandedSession: boolean;
  familyLookedUp: boolean;
  resolvedWordText?: string;
}

function aggregateLessonContentWords(
  lesson: LessonRow,
  tokens: TokenRow[],
  pages: PageSentence[][],
  effectiveReadPages: number[],
  wordMap: Map<string, WordDbRow>,
  trajectory: ReadingTrajectoryInput
): {
  words: Map<string, ContentWordAgg>;
  readTokenOccurrences: number;
  readSentenceCount: number;
  translatedReadSentenceCount: number;
} {
  const readPageSet = new Set(effectiveReadPages);
  const translatedSet = new Set(
    (trajectory.translatedSentences || []).map((n) => Number(n)).filter((n) => Number.isInteger(n))
  );
  const lookupMap = new Map<string, { count: number; expanded: boolean }>();
  const lookedBaseForms = new Set<string>();
  for (const item of trajectory.lookedUpWords || []) {
    const w = String(item?.word || '').trim();
    if (!w) continue;
    const prev = lookupMap.get(w) || { count: 0, expanded: false };
    prev.count += Math.max(1, Number(item.count) || 1);
    if (item.expandedDetail) prev.expanded = true;
    lookupMap.set(w, prev);
    lookedBaseForms.add(w);
    if (item.baseForm && item.baseForm !== '*') {
      lookedBaseForms.add(item.baseForm.trim());
    }
    const resolvedFromLookup = resolveWordRow(wordMap, w, item.baseForm);
    if (resolvedFromLookup?.text) {
      lookedBaseForms.add(resolvedFromLookup.text.trim());
    }
  }
  for (const tok of tokens) {
    const w = tok.text.trim();
    if (!w || !lookupMap.has(w)) continue;
    lookedBaseForms.add(w);
    if (tok.base_form && tok.base_form !== '*') {
      lookedBaseForms.add(tok.base_form.trim());
    }
    const resolved = resolveWordRow(wordMap, w, tok.base_form);
    if (resolved?.text) {
      lookedBaseForms.add(resolved.text.trim());
    }
  }

  const words = new Map<string, ContentWordAgg>();
  let readTokenOccurrences = 0;
  let readSentenceCount = 0;
  let translatedReadSentenceCount = 0;

  pages.forEach((pageSentences, pageIdx) => {
    const isReadPage = readPageSet.has(pageIdx);
    for (const s of pageSentences) {
      const sentTranslated = translatedSet.has(s.sentenceIndex);
      if (isReadPage) {
        readSentenceCount += 1;
        if (sentTranslated) translatedReadSentenceCount += 1;
      }

      for (const tok of s.tokens) {
        if (!isContentToken(tok, lesson.language)) continue;
        if (isReadPage) readTokenOccurrences += 1;

        const w = tok.text.trim();
        let agg = words.get(w);
        if (!agg) {
          const row = resolveWordRow(wordMap, w, tok.base_form);
          const sessionLookup = lookupMap.get(w) || { count: 0, expanded: false };
          const baseClean = tok.base_form && tok.base_form !== '*' ? tok.base_form.trim() : undefined;
          const familyLookedUp =
            sessionLookup.count > 0 ||
            lookedBaseForms.has(w) ||
            (baseClean ? lookedBaseForms.has(baseClean) : false) ||
            (row?.text ? lookedBaseForms.has(row.text.trim()) : false);
          agg = {
            word: w,
            ...(baseClean ? { baseForm: baseClean } : {}),
            ...(tok.reading ? { reading: tok.reading } : {}),
            partOfSpeech: tok.part_of_speech,
            totalFreq: 0,
            readFreq: 0,
            inReadPages: false,
            inTranslatedSentence: false,
            bestSentence: s.text,
            level: row?.level ?? 1,
            fluencyStage: normalizeFluencyStage(row),
            silentExposures: row?.silent_exposures ?? 0,
            lastSilentLessonId: row?.last_silent_lesson_id ?? null,
            seedPriority: row?.seed_priority ?? 0,
            seedLessonId: row?.seed_lesson_id ?? null,
            lookupCountSession: sessionLookup.count,
            expandedSession: sessionLookup.expanded,
            familyLookedUp,
            ...(row?.text ? { resolvedWordText: row.text } : {}),
          };
          words.set(w, agg);
        }
        agg.totalFreq += 1;
        if (isReadPage) {
          agg.readFreq += 1;
          agg.inReadPages = true;
          if (sentTranslated) agg.inTranslatedSentence = true;
          // Prefer a concise readable sentence (18..85 chars) from read pages
          if (
            s.text.length >= 12 &&
            (agg.bestSentence.length < 12 ||
              (s.text.length <= 85 && Math.abs(s.text.length - 42) < Math.abs(agg.bestSentence.length - 42)))
          ) {
            agg.bestSentence = s.text;
          }
        }
      }
    }
  });

  return { words, readTokenOccurrences, readSentenceCount, translatedReadSentenceCount };
}

function recommendClosureStage(
  readCoverageRatio: number,
  estimatedUnderstanding: number,
  frictionRate: number,
  sentenceTranslateRate: number
): 1 | 2 | 3 {
  if (
    readCoverageRatio >= 0.8 &&
    estimatedUnderstanding >= 0.92 &&
    frictionRate <= 1.5 &&
    sentenceTranslateRate <= 0.08
  ) {
    return 3;
  }
  if (readCoverageRatio >= 0.5 && estimatedUnderstanding >= 0.78 && frictionRate <= 5.0) {
    return 2;
  }
  return 1;
}

function buildClosureAiSummary(
  title: string,
  stage: 1 | 2 | 3,
  pagesRead: number,
  totalPages: number,
  silentCount: number,
  promotedCount: number,
  seedCount: number,
  parkedCount: number
): string {
  const stageName = stage === 3 ? 'Stage 3 · 内化可裸听' : stage === 2 ? 'Stage 2 · 读通畅' : 'Stage 1 · 懂大意';
  const progressPart = `已吸收「${title}」前 ${pagesRead}/${totalPages} 页核心脉络，按「${stageName}」结案归档。`;
  const promoPart = promotedCount > 0 ? `其中 ${promotedCount} 词已跨篇流畅晋升，` : silentCount > 0 ? `累计 ${silentCount} 词无摩擦放行，` : '';
  const tailPart = seedCount > 0
    ? `精选 ${seedCount} 个重点词带往后续阅读自然激活，其余 ${parkedCount} 个超纲/未读词已妥善封存，不占复习队列。`
    : `其余 ${parkedCount} 个超纲或未读词已暂存快照，零复习负担。`;
  return progressPart + promoPart + tailPart;
}

export function previewLessonClosure(
  lessonId: string,
  userId: string | undefined,
  trajectory: ReadingTrajectoryInput
): ClosurePreviewResponse {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const tokens = loadLessonTokens(db, lessonId);
  const perPage = trajectory.sentencesPerPage ?? SENTENCES_PER_PAGE_DEFAULT;
  const pages = buildPages(tokens, lesson.language, perPage);
  const effectiveReadPages = resolveEffectiveReadPages(pages.length, pages, trajectory);
  const wordMap = loadUserWordsMap(db, lesson.language, owner);
  const blockersRes = computeFocusBlockers(lessonId, userId, perPage);
  const blockerSet = new Set(blockersRes.allBlockers);
  const titleLower = lesson.title.toLowerCase();

  const {
    words,
    readTokenOccurrences,
    readSentenceCount,
    translatedReadSentenceCount,
  } = aggregateLessonContentWords(lesson, tokens, pages, effectiveReadPages, wordMap, trajectory);

  let totalLookups = 0;
  for (const item of trajectory.lookedUpWords || []) {
    totalLookups += Math.max(1, Number(item?.count) || 1);
  }
  const frictionRate = round3((totalLookups / Math.max(1, readTokenOccurrences)) * 100);
  const sentenceTranslateRate = round3(translatedReadSentenceCount / Math.max(1, readSentenceCount));
  const readCoverageRatio = round3(effectiveReadPages.length / Math.max(1, pages.length));

  // Snapshot counts across whole article
  let blind = 0;
  let recognizable = 0;
  let fluent = 0;
  let active = 0;
  let totalReadWeight = 0;
  let readUniqueCount = 0;
  let totalArticleWeight = 0;
  let totalUniqueCount = 0;

  const nonFluentAggs: ContentWordAgg[] = [];

  for (const agg of words.values()) {
    if (agg.level === 5) continue;
    totalUniqueCount += 1;
    const w = fluencyWeight(agg.fluencyStage, agg.level);
    totalArticleWeight += w;

    if (agg.inReadPages) {
      readUniqueCount += 1;
      // Subtract a small penalty if looked up in this session
      const sessionPenalty = agg.lookupCountSession > 0 ? Math.min(0.4, agg.lookupCountSession * 0.15) : 0;
      totalReadWeight += Math.max(0.1, w - sessionPenalty);
    }

    if (agg.fluencyStage === 'active' || agg.level >= 4) {
      active += 1;
    } else if (agg.fluencyStage === 'fluent' || agg.level === 3) {
      fluent += 1;
    } else if (agg.fluencyStage === 'recognizable' || agg.level === 2) {
      recognizable += 1;
      nonFluentAggs.push(agg);
    } else {
      blind += 1;
      nonFluentAggs.push(agg);
    }
  }

  const readUnderstanding = readUniqueCount > 0 ? round3(clamp(totalReadWeight / readUniqueCount, 0, 1)) : 1.0;
  const estimatedUnderstanding = totalUniqueCount > 0
    ? round3(clamp(totalArticleWeight / totalUniqueCount, 0, 1))
    : 1.0;
  const baselineFluentRatio = totalUniqueCount > 0
    ? round3((fluent + active) / totalUniqueCount)
    : 1.0;

  const recommendedStage = recommendClosureStage(
    readCoverageRatio,
    readUnderstanding,
    frictionRate,
    sentenceTranslateRate
  );

  const getFamilyKey = (agg: Pick<ContentWordAgg, 'word' | 'baseForm' | 'resolvedWordText'>): string =>
    (agg.resolvedWordText || agg.baseForm || agg.word).trim();

  // Track 1: Silent Pass (on effective read pages, not looked up, not in translated sentence)
  const silentPass: SilentPassCandidate[] = [];
  const silentByFamily = new Map<string, SilentPassCandidate>();
  const explicitSilentSet = Array.isArray(trajectory.silentPassedWords) && trajectory.silentPassedWords.length > 0
    ? new Set(trajectory.silentPassedWords.map((w) => w.trim()).filter(Boolean))
    : null;

  for (const agg of nonFluentAggs) {
    if (!agg.inReadPages) continue;
    if (agg.lookupCountSession > 0 || agg.familyLookedUp || agg.inTranslatedSentence) continue;
    if (explicitSilentSet && !explicitSilentSet.has(agg.word)) continue;

    const familyKey = getFamilyKey(agg);
    if (silentByFamily.has(familyKey)) continue;

    const isSeedReencounter = agg.seedPriority > 0 && Boolean(agg.seedLessonId && agg.seedLessonId !== lessonId);
    const sameLessonAlready = agg.lastSilentLessonId === lessonId;
    const nextExposures = sameLessonAlready ? agg.silentExposures : agg.silentExposures + 1;
    const willPromoteToFluent = isSeedReencounter || nextExposures >= SILENT_PROMOTE_THRESHOLD;

    const candidate: SilentPassCandidate = {
      word: agg.word,
      ...(agg.baseForm ? { baseForm: agg.baseForm } : {}),
      previousExposures: agg.silentExposures,
      nextExposures,
      willPromoteToFluent,
      isSeedReencounter,
    };
    silentPass.push(candidate);
    silentByFamily.set(familyKey, candidate);
  }

  // Track 3: Carry-over Seeds (capped at DEFAULT_CARRY_OVER_CAP=3, max 5)
  // Prioritize recognizable ("裕富"-class) or lightly looked-up high-leverage words in read pages.
  const carryCandidatesByFamily = new Map<string, { agg: ContentWordAgg; score: number; reason: string; familyKey: string }>();
  for (const agg of nonFluentAggs) {
    if (!agg.inReadPages) continue;
    const familyKey = getFamilyKey(agg);
    // If any form of this word family is already promoting to fluent right now via silentPass,
    // exclude sibling forms from carryOver so commit doesn't re-seed an already-promoted word.
    const sp = silentByFamily.get(familyKey);
    if (sp?.willPromoteToFluent) continue;

    let score = 0;
    const reasons: string[] = [];
    if (agg.fluencyStage === 'recognizable' || agg.level === 2) {
      score += 3.0;
      reasons.push('已浅识待激活');
    }
    // SEED-REQ-14: struggle weighting — the friction the learner actually felt
    // this session (lookup count + full-card expansion) makes a word a better
    // companion candidate. Configurable via SEED_STRUGGLE_WEIGHT (0 disables).
    // Admission still uses the baseline score: the enhancement only re-ranks
    // words that already qualified, so the baseline carry-over set is stable.
    const struggleWeight = struggleWeightConfig();
    const struggle = struggleWeight > 0
      ? Math.min(
          SEED_STRUGGLE_WEIGHT_CAP,
          agg.lookupCountSession * 0.3 + (agg.expandedSession ? 0.4 : 0)
        )
      : 0;
    if (struggle > 0) reasons.push('本次卡壳强度');
    if (agg.lookupCountSession === 1) {
      score += 2.4;
      reasons.push('本次轻查过 1 次');
    } else if (agg.lookupCountSession >= 2 || agg.expandedSession) {
      score += 2.1;
      reasons.push('高频卡壳词');
    }
    if (blockerSet.has(agg.word) || titleLower.includes(agg.word.toLowerCase())) {
      score += 1.6;
      reasons.push('全文关键卡点');
    }
    if (agg.readFreq >= 2) {
      score += Math.min(2.0, agg.readFreq * 0.5);
      reasons.push(`已读段落复现 ${agg.readFreq} 次`);
    }
    if (silentByFamily.has(familyKey) && score < 2.0) {
      // Purely blind single-encounter silent pass stays in silentPass, not carryOver
      continue;
    }
    // SEED-REQ-14: struggle + recurrence are ranking signals layered on top of
    // the baseline admission score, never a way to smuggle new words in.
    let enhancedScore = score;
    if (struggle > 0) enhancedScore += round3(struggle * struggleWeight);
    const recurrenceWeight = recurrenceWeightConfig();
    if (recurrenceWeight > 0) {
      const recurrence = recurrenceBoostFor(db, owner, lesson.language, agg.word);
      if (recurrence > 0) {
        enhancedScore += round3(recurrence * recurrenceWeight);
        reasons.push('预计即将重逢');
      }
    }
    if (score >= 1.5 || agg.lookupCountSession > 0) {
      const nextEntry = {
        agg,
        score: round3(enhancedScore),
        reason: reasons[0] || '高杠杆核心词',
        familyKey,
      };
      const prevEntry = carryCandidatesByFamily.get(familyKey);
      if (
        !prevEntry ||
        nextEntry.score > prevEntry.score ||
        (nextEntry.score === prevEntry.score && nextEntry.agg.readFreq > prevEntry.agg.readFreq)
      ) {
        carryCandidatesByFamily.set(familyKey, nextEntry);
      }
    }
  }

  const carryCandidates = [...carryCandidatesByFamily.values()];
  carryCandidates.sort((a, b) => b.score - a.score || b.agg.readFreq - a.agg.readFreq);
  const chosenCarry = carryCandidates.slice(0, DEFAULT_CARRY_OVER_CAP);
  const carrySet = new Set(chosenCarry.map((c) => c.agg.word));
  const carryFamilySet = new Set(chosenCarry.map((c) => c.familyKey));

  const carryOver: CarryOverSeed[] = chosenCarry.map(({ agg, score, reason }) => {
    const def = getWordDefinitionHint(db, owner, lesson.language, agg.word, agg.baseForm);
    return {
      word: agg.word,
      ...(agg.baseForm ? { baseForm: agg.baseForm } : {}),
      ...(agg.reading ? { reading: agg.reading } : {}),
      ...(def ? { definition: def } : {}),
      sentence: agg.bestSentence,
      fluencyStage: agg.fluencyStage,
      reason,
      score,
    };
  });

  // Remove any chosen carry-over word/family from silentPass so 3-way partition is clean & disjoint
  const finalSilentPass: SilentPassCandidate[] = [];
  const finalSilentFamilySet = new Set<string>();
  for (const [familyKey, s] of silentByFamily.entries()) {
    if (carryFamilySet.has(familyKey) || carrySet.has(s.word)) continue;
    finalSilentPass.push(s);
    finalSilentFamilySet.add(familyKey);
  }

  // Track 2: Parked (everything else among nonFluentAggs: unread pages + low-leverage peripheral words)
  const parked: string[] = [];
  for (const agg of nonFluentAggs) {
    const familyKey = getFamilyKey(agg);
    if (!finalSilentFamilySet.has(familyKey) && !carryFamilySet.has(familyKey)) {
      parked.push(agg.word);
    }
  }

  const promotedCount = finalSilentPass.filter((s) => s.willPromoteToFluent).length;
  const aiSummary = buildClosureAiSummary(
    lesson.title,
    recommendedStage,
    effectiveReadPages.length,
    pages.length,
    finalSilentPass.length,
    promotedCount,
    carryOver.length,
    parked.length
  );

  const snapshot: VocabSnapshot = {
    totalContentWords: totalUniqueCount,
    blind,
    recognizable,
    fluent,
    active,
    parked: parked.length,
    estimatedUnderstanding,
    baselineFluentRatio,
    parkedWords: parked,
    blockerWords: blockersRes.allBlockers,
  };

  return {
    lessonId,
    pagesRead: effectiveReadPages.length,
    totalPages: pages.length,
    effectiveReadPages,
    frictionRate,
    sentenceTranslateRate,
    readCoverageRatio,
    estimatedUnderstanding,
    recommendedStage,
    aiSummary,
    silentPass: finalSilentPass,
    parked,
    carryOver,
    maxCarryOver: MAX_CARRY_OVER_CAP,
    snapshot,
  };
}

function computeLocalRevisitMetrics(
  db: Database,
  lessonId: string,
  language: TargetLanguage,
  owner: string | null,
  closure: ClosureDbRow
): {
  currentUnderstanding: number;
  deltaUnderstanding: number;
  previousBlockerCount: number;
  currentBlockerCount: number;
  parkedTotal: number;
  parkedNowMastered: number;
  revisitReady: boolean;
  suggestedNextStage: 2 | 3 | null;
} {
  let snapshot: Partial<VocabSnapshot> = {};
  try {
    snapshot = JSON.parse(closure.vocab_snapshot_json || '{}');
  } catch {
    snapshot = {};
  }
  const parkedWords: string[] = Array.isArray(snapshot.parkedWords)
    ? snapshot.parkedWords
    : (() => {
        try { return JSON.parse(closure.parked_words_json || '[]'); } catch { return []; }
      })();
  const prevBlockers: string[] = Array.isArray(snapshot.blockerWords) ? snapshot.blockerWords : [];

  const tokens = loadLessonTokens(db, lessonId);
  const wordMap = loadUserWordsMap(db, language, owner);
  const uniqueContent = new Map<string, string | null>();
  for (const tok of tokens) {
    if (!isContentToken(tok, language)) continue;
    const w = tok.text.trim();
    if (!uniqueContent.has(w)) uniqueContent.set(w, tok.base_form);
  }

  let weightSum = 0;
  let totalCount = 0;
  for (const [w, baseForm] of uniqueContent.entries()) {
    const row = resolveWordRow(wordMap, w, baseForm);
    if (row?.level === 5) continue;
    totalCount += 1;
    weightSum += fluencyWeight(normalizeFluencyStage(row), row?.level ?? 1);
  }
  const currentUnderstanding = totalCount > 0 ? round3(weightSum / totalCount) : 1.0;
  const previousUnderstanding = Number.isFinite(closure.estimated_understanding)
    ? closure.estimated_understanding
    : Number(snapshot.estimatedUnderstanding ?? 0.5);
  const deltaUnderstanding = round3(currentUnderstanding - previousUnderstanding);

  let parkedNowMastered = 0;
  for (const pw of parkedWords) {
    const row = resolveWordRow(wordMap, pw, uniqueContent.get(pw));
    const stage = normalizeFluencyStage(row);
    if (row && (row.level >= 3 || stage === 'fluent' || stage === 'active')) {
      parkedNowMastered += 1;
    }
  }

  let currentBlockerCount = 0;
  for (const bw of prevBlockers) {
    const row = resolveWordRow(wordMap, bw, uniqueContent.get(bw));
    const stage = normalizeFluencyStage(row);
    if (!row || (row.level < 3 && stage !== 'fluent' && stage !== 'active')) {
      currentBlockerCount += 1;
    }
  }

  const stage = closure.stage as 1 | 2 | 3;
  // PRD §7.1 / SEED-REQ-21: ecological delta thresholds are graded per stage.
  // 1→2 needs Δ ≥ 0.15; 2→3 is stricter at Δ ≥ 0.25. The absolute
  // currentUnderstanding shortcuts stay as a fallback for very short lessons.
  const deltaThreshold = stage >= 2 ? REVISIT_DELTA_THRESHOLD_STAGE3 : REVISIT_DELTA_THRESHOLD;
  const revisitReady = stage < 3 && (
    deltaUnderstanding >= deltaThreshold ||
    (stage === 1 && currentUnderstanding >= 0.85) ||
    (stage === 2 && currentUnderstanding >= 0.95)
  );
  const suggestedNextStage: 2 | 3 | null = !revisitReady
    ? null
    : stage === 1
      ? (currentUnderstanding >= 0.94 ? 3 : 2)
      : 3;

  return {
    currentUnderstanding,
    deltaUnderstanding,
    previousBlockerCount: prevBlockers.length,
    currentBlockerCount,
    parkedTotal: parkedWords.length,
    parkedNowMastered,
    revisitReady,
    suggestedNextStage,
  };
}

function rowToClosureSummary(
  db: Database,
  row: ClosureDbRow,
  language: TargetLanguage,
  owner: string | null
): LessonClosureSummary {
  let carryOverWords: CarryOverSeed[] = [];
  try {
    carryOverWords = JSON.parse(row.carry_over_words_json || '[]');
  } catch {
    carryOverWords = [];
  }
  const metrics = computeLocalRevisitMetrics(db, row.lesson_id, language, owner, row);
  return {
    id: row.id,
    lessonId: row.lesson_id,
    stage: row.stage as 1 | 2 | 3,
    closedAt: row.closed_at,
    selfRating: (row.self_rating as ClosureSelfRating | null) ?? null,
    pagesRead: row.pages_read,
    totalPages: row.total_pages,
    frictionRate: row.friction_rate,
    estimatedUnderstanding: row.estimated_understanding,
    aiSummary: row.ai_summary,
    carryOverWords,
    ...metrics,
  };
}

export function getLatestClosureWithRevisit(
  lessonId: string,
  userId?: string
): LessonClosureSummary | null {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const row = db.prepare(
    `SELECT * FROM lesson_closures
     WHERE lesson_id = ? AND COALESCE(user_id, '') = COALESCE(?, '')
     ORDER BY closed_at DESC, id DESC LIMIT 1`
  ).get(lessonId, owner) as ClosureDbRow | undefined;
  if (!row) return null;
  return rowToClosureSummary(db, row, lesson.language, owner);
}

/**
 * Batch-compute closure & revisit summary for a list of lesson IDs (used by lesson-summary.ts).
 */
export function getBatchClosureSummaries(
  db: Database,
  userId: string,
  lessonIds: string[]
): Map<string, LessonClosureSummary> {
  const out = new Map<string, LessonClosureSummary>();
  if (lessonIds.length === 0) return out;
  const placeholders = lessonIds.map(() => '?').join(',');
  const rows = db.prepare(
    `SELECT lc.*, l.language AS lesson_language
     FROM lesson_closures lc
     JOIN lessons l ON l.id = lc.lesson_id
     WHERE COALESCE(lc.user_id, '') = COALESCE(?, '')
       AND lc.lesson_id IN (${placeholders})
     ORDER BY lc.closed_at DESC, lc.id DESC`
  ).all(userId, ...lessonIds) as Array<ClosureDbRow & { lesson_language: TargetLanguage }>;

  for (const row of rows) {
    if (out.has(row.lesson_id)) continue;
    out.set(row.lesson_id, rowToClosureSummary(db, row, row.lesson_language, userId));
  }
  return out;
}

function selfRatingToY(selfRating: ClosureSelfRating | null | undefined, estimated: number): number {
  if (selfRating === 'smooth') return 0.90;
  if (selfRating === 'gist') return 0.72;
  if (selfRating === 'hard') return 0.45;
  return clamp(estimated, 0.25, 0.95);
}

function feedbackToLearnerProfile(
  lesson: LessonRow,
  owner: string | null,
  tokens: TokenRow[],
  effectiveReadPages: number[],
  pages: PageSentence[][],
  trajectory: ReadingTrajectoryInput,
  estimatedUnderstanding: number,
  selfRating: ClosureSelfRating | null | undefined,
  gistQuizCorrect: boolean | null | undefined
): void {
  if (
    process.env.VITEST &&
    !process.env.LEARNER_PROFILE_PATH &&
    !process.env.IMMERSO_DATA_DIR &&
    !process.env.CALIBRATION_PATH
  ) {
    return;
  }
  const courseLang: 'ja' | 'de' | null =
    lesson.language === 'japanese' ? 'ja' : lesson.language === 'german' ? 'de' : null;
  if (!courseLang) return;

  try {
    withCourseOwner(owner, () => {
      const readPageSet = new Set(effectiveReadPages);
      const translatedSet = new Set(
        (trajectory.translatedSentences || []).map((n) => Number(n)).filter((n) => Number.isInteger(n))
      );

      const cleanSentences: GrammarToken[][] = [];
      const frictionSentences: GrammarToken[][] = [];
      const readTextParts: string[] = [];

      pages.forEach((pageSentences, pIdx) => {
        if (!readPageSet.has(pIdx)) return;
        for (const s of pageSentences) {
          readTextParts.push(s.text);
          const gTokens: GrammarToken[] = s.tokens.map((t) => {
            const base = t.base_form && t.base_form !== '*' ? t.base_form : t.text;
            return {
              surface: t.text,
              key: base.toLowerCase(),
              pos: t.part_of_speech || '',
              posDetail: '',
              base,
            };
          });
          if (translatedSet.has(s.sentenceIndex)) frictionSentences.push(gTokens);
          else cleanSentences.push(gTokens);
        }
      });

      const cleanPatterns = cleanSentences.length ? extractGrammarPatterns(cleanSentences, courseLang) : [];
      const frictionPatterns = frictionSentences.length ? extractGrammarPatterns(frictionSentences, courseLang) : [];
      if (cleanPatterns.length) {
        recordGrammarExposure(
          courseLang,
          cleanPatterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
          { friction: false }
        );
      }
      if (frictionPatterns.length) {
        recordGrammarExposure(
          courseLang,
          frictionPatterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
          { friction: true }
        );
      }

      const combinedText = `${lesson.title} ${readTextParts.join(' ')}`;
      const domains = inferDomainsFromText(combinedText);
      const allPatterns = [...cleanPatterns, ...frictionPatterns];
      const y = typeof gistQuizCorrect === 'boolean'
        ? (gistQuizCorrect ? 1 : 0)
        : selfRatingToY(selfRating, estimatedUnderstanding);

      const speechCps = trajectory.readAlongUsed
        ? clamp(5.5 * (Number(trajectory.playbackRate) || 0.9), 2, 16)
        : null;

      const demand: TextDemandProfile = {
        version: 'closure-v1',
        lang: courseLang,
        grammarPatterns: allPatterns,
        syntaxDemand: clamp(0.3 + allPatterns.length * 0.04, 0.2, 0.9),
        discourseDemand: clamp(0.35 + (translatedSet.size / Math.max(1, cleanSentences.length + frictionSentences.length)) * 0.5, 0.2, 0.9),
        speechCps,
        domains,
        domainDemand: domains.includes('daily') && domains.length === 1 ? 0.25 : 0.6,
        domainBrief: [],
        source: 'heuristic',
      };

      const profileBefore = loadLearnerProfile(courseLang);
      const predictedProfile = computeComprehensionProfile({
        lang: courseLang,
        textDemand: demand,
        vocabCoverage: estimatedUnderstanding,
        vocabObservations: tokens.length,
        profile: profileBefore,
      });

      const attribution: string[] = [];
      if (translatedSet.size > 0 && estimatedUnderstanding >= 0.8) attribution.push('grammar');

      applyComprehensionFeedback({
        lang: courseLang,
        y,
        predictedOverall: predictedProfile.overall,
        predictedProfile,
        grammarPatterns: allPatterns.map((p) => ({ id: p.id, label: p.label, level: p.level })),
        domains,
        speechCps,
        attribution: attribution.length ? attribution : undefined,
      });

      if (!process.env.VITEST || process.env.CALIBRATION_PATH || process.env.IMMERSO_DATA_DIR) {
        recordCalibrationSamples([
          {
            courseId: courseLang,
            videoId: lesson.id,
            key: lesson.id,
            surface: lesson.title,
            predicted: predictedProfile.overall,
            source: 'irt',
            actual: y,
            actualType: 'closure',
            attribution: attribution.length ? attribution : undefined,
            speechCps,
          },
        ]);
      }
    });
  } catch {
    // 旁路四维画像更新失败不阻塞结案主流程
  }
}

export function commitLessonClosure(
  lessonId: string,
  userId: string | undefined,
  req: ClosureCommitRequest
): ClosureCommitResponse {
  const stage = Number(req.stage);
  if (![1, 2, 3].includes(stage)) {
    throw new ClosureError(400, '结案阶段 stage 必须为 1、2 或 3');
  }
  const selfRating = req.selfRating ?? null;
  if (selfRating !== null && !['gist', 'smooth', 'hard'].includes(selfRating)) {
    throw new ClosureError(400, '体感校准参数 selfRating 无效');
  }

  // Stage-upgrade BOSS gate (PRD §7.2 / SEED-REQ-21): an upgrade over the
  // learner's latest closure for this lesson is validated against the light
  // gist-quiz check. The verdict is advisory — the closure itself stays free
  // and zero-penalty (PRD 铁律 1 / §7.2), so the requested stage is recorded
  // as-is while the client is told whether the upgrade is system-verified.
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const prevClosureStageRow = db.prepare(
    `SELECT stage FROM lesson_closures
      WHERE lesson_id = ? AND COALESCE(user_id, '') = COALESCE(?, '')
      ORDER BY closed_at DESC, id DESC LIMIT 1`
  ).get(lessonId, owner) as { stage: number } | undefined;
  const prevStage = (prevClosureStageRow?.stage ?? 0) as 0 | 1 | 2 | 3;
  const bossGate = evaluateStageBossGate({
    requestedStage: stage as 1 | 2 | 3,
    prevStage,
    gistQuizCorrect: typeof req.gistQuizCorrect === 'boolean' ? req.gistQuizCorrect : null,
    selfRating,
  });

  const tokens = loadLessonTokens(db, lessonId);
  const perPage = req.trajectory?.sentencesPerPage ?? SENTENCES_PER_PAGE_DEFAULT;
  const pages = buildPages(tokens, lesson.language, perPage);
  const trajectory = req.trajectory || { visitedPages: [0], lookedUpWords: [], translatedSentences: [] };
  const preview = previewLessonClosure(lessonId, userId, trajectory);

  const surfaceToBaseForm = new Map<string, string>();
  for (const tok of tokens) {
    const w = tok.text.trim();
    if (!w || surfaceToBaseForm.has(w)) continue;
    if (tok.base_form && tok.base_form !== '*' && tok.base_form.trim() !== w) {
      surfaceToBaseForm.set(w, tok.base_form.trim());
    }
  }

  const findWordStmt = db.prepare(
    `SELECT id, text, level, fluency_stage, silent_exposures, last_silent_lesson_id, lookup_count, seed_priority, seed_lesson_id,
            seed_context, seed_state, seed_carried_at, seed_met_count, updated_at
     FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
  );
  const findWordWithBaseForm = (word: string, baseForm?: string | null): WordDbRow | undefined => {
    const clean = word.trim();
    const direct = findWordStmt.get(clean, lesson.language, owner) as WordDbRow | undefined;
    if (direct) return direct;
    const candidateBase = baseForm && baseForm !== '*' ? baseForm.trim() : surfaceToBaseForm.get(clean);
    if (candidateBase && candidateBase !== clean) {
      return findWordStmt.get(candidateBase, lesson.language, owner) as WordDbRow | undefined;
    }
    return undefined;
  };
  const insertWordStmt = db.prepare(
    `INSERT INTO words (
       user_id, text, language, level, fluency_stage, silent_exposures,
       last_silent_lesson_id, lookup_count, seed_priority, seed_context, seed_lesson_id,
       seed_state, seed_carried_at, seed_met_count, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  // Enforce carry-over cap <= 5 and exclude level >= 3 / fluent / active / level 5 words
  const isAlreadyFluentOrIgnored = (row?: WordDbRow): boolean => {
    if (!row) return false;
    const st = normalizeFluencyStage(row);
    return row.level >= 3 || st === 'fluent' || st === 'active';
  };
  const previewCarryMap = new Map(preview.carryOver.map((c) => [c.word, c]));
  const resolveCommitFamilyKey = (word: string, baseForm?: string | null): string => {
    const clean = word.trim();
    const existing = findWordWithBaseForm(clean, baseForm);
    const cleanBase = baseForm && baseForm !== '*' ? baseForm.trim() : undefined;
    return (existing?.text || cleanBase || surfaceToBaseForm.get(clean) || clean).trim();
  };

  let requestedCarryNames: string[] | null = null;
  if (Array.isArray(req.carryOverWords)) {
    const seenCarryFamilies = new Set<string>();
    const deduped: string[] = [];
    for (const raw of req.carryOverWords) {
      const w = String(raw || '').trim();
      if (!w) continue;
      const previewHit = previewCarryMap.get(w);
      if (isAlreadyFluentOrIgnored(findWordWithBaseForm(w, previewHit?.baseForm))) continue;
      const fam = resolveCommitFamilyKey(w, previewHit?.baseForm);
      if (seenCarryFamilies.has(fam)) continue;
      seenCarryFamilies.add(fam);
      deduped.push(w);
      if (deduped.length >= MAX_CARRY_OVER_CAP) break;
    }
    requestedCarryNames = deduped;
  }

  let finalCarryOver: CarryOverSeed[];
  if (requestedCarryNames !== null) {
    finalCarryOver = requestedCarryNames.map((w) => {
      const hit = previewCarryMap.get(w);
      if (hit) return hit;
      const sent = pages
        .flat()
        .find((s) => s.tokens.some((t) => t.text.trim() === w))?.text || '';
      const baseForm = surfaceToBaseForm.get(w);
      const def = getWordDefinitionHint(db, owner, lesson.language, w, baseForm);
      return {
        word: w,
        ...(baseForm ? { baseForm } : {}),
        ...(def ? { definition: def } : {}),
        sentence: sent,
        fluencyStage: 'recognizable',
        reason: '手动保留带走',
        score: 2.0,
      };
    });
  } else {
    finalCarryOver = preview.carryOver
      .filter((c) => !isAlreadyFluentOrIgnored(findWordWithBaseForm(c.word, c.baseForm)))
      .slice(0, MAX_CARRY_OVER_CAP);
  }
  const carrySet = new Set(finalCarryOver.map((c) => c.word));
  const carryFamilySet = new Set(
    finalCarryOver.map((c) => resolveCommitFamilyKey(c.word, c.baseForm))
  );

  const finalSilentPass = Array.isArray(req.silentPassWords)
    ? preview.silentPass.filter((s) => {
        const fam = resolveCommitFamilyKey(s.word, s.baseForm);
        return req.silentPassWords!.includes(s.word) && !carrySet.has(s.word) && !carryFamilySet.has(fam);
      })
    : preview.silentPass.filter((s) => {
        const fam = resolveCommitFamilyKey(s.word, s.baseForm);
        return !carrySet.has(s.word) && !carryFamilySet.has(fam);
      });
  const finalSilentSet = new Set(finalSilentPass.map((s) => s.word));
  const finalSilentFamilySet = new Set(
    finalSilentPass.map((s) => resolveCommitFamilyKey(s.word, s.baseForm))
  );

  const rawParked = Array.isArray(req.parkedWords)
    ? [...new Set(req.parkedWords.map((w) => String(w || '').trim()).filter(Boolean))]
    : preview.parked;
  const finalParked = rawParked.filter((w) => {
    const fam = resolveCommitFamilyKey(w);
    return (
      !carrySet.has(w) &&
      !carryFamilySet.has(fam) &&
      !finalSilentSet.has(w) &&
      !finalSilentFamilySet.has(fam)
    );
  });

  const promotedWords: string[] = [];
  const demotedWords: string[] = [];
  const seedWords: string[] = [];
  const now = nowSqlTimestamp();
  const closureId = uuidv4();
  let postEstimatedUnderstanding = preview.estimatedUnderstanding;
  let silentExposureIncreased = false;

  // Effective-closure bookkeeping (PRD §6.5 / SEED-REQ-12): a closure only
  // counts when something real changed.
  const prevClosureForEffective = db.prepare(
    `SELECT carry_over_words_json FROM lesson_closures
      WHERE lesson_id = ? AND COALESCE(user_id, '') = COALESCE(?, '')
      ORDER BY closed_at DESC, id DESC LIMIT 1`
  ).get(lessonId, owner) as { carry_over_words_json: string } | undefined;
  let prevCarrySet = new Set<string>();
  if (prevClosureForEffective) {
    try {
      const prev = JSON.parse(prevClosureForEffective.carry_over_words_json || '[]') as CarryOverSeed[];
      prevCarrySet = new Set(prev.map((c) => String(c?.word || '').trim()).filter(Boolean));
    } catch {
      prevCarrySet = new Set();
    }
  }
  const hasPreviousClosure = Boolean(prevClosureForEffective);

  db.transaction(() => {
    // 0) Companion lifecycle housekeeping: seeds carried in other lessons have
    // finished their origin session and move to `awaiting` (SEED-REQ-02 AC1).
    markSeedsAwaitingForOtherLessons(db, owner, lessonId);

    // 1) Process lookup friction & demote fluent words if aggregated count >= 2 or any expandedDetail
    const aggregatedLookups = new Map<
      string,
      { existing?: WordDbRow; canonicalKey: string; totalCount: number; anyExpanded: boolean }
    >();
    for (const lu of trajectory.lookedUpWords || []) {
      const w = String(lu?.word || '').trim();
      if (!w) continue;
      const cnt = Math.max(1, Number(lu.count) || 1);
      const existing = findWordWithBaseForm(w, lu.baseForm);
      const canonicalKey = (lu.baseForm && lu.baseForm !== '*' ? lu.baseForm.trim() : surfaceToBaseForm.get(w)) || w;
      const aggKey = existing ? `id:${existing.id}` : `new:${canonicalKey}`;
      const prev = aggregatedLookups.get(aggKey);
      if (prev) {
        prev.totalCount += cnt;
        if (lu.expandedDetail) prev.anyExpanded = true;
      } else {
        aggregatedLookups.set(aggKey, {
          existing,
          canonicalKey,
          totalCount: cnt,
          anyExpanded: Boolean(lu.expandedDetail),
        });
      }
    }

    for (const { existing, canonicalKey, totalCount, anyExpanded } of aggregatedLookups.values()) {
      if (existing) {
        if (existing.level >= 4) continue;
        const curStage = normalizeFluencyStage(existing);
        const shouldDemote = (curStage === 'fluent' || existing.level === 3) && (totalCount >= 2 || anyExpanded);
        // Looking a companion up during its reunion moves it into the
        // consolidating cooldown — never a punishment (SEED-REQ-02 AC4).
        if (
          !shouldDemote &&
          (existing.seed_priority ?? 0) > 0 &&
          existing.seed_state === 'reunion' &&
          Boolean(existing.seed_lesson_id && existing.seed_lesson_id !== lessonId)
        ) {
          writeSeedConsolidating(db, existing.id, owner, now);
        }
        if (shouldDemote) {
          db.prepare(
            `UPDATE words SET level = 2, fluency_stage = 'recognizable', silent_exposures = 0,
             lookup_count = COALESCE(lookup_count, 0) + ?, updated_at = ? WHERE id = ?`
          ).run(totalCount, now, existing.id);
          demotedWords.push(existing.text);
        } else {
          db.prepare(
            `UPDATE words SET lookup_count = COALESCE(lookup_count, 0) + ?, updated_at = ? WHERE id = ?`
          ).run(totalCount, now, existing.id);
        }
      } else {
        insertWordStmt.run(
          owner, canonicalKey, lesson.language, 1, 'blind', 0, null, totalCount, 0, null, null,
          null, null, 0, now, now
        );
      }
    }

    // 2) Process Track 1: Silent Pass (cross-lesson accumulation & promotion to fluent)
    for (const sp of finalSilentPass) {
      const existing = findWordWithBaseForm(sp.word, sp.baseForm);
      if (existing) {
        if (existing.level >= 4 || existing.level === 5) continue;
        const curStage = normalizeFluencyStage(existing);
        if (curStage === 'fluent' || curStage === 'active') continue;

        const sameLesson = existing.last_silent_lesson_id === lessonId;
        const nextExp = sameLesson ? (existing.silent_exposures ?? 0) : (existing.silent_exposures ?? 0) + 1;
        const isSeedHit = (existing.seed_priority ?? 0) > 0 &&
          Boolean(existing.seed_lesson_id && existing.seed_lesson_id !== lessonId);
        const promote = isSeedHit || nextExp >= SILENT_PROMOTE_THRESHOLD;

        if (promote) {
          // Silent-pass promotion of a seed writes the same field set as
          // POST /seeds/capture (INV-S06 / SEED-REQ-02 AC3).
          db.prepare(
            `UPDATE words SET level = 3, fluency_stage = 'fluent', silent_exposures = ?,
             last_silent_lesson_id = ?, seed_priority = 0, seed_state = 'captured',
             seed_met_count = COALESCE(seed_met_count, 0) + 1, updated_at = ? WHERE id = ?`
          ).run(nextExp, lessonId, now, existing.id);
          promotedWords.push(existing.text);
          silentExposureIncreased = true;
        } else if (!sameLesson) {
          db.prepare(
            `UPDATE words SET silent_exposures = ?, last_silent_lesson_id = ?, updated_at = ? WHERE id = ?`
          ).run(nextExp, lessonId, now, existing.id);
          silentExposureIncreased = true;
        }
      } else {
        // First encounter outside words table -> record 1 silent exposure at level 1 (blind)
        const canonical = (sp.baseForm && sp.baseForm !== '*' ? sp.baseForm.trim() : surfaceToBaseForm.get(sp.word)) || sp.word;
        insertWordStmt.run(
          owner, canonical, lesson.language, 1, 'blind', 1, lessonId, 0, 0, null, null,
          null, null, 0, now, now
        );
      }
    }

    // 3) Process Track 3: Carry-over Seeds (capped at 3, max 5, zero review_records writes!)
    for (const seed of finalCarryOver) {
      const existing = findWordWithBaseForm(seed.word, seed.baseForm);
      let persistedWordText = seed.word;
      if (existing) {
        const curStage = normalizeFluencyStage(existing);
        if (existing.level >= 3 || curStage === 'fluent' || curStage === 'active') continue;
        persistedWordText = existing.text;
        const nextLevel = existing.level < 2 ? 2 : existing.level;
        const nextStage: FluencyStage = curStage === 'blind' ? 'recognizable' : curStage;
        // Unified seed writer (SEED-REQ-02): carried state + carried_at + met_count 0.
        writeSeedCarried(db, existing.id, owner, {
          level: nextLevel,
          fluencyStage: nextStage,
          sentence: seed.sentence || null,
          lessonId,
          carriedAt: now,
        });
      } else {
        const canonical = (seed.baseForm && seed.baseForm !== '*' ? seed.baseForm.trim() : surfaceToBaseForm.get(seed.word)) || seed.word;
        persistedWordText = canonical;
        insertWordStmt.run(
          owner, canonical, lesson.language, 2, 'recognizable', 0, null, 0,
          1.0, seed.sentence || null, lessonId, 'carried', now, 0, now, now
        );
      }
      seedWords.push(persistedWordText);

      // Companion journal row (idempotent): 'carrying' until an aha captures it.
      recordSeedCarry(db, owner, {
        word: persistedWordText,
        language: lesson.language,
        lessonId,
        sentence: seed.sentence || null,
        carriedAt: now,
      });

      // Attach sentence context to word_contexts if not already duplicated
      if (seed.sentence) {
        const dupCtx = db.prepare(
          `SELECT 1 FROM word_contexts WHERE COALESCE(user_id, '') = COALESCE(?, '')
           AND word_text = ? AND language = ? AND lesson_id = ? AND sentence = ? LIMIT 1`
        ).get(owner, persistedWordText, lesson.language, lessonId, seed.sentence);
        if (!dupCtx) {
          db.prepare(
            `INSERT INTO word_contexts (user_id, word_text, language, lesson_id, sentence, created_at)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(owner, persistedWordText, lesson.language, lessonId, seed.sentence, now);
        }
      }
    }

    // Recompute post-commit whole-lesson baseline understanding & snapshot counts
    // so immediate post-commit deltaUnderstanding === 0 and revisitReady === false.
    const postCommitWordMap = loadUserWordsMap(db, lesson.language, owner);
    const postVocab = computeWholeLessonVocabState(tokens, lesson.language, postCommitWordMap);
    postEstimatedUnderstanding = postVocab.estimatedUnderstanding;

    const prevClosureRow = db.prepare(
      `SELECT closed_at FROM lesson_closures
       WHERE lesson_id = ? AND COALESCE(user_id, '') = COALESCE(?, '')
       ORDER BY closed_at DESC, id DESC LIMIT 1`
    ).get(lessonId, owner) as { closed_at: string } | undefined;
    const closedAt = nextMonotonicClosureTimestamp(prevClosureRow?.closed_at);

    // 4) Insert immutable closure snapshot
    const finalSummaryText = (req.aiSummary || '').trim() || buildClosureAiSummary(
      lesson.title,
      stage as 1 | 2 | 3,
      preview.pagesRead,
      preview.totalPages,
      finalSilentPass.length,
      promotedWords.length,
      finalCarryOver.length,
      finalParked.length
    );

    const snapshotToStore: VocabSnapshot = {
      ...preview.snapshot,
      totalContentWords: postVocab.totalContentWords,
      blind: postVocab.blind,
      recognizable: postVocab.recognizable,
      fluent: postVocab.fluent,
      active: postVocab.active,
      parked: finalParked.length,
      estimatedUnderstanding: postVocab.estimatedUnderstanding,
      baselineFluentRatio: postVocab.baselineFluentRatio,
      parkedWords: finalParked,
    };

    db.prepare(
      `INSERT INTO lesson_closures (
         id, lesson_id, user_id, stage, closed_at, self_rating, pages_read, total_pages,
         friction_rate, sentence_translate_rate, estimated_understanding,
         carry_over_words_json, parked_words_json, silent_passed_words_json,
         vocab_snapshot_json, ai_summary, gist_quiz_correct, read_along_used, playback_rate
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      closureId,
      lessonId,
      owner,
      stage,
      closedAt,
      selfRating,
      preview.pagesRead,
      preview.totalPages,
      preview.frictionRate,
      preview.sentenceTranslateRate,
      postVocab.estimatedUnderstanding,
      JSON.stringify(finalCarryOver),
      JSON.stringify(finalParked),
      JSON.stringify(finalSilentPass.map((s) => s.word)),
      JSON.stringify(snapshotToStore),
      finalSummaryText,
      typeof req.gistQuizCorrect === 'boolean' ? (req.gistQuizCorrect ? 1 : 0) : null,
      trajectory.readAlongUsed ? 1 : 0,
      typeof trajectory.playbackRate === 'number' ? trajectory.playbackRate : null
    );

    // 5) Bump catalog revision so cursor-paginated summaries invalidate cleanly
    db.prepare(
      `INSERT INTO lesson_catalog_revision(owner, revision) VALUES(COALESCE(?, ''), 1)
       ON CONFLICT(owner) DO UPDATE SET revision = revision + 1`
    ).run(owner ?? '');
  })();

  // 6) Non-blocking 4D learner profile feedback
  feedbackToLearnerProfile(
    lesson,
    owner,
    tokens,
    preview.effectiveReadPages,
    pages,
    trajectory,
    postEstimatedUnderstanding,
    selfRating,
    req.gistQuizCorrect
  );

  // 7) Offline aha queue replay (SEED-REQ-11): shares the capture idempotency,
  // so a word captured live and replayed offline yields exactly one event.
  let replayedAhaCount = 0;
  const pendingAha = Array.isArray(req.pendingAhaEvents) ? req.pendingAhaEvents : [];
  if (pendingAha.length > 0) {
    replayedAhaCount = replayPendingAhaEvents(db, pendingAha, lesson.language, userId);
  }

  // 8) Non-blocking fallback blocker recompute counter
  try {
    onLessonClosed(db, { userId: owner, language: lesson.language });
  } catch {
    // Non-blocking background counter
  }

  const closure = getLatestClosureWithRevisit(lessonId, userId)!;

  // Effective closure (PRD §6.5 / SEED-REQ-12): any one of the three signals.
  const nextCarrySet = new Set(finalCarryOver.map((c) => c.word));
  let carrySetChanged = !hasPreviousClosure;
  if (!carrySetChanged) {
    if (nextCarrySet.size !== prevCarrySet.size) {
      carrySetChanged = true;
    } else {
      for (const w of nextCarrySet) {
        if (!prevCarrySet.has(w)) {
          carrySetChanged = true;
          break;
        }
      }
    }
  }
  const effectiveClosure =
    silentExposureIncreased || promotedWords.length > 0 || demotedWords.length > 0 || carrySetChanged;

  return {
    closure,
    promotedWords,
    demotedWords,
    seedWords,
    parkedCount: finalParked.length,
    effectiveClosure,
    replayedAhaCount,
    bossGate,
  };
}

export async function generateMicroActivationCards(
  lessonId: string,
  userId: string | undefined,
  seeds: Array<{ word: string; reading?: string; gloss?: string; sentence?: string }>
): Promise<MicroActivationCard[]> {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const picked = (seeds || [])
    .filter((s) => s && typeof s.word === 'string' && s.word.trim())
    .slice(0, 2);
  if (picked.length === 0) return [];

  const cards: MicroActivationCard[] = [];
  for (const s of picked) {
    const word = s.word.trim();
    const gloss = (s.gloss || '').trim() || getWordDefinitionHint(db, owner, lesson.language, word) || '结合语境理解含义';
    const originalSentence = (s.sentence || '').trim();
    const blank = '＿＿＿';
    let freshSentence = '';
    let clozeSentence = '';
    let freshTranslation = '';
    let source: 'llm' | 'heuristic' = 'heuristic';

    if (!process.env.VITEST) {
      try {
        const res = await chat({
          system: [
            '你是一位外语口语与微练习教练。请用给定目标词，造 1 句非常短小自然的日常生活新例句（不要照抄原句），并给出挖空版与中文翻译。',
            '严格输出 JSON，不要 Markdown：',
            '{"freshSentence":"完整外语例句","clozeSentence":"将目标词替换为＿＿＿的例句","freshTranslation":"简体中文翻译"}',
          ].join('\n'),
          user: `语种：${lesson.language}\n目标词：${word}${s.reading ? ` (${s.reading})` : ''}\n核心意象：${gloss}\n原句：${originalSentence || '无'}`,
          tier: 'flash',
          maxTokens: 240,
          temperature: 0.4,
          timeoutMs: 10_000,
          label: 'ClosureMicroActivation',
        });
        const start = res.content.indexOf('{');
        const end = res.content.lastIndexOf('}');
        if (start >= 0 && end > start) {
          const parsed = JSON.parse(res.content.slice(start, end + 1)) as Record<string, unknown>;
          const fsTxt = String(parsed.freshSentence || '').trim();
          const csTxt = String(parsed.clozeSentence || '').trim();
          const ftTxt = String(parsed.freshTranslation || '').trim();
          if (fsTxt && ftTxt) {
            freshSentence = fsTxt;
            clozeSentence = csTxt || fsTxt.replace(word, blank);
            freshTranslation = ftTxt;
            source = 'llm';
          }
        }
      } catch {
        // Fallback to deterministic local card below
      }
    }

    if (!freshSentence) {
      if (lesson.language === 'japanese') {
        freshSentence = `会話の中で「${word}」という言葉をよく使う。`;
        clozeSentence = `会話の中で「${blank}」という言葉をよく使う。`;
        freshTranslation = `在日常对话中经常会用到「${word}（${gloss}）」这个表达。`;
      } else if (lesson.language === 'german') {
        freshSentence = `Im Alltag hört man oft das Wort „${word}“.`;
        clozeSentence = `Im Alltag hört man oft das Wort „${blank}“.`;
        freshTranslation = `在日常生活中经常会听到「${word}（${gloss}）」这个词。`;
      } else {
        freshSentence = originalSentence || word;
        clozeSentence = originalSentence ? originalSentence.replace(word, blank) : blank;
        freshTranslation = gloss;
      }
    }

    cards.push({
      word,
      ...(s.reading ? { reading: s.reading } : {}),
      gloss,
      originalSentence,
      freshSentence,
      clozeSentence,
      freshTranslation,
      source,
    });
  }
  return cards;
}

export async function getLessonClosureGistQuiz(
  lessonId: string,
  userId?: string
): Promise<PublicGistQuiz> {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const tokens = loadLessonTokens(db, lessonId);
  const pages = buildPages(tokens, lesson.language, SENTENCES_PER_PAGE_DEFAULT);
  const sentences = pages.flat().map((s) => ({ text: s.text }));
  const langCode = lesson.language === 'german' ? 'de' : 'ja';
  const quiz = await getOrCreateGistQuiz({
    id: `lesson-${lesson.id}`,
    lang: langCode,
    title: lesson.title,
    sentences,
    noCache: Boolean(process.env.VITEST),
    skipLlm: Boolean(process.env.VITEST) && !process.env.CLOSURE_ENABLE_LLM_IN_TEST,
  });
  return toPublicGistQuiz(quiz);
}

export async function answerLessonClosureGistQuiz(
  lessonId: string,
  userId: string | undefined,
  selectedIndex: number
): Promise<{ correct: boolean; answerIndex: number; explanation: string; y: 0 | 1 }> {
  if (!Number.isInteger(selectedIndex) || selectedIndex < 0 || selectedIndex > 3) {
    throw new ClosureError(400, '选项索引无效，必须为 0-3');
  }
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const tokens = loadLessonTokens(db, lessonId);
  const pages = buildPages(tokens, lesson.language, SENTENCES_PER_PAGE_DEFAULT);
  const sentences = pages.flat().map((s) => ({ text: s.text }));
  const langCode = lesson.language === 'german' ? 'de' : 'ja';
  const quiz = await getOrCreateGistQuiz({
    id: `lesson-${lesson.id}`,
    lang: langCode,
    title: lesson.title,
    sentences,
    noCache: Boolean(process.env.VITEST),
    skipLlm: Boolean(process.env.VITEST) && !process.env.CLOSURE_ENABLE_LLM_IN_TEST,
  });
  return gradeGistQuiz(quiz, selectedIndex);
}
