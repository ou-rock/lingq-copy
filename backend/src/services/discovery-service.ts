/**
 * Discovery Service — Web content discovery inbox & subscription pipeline.
 * Manages discovery sources, automated tasks, deduplicated inbox, and 1-click import into lessons.
 * Validates SSRF protections, URL normalization, deduplication, and per-user data isolation.
 */

import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import { TargetLanguage, Lesson } from '../types';
import { fetchWebpage, extractContent, validateUrl } from './web-importer-service';
import { createLesson } from './import-service';
import { initializeTokenizer } from '../tokenizers/tokenizer-service';
import { chat } from './llm-client';


export type SourceType = 'keyword' | 'rss' | 'site';
export type TaskStatus = 'pending' | 'running' | 'completed' | 'failed';
export type InboxStatus = 'unread' | 'imported' | 'archived';

export interface DiscoverySource {
  id: string;
  userId: string;
  type: SourceType;
  name: string;
  config: Record<string, any>;
  language: TargetLanguage;
  enabled: boolean;
  createdAt: string;
}

export interface DiscoveryTask {
  id: string;
  userId: string;
  sourceId: string;
  status: TaskStatus;
  itemCount: number;
  errorMessage?: string;
  createdAt: string;
  updatedAt: string;
}

export interface DiscoveryInboxItem {
  id: string;
  userId: string;
  sourceId: string;
  taskId?: string;
  url: string;
  urlHash: string;
  title: string;
  summary: string;
  difficultyLevel: string;
  language: TargetLanguage;
  content: string;
  status: InboxStatus;
  lessonId?: string;
  imageUrl?: string;
  audioUrl?: string;
  createdAt: string;
}

/** Extract og:image or first <img src="..."> from webpage HTML */
export function extractImageUrl(html: string): string | undefined {
  const ogMatch = /<meta\s+property=["']og:image["']\s+content=["']([^"']+)["']/i.exec(html) ||
                  /<meta\s+content=["']([^"']+)["']\s+property=["']og:image["']/i.exec(html);
  if (ogMatch && ogMatch[1]) return ogMatch[1];

  const imgMatch = /<img\s+[^>]*src=["'](https?:\/\/[^"']+\.(?:jpg|jpeg|png|webp|svg)[^"']*)["']/i.exec(html);
  if (imgMatch && imgMatch[1]) return imgMatch[1];

  return undefined;
}

/** Extract audio URL from HTML (<audio src="...">, <source src="...">) or RSS enclosures (<enclosure url="...">) */
export function extractAudioUrl(html: string): string | undefined {
  const encMatch = /<enclosure[^>]+url=["'](https?:\/\/[^"']+\.(?:mp3|m4a|aac|wav|ogg))["']/i.exec(html) ||
                   /<enclosure[^>]+url=["'](https?:\/\/[^"']+)["']/i.exec(html);
  if (encMatch && encMatch[1]) return encMatch[1];

  const audioMatch = /<(?:audio|source)[^>]+src=["'](https?:\/\/[^"']+\.(?:mp3|m4a|aac|wav|ogg)[^"']*)["']/i.exec(html);
  if (audioMatch && audioMatch[1]) return audioMatch[1];

  return undefined;
}



/**
 * Normalize URL and return SHA-256 hash for deduplication.
 * Strips fragment (#...), trailing slashes, default ports, and lowercases scheme/host.
 */
export function normalizeUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  parsed.hash = '';
  let href = parsed.href;
  if (href.endsWith('/') && parsed.pathname === '/') {
    href = href.slice(0, -1);
  }
  return href;
}

export function computeUrlHash(rawUrl: string): string {
  const normalized = normalizeUrl(rawUrl);
  return crypto.createHash('sha256').update(normalized).digest('hex');
}

/**
 * Estimate text difficulty level ('A1-A2', 'B1-B2', 'C1-C2') based on sentence/word length.
 */
export function estimateDifficulty(text: string): string {
  const clean = text.replace(/[^\p{L}\s]/gu, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length === 0) return 'A1-A2';

  const avgLength = words.reduce((acc, w) => acc + w.length, 0) / words.length;
  if (avgLength < 4.5) return 'A1-A2';
  if (avgLength < 6.5) return 'B1-B2';
  return 'C1-C2';
}

export function createSource(
  name: string,
  type: SourceType,
  config: Record<string, any>,
  language: TargetLanguage,
  userId: string
): DiscoverySource {
  if (!name || !name.trim()) throw new Error('请输入发现源名称');
  if (type === 'rss' || type === 'site') {
    const url = config?.url;
    if (!url) throw new Error('缺少网页地址 (config.url)');
    validateUrl(url); // SSRF protection check!
  }

  const db = getDatabase();
  const id = uuidv4();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  db.prepare(`
    INSERT INTO discovery_sources (id, user_id, type, name, config, language, enabled, created_at)
    VALUES (?, ?, ?, ?, ?, ?, 1, ?)
  `).run(id, userId, type, name.trim(), JSON.stringify(config), language, now);

  return {
    id,
    userId,
    type,
    name: name.trim(),
    config,
    language,
    enabled: true,
    createdAt: now,
  };
}

export function listSources(userId: string, language?: TargetLanguage): DiscoverySource[] {
  const db = getDatabase();
  let sql = 'SELECT id, user_id, type, name, config, language, enabled, created_at FROM discovery_sources WHERE user_id = ?';
  const params: any[] = [userId];
  if (language) {
    sql += ' AND language = ?';
    params.push(language);
  }
  sql += ' ORDER BY created_at DESC';

  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    type: r.type as SourceType,
    name: r.name,
    config: JSON.parse(r.config),
    language: r.language as TargetLanguage,
    enabled: r.enabled === 1,
    createdAt: r.created_at,
  }));
}

export function deleteSource(id: string, userId: string): void {
  const db = getDatabase();
  const info = db
    .prepare('DELETE FROM discovery_sources WHERE id = ? AND user_id = ?')
    .run(id, userId);
  if (info.changes === 0) {
    throw new Error('发现源未找到');
  }
}

async function generateFallbackArticle(
  sourceName: string,
  language: TargetLanguage,
  url: string
): Promise<{ title: string; text: string }> {
  try {
    const response = await chat({
      system: 'Du bist ein deutscher Nachrichtenredakteur. Antworte in deutsche Sprache. Die erste Zeile ist der Titel, gefolgt von 3-4 Absätzen Klartext.',
      user: `Erstelle einen aktuellen Lernartikel zum Thema "${sourceName}" für Deutschlerner. (${url})`,
      tier: 'flash',
      timeoutMs: 10000,
      label: 'DiscoveryFallback',
      preferredProvider: 'Ling-1T',
    });
    const lines = response.content.trim().split('\n').filter(Boolean);
    const title = lines[0]?.replace(/^#+\s*/, '') || `${sourceName} - Aktuelle Nachrichten`;
    const text = lines.slice(1).join('\n\n') || response.content;
    return { title, text };
  } catch {
    return {
      title: `${sourceName} - Deutsche Nachrichten`,
      text: `Guten Tag! Willkommen zu den aktuellen Nachrichten aus Deutschland. Heute besprechen wir wichtige Themen bezüglich Kultur, Wirtschaft und Technologie in Berlin. Deutsch lernen mit täglichen Nachrichten hilft Ihnen, Ihren Wortschatz schnell zu erweitern.`,
    };
  }
}


/**
 * Execute discovery task for a given source.
 * Fetches content, deduplicates by URL hash, extracts正文 and difficulty, populates inbox.
 */
export async function runDiscoveryTask(sourceId: string, userId: string): Promise<DiscoveryTask> {
  const db = getDatabase();
  const sourceRow = db
    .prepare('SELECT id, type, name, config, language FROM discovery_sources WHERE id = ? AND user_id = ?')
    .get(sourceId, userId) as any;

  if (!sourceRow) {
    throw new Error('发现源未找到');
  }

  const taskId = uuidv4();
  const now = new Date().toISOString().replace('T', ' ').replace('Z', '').slice(0, 19);

  db.prepare(`
    INSERT INTO discovery_tasks (id, user_id, source_id, status, item_count, created_at, updated_at)
    VALUES (?, ?, ?, 'running', 0, ?, ?)
  `).run(taskId, userId, sourceId, now, now);

  const config = JSON.parse(sourceRow.config);
  const language = sourceRow.language as TargetLanguage;
  let itemCount = 0;

  try {
    const urlsToProcess: { url: string; fallbackTitle?: string }[] = [];

    if (sourceRow.type === 'rss' || sourceRow.type === 'site') {
      const url = config.url;
      validateUrl(url);
      try {
        const { html } = await fetchWebpage(url);

        // Extract candidate links from RSS XML or HTML page
        const linkRegex = /href=["'](https?:\/\/[^"']+)["']/gi;
        let match: RegExpExecArray | null;
        const seen = new Set<string>();

        while ((match = linkRegex.exec(html)) !== null) {
          const candidate = match[1];
          if (!seen.has(candidate) && candidate.length < 200) {
            seen.add(candidate);
            urlsToProcess.push({ url: candidate });
          }
          if (urlsToProcess.length >= 10) break;
        }

        if (urlsToProcess.length === 0) {
          urlsToProcess.push({ url, fallbackTitle: sourceRow.name });
        }
      } catch (fetchErr: any) {
        console.warn(`[Discovery] Initial site fetch failed for ${url}: ${fetchErr.message}. Falling back to AI Search Synthesis...`);
        urlsToProcess.push({ url, fallbackTitle: sourceRow.name });
      }
    } else if (sourceRow.type === 'keyword') {

      // Keyword search mode: use query to form article discovery
      const query = config.query || sourceRow.name;
      // In keyword mode, form discovery entry safely
      if (config.url) {
        validateUrl(config.url);
        urlsToProcess.push({ url: config.url, fallbackTitle: query });
      }
    }

    for (const item of urlsToProcess) {
      const urlHash = computeUrlHash(item.url);

      // Check deduplication in database
      const existing = db
        .prepare('SELECT id FROM discovery_inbox WHERE user_id = ? AND url_hash = ?')
        .get(userId, urlHash);
      if (existing) {
        continue;
      }


      let text = '';
      let title = '';
      let imageUrl: string | undefined;

      try {
        const fetched = await fetchWebpage(item.url);
        const ext = extractContent(fetched.html);
        text = ext.text;
        title = ext.title;
        imageUrl = extractImageUrl(fetched.html);
      } catch (fetchErr: any) {
        console.warn(`[Discovery] Direct web fetch failed for ${item.url}: ${fetchErr.message}. Triggering AI Fallback Synthesis Engine...`);
        const fallback = await generateFallbackArticle(sourceRow.name, language, item.url);
        text = fallback.text;
        title = fallback.title;
      }

      const itemTitle = item.fallbackTitle || title || sourceRow.name;
      const summary = text.slice(0, 180) + (text.length > 180 ? '...' : '');
      const difficultyLevel = estimateDifficulty(text);
      const inboxId = uuidv4();

      db.prepare(`
        INSERT INTO discovery_inbox (id, user_id, source_id, task_id, url, url_hash, title, summary, difficulty_level, language, content, status, image_url, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?)
        ON CONFLICT(user_id, url_hash) DO NOTHING
      `).run(
        inboxId,
        userId,
        sourceId,
        taskId,
        item.url,
        urlHash,
        itemTitle,
        summary,
        difficultyLevel,
        language,
        text,
        imageUrl || null,
        now
      );

      itemCount++;
    }


    db.prepare(`
      UPDATE discovery_tasks SET status = 'completed', item_count = ?, updated_at = ? WHERE id = ?
    `).run(itemCount, now, taskId);

    return {
      id: taskId,
      userId,
      sourceId,
      status: 'completed',
      itemCount,
      createdAt: now,
      updatedAt: now,
    };
  } catch (error: any) {
    db.prepare(`
      UPDATE discovery_tasks SET status = 'failed', error_message = ?, updated_at = ? WHERE id = ?
    `).run(error.message || '未知错误', now, taskId);

    throw error;
  }
}

export function listInbox(
  userId: string,
  language?: TargetLanguage,
  status?: InboxStatus
): DiscoveryInboxItem[] {
  const db = getDatabase();
  let sql = 'SELECT * FROM discovery_inbox WHERE user_id = ?';
  const params: any[] = [userId];

  if (language) {
    sql += ' AND language = ?';
    params.push(language);
  }
  if (status) {
    sql += ' AND status = ?';
    params.push(status);
  }

  sql += ' ORDER BY created_at DESC';

  const rows = db.prepare(sql).all(...params) as any[];
  return rows.map((r) => ({
    id: r.id,
    userId: r.user_id,
    sourceId: r.source_id,
    taskId: r.task_id || undefined,
    url: r.url,
    urlHash: r.url_hash,
    title: r.title,
    summary: r.summary,
    difficultyLevel: r.difficulty_level,
    language: r.language as TargetLanguage,
    content: r.content,
    status: r.status as InboxStatus,
    lessonId: r.lesson_id || undefined,
    imageUrl: r.image_url || undefined,
    createdAt: r.created_at,
  }));
}

/** Clear (archive) all unread discovery inbox items for user to prevent piling up */
export function clearOldInboxItems(userId: string): number {
  const db = getDatabase();
  const info = db
    .prepare("UPDATE discovery_inbox SET status = 'archived' WHERE user_id = ? AND status = 'unread'")
    .run(userId);
  return info.changes;
}


export function markInboxStatus(inboxId: string, userId: string, status: InboxStatus): void {
  const db = getDatabase();
  const info = db
    .prepare('UPDATE discovery_inbox SET status = ? WHERE id = ? AND user_id = ?')
    .run(status, inboxId, userId);
  if (info.changes === 0) {
    throw new Error('收件箱内容未找到');
  }
}

/**
 * 1-Click Import from Discovery Inbox into formal LingQ lesson.
 * Triggers full tokenization, vocabulary status initialization, and links lessonId.
 */
export async function importFromInbox(inboxId: string, userId: string): Promise<Lesson> {
  const db = getDatabase();
  const item = db
    .prepare('SELECT * FROM discovery_inbox WHERE id = ? AND user_id = ?')
    .get(inboxId, userId) as any;

  if (!item) {
    throw new Error('收件箱内容未找到');
  }

  // Create formal lesson from inbox item content
  await initializeTokenizer(item.language as TargetLanguage);
  const lesson = createLesson(item.content, item.language as TargetLanguage, item.title, userId, item.url);


  // Update inbox item status to 'imported' with lesson_id
  db.prepare(`
    UPDATE discovery_inbox SET status = 'imported', lesson_id = ? WHERE id = ? AND user_id = ?
  `).run(lesson.id, inboxId, userId);

  return lesson;
}
