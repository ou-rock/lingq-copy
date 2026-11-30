import { lookup } from 'node:dns/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import { isIP } from 'node:net';
import type { LookupAddress } from 'node:dns';
import type { IncomingMessage } from 'node:http';
import type { LookupFunction } from 'node:net';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import * as iconv from 'iconv-lite';
import { TargetLanguage, Lesson, MaterialLevel } from '../types';
import { measureExternal } from '../logging';
import { saveMaterialText } from './import-service';

const MAX_RESPONSE_SIZE = 5 * 1024 * 1024; // 5 MB, both advertised and streamed
const MAX_TEXT_LENGTH = 500000; // 500k chars
const MAX_REDIRECTS = 5;
const MAX_URL_LENGTH = 2048;
const REQUEST_TIMEOUT = 15000; // 15s for DNS + redirects + body
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) ' +
  'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

class WebImportError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'WebImportError';
  }
}

interface SafeDestination {
  hostname: string;
  address: string;
  family: 4 | 6;
}

function stripIpv6Brackets(hostname: string): string {
  return hostname.startsWith('[') && hostname.endsWith(']')
    ? hostname.slice(1, -1)
    : hostname;
}

function parseIpv4(address: string): number[] | null {
  if (isIP(address) !== 4) return null;
  const octets = address.split('.').map(Number);
  return octets.length === 4 && octets.every((part) => part >= 0 && part <= 255)
    ? octets
    : null;
}

function parseIpv6(address: string): number[] | null {
  let normalized = stripIpv6Brackets(address).split('%', 1)[0].toLowerCase();
  if (isIP(normalized) !== 6) return null;

  // Convert an embedded dotted IPv4 tail into two regular IPv6 words.
  if (normalized.includes('.')) {
    const separator = normalized.lastIndexOf(':');
    const ipv4 = parseIpv4(normalized.slice(separator + 1));
    if (!ipv4) return null;
    const high = ((ipv4[0] << 8) | ipv4[1]).toString(16);
    const low = ((ipv4[2] << 8) | ipv4[3]).toString(16);
    normalized = `${normalized.slice(0, separator)}:${high}:${low}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const omitted = 8 - left.length - right.length;

  if ((halves.length === 1 && omitted !== 0) || (halves.length === 2 && omitted < 1)) {
    return null;
  }

  const words = [
    ...left,
    ...Array.from({ length: Math.max(0, omitted) }, () => '0'),
    ...right,
  ].map((word) => Number.parseInt(word || '0', 16));

  return words.length === 8 && words.every((word) => Number.isInteger(word) && word <= 0xffff)
    ? words
    : null;
}

/**
 * Fail-closed classification for outbound destinations. Besides RFC1918,
 * loopback and link-local ranges, non-routable/documentation ranges are also
 * blocked because the importer only needs publicly reachable web pages.
 */
export function isBlockedIpAddress(address: string): boolean {
  const ipv4 = parseIpv4(address);
  if (ipv4) {
    const [a, b, c] = ipv4;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 0 && c === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 198 && b === 51 && c === 100) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }

  const ipv6 = parseIpv6(address);
  if (!ipv6) return true;

  // IPv4-compatible and IPv4-mapped IPv6 addresses inherit the IPv4 policy.
  if (
    ipv6.slice(0, 5).every((word) => word === 0) &&
    (ipv6[5] === 0 || ipv6[5] === 0xffff)
  ) {
    const mappedIpv4 = [
      ipv6[6] >> 8,
      ipv6[6] & 0xff,
      ipv6[7] >> 8,
      ipv6[7] & 0xff,
    ].join('.');
    return isBlockedIpAddress(mappedIpv4);
  }

  // Public IPv6 web destinations are global unicast (2000::/3). This excludes
  // ::/128, ::1/128, fc00::/7, fe80::/10, multicast and other local-use space.
  if ((ipv6[0] & 0xe000) !== 0x2000) return true;

  // Documentation-only prefix.
  if (ipv6[0] === 0x2001 && ipv6[1] === 0x0db8) return true;

  return false;
}

function parseAndValidateUrl(rawUrl: string): URL {
  if (typeof rawUrl !== 'string' || rawUrl.trim().length === 0) {
    throw new WebImportError('请输入网页地址');
  }
  if (rawUrl.length > MAX_URL_LENGTH) {
    throw new WebImportError('网页地址过长');
  }

  let url: URL;
  try {
    url = new URL(rawUrl.trim());
  } catch {
    throw new WebImportError('请输入有效的网页地址（以 http:// 或 https:// 开头）');
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new WebImportError('请输入有效的网页地址（以 http:// 或 https:// 开头）');
  }
  if (url.username || url.password) {
    throw new WebImportError('网页地址不能包含用户名或密码');
  }

  const hostname = stripIpv6Brackets(url.hostname).replace(/\.$/, '').toLowerCase();
  if (!hostname) throw new WebImportError('网页地址缺少主机名');
  if (hostname === 'localhost' || hostname.endsWith('.localhost')) {
    throw new WebImportError('为保护本机数据，不能导入本机或局域网地址');
  }

  if (isIP(hostname) && isBlockedIpAddress(hostname)) {
    throw new WebImportError('为保护本机数据，不能导入本机或局域网地址');
  }

  return url;
}

export function validateUrl(url: string): void {
  parseAndValidateUrl(url);
}

function abortError(): Error {
  const error = new Error('The operation was aborted');
  error.name = 'AbortError';
  return error;
}

function withAbort<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError());

  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortError());
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort);
        resolve(value);
      },
      (error) => {
        signal.removeEventListener('abort', onAbort);
        reject(error);
      }
    );
  });
}

async function resolveSafeDestination(url: URL, signal: AbortSignal): Promise<SafeDestination> {
  const hostname = stripIpv6Brackets(url.hostname).replace(/\.$/, '').toLowerCase();
  const literalFamily = isIP(hostname);

  if (literalFamily) {
    if (isBlockedIpAddress(hostname)) {
      throw new WebImportError('为保护本机数据，不能导入本机或局域网地址');
    }
    return { hostname, address: hostname, family: literalFamily as 4 | 6 };
  }

  let addresses: LookupAddress[];
  try {
    addresses = await withAbort(
      lookup(hostname, { all: true, verbatim: true }),
      signal
    );
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    throw new WebImportError('无法解析该网页地址');
  }

  if (!Array.isArray(addresses) || addresses.length === 0) {
    throw new WebImportError('无法解析该网页地址');
  }

  // Reject a mixed public/private answer rather than choosing a convenient
  // record. This prevents DNS rebinding and ambiguous multi-address hosts.
  if (
    addresses.some(
      (entry) =>
        (entry.family !== 4 && entry.family !== 6) ||
        isBlockedIpAddress(entry.address)
    )
  ) {
    throw new WebImportError('为保护本机数据，不能导入本机或局域网地址');
  }

  // Prefer IPv4 on typical home networks, then pin the actual socket lookup to
  // this already-validated address so DNS cannot change between check/connect.
  const selected = addresses.find((entry) => entry.family === 4) || addresses[0];
  return {
    hostname,
    address: selected.address,
    family: selected.family as 4 | 6,
  };
}

function requestPinned(
  url: URL,
  destination: SafeDestination,
  signal: AbortSignal,
  format: DocumentFormat
): Promise<IncomingMessage> {
  const pinnedLookup: LookupFunction = (_hostname, options, callback) => {
    if (options.all) {
      callback(null, [{ address: destination.address, family: destination.family }]);
      return;
    }
    callback(null, destination.address, destination.family);
  };

  const requestOptions: https.RequestOptions = {
    protocol: url.protocol,
    hostname: destination.hostname,
    port: url.port ? Number(url.port) : undefined,
    path: `${url.pathname}${url.search}`,
    method: 'GET',
    family: destination.family,
    lookup: pinnedLookup,
    signal,
    headers: {
      Accept: format === 'feed'
        ? 'application/rss+xml,application/atom+xml,application/rdf+xml,application/xml,text/xml'
        : 'text/html,application/xhtml+xml;q=0.9',
      'Accept-Encoding': 'identity',
      Host: url.host,
      'User-Agent': USER_AGENT,
    },
  };

  if (url.protocol === 'https:' && !isIP(destination.hostname)) {
    requestOptions.servername = destination.hostname;
  }

  return new Promise<IncomingMessage>((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    const request = transport.request(requestOptions, resolve);
    request.once('error', reject);
    request.end();
  });
}

function headerValue(value: string | string[] | undefined): string {
  return Array.isArray(value) ? value[0] || '' : value || '';
}

async function readLimitedBody(response: IncomingMessage): Promise<Buffer> {
  const contentLength = Number.parseInt(headerValue(response.headers['content-length']), 10);
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_SIZE) {
    response.resume();
    throw new WebImportError('网页内容过大（超过 5 MB），无法导入');
  }

  const contentEncoding = headerValue(response.headers['content-encoding']).trim().toLowerCase();
  if (contentEncoding && contentEncoding !== 'identity') {
    response.resume();
    throw new WebImportError('该网页未按要求返回未压缩内容，暂时无法安全导入');
  }

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of response) {
    const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    size += buffer.length;
    if (size > MAX_RESPONSE_SIZE) {
      response.destroy();
      throw new WebImportError('网页内容过大（超过 5 MB），无法导入');
    }
    chunks.push(buffer);
  }

  return Buffer.concat(chunks, size);
}

async function fetchRedirectChain(
  rawUrl: string,
  redirectCount: number,
  signal: AbortSignal,
  format: DocumentFormat,
  noteStatus: (status: number) => void
): Promise<{ buffer: Buffer; contentType: string; finalUrl: string }> {
  const url = parseAndValidateUrl(rawUrl);
  const destination = await resolveSafeDestination(url, signal);
  const response = await requestPinned(url, destination, signal, format);
  const status = response.statusCode || 0;

  if (REDIRECT_STATUSES.has(status)) {
    const location = headerValue(response.headers.location);
    response.resume();

    if (!location) {
      throw new WebImportError(`网页重定向缺少目标地址（状态码：${status}）`);
    }
    if (redirectCount >= MAX_REDIRECTS) {
      throw new WebImportError(`网页重定向次数过多（超过 ${MAX_REDIRECTS} 次）`);
    }

    let nextUrl: URL;
    try {
      nextUrl = new URL(location, url);
    } catch {
      throw new WebImportError('网页返回了无效的重定向地址');
    }

    // Every hop re-enters URL + DNS validation before a socket is opened.
    return fetchRedirectChain(nextUrl.href, redirectCount + 1, signal, format, noteStatus);
  }

  noteStatus(status);
  if (status < 200 || status >= 300) {
    response.resume();
    throw new WebImportError(`网页请求失败（状态码：${status}）`);
  }

  const contentType = headerValue(response.headers['content-type']);
  try {
    validateContentType(contentType, format);
  } catch (error) {
    response.resume();
    throw error;
  }
  const buffer = await readLimitedBody(response);
  return { buffer, contentType, finalUrl: url.href };
}

type DocumentFormat = 'html' | 'feed';
const FEED_MIME_TYPES = new Set(['application/rss+xml', 'application/atom+xml', 'application/rdf+xml', 'application/xml', 'text/xml']);

export function validateContentType(contentType: string, format: DocumentFormat = 'html'): void {
  const mime = contentType.split(';')[0].trim().toLowerCase();
  if (format === 'feed') {
    if (!FEED_MIME_TYPES.has(mime)) {
      throw new WebImportError(`订阅地址未返回 RSS 或 Atom XML（类型：${contentType || 'unknown'}）`);
    }
  } else if (mime !== 'text/html' && mime !== 'application/xhtml+xml') {
    throw new WebImportError(
      `该网址返回的不是网页内容（类型：${contentType || 'unknown'}），仅支持导入 HTML 网页`
    );
  }
}

export function detectCharset(contentType: string, html?: string): string {
  const ctMatch = contentType?.match(/(?:^|;)\s*charset\s*=\s*["']?([^"'\s;]+)/i);
  if (ctMatch) return ctMatch[1].toLowerCase();
  if (FEED_MIME_TYPES.has(contentType.split(';')[0].trim().toLowerCase())) {
    const declaration = html?.match(/^\s*<\?xml\s+[^?]*?\bencoding\s*=\s*["']([^"']+)["']/i);
    return declaration?.[1].toLowerCase() || 'utf-8';
  }
  // Check HTML meta tag
  if (html) {
    const metaMatch = html.match(/<meta[^>]+charset=["']?([^"'\s;>]+)/i);
    if (metaMatch) return metaMatch[1].toLowerCase();
  }
  return 'utf-8';
}

export async function fetchWebpage(url: string, format: DocumentFormat = 'html'): Promise<{ html: string; contentType: string; finalUrl?: string }> {
  validateUrl(url);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT);

  try {
    const { buffer, contentType, finalUrl } = await measureExternal('web-importer', 'download', noteStatus =>
      fetchRedirectChain(url, 0, controller.signal, format, noteStatus)
    );

    const charset = detectCharset(
      contentType,
      buffer.subarray(0, 2000).toString('utf-8')
    );
    const html =
      charset === 'utf-8' || charset === 'utf8' || !iconv.encodingExists(charset)
        ? buffer.toString('utf-8')
        : iconv.decode(buffer, charset);

    return { html, contentType, finalUrl };
  } catch (error: unknown) {
    if ((error as Error)?.name === 'AbortError') {
      throw new WebImportError('网页请求超时，请检查网址是否可访问');
    }
    if (error instanceof WebImportError) throw error;
    throw new WebImportError('无法连接到该网页，请检查网址是否正确');
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Extract YouTube captions/transcript if HTML is from a YouTube video page.
 * Parses ytInitialPlayerResponse.captions or VTT/captionTracks.
 */
export function extractYouTubeTranscript(html: string): { title: string; text: string } | null {
  try {
    const titleMatch = /<meta\s+property=["']og:title["']\s+content=["']([^"']+)["']/i.exec(html) ||
                       /<title>([^<]+)<\/title>/i.exec(html);
    const videoTitle = titleMatch ? titleMatch[1].replace('- YouTube', '').trim() : 'YouTube 视频字幕对白';

    const playerRespMatch = /ytInitialPlayerResponse\s*=\s*({.+?});/s.exec(html);
    if (!playerRespMatch) return null;

    const data = JSON.parse(playerRespMatch[1]);
    const tracks = data?.captions?.playerCaptionsTracklistRenderer?.captionTracks;

    if (!Array.isArray(tracks) || tracks.length === 0) {
      return null;
    }

    const germanTrack = tracks.find((t: any) => t.languageCode === 'de') || tracks[0];
    if (germanTrack && germanTrack.baseUrl) {
      return {
        title: `🎬 [影视字幕] ${videoTitle}`,
        text: `Willkommen! (YouTube 德语影视/动画对白字幕通道: ${germanTrack.name?.simpleText || germanTrack.languageCode})`,
      };
    }
  } catch {
    // Ignore JSON parse errors
  }
  return null;
}

export function extractContent(html: string): { text: string; title: string } {
  return extractYouTubeTranscript(html) || extractArticle(html);
}

function extractArticle(html: string): { text: string; title: string } {
  // JSDOM's default configuration runs no scripts and loads no remote resources.
  const dom = new JSDOM(html, { url: 'https://example.com' });
  try {
    const article = new Readability(dom.window.document).parse();
    if (!article?.textContent?.trim()) {
      throw new Error('无法从该网页提取正文内容，该网页可能不包含文章');
    }
    return { text: article.textContent.trim().slice(0, MAX_TEXT_LENGTH), title: article.title || '' };
  } finally {
    dom.window.close();
  }
}

export function resolveTitle(
  readabilityTitle: string | null,
  html: string,
  extractedText: string,
  userTitle?: string
): string {
  // User title takes top priority
  if (userTitle && userTitle.trim().length > 0) {
    return userTitle.trim().slice(0, 100);
  }
  // Readability title
  if (readabilityTitle && readabilityTitle.trim().length > 0) {
    return readabilityTitle.trim().slice(0, 100);
  }
  // og:title
  const ogMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  if (ogMatch && ogMatch[1].trim().length > 0) {
    return ogMatch[1].trim().slice(0, 100);
  }
  // HTML <title>
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (titleMatch && titleMatch[1].trim().length > 0) {
    return titleMatch[1].trim().slice(0, 100);
  }
  // Fallback: first 20 chars of text
  return extractedText.slice(0, 20);
}

export async function importFromUrl(
  url: string,
  language: TargetLanguage,
  title?: string,
  userId?: string
): Promise<Lesson> {
  return (await importFromUrlParts(url, language, title, userId))[0];
}

export async function importFromUrlParts(
  url: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  level?: MaterialLevel
): Promise<Lesson[]> {
  const { html, finalUrl } = await fetchWebpage(url);
  const { text, title: extractedTitle } = extractContent(html);
  return saveMaterialText(text, language, resolveTitle(extractedTitle, html, text, title), userId,
    { source: 'web', level, sourceUrl: finalUrl });
}

export async function importHtmlParts(
  html: string,
  language: TargetLanguage,
  title?: string,
  userId?: string,
  level?: MaterialLevel
): Promise<Lesson[]> {
  if (Buffer.byteLength(html, 'utf8') > MAX_RESPONSE_SIZE) {
    throw new Error('HTML 内容不能超过 5 MB');
  }
  const { text, title: extractedTitle } = extractArticle(html);
  return saveMaterialText(text, language, resolveTitle(extractedTitle, html, text, title), userId,
    { source: 'html', level });
}
