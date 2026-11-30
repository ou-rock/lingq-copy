export function verifyCatalog<T>(manifest: T, digest: (bytes: Uint8Array<ArrayBuffer>) => Promise<string>, expectedVersion?: string): Promise<T>;
export function previousPublicCourses(storage?: CacheStorage): Promise<Response | undefined>;
