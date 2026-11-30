import fs from 'node:fs';
import { accountFile } from './account-context';
import path from 'node:path';
import { RUNTIME_DIR, COURSES_PATH } from '../paths';
import type { FsrsCard, LegacyReviewState } from '@langrock/shared';

// 课程进度 JSON 的落盘位置：默认 <repo>/var/course/progress.json（经 ../paths 的
// RUNTIME_DIR 推出仓库根），PROGRESS_STORE_PATH 可整体覆写（测试/隔离部署用）。
const STORE_PATH = process.env.PROGRESS_STORE_PATH
  ? path.resolve(process.env.PROGRESS_STORE_PATH)
  : path.join(RUNTIME_DIR, 'progress.json');

/** 复习条目：FSRS 卡或存量 Leitner 形态（grade/isDue/masteryOf 均兼容）。 */
export type ReviewState = Partial<FsrsCard & LegacyReviewState> & { submissionIds?: string[] };

/** 单课成绩条目（lessons[id]）。 */
export interface LessonEntry {
  courseId: string;
  score: number;
  completedAt?: string;
  submissionIds?: string[];
}

/** 生词簿条目（phrases[]）。 */
export interface PhraseEntry {
  id: string;
  text?: string;
  lessonId?: string;
  addedAt?: string;
}

/** 视频跟读会话（videoSessions[]）。 */
export interface VideoSessionEntry {
  videoId: string;
  courseId: string;
  rewatchCompleted?: boolean;
  updatedAt?: string;
  createdAt?: string;
}

export interface ProgressStats {
  streak: number;
  lastActive: string | null;
  xp: number;
  dailyGoal: number;
  today: string | null;
  todayCount: number;
}

export interface ProgressSettings {
  hints: boolean;
  speechRate: number;
  voiceURI: string | null;
  difficulty: string;
  kanaMode: string;
  tone: string;
  ttsVoices: Record<string, string>;
}

/** 进度文件全量形态；历史文件可能缺字段，读取时与默认值合并。 */
export interface ProgressData {
  version: number;
  lessons: Record<string, LessonEntry>;
  phrases: PhraseEntry[];
  review: Record<string, ReviewState>;
  videoSessions: VideoSessionEntry[];
  stats: ProgressStats;
  settings: ProgressSettings;
}

/** 课程内容里的一屏（intro/speak 必有 text，choice 必有 prompt/options/answer）。 */
export interface CourseScreen {
  type: string;
  scene?: string;
  text?: string;
  phonetic?: string;
  prompt?: { kind?: string; text?: string };
  options?: Array<{ scene?: string }>;
  answer?: number;
}

export interface CourseLesson {
  id: string;
  title?: string;
  supplemental?: boolean;
  screens?: CourseScreen[];
}

export interface CourseUnit {
  id: string;
  title?: string;
  kind?: 'core' | 'book';
  level?: string;
  lessons?: CourseLesson[];
}

export interface Course {
  id: string;
  name?: string;
  nativeName?: string;
  flag?: string;
  speechLang?: string;
  tagline?: string;
  accent?: string;
  units?: CourseUnit[];
  stories?: unknown[];
}

export interface CoursesFile {
  comment?: string;
  courses: Course[];
}

function defaultProgress(): ProgressData {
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
    settings: { hints: true, speechRate: 0.75, voiceURI: null, difficulty: 'easy', kanaMode: 'standard', tone: 'neutral', ttsVoices: {} },
  };
}

interface ProgressCache {
  file: string;
  data: ProgressData | null;
  mtime: number;
  text: string | null;
}

// Operations are synchronous. Keep the most recently used file cached and reload
// from disk on identity changes. Backups and retry state follow the same file.
let recent: ProgressCache | undefined;
function currentStore(): ProgressCache {
  const file = accountFile(STORE_PATH);
  if (recent?.file !== file) recent = { file, data: null, mtime: 0, text: null };
  return recent;
}

// ─── persist() 的落盘记账（F-13） ───────────────────────────────────────────
// var/ 在 WSL 的 /mnt/c 跨 OS 挂载盘（9p/drvfs）上，单次 fs 原语的中位数就要
// 3–12 ms（量化见 scripts/bench-settings-write.ts）。旧的 persist() 一次要做
// 6 次 fs 操作（mkdir + write tmp + exists + copy .bak + rename + stat），
// 实测中位数 ~25–55 ms，占掉整个「设置类写请求」的绝大部分。
// 下面这个记账变量的作用是**只砍掉确定无谓的 fs 操作**，不削弱任何数据安全性：
//
//   lastPersistedText：上一次真正落盘成功（rename 返回）的序列化文本。
//
// 为什么安全（逐条对应 persist() 里的判断）：
//   · 「内容没变就整次跳过」——磁盘上已经一字不差地躺着这份内容（上一次成功
//     落盘写的就是它），再写一遍只是把同样的字节换一次 inode；tmp+rename 的
//     原子性保证的是「不会写坏」，不是「必须写」。跳过之后 cacheMtimeMs 仍等于
//     上次落盘后的 mtime，load() 的缓存一致性判断完全不受影响。
//     唯一的漏洞是「磁盘上其实没有这份内容」——文件被外部删掉/写坏时。那种情况
//     load() 会连续 3 次 stat/read/parse 失败并作废这个记账（见 load()），
//     逼下一次 mutate() 完整重写一遍，不会出现「内存有、磁盘没有」。
//   · 「.bak 仍每次内容变化都留，但改成从内存写」——.bak 的语义是「紧邻的上一版」，
//     这点一个字没变（sync.test.ts 的「写入留 .bak，主文件丢失时可从备份恢复」
//     正是断言这一点），变的是拿到上一版的方式：旧实现 copyFileSync(主→bak) 是
//     「读一遍主文件再写一遍 bak」，而上一版文本本来就在内存里，直接写少一次读。
//     进程刚起来、内存里还没有上一版时（重启后第一次写）才回落成磁盘 copy，
//     与旧实现逐字等价。
//     刻意不做「按时间节流 .bak」：那样 .bak 最多陈旧 N 秒，属于实打实降低
//     恢复粒度，也会改掉上面那条测试断言的行为，不做。
//   · 「保留 rename 后的 statSync」——load() 用 cacheMtimeMs 判断「文件是否被外部
//     改动」（BUG-04）。去掉它会让 cacheMtimeMs 停在写入前的旧值，下一次 load()
//     必然误判成外部改动而重读+重解析整份 JSON，省 3 ms 反手赔进去更多，还多一次
//     磁盘读。所以这里刻意不动。


// 绝大多数写请求里目录都已经存在（上一次写刚建过），而 mkdirSync(recursive) 在
// /mnt/c 上也要 ~5 ms。改成「先写，遇到 ENOENT 再补建目录重试一次」：目录真的被
// 外部删掉时，行为与旧实现（先 mkdir 再写）完全一致，其他错误照旧往外抛。
function writeFileEnsuringDir(file: string, text: string): void {
  try {
    fs.writeFileSync(file, text);
  } catch (err) {
    if ((err as NodeJS.ErrnoException | null)?.code !== 'ENOENT') throw err;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
}

// 挂载瞬时抖动（WSL/网络盘）会让 stat/read 偶发 ENOENT：短暂让出后重试，
// 避免把一次读失败误判成「文件丢失」而退回默认进度（那会覆盖真实数据）。
function settleBriefly(ms = 25) {
  try {
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
  } catch { /* 环境不允许时放弃等待，直接进入下一次尝试 */ }
}

const TRANSIENT_FS_CODES = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN']);

function isTransientFsError(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null | undefined)?.code;
  return typeof code === 'string' && TRANSIENT_FS_CODES.has(code);
}

// A first read can legitimately precede the first save. Confirm both paths
// independently of the failed stat/read: a transient ENOENT on a real file,
// a dangling link or an inaccessible backup still needs the normal retries.
function progressFilesAbsent(file: string): boolean {
  try {
    return !fs.lstatSync(file, { throwIfNoEntry: false })
      && !fs.lstatSync(file + '.bak', { throwIfNoEntry: false });
  } catch {
    return false;
  }
}

function load(mode: 'read' | 'mutate', allowBackup = true): ProgressData {
  const store = currentStore();
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const stat = fs.statSync(store.file);
      // 文件被外部修改（手动编辑/另一进程）时自动重载，避免内存缓存陈旧（BUG-04）
      if (store.data && stat.mtimeMs === store.mtime) return store.data;
      const raw = fs.readFileSync(store.file, 'utf8');
      const parsed: ProgressData = JSON.parse(raw);
      store.data = { ...defaultProgress(), ...parsed };
      store.mtime = stat.mtimeMs;
      return store.data;
    } catch (err) {
      if (mode === 'read' && attempt === 0 && !store.data
          && (err as NodeJS.ErrnoException)?.code === 'ENOENT' && progressFilesAbsent(store.file)) {
        // Keep an unseen file uncached so a later save or backup is visible.
        return defaultProgress();
      }
      if (attempt < 2) { settleBriefly(); continue; }
      // 连续读取失败：优先从 .bak 恢复一次（allowBackup 防止磁盘持续不可读时无限递归），其次用默认空进度
      if (allowBackup && !store.data && recoverFromBackup()) return load(mode, false);
      if (!store.data) store.data = defaultProgress();
      store.mtime = 0;
      // 走到这里说明 stat/read/parse 全数失败——文件可能已经不在了（挂载抖动、
      // 被外部删掉、写坏了）。作废 persist() 的「内容没变就跳过」记账，
      // 逼下一次 mutate() 做一次完整落盘把文件重新写回来；
      // 否则一次空 mutate 就会让磁盘上继续不存在进度文件（内存有、磁盘没有）。
      // 代价是零额外 fs 操作：这个分支本来就是异常路径。
      store.text = null;
    }
  }
  // 兜底分支已保证 cache 非空；这里仅为让类型收窄，运行期不可达
  return store.data ?? defaultProgress();
}

function persist(progress: ProgressData) {
  const store = currentStore();
  const text = JSON.stringify(progress, null, 2);
  // (a) 内容与上一次成功落盘的完全一致：整次跳过。磁盘上已是这份内容，
  // 再写只是重复一次 tmp+rename；缓存一致性也不受影响（cacheMtimeMs 仍指向
  // 这份内容的落盘时间）。典型触发：设置页重复保存同一组值、重复添加已存在的短语。
  if (text === store.text) return;

  const tmp = store.file + '.tmp';
  const bak = store.file + '.bak';
  // 先留一份 .bak：万一原子替换在异常挂载/掉电下丢失，也还能找回上一版进度。
  // 上一版文本就在内存里（= 上一次 rename 成功时写出去的那份），直接写比
  // copyFileSync(主→bak) 少一次「读主文件」；两者落地的内容完全一致。
  // 重启后第一次写时内存里还没有上一版，才回落成旧的「从磁盘 copy」。
  try {
    if (store.text !== null) {
      writeFileEnsuringDir(bak, store.text);
    } else if (fs.existsSync(store.file)) {
      fs.copyFileSync(store.file, bak);
    }
  } catch { /* 备份失败不影响主流程 */ }

  // Windows / 杀软 / WSL 挂载盘偶发 EPERM / EBUSY：有限次退避重试，最终失败时清理残留 .tmp
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      writeFileEnsuringDir(tmp, text);
      fs.renameSync(tmp, store.file);
      lastErr = null;
      break;
    } catch (err) {
      lastErr = err;
      if (attempt < 2 && isTransientFsError(err)) {
        settleBriefly(25 * (attempt + 1));
        continue;
      }
      try { fs.rmSync(tmp, { force: true }); } catch { /* noop */ }
      throw err;
    }
  }
  if (lastErr) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* noop */ }
    throw lastErr;
  }

  // 只有 rename 成功才更新记账：中途抛错时下一次调用必须重试完整落盘
  store.text = text;
  // 记录写后 mtime，防止 load() 把自己的写入误判为外部变更而重读
  try { store.mtime = fs.statSync(store.file).mtimeMs; } catch { /* noop */ }
}

// 进度文件丢失/损坏时从 .bak 恢复（兜底数据安全网）。
// 只在主文件缺失或无法解析时才恢复，且校验备份自身可解析——避免把坏数据搬回来。
export function recoverFromBackup() {
  const store = currentStore();
  const bak = store.file + '.bak';
  let data = null;
  try { data = JSON.parse(fs.readFileSync(bak, 'utf8')); } catch { return false; }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return false;

  // 主文件已能正常解析：不覆盖（幂等保护）
  try {
    JSON.parse(fs.readFileSync(store.file, 'utf8'));
    return false;
  } catch { /* 主文件缺失或损坏，继续恢复 */ }

  try {
    fs.mkdirSync(path.dirname(store.file), { recursive: true });
    const tmp = `${store.file}.restore.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, store.file);
    store.data = null;
    return true;
  } catch {
    return false;
  }
}

export function getProgress(): ProgressData {
  return structuredClone(load('read'));
}


export function mutate(fn: (draft: ProgressData) => void): ProgressData {
  const current = load('mutate');
  const draft = structuredClone(current);
  fn(draft);
  persist(draft);
  currentStore().data = draft;
  return getProgress();
}

let publishedCourses: { stamp: string; data: CoursesFile } | undefined;
export function loadCourses(): CoursesFile {
  const stat = fs.statSync(COURSES_PATH);
  const stamp = [stat.ino, stat.ctimeMs, stat.size].join(':');
  if (publishedCourses?.stamp !== stamp) {
    publishedCourses = { stamp, data: JSON.parse(fs.readFileSync(COURSES_PATH, 'utf8')) };
  }
  return publishedCourses.data;
}

export function findCourse(courseId: string): Course | null {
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

export function touchActivity(draft: ProgressData, now = new Date()) {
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
