/**
 * Import Service - Orchestrates file/text import into lessons.
 * Handles parsing, tokenization, database storage, and word status initialization.
 * Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7
 */

import { v4 as uuidv4 } from 'uuid';
import { FileFormat, Lesson, TargetLanguage, Token } from '../types';
import { SrtParser } from '../parsers/srt-parser';
import { AssParser } from '../parsers/ass-parser';
import { parseEpub } from '../parsers/epub-parser';
import { initializeTokenizer, TokenizerService } from '../tokenizers/tokenizer-service';
import { getDatabase } from '../db/database';

const SUPPORTED_FORMATS: FileFormat[] = ['srt', 'ass', 'txt', 'epub'];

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
          out.push(buf.trim());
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
  // Step 1: Validate format
  validateFormat(format);

  let text: string = await extractText(file, format);

  // Validate that content is not empty after parsing
  if (!text || text.trim().length === 0) {
    throw new Error('文件内容为空，无法创建课程');
  }

  await initializeTokenizer(language);
  const lessons = createLessons(text, language, title, userId);
  return lessons[0];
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
  userId?: string
): Promise<Lesson[]> {
  validateFormat(format);
  const text = await extractText(file, format);
  await initializeTokenizer(language);
  return createLessons(text, language, title, userId);
}

/** Parse a file buffer into plain text according to its format. */
async function extractText(file: Buffer, format: FileFormat): Promise<string> {
  let text: string;
  switch (format) {
    case 'srt': {
      const entries = srtParser.parse(file.toString('utf-8'));
      text = entries.map((e) => e.text).join('\n');
      break;
    }
    case 'ass': {
      const entries = assParser.parse(file.toString('utf-8'));
      text = entries.map((e) => e.text).join('\n');
      break;
    }
    case 'txt': {
      text = file.toString('utf-8');
      break;
    }
    case 'epub': {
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
  userId?: string
): Lesson {
  if (!text || text.trim().length === 0) {
    throw new Error('文件内容为空，无法创建课程');
  }

  return createLessons(text, language, title, userId)[0];
}

/** Import pasted text, returning every lesson created (split if long). */
export function importTextParts(
  text: string,
  language: TargetLanguage,
  title?: string,
  userId?: string
): Lesson[] {
  if (!text || text.trim().length === 0) {
    throw new Error('文件内容为空，无法创建课程');
  }
  return createLessons(text, language, title, userId);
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
  userId?: string
): Lesson[] {
  const chunks = splitTextIntoChunks(text);

  if (chunks.length <= 1) {
    return [createLesson(chunks[0] ?? text, language, title, userId)];
  }

  const baseTitle = title || text.trim().slice(0, 20);
  console.log(
    `[Import] 文本 ${text.length} 字符 超过单篇上限 ${MAX_LESSON_CHARS}，拆分为 ${chunks.length} 篇：「${baseTitle}」`
  );

  return chunks.map((chunk, i) => {
    const partTitle = `${baseTitle} (${i + 1}/${chunks.length})`;
    const lesson = createLesson(chunk, language, partTitle, userId);
    console.log(`[Import]   第 ${i + 1}/${chunks.length} 篇 ${chunk.length} 字符 → ${lesson.id}`);
    return lesson;
  });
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
 * Optional video metadata for lessons that come from a YouTube video.
 * When set, INSERT writes video_id / source_channel_id / caption_track_languages
 * so the reader can render the embedded iframe and surface the language tracks.
 */
export interface VideoMeta {
  videoId: string;
  sourceChannelId?: string;
  /** JSON string: { source: string; target?: string } — captured at import time. */
  captionTrackLanguages: string;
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
  translationPairs?: string,
  videoMeta?: VideoMeta
): Lesson {
  const db = getDatabase();
  const id = uuidv4();
  const lessonTitle = title || text.slice(0, 20);
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  // Step 3: Tokenize the text
  const tokens: Token[] = tokenizerService.tokenize(text, language);

  // Step 4: Save lesson to DB
  db.prepare(
    'INSERT INTO lessons (id, user_id, title, language, content, imported_at, source_url, audio_url, translation_pairs, video_id, source_channel_id, caption_track_languages) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)'
  ).run(
    id,
    userId || null,
    lessonTitle,
    language,
    text,
    now,
    sourceUrl || null,
    audioUrl || null,
    translationPairs || null,
    videoMeta?.videoId || null,
    videoMeta?.sourceChannelId || null,
    videoMeta?.captionTrackLanguages || null
  );



  // Step 5: Save tokens to lesson_tokens table
  const insertToken = db.prepare(
    'INSERT INTO lesson_tokens (lesson_id, text, position, sentence_index, reading, part_of_speech, base_form) VALUES (?, ?, ?, ?, ?, ?, ?)'
  );

  const insertManyTokens = db.transaction((tokens: Token[]) => {
    for (const token of tokens) {
      insertToken.run(
        id,
        token.text,
        token.position,
        token.sentenceIndex,
        token.reading || null,
        token.partOfSpeech || null,
        token.baseForm || null
      );
    }
  });

  insertManyTokens(tokens);

  // Step 6: Initialize word statuses (ensure each unique word exists in words table at Level 1)
  // Filter out pure punctuation tokens — only real words should be tracked in vocabulary
  const uniqueWords = new Set(
    tokens
      .map((t) => t.text)
      .filter((w) => !isPunctuationOnly(w))
  );

  const u = userId || null;
  const checkWord = db.prepare('SELECT id FROM words WHERE text = ? AND language = ? AND COALESCE(user_id, \'\') = COALESCE(?, \'\')');
  const insertWord = db.prepare(`
    INSERT INTO words (user_id, text, language, level, created_at, updated_at)
    VALUES (?, ?, ?, 1, ?, ?)
  `);

  const insertManyWords = db.transaction((words: string[]) => {
    for (const word of words) {
      if (!checkWord.get(word, language, u)) {
        insertWord.run(u, word, language, now, now);
      }
    }
  });


  insertManyWords([...uniqueWords]);

  return {
    id,
    title: lessonTitle,
    language,
    content: text,
    importedAt: now,
    translationPairs: translationPairs || undefined,
    videoId: videoMeta?.videoId,
    sourceChannelId: videoMeta?.sourceChannelId,
    captionTrackLanguages: videoMeta?.captionTrackLanguages,
  };

}

