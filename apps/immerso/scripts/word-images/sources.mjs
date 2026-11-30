import { setTimeout as delay } from 'node:timers/promises';

const COMMONS = 'commons.wikimedia.org';
const CLEVELAND = ['clevelandart.org', 'www.clevelandart.org'];
const MUSEUM_CDN = 'openaccess-cdn.clevelandart.org';
const MEDIA_HOSTS = ['upload.wikimedia.org', 'thumb.wikimedia.org', MUSEUM_CDN];
const USER_AGENT = 'ImmersoWordImages/1.0 (educational vocabulary image collector)';
const MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const CC0 = 'https://creativecommons.org/publicdomain/zero/1.0/';
const cooldowns = new WeakMap();

// 真实来源（Commons / Openverse / 博物馆）对匿名突发请求很敏感：每个词义要打
// 1 次检索 + 最多 12 次作品页核验 + 若干缩略图下载，不节流会触发 429 整轮中断。
// fixture 测试不走网络，因此不计入节流。
const DEFAULT_PACING_MS = 1000;

function pacingMs(options) {
  if (options.fetchImpl) return 0;
  const configured = Number(process.env.WORD_IMAGES_SOURCE_PACING_MS ?? '');
  return Number.isFinite(configured) && configured >= 0 ? configured : DEFAULT_PACING_MS;
}

export class ImageSourceError extends Error {
  constructor(code, message, details = {}) {
    super(message, { cause: details.cause });
    this.name = 'ImageSourceError';
    this.code = code;
    this.retryable = false;
    Object.assign(this, details);
  }
}

function trustedUrl(value, hosts) {
  if (typeof value !== 'string') return null;
  let url;
  try { url = new URL(value); } catch { return null; }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password ||
      url.port || !hosts.includes(url.hostname)) return null;
  url.protocol = 'https:';
  return url;
}

function plain(value) {
  if (typeof value !== 'string') return '';
  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return value.replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, ' ').replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|apos|nbsp|#(?:x[\da-f]+|\d+));/gi, (entity, code) => {
      if (code[0] !== '#') return entities[code.toLowerCase()];
      const num = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1));
      return num > 0 && num <= 0x10ffff ? String.fromCodePoint(num) : '';
    }).replace(/\s+/g, ' ').trim();
}

function retryDelay(value) {
  if (!value) return 0;
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  return Math.max(0, (Date.parse(value) || 0) - Date.now());
}

async function readBytes(response, maxBytes, code) {
  if (Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel();
    throw new ImageSourceError(code, 'Response exceeds byte limit');
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body ?? []) {
    size += chunk.byteLength;
    if (size > maxBytes) throw new ImageSourceError(code, 'Response exceeds byte limit');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function request(url, options, read) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const userAgent = options.userAgent ?? process.env.WORD_IMAGES_USER_AGENT ?? USER_AGENT;
  const retries = options.retries ?? 1;
  const host = url.hostname;
  if (!cooldowns.has(fetchImpl)) cooldowns.set(fetchImpl, new Map());
  const hostCooldown = cooldowns.get(fetchImpl);
  for (let attempt = 0; ; attempt++) {
    options.signal?.throwIfAborted();
    await delay(pacingMs(options), undefined, { signal: options.signal });
    const remaining = (hostCooldown.get(host) ?? 0) - Date.now();
    if (remaining > 0) {
      throw new ImageSourceError('rate-limit', host + ' is cooling down', {
        status: 429, retryable: true, retryAfterMs: remaining,
      });
    }
    const timeout = AbortSignal.timeout(options.timeoutMs ?? 15000);
    const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
    try {
      const response = await fetchImpl(url.href, {
        headers: { 'User-Agent': userAgent, Accept: MEDIA_HOSTS.includes(host) ? MIME_TYPES.join(', ') : 'application/json' },
        redirect: 'manual', signal,
      });
      if (!response.ok) {
        await response.body?.cancel();
        const status = response.status;
        throw new ImageSourceError(status === 429 ? 'rate-limit' : 'http', host + ' HTTP ' + status, {
          status, retryable: status === 408 || status === 429 || status >= 500,
          retryAfterMs: retryDelay(response.headers.get('retry-after')),
        });
      }
      return await read(response);
    } catch (cause) {
      options.signal?.throwIfAborted();
      const error = cause instanceof ImageSourceError ? cause : new ImageSourceError(
        'network', host + ': ' + (cause.cause?.message ?? cause.message), { retryable: true, cause },
      );
      const wait = Math.max(error.retryAfterMs ?? 0, 1000 * 2 ** attempt);
      if (error.code === 'rate-limit' || error.retryAfterMs > 0) {
        hostCooldown.set(host, Date.now() + wait);
      }
      if (!error.retryable || attempt >= retries || wait > (options.maxRetryWaitMs ?? 10000)) throw error;
      await delay(wait, undefined, { signal: options.signal });
    }
  }
}

function json(url, options) {
  return request(url, options, async response => {
    const buffer = await readBytes(response, 4 * 1024 * 1024, 'api');
    let result;
    try { result = JSON.parse(buffer.toString('utf8')); } catch {
      throw new ImageSourceError('api', url.hostname + ' returned invalid JSON');
    }
    if (result?.error) {
      const code = result.error.code;
      const throttled = ['maxlag', 'ratelimited'].includes(code);
      throw new ImageSourceError(throttled ? 'rate-limit' : 'api', url.hostname + ' API ' + code, {
        apiCode: code, retryable: throttled, retryAfterMs: retryDelay(response.headers.get('retry-after')),
      });
    }
    return result;
  });
}

function commonsLicense(meta) {
  const name = plain(meta.LicenseShortName?.value);
  const url = trustedUrl(meta.LicenseUrl?.value, ['creativecommons.org']);
  const restrictions = meta.Restrictions?.value ?? '';
  if (!url || url.search || url.hash || String(restrictions).trim() || meta.DeletionReason?.value ||
      Number(meta.AuthorCount?.value ?? 1) !== 1 ||
      /^(?:true|yes|1)$/i.test(String(meta.NonFree?.value))) return null;
  if (/^CC0(?: 1\.0)?$/i.test(name) && /^\/publicdomain\/zero\/1\.0\/?$/.test(url.pathname)) {
    return { license: 'CC0', licenseVersion: '1.0', licenseUrl: CC0 };
  }
  const version = /^CC BY (1\.0|2\.0|2\.5|3\.0|4\.0)$/i.exec(name)?.[1];
  const path = /^\/licenses\/by\/(1\.0|2\.0|2\.5|3\.0|4\.0)\/?$/.exec(url.pathname);
  if (!version || path?.[1] !== version) return null;
  return { license: 'CC BY', licenseVersion: version, licenseUrl: 'https://creativecommons.org/licenses/by/' + version + '/' };
}

function usableAuthor(value) {
  return value && !/^(?:(?:unknown(?: author)?\s*)+|anonymous|n\/a|none|unspecified)$/i.test(value);
}

function commonsFile(page, source) {
  const info = page.imageinfo?.[0];
  if (page.ns !== 6 || !info || !MIME_TYPES.includes(info.mime) || !Number.isSafeInteger(page.pageid)) return null;
  const meta = info.extmetadata ?? {};
  const license = commonsLicense(meta);
  const author = plain(meta.Artist?.value);
  const sourceUrl = trustedUrl(info.descriptionurl, [COMMONS]);
  const originalUrl = trustedUrl(info.url, ['upload.wikimedia.org']);
  const thumbnailUrl = trustedUrl(info.thumburl ?? (info.width <= 640 ? info.url : ''), MEDIA_HOSTS.slice(0, 2));
  if (!license || !usableAuthor(author) || !sourceUrl?.pathname.startsWith('/wiki/File:') ||
      !originalUrl || !thumbnailUrl || !(info.width > 0 && info.height > 0)) return null;
  const credit = plain(meta.Credit?.value);
  return {
    source, sourceId: 'commons:' + page.pageid, ...license, author,
    attribution: plain(meta.Attribution?.value) || [author, credit].filter(Boolean).join(' / '),
    title: plain(page.title.slice(5).replaceAll('_', ' ')),
    description: plain(meta.ImageDescription?.value),
    categories: plain(meta.Categories?.value).split('|').map(s => s.trim()).filter(Boolean),
    sourceUrl: sourceUrl.href, originalUrl: originalUrl.href, thumbnailUrl: thumbnailUrl.href,
    width: info.width, height: info.height, mime: info.mime,
  };
}

async function verifyCommonsRights(page, file, options) {
  // CommonsMetadata selects one preferred license even when different components
  // of the depicted work carry different licenses. Inspect the file page itself.
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'parse', pageid: String(page.pageid), format: 'json', formatversion: '2',
    prop: 'text', disableeditsection: '1', uselang: 'en', maxlag: '5',
  });
  const { parse } = await json(url, options);
  if (parse?.pageid !== page.pageid || typeof parse.text !== 'string') return false;
  const { JSDOM } = await import('jsdom');
  const templates = JSDOM.fragment(parse.text).querySelectorAll('.licensetpl');
  if (templates.length !== 1) return false;
  const template = templates[0];
  const shorts = template.querySelectorAll('.licensetpl_short');
  const links = template.querySelectorAll('.licensetpl_link');
  if (shorts.length !== 1 || links.length !== 1 || template.querySelector('.licensetpl_nonfree')) return false;
  const confirmed = commonsLicense({
    LicenseShortName: { value: shorts[0].textContent },
    LicenseUrl: { value: links[0].textContent.trim() },
  });
  if (confirmed?.licenseUrl !== file.licenseUrl) return false;
  const meta = page.imageinfo[0].extmetadata;
  if (meta.Permission?.value) {
    // This field can contain extra conditions or a credit line outside the
    // standard license template. Leave free-form conditions to a human.
    if (typeof meta.Permission.value !== 'string') return false;
    const permission = JSDOM.fragment(meta.Permission.value);
    for (const block of permission.querySelectorAll('.licensetpl')) block.remove();
    if (permission.textContent.trim() || permission.querySelector('a[href],img')) return false;
  }
  const attribution = meta.Attribution?.value;
  if (attribution) {
    const links = JSDOM.fragment(attribution).querySelectorAll('a[href]');
    for (const link of links) {
      let href;
      try { href = new URL(link.getAttribute('href'), file.sourceUrl); } catch { return false; }
      if (!['https:', 'http:'].includes(href.protocol) || href.username || href.password) return false;
      if (!file.attribution.includes(href.href)) file.attribution += ' (' + href.href + ')';
    }
  }
  return true;
}

async function commons(params, source, options) {
  const url = new URL('https://commons.wikimedia.org/w/api.php');
  url.search = new URLSearchParams({
    action: 'query', format: 'json', formatversion: '2', maxlag: '5', prop: 'imageinfo',
    iiprop: 'url|size|mime|extmetadata', iiextmetadatalanguage: 'en', iiurlwidth: '640',
    iiextmetadatafilter: 'LicenseShortName|LicenseUrl|Attribution|Artist|Credit|Permission|AuthorCount|ImageDescription|Categories|Restrictions|NonFree|DeletionReason',
    ...params,
  });
  const result = await json(url, options);
  const pages = result?.query?.pages;
  if (pages === undefined && result && ('batchcomplete' in result || result.query?.searchinfo?.totalhits === 0)) return [];
  if (!Array.isArray(pages)) throw new ImageSourceError('api', 'Commons did not return a page list');
  const files = [];
  for (const page of pages.sort((a, b) => a.index - b.index)) {
    const file = commonsFile(page, source);
    if (!file) continue;
    try {
      if (await verifyCommonsRights(page, file, options)) files.push(file);
    } catch (error) {
      options.signal?.throwIfAborted();
      if (error.status === 404 || ['missingtitle', 'nosuchpageid'].includes(error.apiCode)) continue;
      if (!files.length) throw error;
      break;
    }
  }
  return files;
}

function museumId(url) {
  return /^\/art\/([\da-z]+(?:[.-][\da-z]+)*)\/?$/i.exec(url?.pathname ?? '')?.[1];
}

async function museumFile(id, options) {
  const endpoint = new URL('https://openaccess-api.clevelandart.org/api/artworks/' + id);
  const { data } = await json(endpoint, options);
  const sourceUrl = trustedUrl(data?.url, CLEVELAND);
  const web = data?.images?.web;
  const thumbnailUrl = trustedUrl(web?.url, [MUSEUM_CDN]);
  if (data?.share_license_status !== 'CC0' || !thumbnailUrl || !museumId(sourceUrl) ||
      ![String(data.id), data.accession_number].includes(id) || !(web.width > 0 && web.height > 0)) return null;
  const author = (data.creators ?? []).map(c => plain(c.description)).filter(usableAuthor).join(', ');
  if (!author || !plain(data.title)) return null;
  const originalUrl = trustedUrl(data.images.print?.url, [MUSEUM_CDN]) ?? thumbnailUrl;
  return {
    source: 'openverse', sourceId: 'cleveland:' + data.id, license: 'CC0', licenseVersion: '1.0',
    licenseUrl: CC0, author, attribution: author, title: plain(data.title), description: plain(data.description),
    categories: [plain(data.type), plain(data.technique)].filter(Boolean),
    sourceUrl: sourceUrl.href, originalUrl: originalUrl.href, thumbnailUrl: thumbnailUrl.href,
    width: Number(web.width), height: Number(web.height), mime: 'image/jpeg',
  };
}

async function openverse(query, limit, offset, options, existing) {
  const url = new URL('https://api.openverse.org/v1/images/');
  url.search = new URLSearchParams({
    q: query, license: 'cc0,by', source: 'wikimedia,clevelandmuseum',
    page_size: String(limit), page: String(1 + Math.floor(offset / limit)), mature: 'false',
  });
  const data = await json(url, options);
  if (!Array.isArray(data?.results)) throw new ImageSourceError('api', 'Openverse did not return a result list');
  const titles = new Set(), pageids = new Set(), museumIds = new Set();
  for (const row of data.results.slice(0, limit)) {
    if (row.mature || !['cc0', 'by'].includes(row.license)) continue;
    if (row.source === 'wikimedia') {
      const landing = trustedUrl(row.foreign_landing_url, [COMMONS]);
      if (!landing) continue;
      const curid = landing.searchParams.get('curid');
      if (['/', '/w/index.php'].includes(landing.pathname) && /^\d+$/.test(curid ?? '')) {
        pageids.add(curid);
      } else if (landing.pathname.startsWith('/wiki/File:')) {
        try {
          const title = decodeURIComponent(landing.pathname.slice(6));
          if (!title.includes('|')) titles.add(title);
        } catch { /* Invalid percent encoding is not a Commons title. */ }
      }
    } else if (row.source === 'clevelandmuseum' && row.license === 'cc0') {
      const id = museumId(trustedUrl(row.foreign_landing_url, CLEVELAND));
      if (id) museumIds.add(id);
    }
  }
  const errors = [];
  const add = candidate => { if (candidate) existing.set(candidate.sourceId, existing.get(candidate.sourceId) ?? candidate); };
  for (const [key, values] of [['titles', titles], ['pageids', pageids]]) {
    if (!values.size || existing.size >= limit) continue;
    try {
      for (const candidate of await commons({ [key]: [...values].join('|') }, 'openverse', options)) add(candidate);
    } catch (error) { options.signal?.throwIfAborted(); errors.push(error); }
  }
  for (const id of museumIds) {
    if (existing.size >= limit) break;
    try { add(await museumFile(id, options)); } catch (error) {
      options.signal?.throwIfAborted();
      if (error.status === 404 || error.status === 410) continue;
      errors.push(error);
      break;
    }
  }
  if (errors.length && !existing.size) throw errors[0];
}

/** Discover up to 12 files and verify every accepted record against the original provider. */
export async function searchCandidates(query, options = {}) {
  if (typeof query !== 'string' || !query.trim()) throw new TypeError('Expected a non-empty image query');
  const limit = options.limit ?? 12, offset = options.offset ?? 0;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 12 || !Number.isSafeInteger(offset) || offset < 0) {
    throw new RangeError('Expected limit 1–12 and a nonnegative integer offset');
  }
  const files = new Map(), errors = [];
  try {
    const direct = await commons({
      generator: 'search', gsrnamespace: '6', gsrsearch: query.trim() + ' filetype:bitmap',
      gsrlimit: String(limit), gsroffset: String(offset),
    }, 'wikimedia', options);
    for (const file of direct) files.set(file.sourceId, file);
  } catch (error) { options.signal?.throwIfAborted(); errors.push(error); }
  if (files.size < limit && options.openverse !== false) {
    try { await openverse(query.trim(), limit, offset, options, files); }
    catch (error) { options.signal?.throwIfAborted(); errors.push(error); }
  }
  if (!files.size && errors.length) throw errors[0];
  return [...files.values()].slice(0, limit);
}

function imageMime(bytes) {
  if (bytes.length >= 3 && bytes.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'image/png';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';
  return '';
}

/** Return a bounded, signature-checked raster buffer; actual decoding happens in the image pipeline. */
export async function downloadThumbnail(candidate, options = {}) {
  const url = trustedUrl(candidate?.thumbnailUrl, MEDIA_HOSTS);
  if (!url) throw new ImageSourceError('invalid-image', 'Unsupported thumbnail host');
  return request(url, options, async response => {
    const mime = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
    if (!MIME_TYPES.includes(mime)) {
      await response.body?.cancel();
      throw new ImageSourceError('invalid-image', 'Unsupported thumbnail Content-Type: ' + mime);
    }
    const bytes = await readBytes(response, options.maxBytes ?? 8 * 1024 * 1024, 'invalid-image');
    if (imageMime(bytes) !== mime) throw new ImageSourceError('invalid-image', 'Thumbnail signature mismatch');
    return bytes;
  });
}
