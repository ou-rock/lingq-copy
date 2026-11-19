import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(__dirname, '..', 'data');
const STORE_PATH = process.env.PROGRESS_STORE_PATH
  ? path.resolve(process.env.PROGRESS_STORE_PATH)
  : path.join(DATA_DIR, 'progress.json');
const COURSES_PATH = path.join(__dirname, '..', '..', 'shared', 'courses.json');

function defaultProgress() {
  return {
    version: 1,
    lessons: {},
    phrases: [],
    review: {},
    videoSessions: [],
    stats: {
      streak: 0,
      lastActive: null,
      xp: 0,
      dailyGoal: 1,
      today: null,
      todayCount: 0,
    },
    settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', ttsVoices: {} },
  };
}

let cache = null;
let cacheMtimeMs = 0;

// 挂载瞬时抖动（WSL/网络盘）会让 stat/read 偶发 ENOENT：短暂让出后重试，
// 避免把一次读失败误判成「文件丢失」而退回默认进度（那会覆盖真实数据）。
function settleBriefly(ms = 25) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch { /* 环境不允许时放弃等待，直接进入下一次尝试 */ }
}

function load() {
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const stat = fs.statSync(STORE_PATH);
      // 文件被外部修改（手动编辑/另一进程）时自动重载，避免内存缓存陈旧（BUG-04）
      if (cache && stat.mtimeMs === cacheMtimeMs) return cache;
      const raw = fs.readFileSync(STORE_PATH, 'utf8');
      cache = { ...defaultProgress(), ...JSON.parse(raw) };
      cacheMtimeMs = stat.mtimeMs;
      return cache;
    } catch {
      if (attempt < 2) { settleBriefly(); continue; }
      // 连续读取失败：优先从 .bak 恢复，其次才用默认空进度
      if (!cache && recoverFromBackup()) return load();
      if (!cache) cache = defaultProgress();
      cacheMtimeMs = 0;
    }
  }
  return cache;
}

function persist() {
  fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
  const tmp = STORE_PATH + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  // 先留一份 .bak：万一原子替换在异常挂载/掉电下丢失，也还能找回上一版进度
  try {
    if (fs.existsSync(STORE_PATH)) fs.copyFileSync(STORE_PATH, STORE_PATH + '.bak');
  } catch { /* 备份失败不影响主流程 */ }
  fs.renameSync(tmp, STORE_PATH);
  // 记录写后 mtime，防止 load() 把自己的写入误判为外部变更而重读
  try { cacheMtimeMs = fs.statSync(STORE_PATH).mtimeMs; } catch { /* noop */ }
}

// 进度文件丢失/损坏时从 .bak 恢复（兜底数据安全网）。
// 只在主文件缺失或无法解析时才恢复，且校验备份自身可解析——避免把坏数据搬回来。
export function recoverFromBackup() {
  const bak = STORE_PATH + '.bak';
  let data = null;
  try { data = JSON.parse(fs.readFileSync(bak, 'utf8')); } catch { return false; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

  // 主文件已能正常解析：不覆盖（幂等保护）
  try {
    JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
    return false;
  } catch { /* 主文件缺失或损坏，继续恢复 */ }

  try {
    fs.mkdirSync(path.dirname(STORE_PATH), { recursive: true });
    const tmp = `${STORE_PATH}.restore.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, STORE_PATH);
    cache = null;
    return true;
  } catch {
    return false;
  }
}

export function getProgress() {
  return structuredClone(load());
}


export function mutate(fn) {
  const current = load();
  const draft = structuredClone(current);
  fn(draft);
  cache = draft;
  persist();
  return getProgress();
}

export function loadCourses() {
  const raw = fs.readFileSync(COURSES_PATH, 'utf8');
  return JSON.parse(raw);
}

export function findCourse(courseId) {
  return loadCourses().courses.find((c) => c.id === courseId) || null;
}

function todayStr(now = new Date()) {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function today(now = new Date()) {
  return todayStr(now);
}

export function touchActivity(draft, now = new Date()) {
  const t = todayStr(now);
  const stats = draft.stats;
  if (stats.today !== t) {
    const yesterday = todayStr(new Date(now.getTime() - 86400000));
    stats.streak = stats.lastActive === yesterday ? stats.streak + 1 : 1;
    stats.lastActive = t;
    stats.today = t;
    stats.todayCount = 0;
  }
  stats.todayCount += 1;
}
