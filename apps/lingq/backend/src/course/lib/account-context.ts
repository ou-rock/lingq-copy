import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import path from 'node:path';

// Only verified Reader sessions supply an owner. Anonymous requests retain the legacy store.
const owner = new AsyncLocalStorage<string | null>();

export function withCourseOwner<T>(userId: string | null, work: () => T): T {
  return owner.run(userId, work);
}

export function courseOwner(): string | null {
  return owner.getStore() ?? null;
}

export function accountFile(guestPath: string): string {
  const userId = courseOwner();
  if (!userId) return guestPath;
  const folder = createHash('sha256').update(userId).digest('hex');
  return path.join(path.dirname(guestPath), 'accounts', folder, path.basename(guestPath));
}
