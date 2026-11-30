// This self-contained function is compiled into both the page and the classic
// worker. Hash the identical ordered UTF-8 JSON payload used at publication.
export async function verifyCatalog(manifest, digest, expectedVersion = '') {
  if (!manifest || typeof manifest !== 'object') throw new Error('目录格式无效');
  const { version, ...payload } = manifest;
  if (payload.schema !== 1 || !Array.isArray(payload.courses) ||
      !payload.assets || Array.isArray(payload.assets) || typeof payload.assets !== 'object' ||
      typeof version !== 'string' || !/^[a-f0-9]{64}$/.test(version) ||
      (expectedVersion && version !== expectedVersion) ||
      version !== await digest(new TextEncoder().encode(JSON.stringify(payload)))) {
    throw new Error('目录校验失败');
  }
  return manifest;
}

export async function previousPublicCourses(storage) {
  if (!storage) return undefined;
  for (const name of (await storage.keys()).reverse()) {
    if (!/^v2-[a-z0-9]+$/.test(name) && name !== 'immerso-shell-v1') continue;
    const response = await (await storage.open(name)).match('/data/courses.json');
    if (response?.ok && !/private|no-store/i.test(response.headers.get('Cache-Control') || '')) return response;
  }
  return undefined;
}
