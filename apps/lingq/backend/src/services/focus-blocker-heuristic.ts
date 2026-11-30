import { getDatabase, type Database } from '../db/database';
import { isNonWordToken, joinExampleSentence } from '../shared/token-classify';
import type {
  FluencyStage,
  FocusBlockerPage,
  FocusBlockersResponse,
  TargetLanguage,
} from '../types';

export const SENTENCES_PER_PAGE_DEFAULT = 16;

export const FUNCTION_POS_RE = /^(助詞|助動詞|記号|接続詞|感動詞|フィラー|補助記号)/;
export const GERMAN_STOPWORDS = new Set([
  'der', 'die', 'das', 'den', 'dem', 'des', 'ein', 'eine', 'einen', 'einem', 'einer', 'eines',
  'und', 'oder', 'aber', 'denn', 'in', 'im', 'an', 'am', 'auf', 'aus', 'bei', 'mit', 'nach',
  'von', 'vom', 'zu', 'zum', 'zur', 'für', 'über', 'unter', 'vor', 'als', 'wie', 'wenn', 'weil',
  'dass', 'daß', 'es', 'er', 'sie', 'wir', 'ihr', 'ich', 'du', 'man', 'sich', 'ist', 'sind',
  'war', 'waren', 'hat', 'haben', 'wird', 'werden', 'nicht', 'auch', 'noch', 'nur', 'so',
]);

export interface LessonRow {
  id: string;
  user_id: string | null;
  title: string;
  language: TargetLanguage;
  content: string;
  source_url?: string | null;
  last_read_at?: string | null;
}

export interface TokenRow {
  text: string;
  position: number;
  sentence_index: number;
  reading: string | null;
  part_of_speech: string | null;
  base_form: string | null;
}

export interface WordDbRow {
  id: number;
  text: string;
  level: number;
  fluency_stage: string | null;
  silent_exposures: number | null;
  last_silent_lesson_id: string | null;
  lookup_count: number | null;
  seed_priority: number | null;
  seed_context: string | null;
  seed_lesson_id: string | null;
  seed_state: string | null;
  seed_carried_at: string | null;
  seed_met_count: number | null;
  updated_at: string;
}

export interface PageSentence {
  sentenceIndex: number;
  tokens: TokenRow[];
  text: string;
}

export class ClosureError extends Error {
  constructor(public readonly status: 400 | 404, message: string) {
    super(message);
  }
}

export function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

export function normalizeFluencyStage(row?: Pick<WordDbRow, 'level' | 'fluency_stage'> | null): FluencyStage {
  if (row?.fluency_stage === 'blind' || row?.fluency_stage === 'recognizable' ||
      row?.fluency_stage === 'fluent' || row?.fluency_stage === 'active') {
    return row.fluency_stage;
  }
  const lv = row?.level ?? 1;
  if (lv === 4) return 'active';
  if (lv === 3) return 'fluent';
  if (lv === 2) return 'recognizable';
  return 'blind';
}

export function fluencyWeight(stage: FluencyStage, level: number): number {
  if (level === 5 || stage === 'active') return 1.0;
  if (stage === 'fluent' || level === 3) return 0.92;
  if (stage === 'recognizable' || level === 2) return 0.58;
  return 0.15;
}

export function isContentToken(tok: Pick<TokenRow, 'text' | 'part_of_speech'>, language: TargetLanguage): boolean {
  const txt = String(tok.text || '').trim();
  if (!txt || isNonWordToken(txt)) return false;
  if (language === 'japanese') {
    if (tok.part_of_speech && FUNCTION_POS_RE.test(tok.part_of_speech)) return false;
    return true;
  }
  if (language === 'german') {
    if (GERMAN_STOPWORDS.has(txt.toLowerCase())) return false;
    return true;
  }
  return true;
}

export function getOwnedLesson(db: Database, lessonId: string, userId?: string): LessonRow {
  const row = (userId
    ? db.prepare('SELECT id, user_id, title, language, content, source_url, last_read_at FROM lessons WHERE id = ? AND user_id = ?').get(lessonId, userId)
    : db.prepare('SELECT id, user_id, title, language, content, source_url, last_read_at FROM lessons WHERE id = ?').get(lessonId)) as LessonRow | undefined;
  if (!row) throw new ClosureError(404, '课程未找到');
  return row;
}

export function loadLessonTokens(db: Database, lessonId: string): TokenRow[] {
  return db.prepare(
    `SELECT text, position, sentence_index, reading, part_of_speech, base_form
     FROM lesson_tokens WHERE lesson_id = ? ORDER BY position ASC`
  ).all(lessonId) as TokenRow[];
}

export function buildPages(tokens: TokenRow[], language: TargetLanguage, sentencesPerPage: number): PageSentence[][] {
  const perPage = Math.max(4, Math.min(48, Math.round(sentencesPerPage || SENTENCES_PER_PAGE_DEFAULT)));
  const bySentence = new Map<number, TokenRow[]>();
  for (const tok of tokens) {
    let list = bySentence.get(tok.sentence_index);
    if (!list) {
      list = [];
      bySentence.set(tok.sentence_index, list);
    }
    list.push(tok);
  }
  const sentences: PageSentence[] = [...bySentence.entries()]
    .sort((a, b) => a[0] - b[0])
    .map(([sentenceIndex, sTokens]) => ({
      sentenceIndex,
      tokens: sTokens,
      text: joinExampleSentence(sTokens, language),
    }));
  const pages: PageSentence[][] = [];
  for (let i = 0; i < sentences.length; i += perPage) {
    pages.push(sentences.slice(i, i + perPage));
  }
  if (pages.length === 0) pages.push([]);
  return pages;
}

export function loadUserWordsMap(db: Database, language: TargetLanguage, owner: string | null): Map<string, WordDbRow> {
  const rows = db.prepare(
    `SELECT id, text, level, fluency_stage, silent_exposures, last_silent_lesson_id,
            lookup_count, seed_priority, seed_context, seed_lesson_id,
            seed_state, seed_carried_at, seed_met_count, updated_at
     FROM words
     WHERE COALESCE(user_id, '') = COALESCE(?, '') AND language = ?`
  ).all(owner, language) as WordDbRow[];
  const map = new Map<string, WordDbRow>();
  for (const row of rows) {
    map.set(row.text.trim(), row);
  }
  return map;
}

export function resolveWordRow(wordMap: Map<string, WordDbRow>, text: string, baseForm?: string | null): WordDbRow | undefined {
  const clean = text.trim();
  const direct = wordMap.get(clean);
  if (direct) return direct;
  if (baseForm && baseForm !== '*' && baseForm.trim() !== clean) {
    return wordMap.get(baseForm.trim());
  }
  return undefined;
}

function posScoreWeight(pos: string | null): number {
  if (!pos) return 0.85;
  if (pos.startsWith('名詞') || pos.startsWith('動詞') || pos.startsWith('形容詞') || pos.startsWith('形状詞')) return 1.0;
  if (pos.startsWith('副詞')) return 0.6;
  return 0.75;
}

/**
 * Local heuristic focus-blocker computation used for cold-start fallback,
 * Jev-unavailable fallback, and pagination/reencounter-seed projection.
 */
export function computeHeuristicFocusBlockers(
  lessonId: string,
  userId?: string,
  sentencesPerPage: number = SENTENCES_PER_PAGE_DEFAULT
): FocusBlockersResponse {
  const db = getDatabase();
  const lesson = getOwnedLesson(db, lessonId, userId);
  const owner = lesson.user_id ?? userId ?? null;
  const tokens = loadLessonTokens(db, lessonId);
  const pages = buildPages(tokens, lesson.language, sentencesPerPage);
  const wordMap = loadUserWordsMap(db, lesson.language, owner);
  const titleLower = lesson.title.toLowerCase();

  const articleFreq = new Map<string, number>();
  for (const tok of tokens) {
    if (!isContentToken(tok, lesson.language)) continue;
    const key = tok.text.trim();
    articleFreq.set(key, (articleFreq.get(key) || 0) + 1);
  }

  const allBlockersSet = new Set<string>();
  const allSeedsMap = new Map<string, { word: string; seedContext?: string; seedLessonId?: string }>();

  const pageResults: FocusBlockerPage[] = pages.map((pageSentences, pageIndex) => {
    const candidateScores = new Map<string, number>();
    const pageSeedsMap = new Map<string, { word: string; seedContext?: string; seedLessonId?: string }>();

    for (const s of pageSentences) {
      for (const tok of s.tokens) {
        if (!isContentToken(tok, lesson.language)) continue;
        const w = tok.text.trim();
        const row = resolveWordRow(wordMap, w, tok.base_form);
        const level = row?.level ?? 1;
        const fluency = normalizeFluencyStage(row);
        if (level === 5 || level >= 4 || fluency === 'fluent' || fluency === 'active') continue;

        const isCrossLessonSeed = Boolean(
          row && (row.seed_priority ?? 0) > 0 && row.seed_lesson_id && row.seed_lesson_id !== lessonId
        );
        if (isCrossLessonSeed && !pageSeedsMap.has(w)) {
          const seedEntry = {
            word: w,
            ...(row?.seed_context ? { seedContext: row.seed_context } : {}),
            ...(row?.seed_lesson_id ? { seedLessonId: row.seed_lesson_id } : {}),
          };
          pageSeedsMap.set(w, seedEntry);
          allSeedsMap.set(w, seedEntry);
        }

        const freq = articleFreq.get(w) || 1;
        const inTitle = titleLower.includes(w.toLowerCase()) ||
          (tok.base_form && tok.base_form !== '*' && titleLower.includes(tok.base_form.toLowerCase()));
        const stageWeight = fluency === 'blind' ? 1.25 : 1.0;
        const lenBonus = Math.min(1.4, 1 + Math.max(0, w.length - 1) * 0.08);
        const score = round3(
          (inTitle ? 2.5 : 0) +
          Math.pow(freq, 0.7) * posScoreWeight(tok.part_of_speech) * stageWeight * lenBonus +
          (isCrossLessonSeed ? 1.8 : 0)
        );
        const prev = candidateScores.get(w) ?? 0;
        if (score > prev) candidateScores.set(w, score);
      }
    }

    const sorted = [...candidateScores.entries()].sort((a, b) => b[1] - a[1]);
    const targetCount = sorted.length <= 4
      ? sorted.length
      : Math.min(sorted.length, Math.max(4, Math.min(8, Math.round(sorted.length * 0.28))));
    const chosen = sorted.slice(0, targetCount);
    const blockerScores: Record<string, number> = {};
    const blockers: string[] = [];
    for (const [w, sc] of chosen) {
      blockers.push(w);
      blockerScores[w] = sc;
      allBlockersSet.add(w);
    }

    return {
      pageIndex,
      blockers,
      blockerScores,
      reencounterSeeds: [...pageSeedsMap.values()],
    };
  });

  return {
    lessonId,
    sentencesPerPage: Math.max(4, Math.min(48, Math.round(sentencesPerPage || SENTENCES_PER_PAGE_DEFAULT))),
    totalPages: pages.length,
    pages: pageResults,
    allBlockers: [...allBlockersSet],
    allReencounterSeeds: [...allSeedsMap.values()],
  };
}
