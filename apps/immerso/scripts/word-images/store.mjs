import { mkdir, readFile, writeFile, rename, unlink, open } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { hostname } from 'node:os';
import { randomUUID } from 'node:crypto';
import { digest } from './vision.mjs';

export async function readJson(file, fallback) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code === 'ENOENT' && fallback !== undefined) return fallback; throw error; }
}

export async function writeAtomic(path, bytes) {
  await mkdir(dirname(path), { recursive: true });
  const temp = join(dirname(path), randomUUID() + '.tmp');
  try {
    await writeFile(temp, bytes);
    await rename(temp, path);
  } finally { await unlink(temp).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}
export const writeJson = (file, value) => writeAtomic(file, JSON.stringify(value, null, 2) + '\n');
export const save = ctx => writeJson(join(ctx.workDir, 'state.json'), ctx.state);

// Refuse concurrent writers. An abandoned lock can be inspected before recovery.
export async function withLock(dir, callback) {
  await mkdir(dir, { recursive: true });
  const file = join(dir, 'run.lock');
  let handle;
  try { handle = await open(file, 'wx'); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('locked: inspect run.lock and remove it only after its process has stopped');
    throw error;
  }
  try {
    await handle.writeFile(JSON.stringify({ host: hostname(), pid: process.pid, at: new Date().toISOString() }));
    return await callback();
  } finally { await handle.close(); await unlink(file); }
}

export async function loadContext(configFile, publicDir, workDir) {
  const config = await readJson(configFile);
  const manifest = await readJson(join(publicDir, 'manifest.json'), { version: 1, senses: {} });
  const state = await readJson(join(workDir, 'state.json'), { version: 1, enabled: false, work: {}, pending: null, history: [] });
  if ([config, manifest, state].some(value => value.version !== 1)) throw new Error('unsupported-file-version');
  if (config.pilotSize !== 20 || config.senses.length < 20 || new Set(config.senses.map(s => s.id)).size !== config.senses.length) throw new Error('invalid-pilot-config');
  return { config, manifest, state, publicDir, workDir };
}

export function imageFile(photo) {
  if (!/^assets\/[a-zA-Z0-9_-]+\.webp$/.test(photo.src)) throw new Error('invalid-asset-path');
  return basename(photo.src);
}

export async function readPhoto(ctx, photo) {
  const name = imageFile(photo);
  let bytes;
  try { bytes = await readFile(join(ctx.workDir, 'blobs', name)); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    bytes = await readFile(join(ctx.publicDir, 'assets', name));
  }
  if (digest(bytes) !== photo.id) throw new Error('image-integrity-failed: ' + name);
  return bytes;
}

// Assets are immutable. Install every referenced asset before switching either
// manifest so the built gateway and Vite source both have a complete snapshot.
export async function publish(ctx, manifest) {
  const directories = [...new Set([ctx.publicDir, ctx.servedDir].filter(Boolean))];
  for (const photo of Object.values(manifest.senses).flat()) {
    const bytes = await readPhoto(ctx, photo);
    for (const dir of directories) {
      const path = join(dir, 'assets', imageFile(photo));
      let existing;
      try { existing = await readFile(path); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      if (!existing?.equals(bytes)) await writeAtomic(path, bytes);
    }
  }
  for (const dir of directories) await writeJson(join(dir, 'manifest.json'), manifest);
  ctx.manifest = manifest;
}

export function validRights(photo) {
  if (typeof photo.creator !== 'string' || !photo.creator.trim() || !['wikimedia', 'openverse'].includes(photo.source)) return false;
  try {
    if (![photo.sourcePage, photo.originalUrl].every(value => /^https?:$/.test(new URL(value).protocol))) return false;
    const url = new URL(photo.licenseUrl);
    if (!['creativecommons.org','www.creativecommons.org'].includes(url.hostname) || !/^https?:$/.test(url.protocol)) return false;
    return (photo.license === 'CC0' && /^\/publicdomain\/zero\/1\.0\/?$/.test(url.pathname)) ||
      (photo.license === 'CC BY' && /^\/licenses\/by\/(1\.0|2\.0|2\.5|3\.0|4\.0)\/?$/.test(url.pathname));
  } catch { return false; }
}
