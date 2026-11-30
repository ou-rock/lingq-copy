import { createHash } from 'node:crypto';
import { courseOwner } from './account-context';

/** Share identical provider work only while a verified learner's first request is outstanding. */
export function shareInFlight<T>(
  pending: Map<string, Promise<T>>,
  requestParts: readonly string[],
  start: () => Promise<T>,
): Promise<T> {
  const owner = courseOwner();
  if (!owner) return start();
  // Only the digest lives in the index. Inputs include provider credentials and may contain vocabulary.
  const key = createHash('sha256').update(JSON.stringify([owner, ...requestParts])).digest('hex');
  const current = pending.get(key);
  if (current) return current;
  const operation = start().finally(() => { pending.delete(key); });
  pending.set(key, operation);
  return operation;
}
