import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value));

// The revision covers the ordered directory, each hash and every offline alias.
// Shards contain the original lesson/story. A single changed lesson invalidates
// its own immutable object and the directory, without touching other lessons.
export function buildCatalog(root) {
  const content = path.join(root, 'content');
  const staticDir = path.join(root, 'static');
  const read = name => JSON.parse(fs.readFileSync(path.join(content, name), 'utf8'));
  const { courses } = read('courses.json');
  const levels = read('course-levels.json');
  const files = new Map();
  function object(bytes, ext = 'json') {
    const hash = digest(bytes);
    files.set(`objects/${hash}.${ext}`, bytes);
    return hash;
  }
  const assets = {};
  function asset(url, directory, name, ext) {
    const bytes = fs.readFileSync(path.join(directory, name));
    assets[url] = object(bytes, ext);
  }
  for (const name of ['dialogues.json', 'vocab-bank.json']) asset('/data/' + name, content, name, 'json');
  // 图片目录属于不入库的大体积资源（见 .gitignore），干净检出（如 CI）里可能不存在：缺失即跳过
  const assetDirectories = ['images/curriculum', 'word-images', 'images/course-plates']
    .filter((dir) => fs.existsSync(path.join(staticDir, dir)));
  for (const subdir of assetDirectories) {
    function visit(rel) {
      for (const entry of fs.readdirSync(path.join(staticDir, rel), { withFileTypes: true })) {
        const name = rel + '/' + entry.name;
        if (entry.isDirectory()) visit(name);
        else if (entry.name.endsWith('.webp') || name === 'word-images/manifest.json') {
          asset('/' + name, staticDir, name, path.extname(name).slice(1));
        }
      }
    }
    visit(subdir);
  }
  const directory = courses.map(({ units, stories, ...course }) => {
    const scenes = new Map();
    const audio = new Set();
    const addAudio = text => { if (typeof text === 'string' && text.trim()) audio.add(text.trim()); };
    const catalogUnits = units.map(({ lessons, ...unit }) => ({
      ...unit,
      lessons: lessons.map(lesson => {
        for (const screen of lesson.screens) {
          addAudio(screen.text);
          addAudio(screen.prompt?.text);
          addAudio(screen.answer);
          for (const word of screen.words || []) addAudio(word);
          for (const pair of screen.pairs || []) addAudio(pair.text);
          const rows = screen.type === 'match' ? screen.pairs : ['intro', 'speak'].includes(screen.type) ? [screen] : [];
          for (const row of rows || []) if (row.text && !scenes.has(row.text)) scenes.set(row.text, row.scene || null);
        }
        return {
          id: lesson.id, title: lesson.title, ...(lesson.supplemental && { supplemental: true }),
          screenCount: lesson.screens.length, shard: object(json(lesson)),
        };
      }),
    }));
    const lessonLevels = {};
    for (const [id, { level, from }] of Object.entries(levels[course.id]?.lessons || {})) lessonLevels[id] = { level, from };
    for (const story of stories || []) for (const line of story.sentences || []) addAudio(line.text);
    return { ...course, units: catalogUnits, levels: lessonLevels,
      storiesShard: object(json(stories || [])), scenesShard: object(json(Object.fromEntries(scenes))),
      audioShard: object(json([...audio])) };
  });
  const payload = { schema: 1, courses: directory, assets };
  const version = digest(json(payload));
  const manifest = json({ version, ...payload });
  files.set('versions/' + version + '.json', manifest);
  files.set('manifest.json', manifest);
  for (const [name, bytes] of files) {
    if (name.endsWith('.json')) files.set(name + '.gz', gzipSync(bytes));
  }
  return files;
}
