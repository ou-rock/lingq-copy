import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Request, Response, NextFunction } from 'express';
import { PUBLIC_DIR } from './paths';

const route = /^\/(?:api|data)\/catalog\/(manifest\.json|(?:versions\/[a-f\d]{64}\.json|objects\/[a-f\d]{64}\.(?:json|webp)))$/;
let cached: { stamp: string; version: string } | undefined;

function acceptsValidator(req: Request, etag: string) {
  const validators = req.get('If-None-Match')?.split(',').map(v => v.trim().replace(/^W\//, ''));
  return validators?.includes('*') || validators?.includes(etag);
}

const publicResponses = new WeakMap<object, { body: Buffer; hash: string; gzip?: Buffer }>();
export function sendLegacyCourse(req: Request, res: Response, key: 'course' | 'courses', data: object) {
  let entry = publicResponses.get(data);
  if (!entry) {
    const body = Buffer.from(JSON.stringify({ [key]: data }));
    entry = { body, hash: createHash('sha256').update(body).digest('hex') };
    publicResponses.set(data, entry);
  }
  const gz = req.acceptsEncodings('gzip', 'identity') === 'gzip';
  const etag = '"' + entry.hash + (gz ? '-gzip' : '') + '"';
  res.vary('Accept-Encoding');
  res.set({ ETag: etag, 'Cache-Control': 'public, no-cache' });
  if (acceptsValidator(req, etag)) return res.status(304).end();
  res.type('application/json');
  if (!gz) return res.send(entry.body);
  res.set('Content-Encoding', 'gzip');
  entry.gzip ??= gzipSync(entry.body);
  return res.send(entry.gzip);
}

let publicSpeech: { version: string; texts: Map<string, Set<string>> } | undefined;
export function publishedSpeech(text: unknown, lang: unknown, speed: unknown, voice: unknown, tone: unknown) {
  if (typeof text !== 'string' || typeof lang !== 'string' || (speed && speed !== 1) || voice || (tone && tone !== 'neutral')) return false;
  try {
    const dir = path.join(PUBLIC_DIR, 'data', 'catalog');
    const pinned = process.env.COURSE_CATALOG_VERSION;
    if (pinned && !/^[a-f\d]{64}$/.test(pinned)) return false;
    const file = path.join(dir, pinned ? 'versions/' + pinned + '.json' : 'manifest.json');
    const stat = fs.statSync(file);
    const version = [stat.ino, stat.ctimeMs, stat.size].join(':');
    if (publicSpeech?.version !== version) {
      const { courses } = JSON.parse(fs.readFileSync(file, 'utf8'));
      const texts = new Map<string, Set<string>>();
      for (const course of courses) {
        if (!/^[a-f\d]{64}$/.test(course.audioShard)) continue;
        const words = JSON.parse(fs.readFileSync(path.join(dir, 'objects', course.audioShard + '.json'), 'utf8'));
        texts.set(course.speechLang, new Set(words));
      }
      publicSpeech = { version, texts };
    }
    return publicSpeech.texts.get(lang)?.has(text) ?? false;
  } catch { return false; }
}

export function servePublicCatalog(req: Request, res: Response, next: NextFunction) {
  const match = route.exec(req.path);
  if (!match || !['HEAD', 'GET'].includes(req.method)) return next();
  const dir = path.join(PUBLIC_DIR, 'data', 'catalog');
  let name = match[1];
  const current = name === 'manifest.json';
  if (current) {
    const pinned = process.env.COURSE_CATALOG_VERSION;
    if (pinned && !/^[a-f\d]{64}$/.test(pinned)) return res.sendStatus(503);
    if (pinned) name = 'versions/' + pinned + '.json';
    else {
      const file = path.join(dir, name);
      const stat = fs.statSync(file, { throwIfNoEntry: false });
      if (!stat) return res.sendStatus(404);
      const stamp = [stat.ino, stat.ctimeMs, stat.size].join(':');
      if (cached?.stamp !== stamp) {
        const { version } = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (!/^[a-f\d]{64}$/.test(version)) return res.sendStatus(503);
        cached = { stamp, version };
      }
      name = 'versions/' + cached.version + '.json';
    }
  }
  const gz = name.endsWith('.json') && req.acceptsEncodings('gzip', 'identity') === 'gzip';
  const file = path.join(dir, name + (gz ? '.gz' : ''));
  if (!fs.existsSync(file)) return res.sendStatus(404);
  if (name.startsWith('versions/')) res.set('X-Course-Catalog-Version', path.basename(name, '.json'));
  res.set('Cache-Control', current ? 'public, no-cache' : 'public, max-age=31536000, immutable');
  const etag = '"' + path.basename(name).split('.')[0] + (gz ? '-gzip' : '') + '"';
  res.set('ETag', etag);
  res.vary('Accept-Encoding');
  if (acceptsValidator(req, etag)) return res.status(304).end();
  if (gz) res.set('Content-Encoding', 'gzip');
  res.type(name.endsWith('.json') ? 'application/json' : 'image/webp');
  return res.sendFile(file, { cacheControl: false });
}
