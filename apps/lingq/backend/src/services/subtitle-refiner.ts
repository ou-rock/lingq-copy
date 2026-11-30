/**
 * Subtitle Refiner — strips SRT timestamps/indices and merges fragmented
 * subtitle cues into concise, complete sentences (one complete thought per
 * sentence, one sentence per line) for comfortable immersive reading.
 */

import { chat } from './llm-client';

const SRT_TS_RE = /^\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}$/;
const CJK_LANGS = new Set(['ja', 'zh', 'japanese', 'cantonese']);
const TERMINAL_RE = /[。！？.!?…]+$/;
const JA_CLAUSE_END_RE = /(?:ました|でした|ません|でしょう|ですね|ですよ|でしたよ|だった|たのです|のです|です|ます)$/;
const JA_CONTINUATIVE_START_RE = /^(?:が|けど|けれど|けれども|ので|から|し|て|と|の|を|に|は|も|で|へ|より|ながら|たり|ば)/;

export interface SubtitleCue {
  text: string;
  start?: number | null;
  duration?: number | null;
}

/** Detect whether raw text looks like pasted SRT content with timestamps. */
export function looksLikeSrt(rawText: string): boolean {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').split('\n');
  let hits = 0;
  for (const line of lines.slice(0, 40)) {
    if (SRT_TS_RE.test(line.trim())) {
      hits += 1;
      if (hits >= 2) return true;
    }
  }
  return false;
}

/** Strip SRT sequence numbers and timestamp lines, returning clean text lines. */
export function stripSrtTimestamps(rawText: string): string[] {
  const lines = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed) continue;
    if (SRT_TS_RE.test(trimmed)) continue;
    if (/^\d+$/.test(trimmed) && i + 1 < lines.length && SRT_TS_RE.test(lines[i + 1].trim())) {
      continue;
    }
    out.push(trimmed);
  }
  return out;
}

/**
 * Deterministic fallback: merge fragmented subtitle cues into concise complete
 * sentences (one complete thought per sentence, one sentence per line).
 */
export function mergeSubtitleSentences(
  sentences: Array<string | SubtitleCue>,
  lang = 'ja'
): string {
  const isCjk = CJK_LANGS.has(String(lang || 'ja').toLowerCase());
  const cues: Array<{ text: string; start: number | null; duration: number | null }> = [];

  for (const item of sentences || []) {
    if (typeof item === 'string') {
      for (const line of stripSrtTimestamps(item)) {
        cues.push({ text: line, start: null, duration: null });
      }
      continue;
    }
    if (!item || typeof item !== 'object') continue;
    const raw = String(item.text || '').trim();
    if (!raw) continue;
    const cleaned = stripSrtTimestamps(raw).join(isCjk ? '' : ' ').trim();
    if (!cleaned) continue;
    cues.push({
      text: cleaned,
      start: Number.isFinite(Number(item.start)) ? Number(item.start) : null,
      duration: Number.isFinite(Number(item.duration)) ? Number(item.duration) : null,
    });
  }
  if (!cues.length) return '';

  const joinedSentences: string[] = [];
  let buf = '';
  const softMax = isCjk ? 48 : 130;

  for (let i = 0; i < cues.length; i++) {
    const cur = cues[i];
    const next = cues[i + 1];
    if (!buf) {
      buf = cur.text;
    } else if (isCjk) {
      buf += cur.text;
    } else {
      buf += ' ' + cur.text;
    }

    const hasTerminal = TERMINAL_RE.test(buf);
    const gap =
      next && cur.start !== null && cur.duration !== null && next.start !== null
        ? next.start - (cur.start + cur.duration)
        : 0;
    const isJaEnd =
      isCjk &&
      JA_CLAUSE_END_RE.test(buf) &&
      (!next || !JA_CONTINUATIVE_START_RE.test(next.text));

    if (hasTerminal || isJaEnd || (gap >= 0.9 && buf.length >= 14) || buf.length >= softMax) {
      const finalized = !hasTerminal && isCjk ? `${buf}。` : buf;
      joinedSentences.push(finalized);
      buf = '';
    }
  }
  if (buf) {
    joinedSentences.push(isCjk && !TERMINAL_RE.test(buf) ? `${buf}。` : buf);
  }

  return joinedSentences.join('\n');
}

const SUBTITLE_REFINE_SYSTEM = `你是专业的语言学习文本整理编辑。请把截断的视频字幕片段整理成完整、通顺、长度适中的句子。

要求：
1. 严格保留原文的语言、内容和原意，不要翻译、不要删减、不要扩写或总结。
2. 切分标准：每句话表达一个完整的意思即可，句子不需要太长（日语/中文单句一般约 15-45 字；若一句话包含多个独立意思，请在语义完整处自然拆成两句）。
3. 将被字幕截断的半句自然拼接，并补全准确的句末标点（如「。」「？」「！」等）与必要的句内逗号。
4. 去除任何时间戳、序号或无意义的换行；每句占一行，只输出整理后的正文，不要添加标题、编号、引号或说明。`;

/**
 * Refine fragmented subtitle cues into concise, complete sentences (one per line).
 * Uses the configured LLM in parallel chunks and falls back deterministically
 * if the LLM is unavailable or a chunk fails.
 */
export async function refineSubtitleLines(
  sentences: Array<string | SubtitleCue>,
  lang = 'ja'
): Promise<string> {
  const cleanCues = (sentences || [])
    .map((s) => (typeof s === 'string' ? s : String(s?.text || '')))
    .flatMap((t) => stripSrtTimestamps(t))
    .map((t) => t.trim())
    .filter(Boolean);
  if (!cleanCues.length) return '';

  // ~400 chars per chunk keeps reasoning token usage safe and fast
  const chunks: string[][] = [];
  let buf: string[] = [];
  let len = 0;
  for (const cue of cleanCues) {
    if (len + cue.length > 400 && buf.length > 0) {
      chunks.push(buf);
      buf = [];
      len = 0;
    }
    buf.push(cue);
    len += cue.length + 1;
  }
  if (buf.length) chunks.push(buf);

  const CONCURRENCY = 3;
  const refinedParts = new Array<string>(chunks.length);
  for (let i = 0; i < chunks.length; i += CONCURRENCY) {
    const batch = chunks.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (chunk, offset) => {
        const idx = i + offset;
        const rawBlock = chunk.join('\n');
        const rawChars = chunk.join('').length;
        try {
          const res = await chat({
            system: SUBTITLE_REFINE_SYSTEM,
            user: `语言：${lang}\n原始字幕片段：\n${rawBlock}`,
            tier: 'flash',
            maxTokens: 4096,
            temperature: 0.1,
            timeoutMs: 45_000,
            label: 'SubtitleRefine',
          });
          const out = String(res?.content || '')
            .split('\n')
            .map((l) => l.trim())
            .filter(Boolean)
            .join('\n');
          if (out && out.replace(/\s+/g, '').length >= rawChars * 0.6) {
            refinedParts[idx] = out;
          } else {
            refinedParts[idx] = mergeSubtitleSentences(chunk, lang);
          }
        } catch {
          refinedParts[idx] = mergeSubtitleSentences(chunk, lang);
        }
      })
    );
  }

  return splitOneSentencePerLine(
    refinedParts.filter(Boolean).join('\n').trim() || mergeSubtitleSentences(sentences, lang)
  );
}

/** Ensure each complete sentence sits on its own line (splitting after 。！？!? unless followed by closing quote). */
export function splitOneSentencePerLine(text: string): string {
  return String(text || '')
    .replace(/([。！？!?])(?![」』）)\s\n])/g, '$1\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .join('\n');
}
