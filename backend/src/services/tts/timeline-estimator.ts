import { TokenizerService } from '../../tokenizers/tokenizer-service';
import type {
  FallbackReason,
  TargetLanguage,
  WordTiming,
} from './tts-types';

const LANGUAGE_LOCALES: Readonly<Record<TargetLanguage, string>> = Object.freeze({
  japanese: 'ja',
  cantonese: 'zh-HK',
  german: 'de',
  italian: 'it',
  korean: 'ko',
});

const UNICODE_WHITESPACE = /^\p{White_Space}+$/u;
const UNICODE_PUNCTUATION = /^\p{P}$/u;
const PUNCTUATION_EXTENDER = /^[\p{M}\p{Cf}]$/u;
const MIN_TIMELINE_COVERAGE = 0.95;

interface SegmenterPart {
  readonly segment: string;
  readonly index: number;
}

interface GraphemeSegmenter {
  segment(input: string): Iterable<SegmenterPart>;
}

interface GraphemeSegmenterConstructor {
  new (
    locales?: string | readonly string[],
    options?: Readonly<{ granularity: 'grapheme' }>,
  ): GraphemeSegmenter;
}

interface GraphemeSpan {
  readonly text: string;
  readonly startOffset: number;
  readonly endOffset: number;
}

export type SpeakableUnitKind = 'speakable' | 'punctuation';

/**
 * A source-aligned tokenizer unit used for approximate SiliconFlow timings.
 * Offsets are UTF-16 source offsets, matching JavaScript String.slice.
 */
export interface SpeakableUnit {
  readonly text: string;
  readonly startOffset: number;
  readonly endOffset: number;
  readonly kind: SpeakableUnitKind;
  /** Number of non-whitespace, non-punctuation Unicode grapheme clusters. */
  readonly graphemeCount: number;
  /** Duration weight. Pure punctuation is retained with a weight of zero. */
  readonly weight: number;
}

export interface SpeakableTokenizer {
  tokenize(
    text: string,
    language: TargetLanguage,
  ): readonly Readonly<{ text: string }>[];
}

export type TimelineFallbackReason = Extract<
  FallbackReason,
  'invalid_duration' | 'invalid_timeline'
>;

export type TimelineEstimationResult =
  | Readonly<{
      ok: true;
      durationMs: number;
      coverage: number;
      units: readonly SpeakableUnit[];
      timings: readonly WordTiming[];
    }>
  | Readonly<{
      ok: false;
      reason: TimelineFallbackReason;
    }>;

export interface TimelineEstimatorOptions {
  readonly tokenizer?: SpeakableTokenizer;
}

const segmenters = new Map<TargetLanguage, GraphemeSegmenter>();

function getGraphemeSegmenter(language: TargetLanguage): GraphemeSegmenter {
  const existing = segmenters.get(language);
  if (existing) return existing;

  const Segmenter = (Intl as unknown as {
    readonly Segmenter?: GraphemeSegmenterConstructor;
  }).Segmenter;

  if (!Segmenter) {
    throw new Error('Unicode grapheme segmentation is unavailable');
  }

  const created = new Segmenter(LANGUAGE_LOCALES[language], {
    granularity: 'grapheme',
  });
  segmenters.set(language, created);
  return created;
}

function segmentGraphemes(
  text: string,
  language: TargetLanguage,
  baseOffset = 0,
): GraphemeSpan[] {
  const parts = Array.from(getGraphemeSegmenter(language).segment(text));
  return parts.map((part, index) => ({
    text: part.segment,
    startOffset: baseOffset + part.index,
    endOffset:
      baseOffset + (parts[index + 1]?.index ?? text.length),
  }));
}

function isWhitespaceGrapheme(text: string): boolean {
  return UNICODE_WHITESPACE.test(text);
}

function isPunctuationGrapheme(text: string): boolean {
  let hasPunctuation = false;

  for (const codePoint of Array.from(text)) {
    if (UNICODE_PUNCTUATION.test(codePoint)) {
      hasPunctuation = true;
      continue;
    }
    if (!PUNCTUATION_EXTENDER.test(codePoint)) return false;
  }

  return hasPunctuation;
}

function countSpeakableGraphemes(
  text: string,
  language: TargetLanguage,
): number {
  return segmentGraphemes(text, language).reduce(
    (count, grapheme) =>
      count +
      (isWhitespaceGrapheme(grapheme.text) ||
      isPunctuationGrapheme(grapheme.text)
        ? 0
        : 1),
    0,
  );
}

function createUnit(
  text: string,
  startOffset: number,
  endOffset: number,
  language: TargetLanguage,
): SpeakableUnit | null {
  const graphemes = segmentGraphemes(text, language, startOffset);
  if (
    graphemes.length === 0 ||
    graphemes.every((grapheme) => isWhitespaceGrapheme(grapheme.text))
  ) {
    return null;
  }

  const graphemeCount = graphemes.reduce(
    (count, grapheme) =>
      count +
      (isWhitespaceGrapheme(grapheme.text) ||
      isPunctuationGrapheme(grapheme.text)
        ? 0
        : 1),
    0,
  );

  return Object.freeze({
    text,
    startOffset,
    endOffset,
    kind: graphemeCount === 0 ? 'punctuation' : 'speakable',
    graphemeCount,
    weight: graphemeCount,
  });
}

function appendGraphemeFallback(
  target: SpeakableUnit[],
  sourceText: string,
  startOffset: number,
  endOffset: number,
  language: TargetLanguage,
): void {
  if (startOffset >= endOffset) return;

  const range = sourceText.slice(startOffset, endOffset);
  for (const grapheme of segmentGraphemes(range, language, startOffset)) {
    const unit = createUnit(
      grapheme.text,
      grapheme.startOffset,
      grapheme.endOffset,
      language,
    );
    if (unit) target.push(unit);
  }
}

function appendAlignedToken(
  target: SpeakableUnit[],
  sourceText: string,
  startOffset: number,
  endOffset: number,
  language: TargetLanguage,
): void {
  const tokenText = sourceText.slice(startOffset, endOffset);
  const graphemes = segmentGraphemes(tokenText, language, startOffset);

  // Existing tokenizers omit whitespace. If an injected/future tokenizer does
  // not, split its span so whitespace still contributes no timeline item.
  if (graphemes.some((grapheme) => isWhitespaceGrapheme(grapheme.text))) {
    appendGraphemeFallback(
      target,
      sourceText,
      startOffset,
      endOffset,
      language,
    );
    return;
  }

  const unit = createUnit(tokenText, startOffset, endOffset, language);
  if (unit) target.push(unit);
}

/**
 * Uses the application's language tokenizer when it can be source-aligned,
 * then fills every tokenizer gap with Unicode grapheme clusters. A tokenizer
 * failure or unusable token therefore cannot silently drop source graphemes.
 */
export function extractSpeakableUnits(
  sourceText: string,
  language: TargetLanguage,
  tokenizer: SpeakableTokenizer = new TokenizerService(),
): readonly SpeakableUnit[] {
  if (typeof sourceText !== 'string' || sourceText.length === 0) return [];

  const sourceGraphemes = segmentGraphemes(sourceText, language);
  const validBoundaries = new Set<number>([
    ...sourceGraphemes.map((grapheme) => grapheme.startOffset),
    sourceText.length,
  ]);

  let tokenTexts: readonly Readonly<{ text: string }>[] = [];
  try {
    tokenTexts = tokenizer.tokenize(sourceText, language);
  } catch {
    // Japanese startup initialization or a tokenizer implementation can fail.
    // Grapheme fallback remains deterministic and preserves all source content.
  }

  const units: SpeakableUnit[] = [];
  let cursor = 0;

  for (const token of tokenTexts) {
    if (!token || typeof token.text !== 'string' || token.text.length === 0) {
      continue;
    }

    const startOffset = sourceText.indexOf(token.text, cursor);
    if (startOffset < cursor) continue;

    const endOffset = startOffset + token.text.length;
    if (
      endOffset > sourceText.length ||
      !validBoundaries.has(startOffset) ||
      !validBoundaries.has(endOffset)
    ) {
      continue;
    }

    appendGraphemeFallback(
      units,
      sourceText,
      cursor,
      startOffset,
      language,
    );
    appendAlignedToken(
      units,
      sourceText,
      startOffset,
      endOffset,
      language,
    );
    cursor = endOffset;
  }

  appendGraphemeFallback(
    units,
    sourceText,
    cursor,
    sourceText.length,
    language,
  );

  return Object.freeze(units);
}

function calculateCoverage(
  sourceText: string,
  language: TargetLanguage,
  units: readonly SpeakableUnit[],
): number {
  const sourceCount = countSpeakableGraphemes(sourceText, language);
  if (sourceCount === 0) return 0;

  const coveredCount = units.reduce(
    (count, unit) => count + unit.graphemeCount,
    0,
  );
  return coveredCount / sourceCount;
}

function validateTimeline(
  sourceText: string,
  language: TargetLanguage,
  durationMs: number,
  units: readonly SpeakableUnit[],
  timings: readonly WordTiming[],
): number | null {
  if (units.length !== timings.length || units.length === 0) return null;

  const coverage = calculateCoverage(sourceText, language, units);
  if (
    !Number.isFinite(coverage) ||
    coverage < MIN_TIMELINE_COVERAGE ||
    coverage > 1
  ) {
    return null;
  }

  let previousSourceEnd = 0;
  let previousStart = 0;
  let previousSpeakableStart = 0;
  let lastSpeakableEnd: number | null = null;

  for (let index = 0; index < units.length; index += 1) {
    const unit = units[index];
    const timing = timings[index];

    if (
      unit.startOffset < previousSourceEnd ||
      unit.startOffset < 0 ||
      unit.endOffset <= unit.startOffset ||
      unit.endOffset > sourceText.length ||
      sourceText.slice(unit.startOffset, unit.endOffset) !== unit.text ||
      timing.text !== unit.text ||
      !Number.isFinite(timing.startMs) ||
      !Number.isFinite(timing.durationMs) ||
      timing.startMs < 0 ||
      timing.durationMs < 0 ||
      timing.startMs < previousStart ||
      timing.startMs + timing.durationMs > durationMs
    ) {
      return null;
    }

    if (unit.kind === 'punctuation') {
      if (
        unit.weight !== 0 ||
        timing.durationMs !== 0 ||
        timing.startMs !== previousSpeakableStart
      ) {
        return null;
      }
    } else {
      if (unit.weight <= 0 || unit.graphemeCount !== unit.weight) return null;
      previousSpeakableStart = timing.startMs;
      lastSpeakableEnd = timing.startMs + timing.durationMs;
    }

    previousSourceEnd = unit.endOffset;
    previousStart = timing.startMs;
  }

  if (lastSpeakableEnd === null) return null;

  const finalEndTolerance = Math.max(250, durationMs * 0.05);
  if (Math.abs(durationMs - lastSpeakableEnd) > finalEndTolerance) return null;

  return coverage;
}

export class TimelineEstimator {
  private readonly tokenizer: SpeakableTokenizer;

  constructor(options: TimelineEstimatorOptions = {}) {
    this.tokenizer = options.tokenizer ?? new TokenizerService();
  }

  estimate(
    sourceText: string,
    language: TargetLanguage,
    durationMs: number,
  ): TimelineEstimationResult {
    if (!Number.isFinite(durationMs) || durationMs <= 0) {
      return { ok: false, reason: 'invalid_duration' };
    }

    try {
      const units = extractSpeakableUnits(
        sourceText,
        language,
        this.tokenizer,
      );
      const totalWeight = units.reduce((sum, unit) => sum + unit.weight, 0);
      if (totalWeight <= 0) {
        return { ok: false, reason: 'invalid_timeline' };
      }

      // Never place an integer timing beyond the measured audio boundary.
      const finalBoundaryMs = Math.floor(durationMs);
      const timings: WordTiming[] = [];
      let prefixWeight = 0;
      let previousSpeakableStart = 0;

      for (const unit of units) {
        if (unit.weight === 0) {
          timings.push({
            text: unit.text,
            startMs: previousSpeakableStart,
            durationMs: 0,
          });
          continue;
        }

        const startMs = Math.round(
          (prefixWeight / totalWeight) * finalBoundaryMs,
        );
        prefixWeight += unit.weight;
        const endMs =
          prefixWeight === totalWeight
            ? finalBoundaryMs
            : Math.round((prefixWeight / totalWeight) * finalBoundaryMs);

        timings.push({
          text: unit.text,
          startMs,
          durationMs: Math.max(0, endMs - startMs),
        });
        previousSpeakableStart = startMs;
      }

      const coverage = validateTimeline(
        sourceText,
        language,
        durationMs,
        units,
        timings,
      );
      if (coverage === null) {
        return { ok: false, reason: 'invalid_timeline' };
      }

      return Object.freeze({
        ok: true,
        durationMs,
        coverage,
        units,
        timings: Object.freeze(timings),
      });
    } catch {
      return { ok: false, reason: 'invalid_timeline' };
    }
  }
}

export function estimateTimeline(
  sourceText: string,
  language: TargetLanguage,
  durationMs: number,
  options: TimelineEstimatorOptions = {},
): TimelineEstimationResult {
  return new TimelineEstimator(options).estimate(
    sourceText,
    language,
    durationMs,
  );
}
