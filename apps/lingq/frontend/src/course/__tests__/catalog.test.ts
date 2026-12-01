// @vitest-environment node
import { createHash, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { buildCatalog } from '../../../scripts/course-catalog.mjs';
import { generateSwSource } from '../assets/sw-codegen.mjs';

const sha = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
const root = fileURLToPath(new URL('../../../../../immerso/', import.meta.url));
const template = fs.readFileSync(new URL('../assets/sw.template.js', import.meta.url), 'utf8');
const scope = 'http://localhost/course/';
const base = scope + 'data/catalog/';

describe('公开课程版本和离线包', () => {
  it('所有课程逐课无损重组，正文只进分片，全部静态对象可验证，压缩目录 ≤128 KiB', () => {
    const files = buildCatalog(root);
    const original = JSON.parse(fs.readFileSync(new URL('../../../../../immerso/content/courses.json', import.meta.url), 'utf8'));
    const manifest = JSON.parse(files.get('manifest.json')!.toString());
    const { version, ...payload } = manifest;
    expect(version).toBe(sha(JSON.stringify(payload)));
    expect(files.get('manifest.json.gz')!.length).toBeLessThanOrEqual(128 * 1024);
    const ids = new Set<string>();
    for (const [i, course] of manifest.courses.entries()) {
      expect(course.stories).toBeUndefined();
      expect(JSON.parse(files.get('objects/' + course.storiesShard + '.json')!.toString())).toEqual(original.courses[i].stories);
      for (const [j, unit] of course.units.entries()) for (const [k, lesson] of unit.lessons.entries()) {
        expect(lesson.screens).toBeUndefined();
        expect(ids.has(lesson.id)).toBe(false);
        ids.add(lesson.id);
        const expected = original.courses[i].units[j].lessons[k];
        expect(lesson.screenCount).toBe(expected.screens.length);
        expect(JSON.parse(files.get('objects/' + lesson.shard + '.json')!.toString())).toEqual(expected);
      }
    }
    expect(ids.size).toBe(original.courses.flatMap((c: {units: {lessons: unknown[]}[]}) => c.units.flatMap(u => u.lessons)).length);
    for (const [file, bytes] of files) if (/^objects\/.+\.(json|webp)$/.test(file)) expect(file.split('/')[1].split('.')[0]).toBe(sha(bytes));
  });

  it('中断与哈希损坏保留已安装版本和已校验对象，恢复后切换且可回切旧版', async () => {
    const objects = new Map<string, string>();
    const counts = new Map<string, number>();
    function object(text: string) { const hash = sha(text); objects.set(hash + '.json', text); return hash; }
    const common = object('"shared"');
    function release(label: string) {
      const payload = { schema: 1, courses: [{ id: 'de', units: [{ lessons: Array.from({ length: 9 }, (_, n) => ({ shard: object(JSON.stringify(label + n)) })) }],
        scenesShard: common, audioShard: common, storiesShard: common }], assets: {} };
      return { version: sha(JSON.stringify(payload)), ...payload };
    }
    const a = release('a'), b = release('b'), c = release('c');
    let current = a;
    let broken = '';
    // readCatalog is network-first: online it serves the latest manifest, and only
    // falls back to the installed version when the network is unavailable.
    let offline = false;
    const contents = new Map<string, Response>();
    const cache = {
      match: async (key: string) => contents.get(key)?.clone(),
      put: async (key: string, res: Response) => { contents.set(key, res.clone()); },
      keys: async () => [...contents.keys()].map(url => ({ url })),
      delete: async (key: { url: string }) => contents.delete(key.url),
    };
    const sandbox = vm.createContext({ self: { registration: { scope }, addEventListener() {} }, URL, Response, TextEncoder,
      crypto: webcrypto, caches: { open: async () => cache }, fetch: async (url: string) => {
        if (offline) throw new TypeError('Failed to fetch');
        if (url === base + 'manifest.json') return Response.json(current);
        const name = url.slice((base + 'objects/').length);
        counts.set(name, (counts.get(name) || 0) + 1);
        return new Response(name === broken ? 'corrupt' : objects.get(name));
      } });
    vm.runInContext(generateSwSource(template, ['/index.html']), sandbox);
    const sync = () => vm.runInContext('syncCatalog()', sandbox) as Promise<string>;
    const read = () => vm.runInContext('readCatalog().then(response => response.json())', sandbox);
    expect(await sync()).toBe(a.version);
    current = b;
    broken = b.courses[0].units[0].lessons[8].shard + '.json';
    await expect(sync()).rejects.toThrow('校验失败');
    // A failed install must not replace the installed package: offline readers still get version a.
    offline = true;
    expect((await read()).version).toBe(a.version);
    offline = false;
    broken = '';
    expect(await sync()).toBe(b.version);
    expect((await read()).version).toBe(b.version);
    expect(counts.get(b.courses[0].units[0].lessons[0].shard + '.json')).toBe(1);
    expect(counts.get(common + '.json')).toBe(1);
    expect(await (await cache.match(base + 'state'))!.json()).toEqual({ active: b.version, previous: a.version });
    current = a;
    expect(await sync()).toBe(a.version);
    expect(counts.get(a.courses[0].units[0].lessons[0].shard + '.json')).toBe(1);
    current = c;
    await sync();
    expect(contents.has(base + 'versions/' + b.version + '.json')).toBe(false);
    expect((await read()).version).toBe(c.version);
  });
});
