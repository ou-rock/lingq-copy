/**
 * Discovery Service — Web content discovery inbox & subscription pipeline.
 * Manages discovery sources, automated tasks, deduplicated inbox, and 1-click import into lessons.
 * Validates SSRF protections, URL normalization, deduplication, and per-user data isolation.
 */

import { log } from '../logging';
import crypto from 'crypto';
import { v4 as uuidv4 } from 'uuid';
import { getDatabase } from '../db/database';
import { TargetLanguage, Lesson } from '../types';
import { fetchWebpage, extractContent, validateUrl } from './web-importer-service';
import { createLesson } from './import-service';
import { initializeTokenizer } from '../tokenizers/tokenizer-service';
import { JSDOM } from 'jsdom';
import { DiscoveryArticle, parseDiscoveryFeed } from './discovery-feed';

const MAX_ARTICLES_PER_RUN = 10;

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

function validatedSourceUrl(value: unknown): string {
  if (typeof value !== 'string' || !value.trim()) throw new Error('请输入文章、网站或订阅源的公开网址');
  const url = value.trim();
  validateUrl(url);
  return url;
}

export function createSource(
  name: string,
  type: SourceType,
  config: Record<string, any>,
  language: TargetLanguage,
  userId: string
): DiscoverySource {
  if (!name || !name.trim()) throw new Error('请输入发现源名称');
  config = { ...config, url: validatedSourceUrl(config?.url) };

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

export function updateSourceUrl(id: string, userId: string, value: unknown): boolean {
  const url = validatedSourceUrl(value);
  const result = getDatabase().prepare(
    "UPDATE discovery_sources SET config = json_set(config, '$.url', ?) WHERE id = ? AND user_id = ?"
  ).run(url, id, userId);
  return result.changes > 0;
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

async function discoverArticles(type: SourceType, config: DiscoverySource['config']) {
  const url = config.url;
  if (!url) throw new Error('此发现源缺少可抓取的网址');
  validateUrl(url);
  if (type === 'rss') {
    const feed = await fetchWebpage(url, 'feed');
    return parseDiscoveryFeed(feed.html, feed.finalUrl || url);
  }
  const page = await fetchWebpage(url);
  const base = page.finalUrl || url;
  const fragment = JSDOM.fragment(page.html);
  const articles: DiscoveryArticle[] = [];
  if (type === 'site' && !fragment.querySelector('article')) {
    const seen = new Set<string>();
    for (const anchor of Array.from(fragment.querySelectorAll('a[href]'))) {
      const href = anchor.getAttribute('href')?.trim();
      if (!href || href.startsWith('#')) continue;
      try {
        const candidate = new URL(href, base);
        if (!['http:', 'https:'].includes(candidate.protocol) || seen.has(candidate.href)) continue;
        seen.add(candidate.href);
        articles.push({ url: candidate.href });
      } catch { /* Ignore malformed navigation links. */ }
    }
  }
  if (articles.length === 0) articles.push({ url: base, html: page.html });
  return { articles, skipped: 0 };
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
    const { articles, skipped } = await discoverArticles(sourceRow.type, config);
    let failures = skipped;
    let firstError = skipped ? '条目缺少有效链接' : '';
    let duplicates = 0;
    let articleRequests = 0;
    const embedded = articles.filter(article => article.content || article.html);
    const linked = articles.filter(article => !article.content && !article.html);
    let offset = 0;
    if (linked.length > MAX_ARTICLES_PER_RUN) {
      // Rotate the starting batch so permanently unavailable links cannot starve later articles.
      const { runs } = db.prepare('SELECT COUNT(*) AS runs FROM discovery_tasks WHERE source_id = ? AND user_id = ? AND id <> ?')
        .get(sourceId, userId, taskId) as { runs: number };
      offset = (runs % Math.ceil(linked.length / MAX_ARTICLES_PER_RUN)) * MAX_ARTICLES_PER_RUN;
    }
    const ordered = [...embedded, ...linked.slice(offset), ...linked.slice(0, offset)];
    const findExisting = db.prepare('SELECT id FROM discovery_inbox WHERE user_id = ? AND url_hash = ?');
    const insert = db.prepare(`
      INSERT INTO discovery_inbox (id, user_id, source_id, task_id, url, url_hash, title, summary, difficulty_level, language, content, status, image_url, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'unread', ?, ?)
      ON CONFLICT(user_id, url_hash) DO NOTHING
    `);
    for (const article of ordered) {
      if (itemCount >= MAX_ARTICLES_PER_RUN) break;
      const urlHash = computeUrlHash(article.url);
      if (findExisting.get(userId, urlHash)) { duplicates++; continue; }
      let text = article.content || '';
      let title = article.title || '';
      let imageUrl: string | undefined;
      try {
        validateUrl(article.url);
        if (!text) {
          let html = article.html;
          if (html === undefined) {
            if (articleRequests >= MAX_ARTICLES_PER_RUN) break;
            articleRequests++;
            html = (await fetchWebpage(article.url)).html;
          }
          const extracted = extractContent(html);
          text = extracted.text;
          title ||= extracted.title;
          imageUrl = extractImageUrl(html);
        }
      } catch (error) {
        failures++;
        firstError ||= error instanceof Error ? error.message : '无法读取文章';
        continue;
      }
      const summary = article.summary || text;
      const result = insert.run(
        uuidv4(), userId, sourceId, taskId, article.url, urlHash, title || text.slice(0, 80),
        summary.length > 180 ? summary.slice(0, 180) + '...' : summary,
        estimateDifficulty(text), language, text, imageUrl || null, now
      );
      itemCount += result.changes;
    }
    if (failures) log.warn('OPERATION_DEGRADED', { operation: 'discovery-fetch', reason: 'articles-unavailable', count: failures });
    const errorMessage = failures ? `${failures} 条内容未能读取：${firstError}` : undefined;
    if (errorMessage && itemCount === 0 && duplicates === 0) throw new Error(errorMessage);
    const updatedAt = new Date().toISOString();
    db.prepare(`
      UPDATE discovery_tasks SET status = 'completed', item_count = ?, error_message = ?, updated_at = ? WHERE id = ?
    `).run(itemCount, errorMessage || null, updatedAt, taskId);
    return { id: taskId, userId, sourceId, status: 'completed', itemCount, errorMessage, createdAt: now, updatedAt };
  } catch (error) {
    log.fail('OPERATION_FAILED', { operation: 'discovery-fetch', reason: 'source-unavailable' });
    const message = error instanceof Error ? error.message : '未知错误';
    db.prepare(`
      UPDATE discovery_tasks SET status = 'failed', item_count = ?, error_message = ?, updated_at = ? WHERE id = ?
    `).run(itemCount, message, new Date().toISOString(), taskId);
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
export function clearOldInboxItems(userId: string, language: TargetLanguage): number {
  const db = getDatabase();
  const info = db
    .prepare("UPDATE discovery_inbox SET status = 'archived' WHERE user_id = ? AND language = ? AND status = 'unread'")
    .run(userId, language);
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
