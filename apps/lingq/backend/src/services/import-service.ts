/**
 * Import Service - Orchestrates file/text import into lessons.
 * Handles parsing, tokenization, database storage, and word status initialization.
 * Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7
 */

import { log } from '../logging';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type Database from 'better-sqlite3';
import { importRequest, saveWithReceipt, type ImportReceipt } from './import-receipt';
import { FileFormat, Lesson, MaterialLevel, MaterialSource, TargetLanguage, Token } from '../types';
import { SrtParser } from '../parsers/srt-parser';
import { AssParser } from '../parsers/ass-parser';
import { looksLikeSrt, mergeSubtitleSentences, refineSubtitleLines } from './subtitle-refiner';
import { initializeTokenizer, TokenizerService } from '../tokenizers/tokenizer-service';
import { getDatabase } from '../db/database';
import { refreshCatalog } from '../db/lesson-catalog';
import { onLessonImported } from './blocker-snapshot-service';

const SUPPORTED_FORMATS: FileFormat[] = ['srt', 'ass', 'txt', 'epub'];
export const MAX_TITLE_LENGTH = 100;

export interface MaterialMetadata {
  source?: MaterialSource;
  level?: MaterialLevel;
  sourceUrl?: string;
  audioUrl?: string;
}

/**
 * Longest text kept in a single lesson.
 *
 * Deliberately below rewrite-service's own input cap (6000) so that any lesson
 * created here can be AI-simplified whole, without the rewrite silently
 * truncating it. A 12k-character subtitle file therefore becomes 3 lessons
 * rather than one lesson whose second half never gets rewritten.
 */
export const MAX_LESSON_CHARS = 5000;

/**
 * Split text into chunks of at most MAX_LESSON_CHARS, breaking on the most
 * natural boundary available: blank line, then line break, then sentence end.
 * Never splits mid-sentence unless a single sentence exceeds the limit.
 */
export function splitTextIntoChunks(text: string, maxChars = MAX_LESSON_CHARS): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (normalized.length <= maxChars) return [normalized];

  // Paragraph units first — they carry the author's own structure.
  const paragraphs = normalized.split(/\n{2,}/);
  const units: string[] = [];
  for (const para of paragraphs) {
    if (para.length <= maxChars) {
      units.push(para);
      continue;
    }
    // Too big: fall back to lines (subtitle files are one caption per line).
    for (const line of splitOversized(para, maxChars)) units.push(line);
  }

  // Greedily pack units into chunks.
  const chunks: string[] = [];
  let current = '';
  for (const unit of units) {
    const candidate = current ? `${current}\n\n${unit}` : unit;
    if (candidate.length > maxChars && current) {
      chunks.push(current);
      current = unit;
    } else {
      current = candidate;
    }
  }
  if (current.trim()) chunks.push(current);

  return chunks.filter((c) => c.trim().length > 0);
}

/** Break a single over-long block on lines, then on sentence endings. */
function splitOversized(block: string, maxChars: number): string[] {
  const out: string[] = [];
  let current = '';

  const pushCurrent = () => {
    if (current.trim()) out.push(current.trim());
    current = '';
  };

  for (const line of block.split('\n')) {
    if (line.length > maxChars) {
      pushCurrent();
      // Keep the terminator attached to its sentence.
      const sentences = line.split(/(?<=[。．.!?！？])/);
      let buf = '';
      for (const s of sentences) {
        if ((buf + s).length > maxChars && buf) {
          while (buf.length > maxChars) {
            out.push(buf.slice(0, maxChars));
            buf = buf.slice(maxChars);
          }
          if (buf.trim()) out.push(buf.trim());
          buf = s;
        } else {
          buf += s;
        }
      }
      // A single sentence longer than the cap: hard-split as a last resort.
      while (buf.length > maxChars) {
        out.push(buf.slice(0, maxChars));
        buf = buf.slice(maxChars);
      }
      if (buf.trim()) out.push(buf.trim());
      continue;
    }

    const candidate = current ? `${current}\n${line}` : line;
    if (candidate.length > maxChars) {
      pushCurrent();
      current = line;
    } else {
      current = candidate;
    }
  }
  pushCurrent();
  return out;
}

/**
 * Comprehensive punctuation regex for filtering.
 * Matches tokens that contain ONLY punctuation, whitespace, or digits (no letters).
 * Allows hyphens/underscores within compound words (e.g., "well-known", "E-Mail").
 */
const PUNCTUATION_ONLY_REGEX = /^[\s\p{P}\p{S}\d]+$/u;

/**
 * Check if a token is purely punctuation/symbols and should NOT be added to vocabulary.
 * Returns true for pure punctuation like "。", ",", "：", "...", etc.
 * Returns false for words (even if they contain hyphens/apostrophes mid-word).
 */
export function isPunctuationOnly(text: string): boolean {
  if (!text || text.trim().length === 0) return true;
  return PUNCTUATION_ONLY_REGEX.test(text);
}

const srtParser = new SrtParser();
const assParser = new AssParser();
const tokenizerService = new TokenizerService();

/**
 * Import a file buffer as a new lesson.
 * Orchestration flow:
 * 1. Validate file format
 * 2. Parse file content based on format
 * 3. Tokenize text
 * 4. Save lesson to DB
 * 5. Save tokens to lesson_tokens table
 * 6. Initialize word statuses (Level 1 for new words)
 * 7. Return the created Lesson
 */
export async function importFile(
  file: Buffer,
  format: FileFormat,
  language: TargetLanguage,
  title?: string,
  userId?: string
): Promise<Lesson> {
  return (await importFileParts(file, format, language, title, userId))[0];
}

/**
 * Import a file and return EVERY lesson created.
 * Long content becomes multiple parts titled "标题 (1/3)", "标题 (2/3)", …
 */
export async function importFileParts(
  file: Buffer,
  format: FileFormat,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  level?: MaterialLevel
): Promise<Lesson[]> {
  validateFormat(format);
  const text = await extractText(file, format, language);
  return saveMaterialText(text, language, title, userId, { source: 'file', level });
}

/** Parse a file buffer into plain text according to its format. */
async function extractText(file: Buffer, format: FileFormat, language: TargetLanguage): Promise<string> {
  let text: string;
  switch (format) {
    case 'srt': {
      const entries = srtParser.parse(file.toString('utf-8'));
      const cues = entries.map((e) => e.text).filter(Boolean);
      text = cues.length > 0 ? await refineSubtitleLines(cues, language) : '';
      break;
    }
    case 'ass': {
      const entries = assParser.parse(file.toString('utf-8'));
      const cues = entries.map((e) => e.text).filter(Boolean);
      text = cues.length > 0 ? await refineSubtitleLines(cues, language) : '';
      break;
    }
    case 'txt': {
      const raw = file.toString('utf-8');
      text = looksLikeSrt(raw) ? await refineSubtitleLines([raw], language) : raw;
      break;
    }
    case 'epub': {
      const { parseEpub } = await import('../parsers/epub-parser');
      text = await parseEpub(file);
      break;
    }
  }
  if (!text || text.trim().length === 0) {
    throw new Error('文件内容为空，无法创建课程');
  }
  return text;
}

/**
 * Import pasted text as a new lesson.
 */
export function importText(
  text: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  metadata: MaterialMetadata = { source: 'manual' }
): Lesson {
  return createLessons(text, language, title, userId, metadata)[0];
}

/** Import pasted text, returning every lesson created (split if long). */
export function importTextParts(
  text: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  level?: MaterialLevel
): Lesson[] {
  return createLessons(text, language, title, userId, { source: 'manual', level });
}

/** Entry point shared by the adapters after their input is converted to plain text. */
export interface ImportJob {
  text: string;
  language: TargetLanguage;
  title?: string;
  userId?: string;
  metadata: MaterialMetadata;
  dbPath: string;
  receipt?: ImportReceipt;
}

export type ImportReply = { lessons: Lesson[] } | { error: string };

// SQLite has one writer. Wait for the previous large import outside the HTTP event loop.
let lastImport: Promise<void> = Promise.resolve();
function runImportWorker(job: ImportJob): Promise<Lesson[]> {
  const result = lastImport.then(() => new Promise<Lesson[]>((resolve, reject) => {
    const extension = path.extname(__filename);
    const fromSource = extension === '.ts';
    const worker = new Worker(path.join(__dirname, 'import-worker' + extension), {
      workerData: job,
      execArgv: fromSource ? ['-r', require.resolve('ts-node/register/transpile-only')] : [],
      ...(fromSource ? { env: { ...process.env, TS_NODE_PROJECT: path.resolve(__dirname, '../../tsconfig.json') } } : {}),
    });
    worker.once('message', (reply: ImportReply) => {
      if ('error' in reply) reject(new Error(reply.error));
      else resolve(reply.lessons);
    });
    worker.once('error', reject);
    worker.once('exit', code => reject(new Error(`导入线程提前退出 (${code})`)));
  }));
  lastImport = result.then(() => {}, () => {});
  return result;
}

export async function saveMaterialText(
  text: string,
  language: TargetLanguage,
  title: string | undefined,
  userId: string | undefined,
  metadata: MaterialMetadata
): Promise<Lesson[]> {
  if (!text.trim()) throw new Error('文件内容为空，无法创建课程');
  const db = getDatabase();
  const receipt = importRequest.getStore();
  if (text.length > MAX_LESSON_CHARS && !db.memory) {
    return runImportWorker({ text, language, title, userId, metadata, dbPath: db.name, receipt });
  }
  await initializeTokenizer(language);
  return createLessons(text, language, title, userId, metadata, db, receipt);
}


/**
 * Create one lesson per chunk of the text.
 *
 * A single lesson is created when the text fits, so short imports keep their
 * exact title and nothing changes for them. Longer text is split and each part
 * is suffixed "(i/n)" — this keeps every lesson under the rewrite input cap, so
 * 认知极简 can process any of them completely.
 */
export function createLessons(
  text: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  metadata: MaterialMetadata = {},
  db: Database.Database = getDatabase(),
  receipt?: ImportReceipt
): Lesson[] {
  if (!text?.trim()) throw new Error('文件内容为空，无法创建课程');
  const cleanedText = looksLikeSrt(text) ? mergeSubtitleSentences([text], language) : text;
  const chunks = splitTextIntoChunks(cleanedText);
  const baseTitle = title?.trim() || text.trim().slice(0, 20);
  if (chunks.length > 1) {
    log.debug('OPERATION_TRACE', { operation: 'lesson-import', reason: 'split', count: chunks.length });
  }
  const save = (chunk: string, index: number) => {
    const suffix = chunks.length > 1 ? ` (${index + 1}/${chunks.length})` : '';
    const partTitle = baseTitle.slice(0, MAX_TITLE_LENGTH - suffix.length) + suffix;
    return createLesson(chunk, language, partTitle, userId, metadata.sourceUrl, metadata.audioUrl, metadata, db);
  };
  return saveWithReceipt(db, receipt, () => chunks.map(save));
}

/**
 * Validates that the given format is supported.
 * Throws an error with a list of valid formats if unsupported.
 */
function validateFormat(format: string): asserts format is FileFormat {
  if (!SUPPORTED_FORMATS.includes(format as FileFormat)) {
    throw new Error(
      `不支持的文件格式。支持的格式：${SUPPORTED_FORMATS.join(', ')}`
    );
  }
}

/**
 * Creates a lesson from text content: tokenizes, saves to DB, initializes words.
 */
export function createLesson(
  text: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  sourceUrl?: string,
  audioUrl?: string,
  metadata: MaterialMetadata = {},
  db: Database.Database = getDatabase()
): Lesson {
  const id = randomUUID();
  const lessonTitle = title || text.slice(0, 20);
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);
  const source = metadata.source ?? (sourceUrl ? 'web' : 'unknown');
  const level = metadata.level ?? 'unknown';
  const tokens: Token[] = tokenizerService.tokenize(text, language);
  const uniqueWords = new Set(tokens.map(token => token.text).filter(word => !isPunctuationOnly(word)));

  db.transaction(() => {
    db.prepare(`
      INSERT INTO lessons (id, user_id, title, language, content, imported_at, source_url, audio_url, source_kind, cefr_level)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(id, userId || null, lessonTitle, language, text, now, sourceUrl || null, audioUrl || null, source, level);

    // 64 rows use 448 bindings, below SQLite's historical 999-variable limit.
    // Keep one full-size statement per lesson and one smaller tail statement.
    const batchSize = 64;
    const prepareTokens = (count: number) => db.prepare(`INSERT INTO lesson_tokens
      (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form)
      VALUES ${Array(count).fill('(?,?,?,?,?,?,?)').join(',')}`);
    const full = tokens.length >= batchSize ? prepareTokens(batchSize) : undefined;
    for (let offset = 0; offset < tokens.length; offset += batchSize) {
      const batch = tokens.slice(offset, offset + batchSize);
      const insert = batch.length === batchSize ? full! : prepareTokens(batch.length);
      insert.run(batch.flatMap(token => [id, token.text, token.position, token.sentenceIndex,
        token.reading || null, token.partOfSpeech || null, token.baseForm || null]));
    }

    const insertWord = db.prepare(`
      INSERT INTO words (user_id, text, language, level, created_at, updated_at)
      VALUES (?, ?, ?, 1, ?, ?) ON CONFLICT DO NOTHING
    `);
    for (const word of uniqueWords) {
      insertWord.run(userId || null, word, language, now, now);
    }
    refreshCatalog(db, userId, id);
    try {
      onLessonImported(db, { userId, language, lessonId: id });
    } catch {
      // Non-blocking background backfill enqueue
    }
  })();

  return { id, title: lessonTitle, language, content: text, importedAt: now, sourceUrl, audioUrl, source, level };
}

