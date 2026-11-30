import { createHash } from 'node:crypto';

export function signedCatalog(courses: unknown[]) {
  const payload = { schema: 1, courses, assets: {} };
  return { version: createHash('sha256').update(JSON.stringify(payload)).digest('hex'), ...payload };
}
