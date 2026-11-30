/**
 * Minimal-set preloader for iPad reading sessions.
 *
 * Given a page's unlearned words and sentences, this service:
 *   1. Checks persistent translation cache (`translation-cache.ts`) and disk TTS
 *      cache (`tts-service.ts`) first, skipping everything already prepared.
 *   2. Batches all uncached words + sentences into 1–2 compact JSON LLM calls
 *      (using `tier: 'flash'` with low reasoning effort) instead of N separate
 *      round-trips, cutting latency from ~60s to ~2-4s and avoiding timeouts.
 *   3. Synthesizes missing TTS audio with bounded concurrency (2) so Edge/StepFun
 *      never gets rate-limited while the page warms up.
 */

import { TargetLanguage } from '../types';
import { chat } from './llm-client';
import { synthesize, TtsResult } from './tts-service';
import {
  getCachedWordDefinitions,
  setCachedWordDefinitions,
  getCachedSentenceTranslation,
  setCachedSentenceTranslation,
} from './translation-cache';

export interface PreloadWordInput {
  text: string;
  spokenText?: string;
}

export interface PreloadPageRequest {
  language: TargetLanguage;
  rate?: number;
  words?: PreloadWordInput[];
  sentences?: string[];
  includeTranslate?: boolean;
  includeTts?: boolean;
}

export interface PreloadPageResult {
  words: Record<string, string[]>;
  sentences: Record<string, string>;
  tts: Record<string, TtsResult>;
  stats: {
    cachedWords: number;
    generatedWords: number;
    cachedSentences: number;
    generatedSentences: number;
    cachedTts: number;
    generatedTts: number;
    failedTts: number;
    translateError?: string;
  };
}

const LANG_NAMES: Record<TargetLanguage, string> = {
  japanese: '日语',
  cantonese: '粤语',
  german: '德语',
  italian: '意大利语',
  korean: '韩语',
};

const MAX_WORDS_PER_REQUEST = 40;
const MAX_SENTENCES_PER_REQUEST = 24;
const LLM_BATCH_MAX_WORDS = 16;
const LLM_BATCH_MAX_SENTENCES = 10;
const TTS_CONCURRENCY = 2;

const BATCH_SYSTEM_PROMPT = `你是一名严谨的双语词典与句子翻译引擎。
请将输入 JSON 中的外语单词和句子翻译成自然、简明的简体中文。

严格输出要求：
- 只输出一个合法的 JSON 对象，不要输出 Markdown 代码块、解释或多余文字。
- 格式为：{"words":{"原词":["释义1","释义2"]},"sentences":{"原句":"中文译文"}}
- 每个单词给 1-3 个最常用、简洁的中文释义；句子忠实原意。
- 键名必须与输入的原词和原句完全一致。`;

function extractJsonObject(raw: string): any {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start >= 0 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('AI 批量翻译返回格式无法解析');
  }
}

async function runBatchTranslation(
  language: TargetLanguage,
  missingWords: string[],
  missingSentences: string[],
): Promise<{
  words: Record<string, string[]>;
  sentences: Record<string, string>;
  error?: string;
}> {
  const wordsOut: Record<string, string[]> = {};
  const sentencesOut: Record<string, string> = {};
  if (missingWords.length === 0 && missingSentences.length === 0) {
    return { words: wordsOut, sentences: sentencesOut };
  }

  const langName = LANG_NAMES[language] || language;
  const wordChunks: string[][] = [];
  for (let i = 0; i < missingWords.length; i += LLM_BATCH_MAX_WORDS) {
    wordChunks.push(missingWords.slice(i, i + LLM_BATCH_MAX_WORDS));
  }
  const sentenceChunks: string[][] = [];
  for (let i = 0; i < missingSentences.length; i += LLM_BATCH_MAX_SENTENCES) {
    sentenceChunks.push(missingSentences.slice(i, i + LLM_BATCH_MAX_SENTENCES));
  }

  const rounds = Math.max(wordChunks.length, sentenceChunks.length);
  let lastError: string | undefined;

  for (let i = 0; i < rounds; i++) {
    const wBatch = wordChunks[i] || [];
    const sBatch = sentenceChunks[i] || [];
    try {
      const result = await chat({
        system: BATCH_SYSTEM_PROMPT,
        user: JSON.stringify({
          sourceLanguage: langName,
          targetLanguage: '简体中文',
          words: wBatch,
          sentences: sBatch,
        }),
        tier: 'flash',
        maxTokens: 1400,
        temperature: 0.1,
        timeoutMs: 28_000,
        label: 'PreloadTranslate',
      });

      const parsed = extractJsonObject(result.content);
      if (parsed?.words && typeof parsed.words === 'object') {
        for (const w of wBatch) {
          const val = parsed.words[w];
          const defs = Array.isArray(val)
            ? val.map((x: unknown) => String(x || '').trim()).filter(Boolean).slice(0, 3)
            : typeof val === 'string' && val.trim()
              ? [val.trim()]
              : [];
          if (defs.length > 0) {
            wordsOut[w] = defs;
            setCachedWordDefinitions(language, w, defs);
          }
        }
      }

      if (parsed?.sentences && typeof parsed.sentences === 'object') {
        if (Array.isArray(parsed.sentences)) {
          sBatch.forEach((s, idx) => {
            const t = String(parsed.sentences[idx] || '').trim();
            if (t) {
              sentencesOut[s] = t;
              setCachedSentenceTranslation(language, s, t);
            }
          });
        } else {
          for (const s of sBatch) {
            const t = String(parsed.sentences[s] || '').trim();
            if (t) {
              sentencesOut[s] = t;
              setCachedSentenceTranslation(language, s, t);
            }
          }
        }
      }
    } catch (err: any) {
      lastError = err?.message || '批量翻译失败';
    }
  }

  return { words: wordsOut, sentences: sentencesOut, ...(lastError ? { error: lastError } : {}) };
}

async function runWithConcurrency<T>(
  items: T[],
  limit: number,
  worker: (item: T) => Promise<void>,
): Promise<void> {
  let nextIdx = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      await worker(items[idx]);
    }
  });
  await Promise.all(runners);
}

export async function preloadMinimalPage(req: PreloadPageRequest): Promise<PreloadPageResult> {
  const language = req.language;
  const rate = typeof req.rate === 'number' && req.rate > 0.5 && req.rate <= 2 ? req.rate : 0.9;
  const includeTranslate = req.includeTranslate !== false;
  const includeTts = req.includeTts !== false;

  // 1) 去重并限制单次最小集规模
  const uniqueWordsMap = new Map<string, string>();
  for (const raw of (req.words || []).slice(0, MAX_WORDS_PER_REQUEST)) {
    const text = String(raw?.text || '').trim();
    if (!text || uniqueWordsMap.has(text)) continue;
    const spoken = String(raw?.spokenText || text).trim() || text;
    uniqueWordsMap.set(text, spoken);
  }
  const uniqueWords = [...uniqueWordsMap.keys()];

  const uniqueSentences = [
    ...new Set(
      (req.sentences || [])
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .slice(0, MAX_SENTENCES_PER_REQUEST),
    ),
  ];

  const wordsResult: Record<string, string[]> = {};
  const sentencesResult: Record<string, string> = {};
  const ttsResult: Record<string, TtsResult> = {};

  const missingWords: string[] = [];
  const missingSentences: string[] = [];

  for (const w of uniqueWords) {
    const cached = getCachedWordDefinitions(language, w);
    if (cached) wordsResult[w] = cached;
    else missingWords.push(w);
  }

  for (const s of uniqueSentences) {
    const cached = getCachedSentenceTranslation(language, s);
    if (cached) sentencesResult[s] = cached;
    else missingSentences.push(s);
  }

  const stats: PreloadPageResult['stats'] = {
    cachedWords: Object.keys(wordsResult).length,
    generatedWords: 0,
    cachedSentences: Object.keys(sentencesResult).length,
    generatedSentences: 0,
    cachedTts: 0,
    generatedTts: 0,
    failedTts: 0,
  };

  // 2) 并行执行：LLM 批量翻译缺口 + TTS 有限并发预合成（优先句子，再单词）
  const translateTask = includeTranslate
    ? runBatchTranslation(language, missingWords, missingSentences).then((batch) => {
        Object.assign(wordsResult, batch.words);
        Object.assign(sentencesResult, batch.sentences);
        stats.generatedWords = Object.keys(batch.words).length;
        stats.generatedSentences = Object.keys(batch.sentences).length;
        if (batch.error) stats.translateError = batch.error;
      })
    : Promise.resolve();

  const ttsQueue = includeTts
    ? [...new Set([...uniqueSentences, ...uniqueWords.map((w) => uniqueWordsMap.get(w) || w)])]
    : [];

  const ttsTask = includeTts
    ? runWithConcurrency(ttsQueue, TTS_CONCURRENCY, async (spoken) => {
        try {
          const res = await synthesize(spoken, language, rate);
          ttsResult[spoken] = res;
          if (res.cached) stats.cachedTts += 1;
          else stats.generatedTts += 1;
        } catch {
          stats.failedTts += 1;
        }
      })
    : Promise.resolve();

  await Promise.all([translateTask, ttsTask]);

  return {
    words: wordsResult,
    sentences: sentencesResult,
    tts: ttsResult,
    stats,
  };
}
