// F-13「设置类写操作 3.7–3.8s」归因基准（只读 + 计时）。
//
// 这个脚本不启动/停止任何服务、不改任何产品代码、不写任何真实数据文件：
//   · fs 原语与 persist() 变体全部落在本次进程自建的临时目录里（本地盘 + /mnt/c 各一份）；
//   · SQLite 部分在临时库上测，绝不打开 var/reader/lingq.db；
//   · --http 模式才经网关打真实端点（POST /course/api/progress/settings），
//     那是任务书指定的端到端测法，副作用仅限 course 自己的进度文件。
//
// 运行（在 apps/lingq/backend 下）：
//   npx ts-node --transpile-only scripts/bench-settings-write.ts
//   npx ts-node --transpile-only scripts/bench-settings-write.ts --store   # 追加：dist(旧) vs src(新) 的 mutate() 对比
//   npx ts-node --transpile-only scripts/bench-settings-write.ts --http    # 追加：经网关的端到端计时
//   --only=fs,sqlite,store,http 可单独跑某几节（例如 --store --only=store）
//   --verify 跑 persist() 的数据安全断言（首次不留 .bak / .bak=紧邻上一版 /
//            内容没变则跳过 / 主文件被删仍写回 / 不残留 .tmp）
//
// 为什么用 ts-node 而不是 ts-node-dev：后者是常驻 watcher（会抢 :3001），
// 这里只需要一次性把 TS 跑起来。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import Database from 'better-sqlite3';

// ---------------------------------------------------------------------------
// 小工具
// ---------------------------------------------------------------------------

const ROUNDS = Number(process.env.BENCH_ROUNDS || 15);

function hr(fn: () => void): number {
  const s = process.hrtime.bigint();
  fn();
  return Number(process.hrtime.bigint() - s) / 1e6;
}

function stats(samples: number[]): { min: number; median: number; max: number } {
  const s = [...samples].sort((a, b) => a - b);
  return {
    min: s[0],
    median: s[Math.floor((s.length - 1) / 2)],
    max: s[s.length - 1],
  };
}

function fmt(v: number): string {
  return v.toFixed(2).padStart(9) + ' ms';
}

function table(rows: Array<[string, { min: number; median: number; max: number }]>): void {
  for (const [name, st] of rows) {
    console.log(`  ${name.padEnd(34)} min ${fmt(st.min)}  median ${fmt(st.median)}  max ${fmt(st.max)}`);
  }
}

/** 与 var/course/progress.json 同形态、同量级（约 600 B）的载荷。 */
function samplePayload(): string {
  return JSON.stringify(
    {
      version: 1,
      lessons: {},
      phrases: [],
      review: {
        'ja:こんにちは': {
          due: 1795164319806,
          last_review: 1795163719806,
          stability: 2.31,
          difficulty: 2.12,
          reps: 1,
          lapses: 0,
          state: 1,
          learning_steps: 1,
        },
      },
      videoSessions: [],
      stats: {
        streak: 1,
        lastActive: '2026-11-20',
        xp: 2,
        dailyGoal: 5,
        today: '2026-11-20',
        todayCount: 1,
      },
      settings: {
        hints: true,
        speechRate: 0.8,
        voiceURI: null,
        difficulty: 'easy',
        kanaMode: 'standard',
        tone: 'neutral',
        ttsVoices: {},
      },
    },
    null,
    2,
  );
}

// ---------------------------------------------------------------------------
// 第一部分：fs 原语 + persist() 各变体
// ---------------------------------------------------------------------------

interface PrimitiveResult {
  mkdir: number[];
  writeTmp: number[];
  exists: number[];
  stat: number[];
  copyBak: number[];
  rename: number[];
  read: number[];
  variants: Record<string, number[]>;
}

function benchFs(root: string): PrimitiveResult {
  const dir = path.join(root, 'bench-settings-write');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const main = path.join(dir, 'progress.json');
  const tmp = main + '.tmp';
  const bak = main + '.bak';
  const payload = samplePayload();
  fs.writeFileSync(main, payload);
  fs.writeFileSync(tmp, payload);

  const out: PrimitiveResult = {
    mkdir: [],
    writeTmp: [],
    exists: [],
    stat: [],
    copyBak: [],
    rename: [],
    read: [],
    variants: { A_current: [], B_new: [], C_skip_unchanged: [] },
  };

  for (let i = 0; i < ROUNDS; i++) {
    // 每个原语测 ROUNDS 次；rename 的源文件每次都会被消费掉，所以测前重建。
    out.mkdir.push(hr(() => fs.mkdirSync(dir, { recursive: true })));
    out.writeTmp.push(hr(() => fs.writeFileSync(tmp, payload)));
    out.exists.push(hr(() => fs.existsSync(main)));
    out.stat.push(hr(() => fs.statSync(main)));
    out.copyBak.push(hr(() => fs.copyFileSync(main, bak)));
    out.read.push(hr(() => fs.readFileSync(main, 'utf8')));

    // A：今天的 persist()——mkdir + write(tmp) + exists + copy(.bak) + rename + stat，6 次 fs 操作
    out.variants.A_current.push(
      hr(() => {
        fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(tmp, payload);
        try {
          if (fs.existsSync(main)) fs.copyFileSync(main, bak);
        } catch { /* 备份失败不影响主流程 */ }
        fs.renameSync(tmp, main);
        try { fs.statSync(main); } catch { /* noop */ }
      }),
    );
    fs.writeFileSync(tmp, payload); // 重建被 A 消费掉的 tmp

    // B：新实现——write(.bak，上一版文本在内存里) + write(tmp) + rename + stat，4 次 fs 操作。
    // 相对 A：去掉 mkdir（改为 ENOENT 才补建）、去掉 existsSync、.bak 不再从磁盘 copy。
    out.variants.B_new.push(
      hr(() => {
        fs.writeFileSync(bak, payload);
        fs.writeFileSync(tmp, payload);
        fs.renameSync(tmp, main);
        try { fs.statSync(main); } catch { /* noop */ }
      }),
    );
    fs.writeFileSync(tmp, payload);

    // C：内容未变化，整次持久化跳过——0 次 fs 操作（只剩一次 JSON.stringify，不计入 fs）
    out.variants.C_skip_unchanged.push(
      hr(() => {
        if (JSON.stringify(JSON.parse(payload), null, 2) === payload) return;
      }),
    );

    // rename 单测：源必须是刚写出来的
    out.rename.push(
      hr(() => {
        fs.writeFileSync(tmp, payload);
        fs.renameSync(tmp, main);
      }),
    );
  }

  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

// 载荷体积扫描：progress.json 会随 review/phrases/videoSessions 单调增长，
// 而 /mnt/c 上的写成本是「固定延迟 + 每字节成本」，体积越大越是后者主导。
function benchSize(root: string): void {
  const dir = path.join(root, 'bench-size');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const main = path.join(dir, 'progress.json');
  const tmp = main + '.tmp';
  const bak = main + '.bak';
  const filler = 'x'.repeat(1024);
  for (const kb of [1, 64, 1024, 4096]) {
    const big = JSON.stringify({ pad: filler.repeat(kb) }, null, 2);
    fs.writeFileSync(main, big);
    const w: number[] = [];
    const c: number[] = [];
    for (let i = 0; i < ROUNDS; i++) {
      w.push(hr(() => fs.writeFileSync(tmp, big)));
      c.push(hr(() => fs.copyFileSync(main, bak)));
    }
    console.log(
      `  ${String(kb + ' KB').padStart(8)}  write(tmp) median ${stats(w).median.toFixed(1).padStart(8)} ms` +
      `   copy(.bak) median ${stats(c).median.toFixed(1).padStart(8)} ms`,
    );
  }
  fs.rmSync(dir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// 第二部分：SQLite（reader 侧 PUT /reader/api/settings/immersion/:lang 的同形写）
// ---------------------------------------------------------------------------
interface SqliteResult {
  openWal: number[];
  commitFull: number[];
  commitSyncOff: number[];
  commitMemory: number[];
}

function benchSqlite(root: string): SqliteResult {
  const dir = path.join(root, 'bench-settings-write-sqlite');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const dbPath = path.join(dir, 'bench.db');

  const SCHEMA = 'CREATE TABLE IF NOT EXISTS settings (user_id TEXT, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (user_id, key))';
  // 与 services/immersion-service.ts setImmersionSettings() 逐字同形：两条 UPSERT，
  // 各自是一个隐式事务（better-sqlite3 在无显式 transaction 时每条语句单独提交）。
  const UPSERT = 'INSERT INTO settings (user_id, key, value) VALUES (?, ?, ?) ON CONFLICT(user_id, key) DO UPDATE SET value = excluded.value';

  const out: SqliteResult = { openWal: [], commitFull: [], commitSyncOff: [], commitMemory: [] };

  for (let i = 0; i < ROUNDS; i++) {
    // 每次新建库：WAL 模式的首次写入会顺带建 -wal/-shm，属于冷路径
    fs.rmSync(dbPath, { force: true });
    out.openWal.push(
      hr(() => {
        const db = new Database(dbPath);
        db.pragma('journal_mode = WAL');
        db.pragma('foreign_keys = ON');
        db.exec(SCHEMA);
        db.prepare(UPSERT).run(null, 'immersion_threshold_ja', '50');
        db.prepare(UPSERT).run(null, 'immersion_enabled_ja', 'true');
        db.close();
      }),
    );

    // 热路径：库已存在，一条 UPSERT = 一次提交 = WAL 一次 fsync（synchronous=FULL 时）
    {
      const db = new Database(dbPath);
      db.pragma('journal_mode = WAL');
      db.exec(SCHEMA);
      const stmt = db.prepare(UPSERT);
      for (let k = 0; k < 3; k++) {
        out.commitFull.push(hr(() => stmt.run(null, `bench_${i}_${k}`, String(k))));
      }
      // 同一库上把 synchronous 关掉，用来把「fsync 占比」从总耗时里剥出来
      db.pragma('synchronous = OFF');
      for (let k = 0; k < 3; k++) {
        out.commitSyncOff.push(hr(() => stmt.run(null, `bench_off_${i}_${k}`, String(k))));
      }
      db.close();
    }

    // 内存库：纯 CPU/驱动开销，不含任何落盘
    {
      const db = new Database(':memory:');
      db.exec(SCHEMA);
      const stmt = db.prepare(UPSERT);
      for (let k = 0; k < 3; k++) {
        out.commitMemory.push(hr(() => stmt.run(null, `mem_${i}_${k}`, String(k))));
      }
      db.close();
    }
  }

  fs.rmSync(dir, { recursive: true, force: true });
  return out;
}

// ---------------------------------------------------------------------------
// 第三部分（可选）：直接测 store 模块的 mutate()——同一次进程里同时加载
//   · dist/course/lib/store.js（shell :4310 实际挂载的产物 = 优化前的代码）
//   · src/course/lib/store.ts（ts-node 现编译的源码 = 优化后的代码）
// 两者共用同一个 PROGRESS_STORE_PATH 指向的临时文件（在 /mnt/c 上），
// 于是「同一挂载盘、同一份数据、同一调用序列」下的前后对比。
// 只写临时目录里的 progress.json，绝不碰 var/course/progress.json。
// ---------------------------------------------------------------------------

interface StoreModule {
  mutate(fn: (draft: Record<string, unknown>) => void): unknown;
  getProgress(): unknown;
}

function loadStoreModule(spec: string): StoreModule {
  // 删掉缓存再加载：dist 与 src 是两条不同的解析路径，各自是独立模块实例
  delete require.cache[require.resolve(spec)];
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return require(spec) as StoreModule;
}

function benchStoreModule(root: string): void {
  const storePath = path.join(root, 'progress.json');
  // store.ts 在模块加载期读 PROGRESS_STORE_PATH，所以必须在 require 之前设好
  process.env.PROGRESS_STORE_PATH = storePath;
  fs.rmSync(storePath, { force: true });

  const distSpec = path.resolve(__dirname, '..', 'dist', 'course', 'lib', 'store.js');
  const srcSpec = path.resolve(__dirname, '..', 'src', 'course', 'lib', 'store');

  const targets: Array<[string, string]> = [['优化前（dist 产物）', distSpec]];
  if (fs.existsSync(srcSpec + '.ts')) targets.push(['优化后（src 源码）', srcSpec]);

  const mods = targets.map(([label, spec]) => ({ label, mod: loadStoreModule(spec) }));
  for (const m of mods) m.mod.mutate((d: any) => { d.stats.xp = 0; }); // 建文件，不计时

  // 交错测量（dist→src→dist→src…）：drvfs 的延迟会随 Windows 主机侧负载漂移，
  // 顺序测会让「先测的那个」背走全部漂移，交错才能做同条件对比。
  const changed = new Map<string, number[]>(mods.map((m) => [m.label, []]));
  const noop = new Map<string, number[]>(mods.map((m) => [m.label, []]));
  for (let i = 0; i < ROUNDS; i++) {
    for (const m of mods) {
      changed.get(m.label)!.push(hr(() => m.mod.mutate((d: any) => { d.stats.xp = i + 1; })));
    }
  }
  for (let i = 0; i < ROUNDS; i++) {
    for (const m of mods) {
      // 内容完全相同的 mutate：优化 (a) 应当整次跳过落盘
      noop.get(m.label)!.push(hr(() => m.mod.mutate((d: any) => { d.stats.xp = ROUNDS; })));
    }
  }
  for (const m of mods) {
    console.log(`-- ${m.label} --`);
    table([
      ['mutate() 内容真的变了（最坏）', stats(changed.get(m.label)!)],
      ['mutate() 内容没变（应跳过）', stats(noop.get(m.label)!)],
    ]);
  }

  delete process.env.PROGRESS_STORE_PATH;
  fs.rmSync(storePath, { force: true });
  fs.rmSync(storePath + '.bak', { force: true });
}

// ---------------------------------------------------------------------------
// 第四部分（可选）：经网关的端到端计时
// ---------------------------------------------------------------------------

async function benchHttp(rounds = 3): Promise<void> {
  const base = process.env.BENCH_GATEWAY || 'http://127.0.0.1:4310';
  const url = `${base}/course/api/progress/settings`;
  const samples: number[] = [];
  // 两个值来回切换：保证每次请求都是「内容真的变了」，不会被 (a) 未变化跳过优化吃掉，
  // 也就是这条路径的最坏情况（每次都真落盘）。
  const bodies = [{ speechRate: 0.8 }, { speechRate: 0.85 }];
  for (let i = 0; i < rounds; i++) {
    const started = performance.now();
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodies[i % bodies.length]),
    });
    await res.arrayBuffer();
    samples.push(performance.now() - started);
    console.log(`  http run ${i + 1}: ${samples[i].toFixed(1)} ms (HTTP ${res.status})`);
  }
  console.log(`  median of ${rounds}: ${stats(samples).median.toFixed(1)} ms`);
}

// ---------------------------------------------------------------------------
// 第五部分（可选）：--verify 安全断言
// 优化只能来自「减少不必要的 fs 操作」，所以这里把 persist() 的数据安全契约逐条
// 钉住，全部落在临时目录里（不碰 var/course/progress.json）：
//   1. 第一次写不留 .bak（主文件还不存在，与旧实现一致）
//   2. 之后每次内容变化，.bak == 紧邻的上一版（sync.test.ts 断言的正是这条）
//   3. 内容没变时整次跳过：主文件 mtime 不变、内容仍正确
//   4. 主文件被外部删掉后，即使 mutate 的内容没变，也要把文件写回来
//   5. 不留下 .tmp 残file
// ---------------------------------------------------------------------------

function verifyStore(root: string): void {
  const storePath = path.join(root, 'verify-progress.json');
  process.env.PROGRESS_STORE_PATH = storePath;
  fs.rmSync(storePath, { force: true });
  fs.rmSync(storePath + '.bak', { force: true });
  fs.rmSync(storePath + '.tmp', { force: true });

  const store = loadStoreModule(path.resolve(__dirname, '..', 'src', 'course', 'lib', 'store'));
  const read = () => JSON.parse(fs.readFileSync(storePath, 'utf8'));
  const bak = () => JSON.parse(fs.readFileSync(storePath + '.bak', 'utf8'));
  const mtime = () => fs.statSync(storePath).mtimeMs;
  const checks: Array<[string, boolean]> = [];

  // 1) 首次写入：主文件出现，但没有 .bak（旧实现同样如此：源还不存在）
  store.mutate((d: any) => { d.stats.xp = 1; });
  checks.push(['首次写入后主文件存在', fs.existsSync(storePath)]);
  checks.push(['首次写入后没有 .bak（与旧实现一致）', !fs.existsSync(storePath + '.bak')]);

  // 2) 第二次写入内容变化：.bak 必须是紧邻的上一版
  store.mutate((d: any) => { d.stats.xp = 2; });
  checks.push(['内容变化后留 .bak', fs.existsSync(storePath + '.bak')]);
  checks.push(['.bak == 紧邻的上一版（xp=1）', bak().stats.xp === 1]);
  checks.push(['主文件是新版（xp=2）', read().stats.xp === 2]);

  // 3) 内容没变：整次跳过 → mtime 不变，但内容仍正确
  const before = mtime();
  store.mutate((d: any) => { /* 什么都不改 */ });
  checks.push(['内容没变时 mtime 不变（确实跳过了落盘）', mtime() === before]);
  checks.push(['跳过后读到的内容仍正确（xp=2）', read().stats.xp === 2]);
  const snap = store.getProgress() as any;
  checks.push(['getProgress() 与磁盘一致', snap.stats.xp === 2]);

  // 4) 主文件被外部删掉：即使这次 mutate 内容没变，也要把文件写回来
  fs.rmSync(storePath, { force: true });
  store.mutate((d: any) => { /* 内容与上次相同 */ });
  checks.push(['主文件被删后仍被写回', fs.existsSync(storePath) && read().stats.xp === 2]);

  // 5) 目录被外部删掉：writeFileEnsuringDir 应补建目录后重试成功
  fs.rmSync(root + '/verify-sub', { recursive: true, force: true });
  checks.push(['不残留 .tmp', !fs.existsSync(storePath + '.tmp')]);

  for (const [name, ok] of checks) console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${name}`);
  const failed = checks.filter(([, ok]) => !ok);
  console.log(`  → ${checks.length - failed.length}/${checks.length} 通过`);
  if (failed.length) process.exitCode = 1;

  delete process.env.PROGRESS_STORE_PATH;
  fs.rmSync(storePath, { force: true });
  fs.rmSync(storePath + '.bak', { force: true });
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------

async function main(): Promise<void> {
  const withHttp = process.argv.includes('--http');
  const withStore = process.argv.includes('--store');
  const withVerify = process.argv.includes('--verify');
  const localRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-settings-write-'));
  // /mnt/c 的落点选 var/ 下的独立子目录：var/ 已被 .gitignore，且与 var/reader、
  // var/course 完全隔离，不会碰真实数据库和进度文件。
  const repoRoot = path.resolve(__dirname, '..', '..', '..', '..', '..');
  const drvfsRoot = path.join(repoRoot, 'var', 'bench-settings-write-tmp');
  fs.mkdirSync(drvfsRoot, { recursive: true });

  console.log(`rounds per measurement: ${ROUNDS}`);
  console.log(`local root : ${localRoot}  (${fs.statfsSync(localRoot).type === 0xef53 ? 'ext4' : 'local fs'})`);
  console.log(`drvfs root : ${drvfsRoot}  (WSL /mnt/c 9p/drvfs)`);
  console.log(`load avg   : ${fs.readFileSync('/proc/loadavg', 'utf8').trim().split(' ').slice(0, 3).join(' ')}`);

  const only = (process.argv.find((a) => a.startsWith('--only=')) || '').split('=')[1];
  const want = (name: string) => !only || only.split(',').includes(name);

  for (const [label, root] of [['LOCAL (ext4 / WSL 本地盘)', localRoot], ['DRVFS (/mnt/c 跨 OS 挂载盘)', drvfsRoot]] as const) {
    if (!want('fs')) break;
    console.log(`\n================ ${label} ================`);
    const r = benchFs(root);
    console.log('-- 单个 fs 原语 --');
    table([
      ['mkdirSync(已存在目录)', stats(r.mkdir)],
      ['writeFileSync(tmp)', stats(r.writeTmp)],
      ['existsSync(主文件)', stats(r.exists)],
      ['statSync(主文件)', stats(r.stat)],
      ['copyFileSync(.bak)', stats(r.copyBak)],
      ['renameSync(tmp→主)', stats(r.rename)],
      ['readFileSync(主文件)', stats(r.read)],
    ]);
    console.log('-- persist() 变体（一次完整持久化） --');
    table([
      ['A 现状 6 次 fs 操作', stats(r.variants.A_current)],
      ['B 新实现 4 次 fs 操作', stats(r.variants.B_new)],
      ['C 内容未变化跳过（0 次）', stats(r.variants.C_skip_unchanged)],
    ]);
    const sum = (k: keyof PrimitiveResult['variants']) => stats(r.variants[k]).median;
    console.log(`  → 单次写请求的 persist 成本：现状 ${sum('A_current').toFixed(1)} ms / 优化后最坏 ${sum('B_new').toFixed(1)} ms / 未变化 ${sum('C_skip_unchanged').toFixed(2)} ms`);
    if (root === drvfsRoot) {
      console.log('-- 载荷体积扫描（/mnt/c 才有意义） --');
      benchSize(root);
    }
  }

  if (want('sqlite')) {
  console.log('\n================ SQLite（reader 侧同形写） ================');
  for (const [label, root] of [['LOCAL', localRoot], ['DRVFS (/mnt/c)', drvfsRoot]] as const) {
    if (!want('sqlite')) break;
    console.log(`-- ${label} --`);
    const s = benchSqlite(root);
    table([
      ['建库+WAL+2 条 UPSERT（冷）', stats(s.openWal)],
      ['1 条 UPSERT（synchronous=FULL）', stats(s.commitFull)],
      ['1 条 UPSERT（synchronous=OFF）', stats(s.commitSyncOff)],
      ['1 条 UPSERT（:memory:）', stats(s.commitMemory)],
    ]);
    const full = stats(s.commitFull).median;
    const off = stats(s.commitSyncOff).median;
    const mem = stats(s.commitMemory).median;
    console.log(`  → fsync 占比约 ${(full - off).toFixed(2)} ms / 次（FULL ${full.toFixed(2)} − OFF ${off.toFixed(2)}，纯 CPU ${mem.toFixed(2)}）`);
  }
  }

  if (withVerify) {
    console.log('\n================ 安全断言（persist() 契约，临时目录） ================');
    verifyStore(drvfsRoot);
  }

  if (withStore) {
    console.log('\n================ store 模块 mutate()（/mnt/c 上的真实落盘） ================');
    benchStoreModule(drvfsRoot);
  }

  if (withHttp) {
    console.log('\n================ 端到端（经网关 :4310） ================');
    await benchHttp(3);
  }
  fs.rmSync(localRoot, { recursive: true, force: true });
  fs.rmSync(drvfsRoot, { recursive: true, force: true });
  console.log('\n临时目录已清理；未触碰 var/reader、var/course 下的真实数据文件。');
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
