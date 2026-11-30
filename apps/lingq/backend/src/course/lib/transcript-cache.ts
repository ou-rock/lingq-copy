import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { RUNTIME_DIR } from '../paths';

function cacheDirectory(): string {
  return path.resolve(process.env.LIBRARY_CACHE_DIR?.trim() || path.join(RUNTIME_DIR, 'library-cache'));
}

function cacheFile(directory: string, key: string): string {
  return path.join(directory, createHash('sha256').update(key).digest('hex') + '.json');
}

export function readCache(key: string): any {
  const directory = cacheDirectory();
  const candidates = [cacheFile(directory, key)];
  // 兼容旧版本写过的有效键（含可读的 NTFS 旧缓存），只允许应用生成的格式。
  if (/^(?:(?:info|search|channel):[A-Za-z0-9_-]+|transcript:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+)$/.test(key)) {
    candidates.push(path.join(directory, key + '.json'));
  }
  for (const file of candidates) {
    try {
      const entry = JSON.parse(fs.readFileSync(file, 'utf8'));
      return entry.expires && entry.expires < Date.now() ? null : entry.data;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') return null;
    }
  }
  return null;
}

export function writeCache(key: string, data: unknown, ttlMs = 0): void {
  const directory = cacheDirectory();
  const target = cacheFile(directory, key);
  const temporary = target + '.' + randomUUID() + '.tmp';
  try {
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(temporary, JSON.stringify({ data, expires: ttlMs ? Date.now() + ttlMs : 0 }));
    fs.renameSync(temporary, target);
  } catch {
    try { fs.unlinkSync(temporary); } catch { /* 未生成临时文件或无写权限。 */ }
  }
}
