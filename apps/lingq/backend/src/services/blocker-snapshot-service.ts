import crypto from 'node:crypto';
import { getDatabase, type Database } from '../db/database';
import {
  adaptiveImpactLimit,
  cleanArticleExcerpt,
  inCooldown,
  judgeArticleImpact,
  judgeComprehension,
  onJevRecovered,
  type JudgeSource,
} from '../course/comprehension';
import { keyPresent } from '../course/typesafe';
import { recordCalibrationSamples } from '../course/lib/calibration';
import { log } from '../logging';
import type {
  FocusBlockerPage,
  FocusBlockersResponse,
  LessonBlockerEntry,
  LessonBlockersResponse,
  TargetLanguage,
} from '../types';
import {
  ClosureError,
  SENTENCES_PER_PAGE_DEFAULT,
  buildPages,
  computeHeuristicFocusBlockers,
  getOwnedLesson,
  isContentToken,
  loadLessonTokens,
  round3,
} from './focus-blocker-heuristic';

export const CURRENT_ALGO_VERSION = 'blocker-v1';
export const CURRENT_RULE_VERSION = 'rule-v1';

export const DEFAULT_DELTA_RATIO = 0.12;
export const DEFAULT_DELTA_MIN_WORDS = 6;
export const DEFAULT_DELTA_MAX_WORDS = 20;
export const DEFAULT_FALLBACK_CLOSURES = 10;
export const DEFAULT_FALLBACK_MASTERED = 100;
export const FALLBACK_ACTIVE_LIMIT = 20;
export const UNREAD_BACKFILL_LIMIT = 5;

export const BIAS_RAMP_SAMPLES = 20;
export const BIAS_MAX_ABS = 0.20;
export const BIAS_EMA_ALPHA = 0.08;
export const UNDERSTANDS_THRESHOLD = 0.60;
export const IMPACT_THRESHOLD = 0.60;

export const JEV_LANG_MAP: Record<TargetLanguage, string> = {
  japanese: 'ja',
  german: 'de',
  cantonese: 'zh',
  italian: 'it',
  korean: 'ko',
};

function envNumber(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

export function getDeltaConfig(): { ratio: number; minWords: number; maxWords: number } {
  const ratio = envNumber('BLOCKER_DELTA_RATIO', DEFAULT_DELTA_RATIO, 0.01, 1);
  const minWords = Math.round(envNumber('BLOCKER_DELTA_MIN_WORDS', DEFAULT_DELTA_MIN_WORDS, 1, 100));
  const maxWords = Math.round(envNumber('BLOCKER_DELTA_MAX_WORDS', DEFAULT_DELTA_MAX_WORDS, minWords, 500));
  return { ratio, minWords, maxWords };
}

export function getFallbackConfig(): { closures: number; mastered: number } {
  return {
    closures: Math.round(envNumber('BLOCKER_FALLBACK_CLOSURES', DEFAULT_FALLBACK_CLOSURES, 1, 500)),
    mastered: Math.round(envNumber('BLOCKER_FALLBACK_MASTERED', DEFAULT_FALLBACK_MASTERED, 1, 5000)),
  };
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Number.isFinite(v) ? v : lo));
}

function nowSqlTimestamp(offsetMs = 0): string {
  return new Date(Date.now() + offsetMs).toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
}

export type SnapshotSource = 'jev' | 'stepfun' | 'local-chat' | 'llm' | 'heuristic';

export interface SnapshotWordRecord {
  understands: number;
  effort: string;
  source: string;
  impact?: number;
  isKeyBlocker: boolean;
  readerLevelAtCompute: number;
  count: number;
  seriesCount?: number;
  partsAppeared?: number;
  inTitle?: boolean;
  partOfSpeech?: string;
}

export interface SnapshotPayload {
  words: Record<string, SnapshotWordRecord>;
  blockers: string[];
  seriesInfo?: {
    totalParts: number;
    cleanChars: number;
    impactLimit: number;
  };
}

interface VocabSnapshotStateRow {
  id: number;
  user_id: string | null;
  language: TargetLanguage;
  vocab_version: number;
  known_hash: string;
  closures_since_fallback: number;
  mastered_since_fallback: number;
  jev_bias: number;
  calibration_samples: number;
  updated_at: string;
}

interface LessonBlockerSnapshotRow {
  id: number;
  lesson_id: string;
  user_id: string | null;
  language: TargetLanguage;
  vocab_version: number;
  known_hash: string;
  algo_version: string;
  rule_version: string;
  source: SnapshotSource;
  model: string | null;
  unmastered_count: number;
  blocker_count: number;
  payload_json: string;
  computed_at: string;
}

interface QueueJobRow {
  id: number;
  lesson_id: string;
  user_id: string | null;
  language: TargetLanguage;
  priority: number;
  reason: string;
  target_vocab_version: number;
  target_algo_version: string;
  force: number;
  status: 'pending' | 'running' | 'done' | 'failed';
  attempts: number;
  last_error: string | null;
  next_retry_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface BatchEvalItemInput {
  word?: string;
  baseForm?: string;
  isPhrase?: boolean;
  count?: number;
  partOfSpeech?: string;
}

export interface BatchEvalResultEntry {
  understands: number;
  effort: string;
  source: string;
  model: string | null;
  impact?: number;
  isKeyBlocker?: boolean;
  seriesCount?: number;
  partsAppeared?: number;
}

export interface BatchEvalResponse {
  available: boolean;
  error: string | null;
  model: string | null;
  results: Record<string, BatchEvalResultEntry>;
  seriesInfo?: {
    totalParts: number;
    cleanChars: number;
    impactLimit: number;
  };
  knownHash: string;
  dominantSource: SnapshotSource;
  unmasteredEntries: Array<{
    word: string;
    readerLevel: number;
    count: number;
    partOfSpeech: string;
  }>;
}

export function computeEffectiveBias(jevBias: number, calibrationSamples: number): number {
  const ramp = Math.min(1, Math.max(0, calibrationSamples) / BIAS_RAMP_SAMPLES);
  return round3(clamp(jevBias, -BIAS_MAX_ABS, BIAS_MAX_ABS) * ramp);
}

export function applyCalibration(rawUnderstands: number, effectiveBias: number): number {
  return round3(clamp(rawUnderstands - effectiveBias, 0, 1));
}

export function computeDeltaRequirement(unmasteredCount: number): number {
  if (unmasteredCount <= 0) return Number.POSITIVE_INFINITY;
  const { ratio, minWords, maxWords } = getDeltaConfig();
  if (unmasteredCount < minWords) return unmasteredCount;
  return Math.min(maxWords, Math.max(minWords, Math.ceil(unmasteredCount * ratio)));
}

function loadLevelMaps(
  db: Database,
  language: TargetLanguage,
  owner: string | null,
): { exact: Map<string, number>; lower: Map<string, number>; known: string[]; knownHash: string } {
  const levelRows = db.prepare(
    `SELECT text, level FROM words WHERE language = ? AND COALESCE(user_id, '') = COALESCE(?, '') ORDER BY id ASC`
  ).all(language, owner) as Array<{ text: string; level: number }>;

  const exact = new Map<string, number>();
  const lower = new Map<string, number>();
  const knownSet = new Set<string>();
  for (const row of levelRows) {
    exact.set(row.text, row.level);
    const lc = row.text.toLowerCase();
    lower.set(lc, row.level);
    if (row.level === 4 && lc) knownSet.add(lc);
  }
  const known = [...knownSet].sort();
  const knownHash = crypto.createHash('sha1').update(known.join('\u0001')).digest('hex').slice(0, 16);
  return { exact, lower, known, knownHash };
}

export function resolveWordLevelFromMaps(
  exact: Map<string, number>,
  lower: Map<string, number>,
  word: string,
  baseForm?: string | null,
): number {
  // Evaluation path: case-insensitive fallback keeps single-word and /batch
  // lookups consistent (BANK resolves to the level of "bank").
  return exact.get(word)
    ?? lower.get(word.toLowerCase())
    ?? (baseForm && baseForm !== '*' ? exact.get(baseForm) : undefined)
    ?? (baseForm && baseForm !== '*' ? lower.get(baseForm.toLowerCase()) : undefined)
    ?? 0;
}

/**
 * Suppression path (deciding whether a blocker is already mastered and can be hidden):
 * the surface form is exact-only, so a known lowercase "gehen" must not hide the
 * capitalized "Gehen". The lowercase fallback applies to baseForm only.
 */
export function resolveSuppressionLevel(
  exact: Map<string, number>,
  lower: Map<string, number>,
  word: string,
  baseForm?: string | null,
): number {
  return exact.get(word)
    ?? (baseForm && baseForm !== '*' ? exact.get(baseForm) : undefined)
    ?? (baseForm && baseForm !== '*' ? lower.get(baseForm.toLowerCase()) : undefined)
    ?? 0;
}

function normalizeSnapshotSource(src: string | null | undefined): SnapshotSource {
  if (src === 'jev' || src === 'cache') return 'jev';
  if (src === 'stepfun') return 'stepfun';
  if (src === 'local-chat') return 'local-chat';
  if (src === 'llm') return 'llm';
  return 'heuristic';
}

/**
 * Shared batch comprehension + series impact evaluator used by both
 * `POST /api/comprehension/:language/batch` and background snapshot workers.
 */
export async function evaluateBatchComprehension(
  db: Database,
  params: {
    language: TargetLanguage;
    owner: string | null;
    items: Array<string | BatchEvalItemInput>;
    lessonId?: string;
    articleTitle?: string;
    articleText?: string;
    effectiveBias?: number;
  },
): Promise<BatchEvalResponse> {
  const { language, owner } = params;
  const jevLang = JEV_LANG_MAP[language];
  const { exact: exactLevelMap, lower: lowerLevelMap, known, knownHash } = loadLevelMaps(db, language, owner);
  const effectiveBias = params.effectiveBias ?? 0;

  if (!jevLang || params.items.length === 0) {
    return {
      available: true,
      error: null,
      model: null,
      results: {},
      knownHash,
      dominantSource: 'jev',
      unmasteredEntries: [],
    };
  }

  const dedup = new Map<string, {
    word: string;
    key: string;
    baseKey: string;
    surface: string;
    kind: 'word' | 'chunk';
    tokens: string[];
    readerLevel: number;
    count: number;
    partOfSpeech: string;
  }>();

  for (const entry of params.items.slice(0, 500)) {
    const word = typeof entry === 'string' ? entry.trim() : String(entry?.word || '').trim();
    if (!word) continue;
    const baseForm = typeof entry === 'object' && entry !== null && typeof entry.baseForm === 'string'
      ? entry.baseForm.trim()
      : '';
    const isPhrase = typeof entry === 'object' && entry !== null && Boolean(entry.isPhrase);
    const count = typeof entry === 'object' && entry !== null && Number.isFinite(Number(entry.count))
      ? Math.max(1, Number(entry.count))
      : 1;
    const partOfSpeech = typeof entry === 'object' && entry !== null && typeof entry.partOfSpeech === 'string'
      ? entry.partOfSpeech.trim()
      : '';
    const baseKey = (baseForm && baseForm !== '*' ? baseForm : word).toLowerCase();
    if (dedup.has(word)) continue;
    const tokens = isPhrase ? word.split(/\s+/).filter(Boolean).map((t) => t.toLowerCase()) : [baseKey];
    const readerLevel = resolveWordLevelFromMaps(exactLevelMap, lowerLevelMap, word, baseForm);
    dedup.set(word, {
      word,
      key: word,
      baseKey,
      surface: word,
      kind: isPhrase ? 'chunk' : 'word',
      tokens: tokens.length ? tokens : [baseKey],
      readerLevel,
      count,
      partOfSpeech,
    });
  }

  const allEntries = [...dedup.values()];
  const CHUNK_SIZE = 4;
  const CONCURRENCY = 6;
  const chunks: typeof allEntries[] = [];
  for (let i = 0; i < allEntries.length; i += CHUNK_SIZE) {
    chunks.push(allEntries.slice(i, i + CHUNK_SIZE));
  }

  let available = false;
  let lastError: string | null = null;
  let model: string | null = null;
  const results: Record<string, BatchEvalResultEntry> = {};
  const sourceCounts = new Map<SnapshotSource, number>();

  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const group = chunks.slice(i, i + CONCURRENCY);
    const settled = await Promise.all(group.map(async (chunk) => {
      const resChunk = await judgeComprehension({
        lang: jevLang,
        known,
        items: chunk.map((c) => ({
          key: c.key,
          surface: c.surface,
          kind: c.kind,
          tokens: c.tokens,
          readerLevel: c.readerLevel,
        })),
        itemLimit: CHUNK_SIZE,
      });
      return { chunk, resChunk };
    }));

    for (const { chunk, resChunk } of settled) {
      if (resChunk.available) available = true;
      if (resChunk.error && !lastError) lastError = resChunk.error;
      if (resChunk.model && !model) model = resChunk.model;
      for (const item of chunk) {
        const verdict = resChunk.verdicts[item.key];
        if (verdict) {
          results[item.word] = {
            understands: verdict.understands,
            effort: verdict.effort,
            source: verdict.source,
            model: verdict.model || resChunk.model || null,
          };
          const norm = normalizeSnapshotSource(verdict.source);
          sourceCounts.set(norm, (sourceCounts.get(norm) || 0) + 1);
        }
      }
    }
  }

  // Optional second pass: judge whole-article (or multi-part series) impact
  const lessonId = (params.lessonId || '').trim();
  let articleTitle = (params.articleTitle || '').trim();
  let articleText = (params.articleText || '').trim();
  let totalParts = 1;
  const seriesCountMap = new Map<string, number>();
  const seriesPartsMap = new Map<string, number>();

  if (lessonId) {
    const curLesson = db.prepare(
      `SELECT id, title, content, source_url FROM lessons WHERE id = ? AND language = ? AND COALESCE(user_id, '') = COALESCE(?, '')`
    ).get(lessonId, language, owner) as { id: string; title: string; content: string; source_url: string | null } | undefined;

    if (curLesson) {
      if (!articleTitle) articleTitle = curLesson.title;
      if (!articleText) articleText = curLesson.content;

      const partMatch = curLesson.title.match(/^(.*?)\s*[\(（]\s*(\d+)\s*\/\s*(\d+)\s*[\)）]\s*$/);
      let siblings: Array<{ id: string; title: string; content: string; partNum: number }> = [];
      if (partMatch) {
        const baseTitle = partMatch[1].trim();
        const rows = db.prepare(
          `SELECT id, title, content FROM lessons WHERE language = ? AND COALESCE(user_id, '') = COALESCE(?, '') AND title LIKE ?`
        ).all(language, owner, `${baseTitle}%`) as Array<{ id: string; title: string; content: string }>;
        for (const r of rows) {
          const m = r.title.match(/^(.*?)\s*[\(（]\s*(\d+)\s*\/\s*(\d+)\s*[\)）]\s*$/);
          if (m && m[1].trim() === baseTitle) {
            siblings.push({ ...r, partNum: parseInt(m[2], 10) || 0 });
          }
        }
        siblings.sort((a, b) => a.partNum - b.partNum);
      } else if (curLesson.source_url) {
        const rows = db.prepare(
          `SELECT id, title, content FROM lessons WHERE language = ? AND COALESCE(user_id, '') = COALESCE(?, '') AND source_url = ? ORDER BY imported_at ASC`
        ).all(language, owner, curLesson.source_url) as Array<{ id: string; title: string; content: string }>;
        siblings = rows.map((r, idx) => ({ ...r, partNum: idx + 1 }));
      }

      if (siblings.length > 1) {
        totalParts = siblings.length;
        articleText = siblings.map((s) => s.content).join('\n');
        const placeholders = siblings.map(() => '?').join(',');
        const tokenAgg = db.prepare(
          `SELECT LOWER(text) AS w, COUNT(*) AS cnt, COUNT(DISTINCT lesson_id) AS parts
           FROM lesson_tokens WHERE lesson_id IN (${placeholders}) GROUP BY LOWER(text)`
        ).all(...siblings.map((s) => s.id)) as Array<{ w: string; cnt: number; parts: number }>;
        for (const row of tokenAgg) {
          seriesCountMap.set(row.w, row.cnt);
          seriesPartsMap.set(row.w, row.parts);
        }
      }
    }
  }

  let seriesInfo: { totalParts: number; cleanChars: number; impactLimit: number } | undefined;
  if (articleText || articleTitle) {
    const cleanedFullLen = cleanArticleExcerpt(articleText || articleTitle, 100_000).length;
    const impactLimit = adaptiveImpactLimit(cleanedFullLen);
    seriesInfo = { totalParts, cleanChars: cleanedFullLen, impactLimit };

    const FUNCTION_POS = /^(助詞|助動詞|記号|接続詞|感動詞|フィラー|補助記号)/;
    const titleLower = articleTitle.toLowerCase();
    const impactCandidates = allEntries
      .filter((item) => {
        const r = results[item.word];
        if (!r || item.readerLevel >= 4) return false;
        const calibrated = applyCalibration(r.understands, effectiveBias);
        if (Math.min(r.understands, calibrated) >= UNDERSTANDS_THRESHOLD) return false;
        if (item.partOfSpeech && FUNCTION_POS.test(item.partOfSpeech)) return false;
        return true;
      })
      .map((item) => {
        const wLower = item.word.toLowerCase();
        const seriesCount = totalParts > 1 ? (seriesCountMap.get(wLower) ?? item.count) : item.count;
        const partsAppeared = totalParts > 1 ? (seriesPartsMap.get(wLower) ?? 1) : 1;
        return {
          word: item.word,
          key: item.key,
          surface: item.surface,
          readerLevel: item.readerLevel,
          count: item.count,
          seriesCount,
          partsAppeared,
          totalParts,
          inTitle: Boolean(titleLower && (titleLower.includes(wLower) || titleLower.includes(item.baseKey))),
          partOfSpeech: item.partOfSpeech,
          understands: results[item.word].understands,
        };
      })
      .sort((a, b) => {
        if (a.inTitle !== b.inTitle) return a.inTitle ? -1 : 1;
        if (b.partsAppeared !== a.partsAppeared) return b.partsAppeared - a.partsAppeared;
        if (b.seriesCount !== a.seriesCount) return b.seriesCount - a.seriesCount;
        return a.understands - b.understands;
      })
      .slice(0, impactLimit);

    if (impactCandidates.length > 0) {
      const impactRes = await judgeArticleImpact({
        lang: jevLang,
        title: articleTitle,
        excerpt: articleText || articleTitle,
        items: impactCandidates,
      });
      for (const cand of impactCandidates) {
        const iv = impactRes.verdicts[cand.key];
        const entry = results[cand.word];
        if (iv && entry) {
          entry.impact = iv.impact;
          const calibrated = applyCalibration(entry.understands, effectiveBias);
          entry.isKeyBlocker = cand.readerLevel < 4 && calibrated < UNDERSTANDS_THRESHOLD && iv.impact >= IMPACT_THRESHOLD;
          if (totalParts > 1) {
            entry.seriesCount = cand.seriesCount;
            entry.partsAppeared = cand.partsAppeared;
          }
        }
      }
    }
  }

  let dominantSource: SnapshotSource = 'jev';
  const totalVerdicts = Object.keys(results).length;
  if (totalVerdicts > 0) {
    const heuristicCnt = sourceCounts.get('heuristic') || 0;
    if (!available || heuristicCnt / totalVerdicts > 0.5) {
      dominantSource = 'heuristic';
    } else {
      let best: SnapshotSource = 'jev';
      let bestCnt = -1;
      for (const [src, cnt] of sourceCounts.entries()) {
        if (src !== 'heuristic' && cnt > bestCnt) {
          best = src;
          bestCnt = cnt;
        }
      }
      dominantSource = best;
    }
  }

  return {
    available,
    error: lastError,
    model,
    results,
    ...(seriesInfo ? { seriesInfo } : {}),
    knownHash,
    dominantSource,
    unmasteredEntries: allEntries
      .filter((e) => e.readerLevel < 4)
      .map((e) => ({
        word: e.word,
        readerLevel: e.readerLevel,
        count: e.count,
        partOfSpeech: e.partOfSpeech,
      })),
  };
}

export function getOrInitVocabState(
  db: Database,
  userId: string | null | undefined,
  language: TargetLanguage,
): VocabSnapshotStateRow {
  const owner = userId ?? null;
  const existing = db.prepare(
    `SELECT id, user_id, language, vocab_version, known_hash, closures_since_fallback,
            mastered_since_fallback, jev_bias, calibration_samples, updated_at
     FROM vocab_snapshot_state
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ?`
  ).get(owner, language) as VocabSnapshotStateRow | undefined;
  if (existing) return existing;

  const { knownHash } = loadLevelMaps(db, language, owner);
  const now = nowSqlTimestamp();
  db.prepare(
    `INSERT INTO vocab_snapshot_state (
       user_id, language, vocab_version, known_hash,
       closures_since_fallback, mastered_since_fallback,
       jev_bias, calibration_samples, updated_at
     ) VALUES (?, ?, 0, ?, 0, 0, 0, 0, ?)`
  ).run(owner, language, knownHash, now);

  return db.prepare(
    `SELECT id, user_id, language, vocab_version, known_hash, closures_since_fallback,
            mastered_since_fallback, jev_bias, calibration_samples, updated_at
     FROM vocab_snapshot_state
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ?`
  ).get(owner, language) as VocabSnapshotStateRow;
}

function getSnapshotRow(db: Database, owner: string | null, lessonId: string): LessonBlockerSnapshotRow | undefined {
  return db.prepare(
    `SELECT id, lesson_id, user_id, language, vocab_version, known_hash, algo_version, rule_version,
            source, model, unmastered_count, blocker_count, payload_json, computed_at
     FROM lesson_blocker_snapshots
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND lesson_id = ?`
  ).get(owner, lessonId) as LessonBlockerSnapshotRow | undefined;
}

function parseSnapshotPayload(raw: string): SnapshotPayload {
  try {
    const parsed = JSON.parse(raw) as Partial<SnapshotPayload>;
    return {
      words: parsed?.words && typeof parsed.words === 'object' ? parsed.words : {},
      blockers: Array.isArray(parsed?.blockers) ? parsed.blockers : [],
      ...(parsed?.seriesInfo ? { seriesInfo: parsed.seriesInfo } : {}),
    };
  } catch {
    return { words: {}, blockers: [] };
  }
}

export function deriveBlockersFromRawWords(
  words: Record<string, SnapshotWordRecord>,
  effectiveBias: number,
): string[] {
  const scored: Array<{ word: string; priority: number }> = [];
  for (const [word, rec] of Object.entries(words)) {
    const calibrated = applyCalibration(rec.understands, effectiveBias);
    const impact = rec.impact ?? 0;
    const isBlocker = rec.readerLevelAtCompute < 4 && calibrated < UNDERSTANDS_THRESHOLD && impact >= IMPACT_THRESHOLD;
    rec.isKeyBlocker = isBlocker;
    if (isBlocker) {
      scored.push({ word, priority: (1 - calibrated) * impact });
    }
  }
  scored.sort((a, b) => b.priority - a.priority);
  return scored.map((s) => s.word);
}

function countNewlyMasteredInSnapshot(
  payload: SnapshotPayload,
  exactLevelMap: Map<string, number>,
  lowerLevelMap: Map<string, number>,
): number {
  let count = 0;
  for (const [word, rec] of Object.entries(payload.words)) {
    if (rec.readerLevelAtCompute >= 4) continue;
    const liveLevel = exactLevelMap.get(word) ?? lowerLevelMap.get(word.toLowerCase()) ?? 0;
    if (liveLevel >= 4) count += 1;
  }
  return count;
}

function needsDeltaRecompute(
  snapshot: LessonBlockerSnapshotRow,
  payload: SnapshotPayload,
  exactLevelMap: Map<string, number>,
  lowerLevelMap: Map<string, number>,
): boolean {
  if (snapshot.unmastered_count <= 0) return false;
  const newlyMastered = countNewlyMasteredInSnapshot(payload, exactLevelMap, lowerLevelMap);
  return newlyMastered >= computeDeltaRequirement(snapshot.unmastered_count);
}

function upsertSnapshot(
  db: Database,
  row: {
    lessonId: string;
    owner: string | null;
    language: TargetLanguage;
    vocabVersion: number;
    knownHash: string;
    algoVersion: string;
    ruleVersion: string;
    source: SnapshotSource;
    model: string | null;
    unmasteredCount: number;
    blockerCount: number;
    payload: SnapshotPayload;
  },
): string {
  const computedAt = new Date().toISOString();
  const payloadJson = JSON.stringify(row.payload);
  db.transaction(() => {
    const existing = getSnapshotRow(db, row.owner, row.lessonId);
    if (existing) {
      db.prepare(
        `UPDATE lesson_blocker_snapshots
         SET language = ?, vocab_version = ?, known_hash = ?, algo_version = ?, rule_version = ?,
             source = ?, model = ?, unmastered_count = ?, blocker_count = ?, payload_json = ?, computed_at = ?
         WHERE id = ?`
      ).run(
        row.language,
        row.vocabVersion,
        row.knownHash,
        row.algoVersion,
        row.ruleVersion,
        row.source,
        row.model,
        row.unmasteredCount,
        row.blockerCount,
        payloadJson,
        computedAt,
        existing.id,
      );
    } else {
      db.prepare(
        `INSERT INTO lesson_blocker_snapshots (
           lesson_id, user_id, language, vocab_version, known_hash, algo_version, rule_version,
           source, model, unmastered_count, blocker_count, payload_json, computed_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        row.lessonId,
        row.owner,
        row.language,
        row.vocabVersion,
        row.knownHash,
        row.algoVersion,
        row.ruleVersion,
        row.source,
        row.model,
        row.unmasteredCount,
        row.blockerCount,
        payloadJson,
        computedAt,
      );
    }
  })();
  return computedAt;
}

export function enqueueBlockerRecompute(
  db: Database,
  params: {
    userId: string | null | undefined;
    lessonId: string;
    language: TargetLanguage;
    priority: number;
    reason: string;
    force?: boolean;
  },
): void {
  const owner = params.userId ?? null;
  const state = getOrInitVocabState(db, owner, params.language);
  const now = nowSqlTimestamp();
  const forceFlag = params.force ? 1 : 0;

  db.transaction(() => {
    const existing = db.prepare(
      `SELECT id, priority, force, status FROM blocker_recompute_queue
       WHERE COALESCE(user_id, '') = COALESCE(?, '') AND lesson_id = ?`
    ).get(owner, params.lessonId) as { id: number; priority: number; force: number; status: string } | undefined;

    if (existing) {
      const nextPriority = existing.status === 'pending' || existing.status === 'running'
        ? Math.max(existing.priority, params.priority)
        : params.priority;
      const nextForce = existing.status === 'pending' || existing.status === 'running'
        ? Math.max(existing.force, forceFlag)
        : forceFlag;
      const nextStatus = existing.status === 'running' ? 'running' : 'pending';
      db.prepare(
        `UPDATE blocker_recompute_queue
         SET language = ?, priority = ?, reason = ?, target_vocab_version = ?, target_algo_version = ?,
             force = ?, status = ?, next_retry_at = NULL, updated_at = ?
         WHERE id = ?`
      ).run(
        params.language,
        nextPriority,
        params.reason,
        state.vocab_version,
        CURRENT_ALGO_VERSION,
        nextForce,
        nextStatus,
        now,
        existing.id,
      );
    } else {
      db.prepare(
        `INSERT INTO blocker_recompute_queue (
           lesson_id, user_id, language, priority, reason,
           target_vocab_version, target_algo_version, force, status,
           attempts, created_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`
      ).run(
        params.lessonId,
        owner,
        params.language,
        params.priority,
        params.reason,
        state.vocab_version,
        CURRENT_ALGO_VERSION,
        forceFlag,
        now,
        now,
      );
    }
  })();

  scheduleWorkerTick(50);
}

export function enqueueFallbackBatch(
  db: Database,
  userId: string | null | undefined,
  language: TargetLanguage,
  reason: 'fallback_closure' | 'fallback_vocab',
): number {
  const owner = userId ?? null;
  const state = getOrInitVocabState(db, owner, language);
  const candidates = db.prepare(
    `SELECT l.id
     FROM lessons l
     LEFT JOIN lesson_blocker_snapshots s
       ON s.lesson_id = l.id AND COALESCE(s.user_id, '') = COALESCE(?, '')
     WHERE COALESCE(l.user_id, '') = COALESCE(?, '')
       AND l.language = ?
       AND (
         s.id IS NULL
         OR s.source = 'heuristic'
         OR s.vocab_version < ?
         OR s.algo_version != ?
       )
     ORDER BY COALESCE(l.last_read_at, '') DESC, l.imported_at DESC
     LIMIT ?`
  ).all(owner, owner, language, state.vocab_version, CURRENT_ALGO_VERSION, FALLBACK_ACTIVE_LIMIT) as Array<{ id: string }>;

  for (const row of candidates) {
    enqueueBlockerRecompute(db, {
      userId: owner,
      lessonId: row.id,
      language,
      priority: 30,
      reason,
    });
  }
  return candidates.length;
}

function findCalibrationSnapshotWord(
  db: Database,
  owner: string | null,
  language: TargetLanguage,
  word: string,
  originLessonId?: string,
): { lessonId: string; wordRecord: SnapshotWordRecord } | null {
  if (originLessonId) {
    const snap = getSnapshotRow(db, owner, originLessonId);
    if (snap && snap.source !== 'heuristic') {
      const payload = parseSnapshotPayload(snap.payload_json);
      const rec = payload.words[word];
      if (rec) return { lessonId: originLessonId, wordRecord: rec };
    }
  }

  const recentSnaps = db.prepare(
    `SELECT s.lesson_id, s.payload_json
     FROM lesson_blocker_snapshots s
     JOIN lessons l ON l.id = s.lesson_id
     WHERE COALESCE(s.user_id, '') = COALESCE(?, '')
       AND s.language = ?
       AND s.source != 'heuristic'
     ORDER BY COALESCE(l.last_read_at, s.computed_at) DESC
     LIMIT 10`
  ).all(owner, language) as Array<{ lesson_id: string; payload_json: string }>;

  for (const snap of recentSnaps) {
    const payload = parseSnapshotPayload(snap.payload_json);
    const rec = payload.words[word];
    if (rec) return { lessonId: snap.lesson_id, wordRecord: rec };
  }
  return null;
}

export function onWordStateChanged(
  db: Database,
  params: {
    userId: string | null | undefined;
    language: TargetLanguage;
    word: string;
    prevLevel: number;
    nextLevel: number;
    originLessonId?: string;
    fromDefinition?: boolean;
  },
): void {
  const owner = params.userId ?? null;
  const state = getOrInitVocabState(db, owner, params.language);
  const levelChanged = params.prevLevel !== params.nextLevel;
  const newlyMastered = params.prevLevel < 4 && params.nextLevel >= 4;

  let nextBias = state.jev_bias;
  let nextSamples = state.calibration_samples;

  // Passive calibration: observe direct mastery without lookup vs. lookup+save on "high-confidence" words
  if (newlyMastered && !params.fromDefinition && params.prevLevel < 2) {
    const wordRow = db.prepare(
      `SELECT lookup_count FROM words WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ? AND text = ?`
    ).get(owner, params.language, params.word) as { lookup_count: number | null } | undefined;
    const lookups = wordRow?.lookup_count ?? 0;
    if (lookups === 0) {
      const match = findCalibrationSnapshotWord(db, owner, params.language, params.word, params.originLessonId);
      if (match && match.wordRecord.understands < UNDERSTANDS_THRESHOLD) {
        const residual = match.wordRecord.understands - 1; // negative -> model underestimated user
        nextBias = round3(clamp(nextBias * (1 - BIAS_EMA_ALPHA) + residual * BIAS_EMA_ALPHA, -BIAS_MAX_ABS, BIAS_MAX_ABS));
        nextSamples += 1;
        recordCalibrationSamples([{
          courseId: params.language,
          videoId: match.lessonId,
          key: params.word,
          surface: params.word,
          predicted: match.wordRecord.understands,
          source: match.wordRecord.source || 'jev',
          actual: 1,
          actualType: 'reader_mastered_direct',
        }]);
      }
    }
  } else if (params.fromDefinition) {
    const match = findCalibrationSnapshotWord(db, owner, params.language, params.word, params.originLessonId);
    if (match && match.wordRecord.understands >= UNDERSTANDS_THRESHOLD) {
      const residual = match.wordRecord.understands - 0; // positive -> model overestimated user
      nextBias = round3(clamp(nextBias * (1 - BIAS_EMA_ALPHA) + residual * BIAS_EMA_ALPHA, -BIAS_MAX_ABS, BIAS_MAX_ABS));
      nextSamples += 1;
      recordCalibrationSamples([{
        courseId: params.language,
        videoId: match.lessonId,
        key: params.word,
        surface: params.word,
        predicted: match.wordRecord.understands,
        source: match.wordRecord.source || 'jev',
        actual: 0,
        actualType: 'reader_lookup_save',
      }]);
    }
  }

  if (!levelChanged && nextSamples === state.calibration_samples) return;

  const { knownHash } = loadLevelMaps(db, params.language, owner);
  const nextVocabVersion = levelChanged ? state.vocab_version + 1 : state.vocab_version;
  let nextMasteredSince = newlyMastered ? state.mastered_since_fallback + 1 : state.mastered_since_fallback;
  let nextClosuresSince = state.closures_since_fallback;

  const fallbackCfg = getFallbackConfig();
  const shouldFallback = nextMasteredSince >= fallbackCfg.mastered;
  if (shouldFallback) {
    nextMasteredSince = 0;
    nextClosuresSince = 0;
  }

  db.prepare(
    `UPDATE vocab_snapshot_state
     SET vocab_version = ?, known_hash = ?,
         mastered_since_fallback = ?, closures_since_fallback = ?,
         jev_bias = ?, calibration_samples = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    nextVocabVersion,
    knownHash,
    nextMasteredSince,
    nextClosuresSince,
    nextBias,
    nextSamples,
    nowSqlTimestamp(),
    state.id,
  );

  if (shouldFallback) {
    enqueueFallbackBatch(db, owner, params.language, 'fallback_vocab');
  }
}

export function onLessonClosed(
  db: Database,
  params: { userId: string | null | undefined; language: TargetLanguage },
): void {
  const owner = params.userId ?? null;
  const state = getOrInitVocabState(db, owner, params.language);
  const fallbackCfg = getFallbackConfig();
  let nextClosuresSince = state.closures_since_fallback + 1;
  let nextMasteredSince = state.mastered_since_fallback;
  const shouldFallback = nextClosuresSince >= fallbackCfg.closures;
  if (shouldFallback) {
    nextClosuresSince = 0;
    nextMasteredSince = 0;
  }

  db.prepare(
    `UPDATE vocab_snapshot_state
     SET closures_since_fallback = ?, mastered_since_fallback = ?, updated_at = ?
     WHERE id = ?`
  ).run(nextClosuresSince, nextMasteredSince, nowSqlTimestamp(), state.id);

  if (shouldFallback) {
    enqueueFallbackBatch(db, owner, params.language, 'fallback_closure');
  }
}

export function onLessonImported(
  db: Database,
  params: { userId: string | null | undefined; language: TargetLanguage; lessonId: string },
): void {
  const owner = params.userId ?? null;
  const pendingBackfills = db.prepare(
    `SELECT COUNT(*) AS cnt FROM blocker_recompute_queue
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ?
       AND reason = 'unread_backfill' AND status IN ('pending', 'running')`
  ).get(owner, params.language) as { cnt: number };

  if (pendingBackfills.cnt < UNREAD_BACKFILL_LIMIT) {
    enqueueBlockerRecompute(db, {
      userId: owner,
      lessonId: params.lessonId,
      language: params.language,
      priority: 10,
      reason: 'unread_backfill',
    });
  }
}

export async function evaluateLessonComprehension(
  db: Database,
  lessonId: string,
  userId?: string | null,
): Promise<{
  lessonId: string;
  language: TargetLanguage;
  vocabVersion: number;
  knownHash: string;
  source: SnapshotSource;
  model: string | null;
  unmasteredCount: number;
  payload: SnapshotPayload;
}> {
  const lesson = getOwnedLesson(db, lessonId, userId ?? undefined);
  const owner = lesson.user_id ?? userId ?? null;
  const state = getOrInitVocabState(db, owner, lesson.language);
  const effectiveBias = computeEffectiveBias(state.jev_bias, state.calibration_samples);
  const tokens = loadLessonTokens(db, lessonId);
  const { exact: exactLevelMap, lower: lowerLevelMap } = loadLevelMaps(db, lesson.language, owner);
  const titleLower = lesson.title.toLowerCase();

  const dedup = new Map<string, {
    word: string;
    baseForm: string;
    count: number;
    partOfSpeech: string;
    readerLevel: number;
    inTitle: boolean;
  }>();

  for (const tok of tokens) {
    if (!isContentToken(tok, lesson.language)) continue;
    const word = tok.text.trim();
    const existing = dedup.get(word);
    if (existing) {
      existing.count += 1;
      continue;
    }
    const baseForm = tok.base_form && tok.base_form !== '*' ? tok.base_form.trim() : '';
    const readerLevel = resolveSuppressionLevel(exactLevelMap, lowerLevelMap, word, baseForm);
    if (readerLevel >= 4) continue;
    const inTitle = Boolean(
      titleLower && (titleLower.includes(word.toLowerCase()) || (baseForm && titleLower.includes(baseForm.toLowerCase())))
    );
    dedup.set(word, {
      word,
      baseForm,
      count: 1,
      partOfSpeech: String(tok.part_of_speech || '').trim(),
      readerLevel,
      inTitle,
    });
  }

  const items = [...dedup.values()]
    .sort((a, b) => (b.inTitle ? 1 : 0) - (a.inTitle ? 1 : 0) || b.count - a.count)
    .slice(0, 500);

  if (items.length === 0) {
    const { knownHash } = loadLevelMaps(db, lesson.language, owner);
    return {
      lessonId,
      language: lesson.language,
      vocabVersion: state.vocab_version,
      knownHash,
      source: 'jev',
      model: null,
      unmasteredCount: 0,
      payload: { words: {}, blockers: [] },
    };
  }

  const batch = await evaluateBatchComprehension(db, {
    language: lesson.language,
    owner,
    items,
    lessonId,
    articleTitle: lesson.title,
    articleText: lesson.content,
    effectiveBias,
  });

  const words: Record<string, SnapshotWordRecord> = {};
  for (const item of items) {
    const r = batch.results[item.word];
    if (!r) continue;
    words[item.word] = {
      understands: r.understands,
      effort: r.effort,
      source: r.source,
      ...(typeof r.impact === 'number' ? { impact: r.impact } : {}),
      isKeyBlocker: Boolean(r.isKeyBlocker),
      readerLevelAtCompute: item.readerLevel,
      count: item.count,
      ...(typeof r.seriesCount === 'number' ? { seriesCount: r.seriesCount } : {}),
      ...(typeof r.partsAppeared === 'number' ? { partsAppeared: r.partsAppeared } : {}),
      inTitle: item.inTitle,
      partOfSpeech: item.partOfSpeech,
    };
  }

  const blockers = deriveBlockersFromRawWords(words, effectiveBias);

  return {
    lessonId,
    language: lesson.language,
    vocabVersion: state.vocab_version,
    knownHash: batch.knownHash,
    source: batch.dominantSource,
    model: batch.model,
    unmasteredCount: items.length,
    payload: {
      words,
      blockers,
      ...(batch.seriesInfo ? { seriesInfo: batch.seriesInfo } : {}),
    },
  };
}

let workerTimer: ReturnType<typeof setTimeout> | null = null;
let workerRunning = false;

export function stopBlockerWorker(): void {
  if (workerTimer) {
    clearTimeout(workerTimer);
    workerTimer = null;
  }
}

function scheduleWorkerTick(delayMs = 50): void {
  if (process.env.VITEST || process.env.DISABLE_BLOCKER_WORKER === '1') return;
  if (workerRunning || workerTimer) return;
  workerTimer = setTimeout(() => {
    workerTimer = null;
    void runWorkerLoop();
  }, delayMs);
  if (typeof workerTimer.unref === 'function') workerTimer.unref();
}

/** 队列里是否有待处理任务（含延后重试的）。 */
export function hasPendingBlockerJobs(db: Database = getDatabase()): boolean {
  const row = db.prepare(
    `SELECT 1 AS one FROM blocker_recompute_queue WHERE status = 'pending' LIMIT 1`
  ).get();
  return Boolean(row);
}

/**
 * 启动时调用一次：database.ts 已把 running 任务复位为 pending，
 * 这里在有待处理任务时立即拉起 worker。测试环境下 scheduleWorkerTick 为空操作。
 */
export function resumePendingBlockerJobs(db: Database = getDatabase()): boolean {
  try {
    if (!hasPendingBlockerJobs(db)) return false;
  } catch {
    return false;
  }
  scheduleWorkerTick(0);
  return true;
}

// Jev 恢复（成功调用 / 冷却到期）→ 轻量踢一次队列。冷却中不会触发，不会轰炸故障服务。
onJevRecovered(() => {
  if (inCooldown()) return;
  try {
    // 冷却期间被延后 60s 的任务立即变为可执行
    getDatabase().prepare(
      `UPDATE blocker_recompute_queue SET next_retry_at = NULL
       WHERE status = 'pending' AND last_error = 'TypeSafe 冷却中'`
    ).run();
    resumePendingBlockerJobs();
  } catch {
    /* 数据库未初始化等情况忽略 */
  }
});

async function runWorkerLoop(): Promise<void> {
  if (workerRunning) return;
  workerRunning = true;
  try {
    while (true) {
      const res = await processNextBlockerJob();
      if (!res.processed) {
        if (res.deferredDelayMs && res.deferredDelayMs > 0) {
          scheduleWorkerTick(res.deferredDelayMs);
        }
        break;
      }
    }
  } finally {
    workerRunning = false;
  }
}

export async function processNextBlockerJob(
  db: Database = getDatabase(),
): Promise<{ processed: boolean; lessonId?: string; status?: string; deferredDelayMs?: number }> {
  const now = nowSqlTimestamp();
  const job = db.prepare(
    `SELECT id, lesson_id, user_id, language, priority, reason,
            target_vocab_version, target_algo_version, force, status,
            attempts, last_error, next_retry_at, created_at, updated_at
     FROM blocker_recompute_queue
     WHERE status = 'pending' AND (next_retry_at IS NULL OR next_retry_at <= ?)
     ORDER BY priority DESC, updated_at ASC
     LIMIT 1`
  ).get(now) as QueueJobRow | undefined;

  if (!job) {
    const delayed = db.prepare(
      `SELECT next_retry_at FROM blocker_recompute_queue
       WHERE status = 'pending' AND next_retry_at IS NOT NULL
       ORDER BY next_retry_at ASC LIMIT 1`
    ).get() as { next_retry_at: string } | undefined;
    if (delayed?.next_retry_at) {
      const targetMs = Date.parse(delayed.next_retry_at.replace(' ', 'T') + 'Z');
      const delayMs = Number.isFinite(targetMs) ? Math.max(1000, targetMs - Date.now()) : 60_000;
      return { processed: false, deferredDelayMs: delayMs };
    }
    return { processed: false };
  }

  db.prepare(
    `UPDATE blocker_recompute_queue SET status = 'running', updated_at = ? WHERE id = ?`
  ).run(nowSqlTimestamp(), job.id);

  const owner = job.user_id ?? null;
  const lessonExists = db.prepare('SELECT id FROM lessons WHERE id = ?').get(job.lesson_id);
  if (!lessonExists) {
    db.prepare('DELETE FROM blocker_recompute_queue WHERE id = ?').run(job.id);
    return { processed: true, lessonId: job.lesson_id, status: 'deleted' };
  }

  const existing = getSnapshotRow(db, owner, job.lesson_id);
  if (
    job.force === 0 &&
    existing &&
    existing.source !== 'heuristic' &&
    existing.vocab_version >= job.target_vocab_version &&
    existing.algo_version === CURRENT_ALGO_VERSION
  ) {
    const { exact, lower } = loadLevelMaps(db, job.language, owner);
    const existingPayload = parseSnapshotPayload(existing.payload_json);
    if (!needsDeltaRecompute(existing, existingPayload, exact, lower)) {
      db.prepare(
        `UPDATE blocker_recompute_queue SET status = 'done', updated_at = ? WHERE id = ?`
      ).run(nowSqlTimestamp(), job.id);
      return { processed: true, lessonId: job.lesson_id, status: 'skipped_fresh' };
    }
  }

  if (inCooldown()) {
    db.prepare(
      `UPDATE blocker_recompute_queue
       SET status = 'pending', next_retry_at = ?, last_error = 'TypeSafe 冷却中', updated_at = ?
       WHERE id = ?`
    ).run(nowSqlTimestamp(60_000), nowSqlTimestamp(), job.id);
    return { processed: false, lessonId: job.lesson_id, status: 'cooldown', deferredDelayMs: 60_000 };
  }

  try {
    const evaluated = await evaluateLessonComprehension(db, job.lesson_id, owner);

    // No-downgrade guardrail: never overwrite an existing non-heuristic snapshot
    // (or pollute snapshots during transient Jev outage) with local heuristics.
    if (evaluated.source === 'heuristic') {
      const nextAttempts = job.attempts + 1;
      const nextStatus = nextAttempts >= 3 ? 'failed' : 'pending';
      db.prepare(
        `UPDATE blocker_recompute_queue
         SET status = ?, attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
         WHERE id = ?`
      ).run(
        nextStatus,
        nextAttempts,
        'Jev 暂不可用，保留既有快照等待重试',
        nextStatus === 'pending' ? nowSqlTimestamp(60_000) : null,
        nowSqlTimestamp(),
        job.id,
      );
      log.warn('OPERATION_DEGRADED', { operation: 'blocker-recompute', reason: 'heuristic-fallback-guard' });
      return { processed: true, lessonId: job.lesson_id, status: 'guardrail_kept_existing' };
    }

    upsertSnapshot(db, {
      lessonId: job.lesson_id,
      owner,
      language: evaluated.language,
      vocabVersion: evaluated.vocabVersion,
      knownHash: evaluated.knownHash,
      algoVersion: CURRENT_ALGO_VERSION,
      ruleVersion: CURRENT_RULE_VERSION,
      source: evaluated.source,
      model: evaluated.model,
      unmasteredCount: evaluated.unmasteredCount,
      blockerCount: evaluated.payload.blockers.length,
      payload: evaluated.payload,
    });

    db.prepare(
      `UPDATE blocker_recompute_queue SET status = 'done', last_error = NULL, updated_at = ? WHERE id = ?`
    ).run(nowSqlTimestamp(), job.id);

    return { processed: true, lessonId: job.lesson_id, status: 'done' };
  } catch (err) {
    const nextAttempts = job.attempts + 1;
    const nextStatus = nextAttempts >= 3 ? 'failed' : 'pending';
    db.prepare(
      `UPDATE blocker_recompute_queue
       SET status = ?, attempts = ?, last_error = ?, next_retry_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      nextStatus,
      nextAttempts,
      err instanceof Error ? err.message : String(err),
      nextStatus === 'pending' ? nowSqlTimestamp(30_000) : null,
      nowSqlTimestamp(),
      job.id,
    );
    return { processed: true, lessonId: job.lesson_id, status: nextStatus };
  }
}

export async function drainBlockerQueue(maxJobs = 50, db: Database = getDatabase()): Promise<number> {
  let done = 0;
  for (let i = 0; i < maxJobs; i++) {
    const res = await processNextBlockerJob(db);
    if (!res.processed) break;
    done += 1;
  }
  return done;
}

function isJobActive(db: Database, owner: string | null, lessonId: string): boolean {
  const row = db.prepare(
    `SELECT 1 AS x FROM blocker_recompute_queue
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND lesson_id = ?
       AND status IN ('pending', 'running')
     LIMIT 1`
  ).get(owner, lessonId) as { x: number } | undefined;
  return Boolean(row);
}

function syncRuleVersionIfNeeded(
  db: Database,
  snapshot: LessonBlockerSnapshotRow,
  payload: SnapshotPayload,
  effectiveBias: number,
): SnapshotPayload {
  if (snapshot.rule_version === CURRENT_RULE_VERSION) return payload;
  const nextBlockers = deriveBlockersFromRawWords(payload.words, effectiveBias);
  const nextPayload: SnapshotPayload = { ...payload, blockers: nextBlockers };
  db.prepare(
    `UPDATE lesson_blocker_snapshots
     SET rule_version = ?, blocker_count = ?, payload_json = ?
     WHERE id = ?`
  ).run(CURRENT_RULE_VERSION, nextBlockers.length, JSON.stringify(nextPayload), snapshot.id);
  return nextPayload;
}

/**
 * Pure read path for reader UI: returns frozen cached blockers (with Layer-1
 * L4/L5 suppression) or immediate local heuristic on cold start, and enqueues
 * background Jev recompute when needed. Never calls Jev synchronously.
 */
export function getLessonBlockers(
  lessonId: string,
  userId?: string,
  options?: { touchLastRead?: boolean; enqueueIfNeeded?: boolean },
): LessonBlockersResponse {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;

  if (options?.touchLastRead !== false) {
    db.prepare('UPDATE lessons SET last_read_at = ? WHERE id = ?').run(nowSqlTimestamp(), lessonId);
  }

  const state = getOrInitVocabState(db, owner, lesson.language);
  const effectiveBias = computeEffectiveBias(state.jev_bias, state.calibration_samples);
  const snapshot = getSnapshotRow(db, owner, lessonId);
  const enqueueIfNeeded = options?.enqueueIfNeeded !== false;

  if (snapshot) {
    const rawPayload = parseSnapshotPayload(snapshot.payload_json);
    const payload = syncRuleVersionIfNeeded(db, snapshot, rawPayload, effectiveBias);
    const { exact, lower } = loadLevelMaps(db, lesson.language, owner);

    const needsAlgoUpgrade = snapshot.algo_version !== CURRENT_ALGO_VERSION;
    const needsDelta = needsDeltaRecompute(snapshot, payload, exact, lower);
    const needsHeuristicReplace = snapshot.source === 'heuristic' && keyPresent();
    let recomputing = isJobActive(db, owner, lessonId);

    if (enqueueIfNeeded && !recomputing && (needsAlgoUpgrade || needsDelta || needsHeuristicReplace)) {
      enqueueBlockerRecompute(db, {
        userId: owner,
        lessonId,
        language: lesson.language,
        priority: 70,
        reason: needsAlgoUpgrade ? 'algo_upgrade' : 'delta_trigger',
      });
      recomputing = true;
    }

    // Layer 1 + Layer 2 overlay: suppress words mastered/ignored (level >= 4) in real time,
    // while keeping the snapshot's frozen blocker set intact until the next recompute.
    const orderedKeys = payload.blockers;
    const blockers: LessonBlockerEntry[] = [];
    for (const word of orderedKeys) {
      const liveLevel = resolveSuppressionLevel(exact, lower, word);
      if (liveLevel >= 4) continue;
      const rec = payload.words[word];
      if (!rec) continue;
      blockers.push({
        word,
        understands: rec.understands,
        calibratedUnderstands: applyCalibration(rec.understands, effectiveBias),
        impact: rec.impact ?? 0,
        effort: rec.effort,
        ...(typeof rec.seriesCount === 'number' ? { seriesCount: rec.seriesCount } : {}),
        ...(typeof rec.partsAppeared === 'number' ? { partsAppeared: rec.partsAppeared } : {}),
      });
    }

    return {
      lessonId,
      status: snapshot.source === 'heuristic' ? 'heuristic_fallback' : 'ready',
      recomputing,
      source: snapshot.source,
      model: snapshot.model,
      vocabVersion: snapshot.vocab_version,
      algoVersion: snapshot.algo_version,
      ruleVersion: CURRENT_RULE_VERSION,
      computedAt: snapshot.computed_at,
      blockers,
      ...(payload.seriesInfo ? { seriesInfo: payload.seriesInfo } : {}),
      calibration: {
        bias: state.jev_bias,
        effectiveBias,
        samples: state.calibration_samples,
      },
    };
  }

  // Cold start: immediate local heuristic fallback + high-priority background enqueue
  const heuristic = computeHeuristicFocusBlockers(lessonId, userId, SENTENCES_PER_PAGE_DEFAULT);
  const scoresByWord = new Map<string, number>();
  for (const page of heuristic.pages) {
    for (const [w, sc] of Object.entries(page.blockerScores || {})) {
      const prev = scoresByWord.get(w) ?? 0;
      if (sc > prev) scoresByWord.set(w, sc);
    }
  }

  let recomputing = isJobActive(db, owner, lessonId);
  if (enqueueIfNeeded && !recomputing) {
    enqueueBlockerRecompute(db, {
      userId: owner,
      lessonId,
      language: lesson.language,
      priority: 100,
      reason: 'cold_start',
    });
    recomputing = true;
  }

  const blockers: LessonBlockerEntry[] = heuristic.allBlockers
    .map((word) => {
      const rawScore = scoresByWord.get(word) ?? 2.5;
      const impact = round3(clamp(rawScore / 4.5, 0.60, 0.95));
      return {
        word,
        understands: 0.25,
        calibratedUnderstands: 0.25,
        impact,
        effort: 'intensive',
      };
    })
    .sort((a, b) => b.impact - a.impact);

  return {
    lessonId,
    status: 'heuristic_fallback',
    recomputing,
    source: 'heuristic',
    model: null,
    vocabVersion: state.vocab_version,
    algoVersion: CURRENT_ALGO_VERSION,
    ruleVersion: CURRENT_RULE_VERSION,
    computedAt: null,
    blockers,
    calibration: {
      bias: state.jev_bias,
      effectiveBias,
      samples: state.calibration_samples,
    },
  };
}

export function requestManualBlockerRecompute(
  lessonId: string,
  userId?: string,
): { queued: boolean; recomputing: boolean } {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  enqueueBlockerRecompute(db, {
    userId: owner,
    lessonId,
    language: lesson.language,
    priority: 100,
    reason: 'manual',
    force: true,
  });
  return { queued: true, recomputing: true };
}

/**
 * Unified focus-blockers projection for iPad reader and closure-service:
 * uses cached Jev snapshot when available, falling back to local heuristics on
 * cold start while preserving pagination and live reencounterSeeds.
 */
export function getUnifiedFocusBlockers(
  lessonId: string,
  userId?: string,
  sentencesPerPage: number = SENTENCES_PER_PAGE_DEFAULT,
  options?: { enqueueIfNeeded?: boolean; touchLastRead?: boolean },
): FocusBlockersResponse {
  const db = getDatabase();
  const heuristic = computeHeuristicFocusBlockers(lessonId, userId, sentencesPerPage);
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const enqueueIfNeeded = options?.enqueueIfNeeded !== false;

  if (options?.touchLastRead) {
    db.prepare('UPDATE lessons SET last_read_at = ? WHERE id = ?').run(nowSqlTimestamp(), lessonId);
  }

  const state = getOrInitVocabState(db, owner, lesson.language);
  const effectiveBias = computeEffectiveBias(state.jev_bias, state.calibration_samples);
  const snapshot = getSnapshotRow(db, owner, lessonId);

  if (!snapshot || snapshot.source === 'heuristic') {
    let recomputing = isJobActive(db, owner, lessonId);
    if (enqueueIfNeeded && !recomputing) {
      enqueueBlockerRecompute(db, {
        userId: owner,
        lessonId,
        language: lesson.language,
        priority: 100,
        reason: 'cold_start',
      });
      recomputing = true;
    }
    return {
      ...heuristic,
      source: 'heuristic',
      recomputing,
      computedAt: null,
      vocabVersion: state.vocab_version,
      algoVersion: CURRENT_ALGO_VERSION,
    };
  }

  const rawPayload = parseSnapshotPayload(snapshot.payload_json);
  const payload = syncRuleVersionIfNeeded(db, snapshot, rawPayload, effectiveBias);
  const { exact, lower } = loadLevelMaps(db, lesson.language, owner);

  const needsAlgoUpgrade = snapshot.algo_version !== CURRENT_ALGO_VERSION;
  const needsDelta = needsDeltaRecompute(snapshot, payload, exact, lower);
  let recomputing = isJobActive(db, owner, lessonId);

  if (enqueueIfNeeded && !recomputing && (needsAlgoUpgrade || needsDelta)) {
    enqueueBlockerRecompute(db, {
      userId: owner,
      lessonId,
      language: lesson.language,
      priority: 70,
      reason: needsAlgoUpgrade ? 'algo_upgrade' : 'delta_trigger',
    });
    recomputing = true;
  }

  const activeBlockerMap = new Map<string, number>();
  for (const word of payload.blockers) {
    const liveLevel = resolveSuppressionLevel(exact, lower, word);
    if (liveLevel >= 4) continue;
    const rec = payload.words[word];
    if (!rec) continue;
    const calibrated = applyCalibration(rec.understands, effectiveBias);
    const score = round3((1 - calibrated) * (rec.impact ?? 0.6));
    activeBlockerMap.set(word, score);
  }

  const tokens = loadLessonTokens(db, lessonId);
  const pages = buildPages(tokens, lesson.language, sentencesPerPage);
  const allProjectedSet = new Set<string>();

  const projectedPages: FocusBlockerPage[] = heuristic.pages.map((hPage, idx) => {
    const pageSentences = pages[idx] || [];
    const seen = new Map<string, number>();
    for (const s of pageSentences) {
      for (const tok of s.tokens) {
        const w = tok.text.trim();
        const sc = activeBlockerMap.get(w);
        if (sc !== undefined && !seen.has(w)) {
          seen.set(w, sc);
          allProjectedSet.add(w);
        }
      }
    }
    const sorted = [...seen.entries()].sort((a, b) => b[1] - a[1]);
    const blockerScores: Record<string, number> = {};
    const blockers: string[] = [];
    for (const [w, sc] of sorted) {
      blockers.push(w);
      blockerScores[w] = sc;
    }
    return {
      pageIndex: hPage.pageIndex,
      blockers,
      blockerScores,
      reencounterSeeds: hPage.reencounterSeeds,
    };
  });

  return {
    lessonId,
    sentencesPerPage: heuristic.sentencesPerPage,
    totalPages: heuristic.totalPages,
    pages: projectedPages,
    allBlockers: [...allProjectedSet],
    allReencounterSeeds: heuristic.allReencounterSeeds,
    source: snapshot.source,
    recomputing,
    computedAt: snapshot.computed_at,
    vocabVersion: snapshot.vocab_version,
    algoVersion: snapshot.algo_version,
  };
}

export { ClosureError };
