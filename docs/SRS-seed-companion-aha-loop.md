# 系统需求规格说明书：词友陪伴与啊哈时刻——种子词成长系统（Seed Companion & Aha Loop）

> **文档编号**：SRS-SEED-COMPANION-v1.0
> **上游 PRD**：[`docs/PRD-seed-companion-aha-loop.md`](./PRD-seed-companion-aha-loop.md)
> **关联基线**：[`SRS-progressive-reading-and-ai-closure.md`](./SRS-progressive-reading-and-ai-closure.md)（既有不变量与信号体系基线）· [`ARCHITECTURE.md`](./ARCHITECTURE.md)（B-1~B-10 只读遵循）
> **适用边界**：iPad 轻阅读器（`/ipad/`，主载体）、Web 阅读器（`/reader/`，v1.0 收窄范围见 SEED-REQ-16）、后端 `/reader/api/*` 与 SQLite 词库。
> **核心定位**：把结案带走的种子词升级为可见、可期待、可收集的词友；以 `ripe(w)` 重逢窗口调度「啊哈时刻」；以词友记（lineage）沉淀成长叙事；在不破坏既有结案事务不变量的前提下，形成「阅读 → 带走 → 重逢 → 秒懂 → 更想读」的内啡肽闭环。
> **需求规模**：24 条系统需求（SEED-REQ-01 ~ SEED-REQ-24），覆盖 PRD FR-01 ~ FR-15 全部功能需求条目。

---

## 1. 系统边界与种子词数据流架构

系统在既有「信号采集 → 三路分流 → 原子结案 → 四维回流」管线之上，新增一条**词友生命周期轨道**：

```mermaid
flowchart TB
    subgraph Client["前端（iPad /ipad/ 主载体，Web /reader/ v1.0 收窄）"]
        C_CARRY["结案带走<br/>carryOverWords（默认 3，硬顶 5）"]
        C_MARK["老熟人纸面标记<br/>data-seed=1 + 悬停/气泡溯源"]
        C_AHA["秒懂判定<br/>视线掠过 + 600ms 静默确认 + 三否决"]
        C_QUEUE["待发事件队列<br/>localStorage（隐私模式降级内存）"]
        C_JOURNAL["词友记二级页<br/>陪伴中 / 已收服"]
        C_TRIGGER["触发体系<br/>词友在等你横幅 + 可升级徽章"]
    end

    subgraph API["网关与阅读 API（/reader/api/*）"]
        EP_SEEDS["GET /lessons/:id/seeds"]
        EP_CAPTURE["POST /seeds/capture"]
        EP_COMP["GET /seeds/companions"]
        EP_COMMIT["POST /lessons/:id/closure/commit（扩展）"]
        EP_SUM["GET /lessons/summary（扩展 awaitingSeeds）"]
    end

    subgraph Engine["后端种子引擎（seed-service.ts 新建 + closure-service.ts 改造）"]
        STATE["词友状态机<br/>carried→awaiting→reunion→(captured|consolidating)→reunion；retired 静默退场"]
        RIPE["ripe(w) 重逢窗口<br/>p75(G(w))*2 + consolidating 冷却 2 篇 + SEED_RETIRE_AFTER=8"]
        TRIAGE["种子选择增强<br/>struggle 加权 + 跨篇复发间隔预测"]
        RECON["复习路径对账<br/>vocabulary/review 清零 seed_priority 同步 seed_state"]
    end

    subgraph Persistence["持久化（SQLite lingq.db）"]
        WORDS["words 新增列<br/>seed_state / seed_carried_at / seed_met_count"]
        JOURNAL["seed_journal 词友记表<br/>+ idx_seed_journal_user"]
        AHA["aha_events 事件表<br/>+ idx_aha_events_user_time"]
        CLOSURE["lesson_closures<br/>不可变快照（只追加）"]
        METRICS["指标聚合<br/>aha_per_active_week / capture_rate / weekly_aha_learners 等"]
    end

    C_CARRY --> EP_COMMIT
    EP_COMMIT --> STATE
    STATE --> WORDS
    STATE --> JOURNAL
    EP_SEEDS --> RIPE
    RIPE --> WORDS
    EP_SEEDS --> C_MARK
    EP_CAPTURE --> STATE
    C_AHA --> EP_CAPTURE
    C_AHA -.离线/失败.-> C_QUEUE
    C_QUEUE -.下次 commit 补账.-> EP_COMMIT
    EP_COMMIT -.补账.-> AHA
    EP_COMMIT -.补账.-> JOURNAL
    EP_COMP --> JOURNAL
    EP_COMP --> WORDS
    EP_COMP --> C_JOURNAL
    EP_SUM --> WORDS
    EP_SUM --> C_TRIGGER
    STATE -.读.-> CLOSURE
    AHA --> METRICS
    JOURNAL --> METRICS
    CLOSURE --> METRICS
    TRIAGE --> STATE
    RECON --> STATE
```

**轨道边界（与基线 SRS 的关系）**：本 SRS 不改变 Stage 1/2/3 状态机、三路分流（silentPass / parked / carryOver）基本语义、四维理解度回流与全部既有不变量（第 2 章）；仅在其上叠加词友状态字段、词友记/事件表、ripe 窗口算法、啊哈兑付与触发体系。两条 fluent 晋升路径——`commitLessonClosure` 的 `silentPass isSeedHit` 分支与 `POST /seeds/capture`——必须写出完全一致的字段组（SEED-REQ-02），避免 `ripe(w)` 判定与词库真实状态漂移。

---

## 2. 系统不变量（Invariants）

以下不变量全部继承自基线 SRS 与 PRD 第 10 章，**本 SRS 的任何需求不得违反**；每条需求的验收标准中显式引用了相关项。

| ID | 不变量 | 说明 |
|---|---|---|
| INV-S01 | **零 `review_records`** | 词友的 carry / reunion / capture / 补账全链路绝对禁止写入 `review_records`；种子写入必须绕开 `ensureReviewRecord`，不得复用 `updateWordStatus` 的 SRS 副作用路径。`review_records` 仅响应用户显式存义或手工设级。 |
| INV-S02 | **`lesson_closures` 不可变快照** | 结案行只 INSERT 不 UPDATE；lineage 只经 `seed_journal` / `aha_events` 追加重建，capture 与补账均不得修改既有 closure 行。 |
| INV-S03 | **多用户隔离** | 所有种子表读写一律 `COALESCE(user_id,'')=COALESCE(?,'')` 写法，兼容匿名/legacy NULL 行；词库隔离沿用 `withCourseOwner`。 |
| INV-S04 | **VITEST 磁盘隔离守卫** | `process.env.VITEST` 为真且未显式设置数据目录时跳过磁盘旁路写入，既有 Vitest 套件零文件副作用。 |
| INV-S05 | **结案事务既有性质** | `closed_at` 单调、`lesson_catalog_revision` bump 使书架 summary 游标失效（409）、零 SRS 膨胀——全部延续。 |
| INV-S06 | **每条 fluent 晋升只归因一条路径** | 同一词同一结案内不得同时出现在 `silentPass` 晋升与 capture 两条路径造成双写；两条路径写出的 `level`/`fluency_stage`/`seed_priority`/`seed_state`/`seed_met_count` 字段组必须一致。 |
| INV-S07 | **稀缺闸门** | 每篇默认带走 3 颗（`SEED_DEFAULT_PER_LESSON=3`）、硬顶 5（`SEED_MAX_PER_LESSON=5`）；每词一生一次 capture；每页至多 1 次 toast 级兑付。 |
| INV-S08 | **零负向触发** | retired 静默退场不通知、不扣除、不制造损失感；文案铁律：不用外部积分句式，始终指向「你和它的关系」。 |

---

## 3. 数据模型增量

### 3.1 `words` 表新增字段（PRD §8.1；SEED-REQ-01）

| 字段 | 类型 | 约束/默认 | 说明 |
|---|---|---|---|
| `seed_state` | TEXT | 默认 NULL，**不设数据库层 CHECK** | 六态白名单 `carried\|awaiting\|reunion\|consolidating\|captured\|retired`，由服务端校验（沿用 `seed_priority` 等新列无约束的既有风格） |
| `seed_carried_at` | TEXT | 默认 NULL | 带走时间（ISO 8601），供「M月D日」展示 |
| `seed_met_count` | INTEGER NOT NULL DEFAULT 0 | — | 重逢计数（「第 N 篇」） |

迁移要求：`schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 与 `database.ts` `runMigration` 的 `tableColumns('words')` 探测 + `ALTER TABLE ADD COLUMN` 双侧一致、幂等；`closure-service.ts` 的 `WordDbRow`、`loadUserWordsMap`、`findWordStmt` SELECT 列表须同步包含新字段。存量 `seed_priority>0` 的行 `seed_state` 保持 NULL，由对账逻辑回填，不阻塞启动（见 SEED-REQ-10）。

### 3.2 新表 `seed_journal`（词友记，PRD §8.2；SEED-REQ-03）

```sql
CREATE TABLE IF NOT EXISTS seed_journal (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  word TEXT NOT NULL,
  language TEXT NOT NULL,
  origin_lesson_id TEXT NOT NULL,
  origin_sentence TEXT,
  carried_at TEXT NOT NULL,
  reunion_lesson_id TEXT,
  reunion_at TEXT,
  captured_at TEXT,
  reunion_count INTEGER NOT NULL DEFAULT 0,
  state TEXT NOT NULL DEFAULT 'carrying'
);
CREATE INDEX IF NOT EXISTS idx_seed_journal_user ON seed_journal(COALESCE(user_id,''), language, carried_at DESC);
```

### 3.3 新表 `aha_events`（啊哈事件流，PRD §8.3；SEED-REQ-05）

```sql
CREATE TABLE IF NOT EXISTS aha_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  word TEXT NOT NULL,
  language TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  page_index INTEGER NOT NULL,
  reunion_count INTEGER NOT NULL,
  channel TEXT NOT NULL,           -- 'toast' | 'silent'
  fired_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_aha_events_user_time ON aha_events(COALESCE(user_id,''), fired_at DESC);
```

两表均须纳入 `database.ts` 的 `USER_SCOPED_TABLES`，使 `hasUnclaimedData` / `claimLegacyData` / `countBusinessRecords` 覆盖 legacy 单用户数据认领与升级验收计数。`channel` 白名单（`toast|silent`）由服务端校验。

### 3.4 词友生命周期状态机（PRD §3.1；SEED-REQ-02）

```mermaid
stateDiagram-v2
    [*] --> Carried : "结案被选中带走（≤3/篇）"
    Carried --> Awaiting : "带走篇阅读会话结束（隔 ≥1 篇）"
    Awaiting --> Reunion : "在另一篇相遇（纸面老熟人标记）"
    Awaiting --> Retired : "连续 SEED_RETIRE_AFTER=8 篇未重逢（静默）"
    Reunion --> Captured : "无摩擦扫过（驻留≥3s 且未查词）→ 啊哈！"
    Reunion --> Consolidating : "重逢时查了词（不惩罚，巩固期）"
    Consolidating --> Reunion : "下次重逢（再隔 2 篇冷却）"
    Captured --> [*] : "晋升 fluent、写入词友记、退出种子池"
    Retired --> [*] : "转为普通 recognizable 词"
```

| 状态 | 触发 | 持久化（`words`） | 学习者可见 |
|---|---|---|---|
| `carried` | 结案带走 | `seed_priority=1.0, seed_lesson_id, seed_context, seed_state='carried', seed_carried_at` | 抽屉带走芯片 + 原句 |
| `awaiting` | 带走篇阅读会话结束 | `seed_state='awaiting'`（不清 `seed_priority`/`seed_lesson_id`/`seed_context`） | 书架横幅「N 个词友在等你」 |
| `reunion` | ripe 后在非结识篇出现 | `seed_state='reunion', seed_met_count+1` | 纸面淡标记 + 悬停/气泡溯源 |
| `captured` | 啊哈确认 | `level=3, fluency_stage='fluent', seed_priority=0, seed_state='captured'` + `seed_journal` 条目 | 亮起→淡出动效 + toast |
| `consolidating` | 重逢时查词 | `seed_state='consolidating'`（不降 level、不清 `seed_priority`） | 气泡：「这个词你 {M月D日} 在《X》见过」 |
| `retired` | 连续 `SEED_RETIRE_AFTER=8` 篇未重逢 | `seed_state='retired', seed_priority=0` | 无（静默） |

非法迁移（如 `captured→reunion`、`awaiting→captured` 未经 reunion）必须由纯函数状态迁移校验拒绝。

---

## 4. 算法规格

### 4.1 重逢窗口 `ripe(w)`（PRD §3.2；SEED-REQ-07）

设词 `w` 的历史跨篇出现间隔序列 `G(w)`（按 `lesson_tokens` 聚合的实际篇距）：

```
ripe(w) = (自带走后已阅读篇数 >= 1)                 // 检索需有点费力：合意困难
       AND (自带走后已阅读篇数 <= p75(G(w)) * 2)   // 但大概率还在遗忘曲线内
       AND (w 未处于 consolidating 冷却期内)        // 刚查过词的词不给重逢
```

- **「已阅读篇数」凭证**：以该用户 `closed_at > seed_carried_at` 的 `lesson_closures` 计数为准（结案是唯一持久阅读信号）；
- **同篇判定**：`seed_lesson_id === 当前 lessonId`（篇距 0）判 not ripe；
- **consolidating 冷却**：重逢查词后需再隔 2 篇才重新 ripe；
- **空历史兜底**：`G(w)` 为空/仅一篇时有确定性默认窗口，不抛错；
- **退休阈值**：连续 `SEED_RETIRE_AFTER=8` 篇未重逢判 retired（SEED-REQ-24），常量可配置（PRD §13-2 按 retired 率回调）；
- **性能约束**：ripe 计算走词级查询 + `lesson_tokens` 聚合，不得调用 `previewLessonClosure` / `computeFocusBlockers` 全篇重算。

### 4.2 秒懂判定五条（PRD §3.3；SEED-REQ-17）

一次「啊哈」事件 `AhaEvent(w, lesson, page)` 当且仅当全部满足：

1. `w` 处于 `awaiting`/`consolidating` 态且 `ripe(w)` 为真；
2. `w` 所在句**未被点句译**（`translatedSentences` 不含该句；**主动点译与 `preloadSinglePage` 自动预加载的译文须区分**，预加载译文不计入否决）；
3. 本次会话中 `w` **未被查词、未被展开完整词卡**（`lookedUpWords` 不含该词）；
4. 所在页驻留 `>= MIN_PAGE_DWELL_MS (3000ms)` 或页内发生过真实交互（既有 SIG-EXP 门控，防翻页机）；
5. `w` 尚未被收服过（每词一生一次）。

触发时机：视线掠过 + `AHA_CONFIRM_DELAY=600ms` 静默确认（600ms 内有点词/查词/译句/回滚等反向操作则取消）；不依赖离开页面触发；返回书架（`showScreen('library')`）与 `visibilitychange hidden` 路径不丢失已累计 dwell；滚动监听须 passive + rAF 节流。

### 4.3 兑付频度与稀缺（PRD §4.3；SEED-REQ-18）

- 每页至多 1 次 toast 级兑付；同页第二个起 `channel='silent'` 只记词友记，不连放 toast；
- 同一会话内连续两次 aha 间隔 `< 90s`，第二次降级 `silent`；
- 动效层 z-index 须高于 closure-modal（60）且低于 toast（80）。

### 4.4 有效存档判定 `effectiveClosure`（PRD §6.5；SEED-REQ-12）

一次结案仅当以下任一成立才为有效（三者可分别独立触发）：

1. `silent_exposures` 有新增；
2. 真有词晋升或降级；
3. 带走词集合发生变化。

原样重复结案返回 `effectiveClosure: false`，不产生任何进度；该值驱动护栏指标 `duplicate_closure_rate`。

### 4.5 Stage 晋级 BOSS 战（PRD §7；SEED-REQ-21）

- Δ 阈值分级：Stage 1→2 为 `Δ ≥ 0.15`，Stage 2→3 为 `Δ ≥ 0.25`（替换 `computeLocalRevisitMetrics` 单一 `REVISIT_DELTA_THRESHOLD=0.15`）；
- 复用 `gist-quiz.ts` 1 题中文主旨：1→2 须答对 1 题；2→3 须答对 1 题且自评阶段与系统推荐一致（或连续两篇各答对 1 题）；
- 答错不惩罚不清零，文案「主线还没完全抓住，过两天再来」；书架徽章只显示系统评定 Stage，自评仅作气泡小字。

### 4.6 指标口径（PRD §11；SEED-REQ-06 / SEED-REQ-23）

| 指标 | 口径 | 目标带 |
|---|---|---|
| `weekly_aha_learners`（北极星） | 周内 ≥1 次 aha 的去重活跃学习者数 | — |
| `seed_reunion_rate` | 带走词在 10 篇内重逢的比例 | ≥ 60% |
| `capture_rate` | 重逢中无摩擦扫过即收服的比例 | 40–70% |
| `aha_per_active_week` | 每活跃周 aha 次数（按活跃周定义可复现） | 中位 1.5–3 |
| `closure_to_next_read_rate` | 结案后 48h 内开启新一篇 | ≥ 55% |
| `revisit_upgrade_rate` | Stage 1 结案篇最终升级到 2/3 | ≥ 30% |
| `duplicate_closure_rate` | `effectiveClosure=false` 占比 | 监控 ≥ 5% 即说明入口设计有问题 |
| `post_closure_abandon_rate` | 结案后 14 天未回访 | 不升即健康 |

聚合 SQL 一律 `COALESCE(user_id,'')` 隔离，走 `idx_aha_events_user_time`；以可单测的聚合函数（输入 db + 时间窗，输出数值）或导出脚本交付，看板 UI 本身不在 v1.0 硬性范围。

---

## 5. HTTP 接口契约（挂于 `/reader/api`，经 requireSameOrigin + requireSession + requireAuth）

| 方法 | 路径 | 职责 | 关键入参 / 出参 |
|---|---|---|---|
| `POST` | `/seeds/capture` | 啊哈即时确认：单事务内置 `level=3`/`fluent`、`seed_priority=0`、`seed_state='captured'`、更新 `seed_met_count`，写 `seed_journal` + `aha_events`；幂等；事务尾 bump `lesson_catalog_revision` | Body: `{word, lessonId, pageIndex, metCount}`<br>Res: `{captured:true, lineage}` \| `{captured:false, reason}` |
| `GET` | `/seeds/companions?language=&state=` | 词友记列表（含 lineage），`state ∈ carrying\|captured`（carrying 覆盖 awaiting/reunion/consolidating）；默认按收服时间倒序；非法 state 返 400 | Res: `{items:[{word, language, state, originLessonId, originLessonTitle, originSentence, carriedAt, reunionCount, reunionLessonId?, reunionAt?, capturedAt?}]}` |
| `GET` | `/lessons/:id/seeds` | 下发本篇 ripe 词友，驱动「老熟人」标记与悬停文案；只返 ripe 词（冷却/超窗/同篇不下发） | Res: `{lessonId, seeds:[{word, seedState, seedCarriedAt, seedMetCount, seedContext?, seedLessonId, originLessonTitle?}]}` |
| `POST` | `/lessons/:id/closure/commit` | **扩展**：默认带走 3（`SEED_DEFAULT_PER_LESSON=3`，`SEED_MAX_PER_LESSON=5` 不变）；响应增返 `effectiveClosure: boolean`；请求体扩展待发 aha 事件数组（离线补账，SEED-REQ-11） | Res 增返: `effectiveClosure: boolean` |
| `GET` | `/lessons/summary` | **扩展**：条目增返 `awaitingSeeds: number`（该用户陪伴中词友数，批量单次聚合） | Res 条目增返: `awaitingSeeds: number` |

`/reader/api` 与 `/api` 双前缀均可用；`server.ts` 的分流正则或新路由模块须覆盖 `/seeds/*` 与 `/lessons/:id/seeds`。

---

## 6. 需求规格正文

> 编号规则：SEED-REQ-NN 对应上游 PRD 第 14 章拆解索引 FR-XX；验收标准（AC）为可验证条款；测试要点指向最小可复现检查。

### SEED-REQ-01 · `words` 表种子字段迁移（seed_state / seed_carried_at / seed_met_count）

- **PRD 依据**：§8.1 ｜ **FR**：FR-02 ｜ **优先级**：P0 ｜ **复杂度**：S ｜ **依赖**：无
- **描述**：在 `words` 表新增 `seed_state TEXT`、`seed_carried_at TEXT`、`seed_met_count INTEGER NOT NULL DEFAULT 0`（PRD §8.1），遵循既有幂等迁移写法：`schema.sql` 的 `CREATE TABLE IF NOT EXISTS` 与 `database.ts` `runMigration` 的 `tableColumns('words')` 探测 + `ALTER TABLE ADD COLUMN` 双侧保持一致（沿用 `database.ts:288-313` 的 `fluency_stage`/`seed_priority` 系列写法）。`seed_state` 不在数据库层设 CHECK（沿用 `seed_priority` 等新列无约束的既有风格），六态白名单 `carried|awaiting|reunion|consolidating|captured|retired` 由服务端校验。不得改动既有不变量（INV-S01~S05）。
- **数据模型**：
  - `words.seed_state TEXT`（NULL 默认，服务端白名单六态）
  - `words.seed_carried_at TEXT`（ISO 8601 时间，供「M月D日」展示）
  - `words.seed_met_count INTEGER NOT NULL DEFAULT 0`（「第 N 篇」计数）
- **涉及文件**：`apps/lingq/backend/src/db/schema.sql`、`apps/lingq/backend/src/db/database.ts`、`apps/lingq/backend/src/services/closure-service.ts`
- **验收标准**：
  1. 全新库 `getDatabase()` 后 `words` 表含三列且默认值为 `seed_state=NULL`、`seed_carried_at=NULL`、`seed_met_count=0`；`schema.sql` 的 `words` CREATE TABLE 与 PRD §8.1 逐字一致。
  2. 对已存在库重复执行 `runMigration` 不抛错、不重复加列（幂等，与 `lesson_tokens`/`lessons`/`words` 既有 ALTER 模式一致）。
  3. 存量 `seed_priority>0` 的 carried 词迁移后 `seed_state` 为 NULL，不参与 ripe 判定（由对账逻辑回填，不阻塞启动）。
  4. `closure-service.ts` 的 `WordDbRow`（:64-76）、`loadUserWordsMap`（:226-238）、`findWordStmt`（:1278-1281）SELECT 列表含新字段，既有查询行为不变。
  5. 既有测试套件（`closure-service.test.ts`、`v3-release-lock.test.ts` 等）全绿，无回归。
- **测试要点**：`database.test.ts` 构造缺三列的旧 `words` 表临时库 → `getDatabase()` → `PRAGMA table_info(words)` 断言三列存在；同 dbPath 两次 `getDatabase()`/`closeDatabase()` 循环后列数不变；存量行默认值断言。

### SEED-REQ-02 · 词友生命周期状态机服务（6 态迁移与持久化映射）

- **PRD 依据**：§3.1 ｜ **FR**：FR-02 ｜ **优先级**：P0 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-01
- **描述**：新建 `seed-service.ts` 实现 PRD §3.1 状态机：`carried→awaiting→reunion→(captured|consolidating)→reunion`，`retired` 静默退场。提供纯函数状态迁移（校验合法边）+ 统一持久化写入，使 `commitLessonClosure` 的 carryOver/silentPass、`/seeds/capture`、复习对账全部复用同一组字段写入，保证两条 fluent 晋升路径（silentPass isSeedHit 分支与 capture）写出的 `level`/`fluency_stage`/`seed_priority`/`seed_state`/`seed_met_count` 完全一致，避免 `ripe(w)` 判定与词库真实状态漂移。
- **数据模型**：
  - 状态迁移表：`carried`/`awaiting`/`reunion`/`consolidating`/`captured`/`retired` → 目标态
  - 每态对应 `words` 字段写入集合（`level, fluency_stage, seed_priority, seed_state, seed_carried_at, seed_met_count`）
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`（新建）、`apps/lingq/backend/src/services/closure-service.ts`、`apps/lingq/backend/src/types/index.ts`
- **验收标准**：
  1. `carried→awaiting`：带走篇阅读会话结束置 `seed_state='awaiting'`，不清 `seed_priority`/`seed_lesson_id`/`seed_context`。
  2. reunion 相遇事件：`seed_state='reunion'` 且 `seed_met_count+1`。
  3. captured：`level=3`、`fluency_stage='fluent'`、`seed_priority=0`、`seed_state='captured'`，与 `closure-service.ts` silentPass 晋升 SQL（level=3/fluent/seed_priority=0）字段组一致。
  4. consolidating：重逢时查词仅置 `seed_state='consolidating'`，不降 level、不清 `seed_priority`（不惩罚）。
  5. retired：`seed_state='retired'`、`seed_priority=0`，无任何通知/扣除副作用。
  6. 非法迁移（`captured→*`、`retired→*`）抛错拒绝；`awaiting/consolidating → captured` 合法（capture 事务内自动补齐相遇语义：`seed_met_count+1`、途经 `reunion` 再落 `captured`），与 PRD §3.3 条件 1 及 SEED-REQ-09 口径一致。
  7. 所有写入使用 `COALESCE(user_id,'')=COALESCE(?,'')` 隔离写法，兼容匿名/legacy NULL 行。
- **测试要点**：全状态迁移矩阵单测（含每条合法边与代表性非法边）；capture 路径与 silentPass 路径写出的字段集合一致性断言（同词分别走两条路径结果相同）；legacy NULL user_id 行与匿名行的隔离断言。

### SEED-REQ-03 · `seed_journal` 词友记表与迁移

- **PRD 依据**：§8.2 ｜ **FR**：FR-03 ｜ **优先级**：P0 ｜ **复杂度**：S ｜ **依赖**：无
- **描述**：按 PRD §8.2 新建 `seed_journal` 表（id, user_id, word, language, origin_lesson_id, origin_sentence, carried_at, reunion_lesson_id, reunion_at, captured_at, reunion_count, state）+ 索引 `idx_seed_journal_user(COALESCE(user_id,''), language, carried_at DESC)`；`schema.sql` 与 `database.ts` 双侧 `CREATE TABLE/INDEX IF NOT EXISTS` 一致；将 `seed_journal` 纳入 `database.ts` `USER_SCOPED_TABLES`（:17-32），使 `hasUnclaimedData` / `claimLegacyData` / `countBusinessRecords` 覆盖新表（legacy 单用户数据认领与升级验收计数不漏）。
- **数据模型**：
  - `seed_journal(id TEXT PK, user_id TEXT, word, language, origin_lesson_id, origin_sentence, carried_at, reunion_lesson_id, reunion_at, captured_at, reunion_count INTEGER DEFAULT 0, state TEXT DEFAULT 'carrying')`
  - `idx_seed_journal_user(COALESCE(user_id,''), language, carried_at DESC)`
- **涉及文件**：`apps/lingq/backend/src/db/schema.sql`、`apps/lingq/backend/src/db/database.ts`
- **验收标准**：
  1. 新库含 `seed_journal` 表与 `idx_seed_journal_user` 索引，列与默认值符合 PRD §8.2（逐字一致，state 默认 `'carrying'`）。
  2. `USER_SCOPED_TABLES` 包含 `seed_journal`；`claimLegacyData` 能把 `user_id IS NULL` 的旧行认领给新用户。
  3. `countBusinessRecords` 输出包含 `seed_journal` 计数。
  4. 重复迁移不报错（索引 IF NOT EXISTS）。
- **测试要点**：建表与索引存在性断言（`PRAGMA`/`sqlite_master`）；`USER_SCOPED_TABLES` 覆盖性测试（legacy 认领、验收计数）。

### SEED-REQ-04 · GET /reader/api/seeds/companions 词友记查询（含 lineage）

- **PRD 依据**：§5.3、§9 ｜ **FR**：FR-03 ｜ **优先级**：P0 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-03
- **描述**：词友记列表接口：`state ∈ carrying|captured`（PRD §9）；carrying 覆盖 awaiting/reunion/consolidating，captured 对应已收服；条目含词、结识篇 + 原句、重逢篇序列、收服日期、「第 N 篇」计数（PRD §5.3）；默认按收服时间倒序；language 过滤；全部查询走 `COALESCE(user_id,'')` 隔离；挂在既有 closure router 或新 seeds router，经 `requireSameOrigin + requireSession + requireAuth` 三层。
- **API**：`GET /reader/api/seeds/companions?language=&state=carrying|captured` → `{items:[{word, language, state, originLessonId, originLessonTitle, originSentence, carriedAt, reunionCount, reunionLessonId?, reunionAt?, capturedAt?}]}`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/server.ts`、`apps/lingq/backend/src/types/index.ts`
- **验收标准**：
  1. 空库返回 `{items:[]}`，不抛错。
  2. carrying 条目含 `originLessonId`/`originSentence`/`carriedAt`/`seedMetCount`/`state`；captured 条目另含 `reunionLessonId`/`reunionAt`/`capturedAt`/`reunionCount`。
  3. 跨用户隔离：A 用户的词友不出现在 B 用户响应中（含 legacy NULL 行场景）。
  4. language 参数过滤生效；state 参数非法值返回 400。
  5. lineage 数据来源为 `seed_journal`（唯一真相源）+ `words.seed_*`；**重逢篇序列**由 `aha_events` 同词记录按 `fired_at` 推导（取最近 3 次，字段 `recentReunions[]`），`reunionLessonId/reunionAt` 取首次重逢；不新造平行状态，禁止再从 `lesson_closures` 平行推算。
- **测试要点**：双用户隔离测试（`createUser` 两个账号，互相不可见）；state/language 过滤与非法参数 400；lineage 字段完整性（captured 条目四段齐全）。

### SEED-REQ-05 · `aha_events` 事件表与迁移

- **PRD 依据**：§8.3 ｜ **FR**：FR-04 ｜ **优先级**：P0 ｜ **复杂度**：S ｜ **依赖**：无
- **描述**：按 PRD §8.3 新建 `aha_events` 表（id, user_id, word, language, lesson_id, page_index, reunion_count, channel, fired_at）+ 索引 `idx_aha_events_user_time(COALESCE(user_id,''), fired_at DESC)`；`schema.sql` 与 `database.ts` 双侧一致；纳入 `USER_SCOPED_TABLES`。`channel` 取值 `'toast'|'silent'`，白名单在服务端校验。
- **数据模型**：
  - `aha_events(id TEXT PK, user_id TEXT, word, language, lesson_id, page_index INTEGER, reunion_count INTEGER, channel TEXT, fired_at TEXT)`
  - `idx_aha_events_user_time(COALESCE(user_id,''), fired_at DESC)`
- **涉及文件**：`apps/lingq/backend/src/db/schema.sql`、`apps/lingq/backend/src/db/database.ts`
- **验收标准**：
  1. 新库含 `aha_events` 表与 `idx_aha_events_user_time` 索引，列与 PRD §8.3 逐字一致。
  2. `USER_SCOPED_TABLES` 包含 `aha_events`（认领/验收计数覆盖）。
  3. channel 值白名单在服务端校验（toast|silent）。
  4. 重复迁移幂等。
- **测试要点**：建表/索引断言；`USER_SCOPED_TABLES` 覆盖；channel 白名单单测。

### SEED-REQ-06 · aha 指标聚合查询（aha_per_active_week 等）

- **PRD 依据**：§11 ｜ **FR**：FR-04 ｜ **优先级**：P2 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-05
- **描述**：基于 `aha_events`/`seed_journal`/`lesson_closures` 实现 PRD §11 指标聚合：`aha_per_active_week`（中位 1.5–3 健康带）、`capture_rate`（重逢中无摩擦收服比例 40–70%）、`seed_reunion_rate`（10 篇内重逢比例 ≥60%）、`weekly_aha_learners`（北极星）；聚合走 `idx_aha_events_user_time`；输出供 FR-15 看板与参数校准（`SEED_RETIRE_AFTER` 回调）。
- **数据模型**：指标定义：`aha_per_active_week` / `capture_rate` / `seed_reunion_rate` / `weekly_aha_learners`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/services/statistics-service.ts`
- **验收标准**：
  1. 各指标提供可单测的聚合函数（输入 db + 时间窗，输出数值）。
  2. `aha_per_active_week` 按活跃周定义可复现；`weekly_aha_learners` 统计周内 ≥1 次 aha 的去重学习者。
3. `seed_reunion_rate` = `carried_at` 后 10 篇结案内 `seed_journal.reunion_count>0` 的词 ÷ 全部带走词；`capture_rate` = `reunion_count>0` 的词中 `state='captured'` 的占比（口径写入函数注释，构造数据复现）。
  3. 聚合 SQL 使用 `COALESCE(user_id,'')` 隔离。
  4. 指标可由临时库 + 构造事件序列复现。
- **测试要点**：构造事件序列后各指标数值断言（含空数据边界）；时间窗边界（周切分）。

### SEED-REQ-07 · `ripe(w)` 重逢窗口算法

- **PRD 依据**：§3.2 ｜ **FR**：FR-06 ｜ **优先级**：P0 ｜ **复杂度**：L ｜ **依赖**：SEED-REQ-01、SEED-REQ-02
- **描述**：实现 PRD §3.2：`G(w)` 按 `lesson_tokens` 聚合该词跨篇实际出现序列得到篇距；`ripe(w) = 自带走后已阅读篇数 ≥1 AND ≤ p75(G(w))*2 AND 不在 consolidating 冷却期（重逢查词后需再隔 2 篇）`；consolidating 冷却与 `SEED_RETIRE_AFTER=8` 静默退场阈值。服务端「已阅读篇数」以该用户 `closed_at > seed_carried_at` 的 `lesson_closures` 为凭证（结案是唯一持久阅读信号）；p75 对空 `G(w)` 有默认窗口兜底；常量导出可配置（先以 8 篇上线，按 retired 率回调，PRD §13-2）。
- **数据模型**：
  - `G(w)`：词 w 的跨篇出现顺序（由 `lesson_tokens` 按篇聚合）
  - `p75(G(w))*2` 窗口上界；consolidating 冷却 = 2 篇；`SEED_RETIRE_AFTER=8`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/services/closure-service.ts`
- **验收标准**：
  1. 同篇出现（`seed_lesson_id === 当前 lessonId`）判定 not ripe。
  2. 篇距 0（带走篇当篇）not ripe；≥1 篇且 ≤ `p75(G(w))*2` 判 ripe；超窗 not ripe。
  3. consolidating 态词需再隔 2 篇才重新 ripe。
  4. `G(w)` 为空/仅一篇时有确定性兜底窗口，不抛错。
  5. `SEED_RETIRE_AFTER=8` 篇未重逢判定 retired（联动 SEED-REQ-24）。
  6. ripe 计算不调用 `previewLessonClosure` 全量重算（词级查询 + `lesson_tokens` 聚合）。
- **测试要点**：构造多篇语料（词在不同篇距出现）验证窗口上下边界；consolidating 冷却 2 篇精确断言；空历史兜底行为确定性；退休边界 8 篇。

### SEED-REQ-08 · GET /reader/api/lessons/:id/seeds 下发本篇 ripe 词友

- **PRD 依据**：§5.4、§9 ｜ **FR**：FR-06 ｜ **优先级**：P0 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-07
- **描述**：新接口下发本篇 ripe 词友，驱动「老熟人」纸面标记与悬停文案（PRD §9/§5.4）：每条含 word、seedState、seedCarriedAt（ISO，供 M月D日）、seedMetCount（第 N 篇）、seedContext、seedLessonId 与结识篇标题；只返 ripe 词（冷却/超窗/同篇不下发）；必须挂到既有 app 并经过 `requireSameOrigin + requireSession + requireAuth`；`server.ts` 的分流正则或新路由模块需覆盖 `/seeds/*` 与 `/lessons/:id/seeds`。
- **API**：`GET /reader/api/lessons/:id/seeds` → `{lessonId, seeds:[{word, seedState, seedCarriedAt, seedMetCount, seedContext?, seedLessonId, originLessonTitle?}]}`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/server.ts`、`apps/lingq/backend/src/types/index.ts`
- **验收标准**：
  1. 响应仅含 `ripe(w)` 为真的词；非 ripe（同篇/冷却/超窗/retired）不出现。
  2. 字段含生成「老熟人 · M月D日 在《结识篇》」与「第 N 篇」所需的全部数据。
  3. 跨用户隔离（COALESCE 写法），他人词友不可见。
  4. 性能：不触发 `computeFocusBlockers`/`previewLessonClosure` 全篇重算（可用查询计数或耗时断言）。
  5. 路由经三层中间件；`/reader/api` 与 `/api` 双前缀均可用。
- **测试要点**：ripe 边界词下发/不下发断言；隔离测试；字段完整性；无全量重算断言。

### SEED-REQ-09 · POST /reader/api/seeds/capture 幂等即时收服

- **PRD 依据**：§4.1、§9 ｜ **FR**：FR-05 ｜ **优先级**：P0 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-01、SEED-REQ-02、SEED-REQ-03、SEED-REQ-05、SEED-REQ-07
- **描述**：啊哈即时确认接口（PRD §4.1/§9）：单事务内置 `level=3`、`fluency_stage='fluent'`、`seed_priority=0`、`seed_state='captured'`、`seed_met_count` 更新，写 `seed_journal`（lineage），写 `aha_events`（channel）；返回 `{captured:true, lineage}`；按 `(COALESCE(user_id,''), word, language)` 幂等——同词二次请求返回 `{captured:false, reason}` 且不重复写事件/lineage；严禁写 `review_records`（INV-S01，不得复用 `updateWordStatus`/`ensureReviewRecord`）；不得 UPDATE `lesson_closures`（INV-S02，lineage 只经 `seed_journal`/`aha_events` 追加重建）；事务尾 bump `lesson_catalog_revision` 使书架 summary 游标失效（awaitingSeeds 一致性，PRD §9）。
- **API**：`POST /reader/api/seeds/capture {word, lessonId, pageIndex, metCount}` → `{captured:true, lineage}` | `{captured:false, reason}`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/server.ts`、`apps/lingq/backend/src/types/index.ts`
- **验收标准**：
  1. 事务后 `words` 行 `level=3`/`fluency_stage='fluent'`/`seed_priority=0`/`seed_state='captured'`。
  2. 幂等：同词二次请求返回 `{captured:false, reason}`，`aha_events`/`seed_journal` 无重复行。
  3. 全程零 `review_records` 写入（对比 capture 前后计数）。
  4. `lesson_closures` 行数不变、无 UPDATE。
  5. capture 后 `lesson_catalog_revision` +1，既有 summary cursor 再请求抛 409。
  6. 准入状态：`seed_state ∈ {awaiting, reunion, consolidating}` 且 `ripe(w)` 为真（awaiting 直捕时事务内补 reunion 相遇语义，见 SEED-REQ-02 AC6）；`retired`、`captured`、同篇（`seed_lesson_id === lessonId`）、非 ripe 一律拒绝（`{captured:false, reason}` 或 400）。
  7. 离线补账（SEED-REQ-11）与即时路径共用同一幂等去重，不产生重复事件。
- **测试要点**：幂等重复请求（同词两次，事件表计数不变）；零 `review_records` 断言；closure 快照不可变断言；revision bump + 409 游标失效断言；非 ripe 拒绝路径。

### SEED-REQ-10 · 复习路径 seed_state 对账与 review_records 隔离守卫

- **PRD 依据**：§3.1、§8.1 ｜ **FR**：FR-02 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-02
- **描述**：既有复习路径会静默改动种子字段：`vocabulary-service.updateWordStatus` 在 level≥4 时清 `seed_priority=0`，`review-service.applyReviewResult` 在 `consecutiveCorrect≥2` 且 `currentLevel≥4` 时同样清零；且两者在 level 2/3 时经 `ensureReviewRecord` 写 `review_records`。需要：① 清零 `seed_priority` 的同一事务/同一函数内同步 `seed_state`（captured 或 retired 语义），使种子池与词库不失同步；② 种子 carry/capture 写入必须绕开 `ensureReviewRecord`（INV-S01）。
- **涉及文件**：`apps/lingq/backend/src/services/vocabulary-service.ts`、`apps/lingq/backend/src/services/review-service.ts`、`apps/lingq/backend/src/services/seed-service.ts`
- **验收标准**：
  1. `markAsKnown`（`updateWordStatus level=4`）一个 carried 词后：`seed_priority=0` 且 `seed_state` 不再处于 carried/awaiting/reunion/consolidating。
  2. `applyReviewResult` 晋升至 level≥4 时同样对账 `seed_state`。
  3. commit/capture 全流程 `review_records` 计数不变（既有 closure-service 不写 `review_records` 的性质延续）。
  4. 对账失败不阻塞复习主流程（try/catch 或同事务回滚语义明确）。
5. **存量回填**：`database.ts` 迁移尾或 `seed-service` 首次初始化时，将 `seed_priority>0 且 seed_state IS NULL` 的存量 carried 词置 `seed_state='carried'`、`seed_carried_at` 取 `updated_at` 兜底；失败降级跳过且不阻塞启动（老用户种子词由此进入 awaiting/reunion 轨道，消除悬空依赖）。
- **测试要点**：`vocabulary-service.test.ts` / `review-service.test.ts` 扩展断言 `seed_state` 同步；`review_records` 计数前后一致断言。

### SEED-REQ-11 · iPad 待发事件队列与结案离线补账（双轨）

- **PRD 依据**：§4.1、§13-1 ｜ **FR**：FR-05 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-09
- **描述**：PRD §13-1 双轨制：capture 失败/离线时事件入客户端待发队列（localStorage 持久化，隐私模式写入失败降级内存队列），下次 closure commit 时随轨迹补账；服务端补账与即时 capture 共用 SEED-REQ-09 的幂等去重；补账成功后清除队列。trajectory 或 commit 请求体扩展待发 aha 事件字段；补账路径同样零 `review_records` 且不破坏 `lesson_closures` 不可变性。
- **API**：`POST /reader/api/lessons/:id/closure/commit`（请求体扩展待发 aha 事件数组，随既有 payload）
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/api.js`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/services/closure-service.ts`
- **验收标准**：
  1. 离线/失败 capture 事件进入 localStorage 队列，杀进程后仍在。
  2. commit 携带待发事件，服务端补写 `aha_events`/`seed_journal`；同词已即时收服时不重复（幂等）。
  3. 补账成功后队列清除；隐私模式（写入抛错）降级为内存队列且不崩溃。
  4. 补账写路径零 `review_records`、不 UPDATE 既有 closure。
  5. Web 端 v1.0 不参与即时 capture（§13-4），无此队列。
- **测试要点**：服务端补账幂等测试（即时+离线同词各一次，事件表一行）；前端队列持久化/降级路径评审（无自动化体系，见第 10 章开放问题）。

### SEED-REQ-12 · 结案改造：默认带走 3 颗 + effectiveClosure + carried 状态写入

- **PRD 依据**：§6.5、§9 ｜ **FR**：FR-11 ｜ **优先级**：P0 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-01、SEED-REQ-02
- **描述**：PRD §9/§6.5：新增常量 `SEED_DEFAULT_PER_LESSON=3`、`SEED_MAX_PER_LESSON=5`，将 `DEFAULT_CARRY_OVER_CAP` 由 4 改 3，并统一三处截断（`previewLessonClosure` 的 `slice(0, DEFAULT_CARRY_OVER_CAP)`、`commitLessonClosure` 的 `slice(0, MAX_CARRY_OVER_CAP)`、手动 `carryOverWords` 去重 break）；commit 响应增返 `effectiveClosure: boolean`（有效存档判定：`silent_exposures` 有新增 / 真有词晋升或降级 / 带走词集合变化）；carryOver 写入时落 `seed_state='carried'`、`seed_carried_at=ISO`、`seed_met_count=0`；iPad 抽屉默认全选在服务端只返 3 个时等价默认 3，index.html 静态「上限 5 个」文案改为动态上限。既有结案事务不变量（INV-S01~S05）全部延续。
- **数据模型**：`SEED_DEFAULT_PER_LESSON=3` / `SEED_MAX_PER_LESSON=5` 常量；effectiveClosure 判定三条件
- **API**：`POST /reader/api/lessons/:id/closure/commit` 响应增返 `effectiveClosure: boolean`
- **涉及文件**：`apps/lingq/backend/src/services/closure-service.ts`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/types/index.ts`、`shell/public/ipad/app.js`、`shell/public/ipad/index.html`
- **验收标准**：
  1. `preview.carryOver` 默认最多 3 条；`maxCarryOver` 仍为 5。
  2. 手动 `carryOverWords` 去重后截断上限 5（`deduped.length >= MAX_CARRY_OVER_CAP` break 行为保持）。
  3. `effectiveClosure` 三个条件可分别独立触发为 true；原样重复结案返回 false。
  4. 带走词写 `seed_state='carried'`/`seed_carried_at=ISO`/`seed_met_count=0`（既有 `seed_priority=1.0`/`seed_context`/`seed_lesson_id` 写入不变）。
  5. commit 响应含 `effectiveClosure` 字段；**显式同步更新既有用例**：`closure-service.test.ts:739-776`（top-4 carryOver 用例改 top-3、长度断言 4→3）与 `closure-service.ts:798` 注释，更新后既有 `closure.test.ts` / `closure-service.test.ts` 全绿（无静默破坏）。
  6. iPad index.html 带走区文案不再硬编码 5。
- **测试要点**：默认 3 颗断言（preview 与 commit 两条路径）；`effectiveClosure` 各分支单测（含原样重复结案 false）；carried 字段断言（`seed_state`/`seed_carried_at`/`seed_met_count`）；既有不变量回归（快照、closed_at 单调、revision）。

### SEED-REQ-13 · lessons/summary 增返 awaitingSeeds

- **PRD 依据**：§6.3、§9 ｜ **FR**：FR-11 ｜ **优先级**：P0 ｜ **复杂度**：S ｜ **依赖**：SEED-REQ-01、SEED-REQ-12
- **描述**：`GET /reader/api/lessons/summary` 条目增返 `awaitingSeeds: number`（PRD §9，书架「词友在等你」横幅数据源）：该用户处于 awaiting（陪伴中）态词友数，一次请求批量聚合（避免 N+1），`COALESCE(user_id,'')` 隔离；与 `lesson_catalog_revision` 游标失效通道保持一致（capture 使 awaitingSeeds 变化时 summary 游标失效）。
- **API**：`GET /reader/api/lessons/summary` 条目增返 `awaitingSeeds: number`
- **涉及文件**：`apps/lingq/backend/src/services/lesson-summary.ts`、`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/types/index.ts`
- **验收标准**：
  1. summary 每个条目含 `awaitingSeeds`（同一用户同一响应内数值一致，批量单次聚合）。
  2. `awaitingSeeds` 只统计该用户陪伴中词友（awaiting/reunion/consolidating 语义以 PRD §3.1 为准）。
  3. cursor revision 不匹配仍抛 `LessonCursorError(409)`。
  4. 匿名/legacy NULL 行场景不漏计。
- **测试要点**：聚合数值断言（构造 carried/awaiting/captured 混合词库）；隔离测试；cursor 409 回归。

### SEED-REQ-14 · 种子词选择增强（struggle 加权 + 跨篇复发间隔预测）

- **PRD 依据**：§3.2、§5.1 ｜ **FR**：FR-01 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-12
- **描述**：在既有 carryOver 打分（recognizable +3.0、轻查 +2.4、高频卡壳 +2.1、卡点 +1.6、复现 +min(2.0, readFreq*0.5)，阈值 score≥1.5 或 lookupCountSession>0）基础上增强：struggle 加权（本次查词/展开/句译摩擦强度）与跨篇复发间隔预测（用 `lesson_tokens` 历史出现估计该词在未来语料的重逢概率，优先「即将重逢」的词）；新权重项可配置；选择结果仍受默认 3 颗/硬顶 5 约束；与 silentPass/parked 的 familyKey 三向互斥分区不得破坏（silentByFamily 中 willPromoteToFluent 的同族词仍排除出 carryOver）。
- **涉及文件**：`apps/lingq/backend/src/services/closure-service.ts`、`apps/lingq/backend/src/services/seed-service.ts`
- **验收标准**：
  1. 既有打分行为不回归（`closure-service.test.ts` 既有 carryOver 用例全绿）。
  2. 新增 struggle 权重与复发预测项可独立配置/关闭。
  3. 候选与 silentPass/parked 仍按 familyKey 严格互斥去重。
  4. 默认输出 ≤3 颗。
- **测试要点**：既有 carryOver 回归测试；新权重单测（struggle 分数可复现）；互斥分区不变量断言（同词不出现在两个轨道）。

### SEED-REQ-15 · iPad「老熟人」纸面标记加强 + 气泡溯源首行

- **PRD 依据**：§5.4 ｜ **FR**：FR-07 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-08
- **描述**：PRD §5.4：iPad 重逢篇种子词在既有 `[data-seed=1]` 虚线 + 淡底（ipad.css）基础上加强；data-seed 条件改由 `GET /lessons/:id/seeds` 的 ripe 结果驱动（与 focus-blockers allReencounterSeeds 来源合并，失败时静默为空的行为保留）；`showQuickBubble` 徽章升级为首行溯源「🌱 老熟人 · {M月D日} 在《{结识篇}》」；词元首次进入视口时 400ms「点头」微动效（scale 1→1.06→1，仅一次）；巩固态（consolidating）重逢无动效，气泡文案「这个词你 {M月D日} 在《{结识篇}》见过，再给它一次机会」。`state.reencounterSeeds` 需扩展携带 `seedState`/`seedCarriedAt`/`seedMetCount`/`originLessonTitle`。
- **UI 规格**：
  - `data-seed=1` 加强视觉（既有 dashed + color-mix 淡黄底基础上）
  - 400ms 点头：`@keyframes` scale 1→1.06→1，仅一次
  - 气泡首行「🌱 老熟人 · M月D日 在《结识篇》」
  - 巩固态文案「这个词你 {M月D日} 在《{结识篇}》见过，再给它一次机会」
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/ipad.css`、`shell/public/ipad/index.html`、`shell/public/ipad/api.js`
- **验收标准**：
  1. ripe 词渲染 `data-seed=1`；非 ripe 不标（`refreshTokenDecorations` 同步增删）。
  2. 气泡首行文案含 M月D日 与结识篇标题（数据来自 `/lessons/:id/seeds`）。
  3. 巩固态重逢无动效且文案符合 PRD §4.2。
  4. 点头动效每词每页仅一次，400ms，不影响布局（transform only）。
  5. 聚焦模式下种子与卡点仍是唯一保留的纸面信号（既有 `:not` 例外不被破坏）。
- **测试要点**：dataset 条件纯函数单测（若抽取 `shouldMarkSeed`）；动效仅一次断言（手测清单）；聚焦模式视觉回归（手测）。

### SEED-REQ-16 · Web「老熟人」tooltip 与词卡「它的轨迹」折叠区（v1.0 收窄）

- **PRD 依据**：§5.3、§5.4、§13-4 ｜ **FR**：FR-07 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-04、SEED-REQ-08
- **描述**：按 PRD §13-4 收窄 Web v1.0 范围：只呈现词友记与「老熟人」tooltip，不做即时 capture（避免双端事件竞争）。`ArticleArea` 词元在 ripe 种子词上加强标记并提供 hover tooltip，首行「老熟人 · {M月D日} 在《{结识篇}》」；`CardArea`（既有折叠原生语言释义区旁）新增「它的轨迹」折叠区：词、结识篇+原句、重逢篇序列、收服日期、第 N 篇计数；空态文案「读完第一篇并结案，就会收到第一批词友。」
- **UI 规格**：hover tooltip 首行「老熟人 · {M月D日} 在《{结识篇}》」；词卡「它的轨迹」折叠区与空态文案
- **涉及文件**：`apps/lingq/frontend/src/pages/ReaderPage.tsx`、`apps/lingq/frontend/src/components/Reader/ArticleArea.tsx`、`apps/lingq/frontend/src/components/Reader/CardArea.tsx`、`apps/lingq/frontend/src/api/client.ts`
- **验收标准**：
  1. Web 不发起 `POST /seeds/capture`（双端竞争规避，可断言无该请求）。
  2. tooltip 首行文案格式与 iPad 一致。
  3. 折叠区字段与 `/seeds/companions` lineage 一致（词、结识篇+原句、重逢篇序列（最近 3 次）、收服日期、第 N 篇=`seed_met_count+1`）。
  4. 空态文案正确；不显示从未遇见词（无图鉴恐吓）。
- **开放问题**：PRD §14 需求表将 FR-07/08/09 的端写成 iPad + Web，与 §13-4「Web v1.0 只呈现词友记与老熟人 tooltip」冲突；落地以 §13-4 收窄为准，需产品确认（见第 10 章 OQ-01）。
- **测试要点**：`reader-state-regression.test.tsx` 风格用例：data-seed 标记与 tooltip 首行；折叠区渲染与空态。

### SEED-REQ-17 · iPad 秒懂即时判定（视线掠过 + 600ms 静默确认 + 三否决）

- **PRD 依据**：§3.3、§4.1 ｜ **FR**：FR-08 ｜ **优先级**：P0 ｜ **复杂度**：L ｜ **依赖**：SEED-REQ-08、SEED-REQ-09
- **描述**：PRD §3.3/§4.1：将 `checkSilentSeedOnPageLeave` 的「离开页面一次性 toast」改为「视线掠过 + `AHA_CONFIRM_DELAY=600ms` 静默确认」——学习者滚动/阅读掠过 ripe 词且 600ms 内无反向操作（回滚、点词、查词、展开词卡、点句译）才触发本地判定。判定五条齐全（第 4.2 节）：`w` 处于 awaiting/consolidating 且 ripe；所在句未被点句译；本次会话未被查词/未展开完整词卡；所在页驻留 ≥`MIN_PAGE_DWELL_MS(3000ms)` 或页内有真实交互；每词一生一次。修正既有缺陷：`preloadSinglePage` 自动灌入 `sentenceTranslations` 的句子不计入「未被点句译」否决（区分主动点译与预加载译文）；触发不依赖离开页面（返回书架/锁屏路径的 dwell 已 flush 但事件不丢）；滚动信号需 passive + rAF 节流避免旧 iPad 掉帧。
- **UI 规格**：`AHA_CONFIRM_DELAY=600ms` 静默确认窗口；掠过信号：滚动位置 + 阅读速度（无 IntersectionObserver 现状下新增轻量实现）
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/api.js`
- **验收标准**：
  1. 掠过 ripe 词后 600ms 无反向操作才触发；期间点词/查词/译句/回滚则取消。
  2. 五条判定全部可实现且可单测（抽取纯函数 `evaluateAha`）。
  3. 每词一生一次（`silentToastedSeeds` 语义升级为 captured 集合，跨页不重复）。
  4. 预加载已给译文的句中的 ripe 词不被误判为无摩擦秒懂。
  5. 不依赖 `goToPage` 触发；返回书架（`showScreen('library')`）与 `visibilitychange hidden` 路径不丢已累计 dwell。
  6. 滚动/视口监听 passive + rAF 节流，无 scroll 抖动回归。
- **测试要点**：判定链纯函数单测（五条各自否决）；600ms 取消分支（模拟反向操作）；预加载译文句否决回归；手测清单（iPad 真机滚动掠过）。

### SEED-REQ-18 · 啊哈动效与 toast 文案 + 稀缺频控

- **PRD 依据**：§4.2、§4.3 ｜ **FR**：FR-09 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-17
- **描述**：PRD §4.2/§4.3：iPad 词元 600ms「点亮→淡出」（种子淡黄→收服金→退场为普通文本）；toast「✨ 秒懂『{词}』！这是你和它的第 {N} 篇」；每页至多 1 次 toast，同页第二个起 `channel='silent'` 只记词友记不连放；同一会话连续两次 aha 间隔 <90s 第二次降级 silent；文案铁律：不用外部积分句式，始终指向「你和它的关系」。动效层 z-index 需高于 closure-modal(60) 且低于 toast(80)，改前统一浮层级规范。
- **UI 规格**：
  - 600ms 点亮→淡出：种子淡黄 → 收服金 → 退场
  - toast「✨ 秒懂『{词}』！这是你和它的第 {N} 篇」
  - silent channel：只记词友记，无 toast
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/ipad.css`、`shell/public/ipad/index.html`
- **验收标准**：
  1. 动效 600ms 结束后词元退场为普通文本（data-capture 态清理，无残留样式）。
  2. toast 文案含第 N 篇（`seed_met_count+1`）。
  3. 每页第二次 aha 无 toast 且事件 `channel='silent'`。
  4. 90s 内连击第二次降级 silent（会话内计时）。
  5. 全部文案无「+N 分/获得积分」类句式。
  6. 动效层不与既有 toast 80 > modal 60 > quick-bubble 55 层级冲突。
- **测试要点**：冷却逻辑纯函数单测（每页 1 次、每词 1 次、90s 降级）；文案快照断言；z-index 层级评审。

### SEED-REQ-19 · iPad 词友记二级页（收集册 + lineage + 空态）

- **PRD 依据**：§5.3 ｜ **FR**：FR-10 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-04
- **描述**：PRD §5.3：书架页「词友记」二级页：入口、陪伴中/已收服两态分组、条目含词、结识篇+原句、重逢篇序列、收服日期、「第 N 篇」计数；默认按收服时间倒序（可按结识篇分组为增强）；空态文案「读完第一篇并结案，就会收到第一批词友。」；不显示从未遇见词；不做分享卡片/社交排行/死亡通知。数据来自 `GET /seeds/companions`。
- **UI 规格**：
  - 书架二级页入口「词友记」
  - 条目：词 + 结识篇《X》+ 原句 + 重逢篇序列（最近 3 次，`aha_events` 推导）+ 收服日期 + 第 N 篇（`seed_met_count+1`，结识篇计第 1 篇，与 toast 口径一致）
  - 空态「读完第一篇并结案，就会收到第一批词友。」
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/ipad.css`、`shell/public/ipad/index.html`、`shell/public/ipad/api.js`
- **验收标准**：
  1. 空态文案正确呈现。
  2. 陪伴中态显示结识篇与原句；已收服态显示完整 lineage 四段（结识/重逢序列/收服日期/第 N 篇）。
  3. 默认收服时间倒序。
  4. 无分享/排行/流失通知入口。
  5. 接口失败有降级提示不白屏。
- **测试要点**：渲染单测（若有 DOM 测试基建）或手测清单；两态分组与排序断言。

### SEED-REQ-20 · 触发体系：词友在等你横幅 + 可升级徽章新文案

- **PRD 依据**：§6.3 ｜ **FR**：FR-13 ｜ **优先级**：P1 ｜ **复杂度**：S ｜ **依赖**：SEED-REQ-13
- **描述**：PRD §6.3：书架顶栏横幅「N 个词友正在下一篇文章里等你」（条件：存在 awaiting 词友且 ≥3 天未读新文章）；可升级徽章文案更新为「✨ 你变强了 · 这篇现在能读得更通」；全部正向语气，零负向触发（不断签、不损失胁迫）；推送（「老朋友想见你」）不在 v1.0 范围（PRD §13-3 灰度后启用）。
- **UI 规格**：书架顶栏横幅「N 个词友正在下一篇文章里等你」；徽章「✨ 你变强了 · 这篇现在能读得更通」
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/ipad.css`、`shell/public/ipad/index.html`
- **验收标准**：
  1. 横幅条件：`awaitingSeeds>0` 且用户 ≥3 天未读新文章；否则隐藏。
  2. 徽章文案符合新文案且零负向措辞。
  3. `awaitingSeeds` 来自 lessons/summary（SEED-REQ-13）。
  4. 横幅/徽章点击进入合理页面（词友记或结案抽屉）。
- **测试要点**：横幅显示/隐藏条件分支（`awaitingSeeds=0`、<3 天）单测或手测；文案断言（无负向词）。

### SEED-REQ-21 · Stage 晋级 BOSS 战（Δ 阈值分级 + 主旨微测把关 + 徽章分离）

- **PRD 依据**：§7.1、§7.2 ｜ **FR**：FR-12 ｜ **优先级**：P1 ｜ **复杂度**：L ｜ **依赖**：SEED-REQ-12
- **描述**：PRD §7：revisitReady 的 Δ 阈值分级——1→2 为 `Δ≥0.15`，2→3 为 `Δ≥0.25`（替换 `computeLocalRevisitMetrics` 单一 `REVISIT_DELTA_THRESHOLD=0.15` 与绝对 shortcut 的收敛方式待定）；BOSS 关复用 `gist-quiz.ts` 1 题中文主旨：1→2 须答对 1 题；2→3 须答对 1 题且自评阶段与系统推荐一致（或连续两篇各答对 1 题）；答错不惩罚不清零，文案「主线还没完全抓住，过两天再来」；书架徽章只显示系统评定 Stage，自评仅作气泡小字（铁律 1/3）。gist-quiz 的 VITEST noCache+skipLlm 守卫与缓存行为不破坏。
- **API**：`POST /reader/api/lessons/:id/closure/commit`（升级场景校验 `gistQuizCorrect` 与自评一致性）
- **涉及文件**：`apps/lingq/backend/src/services/closure-service.ts`、`apps/lingq/backend/src/routes/closure.ts`、`apps/lingq/backend/src/course/lib/gist-quiz.ts`、`shell/public/ipad/app.js`、`shell/public/ipad/index.html`
- **验收标准**：
  1. `Δ≥0.25` 才对 stage 2→3 判 revisitReady（`Δ≥0.15` 对 1→2）。
  2. 升级 commit 时 gist quiz 必答且结果参与校验（1→2 答对 1 题；2→3 答对 + 自评一致或连续两篇各答对 1 题）。
  3. 答错不清零、不惩罚，仅温和文案。
  4. 徽章渲染只信系统重算的 `suggestedNextStage`；自评仅小字备注。
  5. gist-quiz 在 VITEST 下仍 noCache+skipLlm（`CLOSURE_ENABLE_LLM_IN_TEST` 可覆盖）。
  6. BOSS 校验不写 `review_records`、不改 closure 不变量。
- **测试要点**：Δ 阈值分级单测（0.15/0.25 边界）；BOSS 三分支（1→2、2→3 自评一致、连续两篇）单测；答错不惩罚断言；徽章分离呈现断言。

### SEED-REQ-22 · 双端埋点事件族（seed.* / closure.*）

- **PRD 依据**：§9 ｜ **FR**：FR-14 ｜ **优先级**：P1 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-09、SEED-REQ-12、SEED-REQ-17
- **描述**：PRD §9：客户端埋点 `seed.carried` / `seed.reunion_seen` / `seed.aha_fired` / `closure.committed` / `closure.effective`（五件套）；`seed.retired` 为**服务端**事件（ retired 静默退场无用户可见动作，客户端不得发射、不得展示，PRD §9 归属据此更正）。iPad 新增轻量事件模块（app.js 内或独立 analytics.js，原生 ESM 无构建）；Web 侧复用同一事件名；事件字段含 word/lessonId/channel/timestamp/reunionCount；不引外部 SDK、不阻塞主流程（失败静默）；本地缓冲供指标看板读取，或随既有请求携带（上报通道需拍板，见 OQ-02）。
- **数据模型**：事件族：`seed.carried` / `seed.reunion_seen` / `seed.aha_fired` / `seed.retired` / `closure.committed` / `closure.effective`
- **涉及文件**：`shell/public/ipad/app.js`、`shell/public/ipad/api.js`、`apps/lingq/frontend/src/pages/ReaderPage.tsx`
- **验收标准**：
  1. 五个客户端事件在对应真实动作处发射（带走/相遇/啊哈/结案/有效结案），字段完整；`seed.retired` 由服务端在 retired 置位时落库，无任何客户端挂载点。
  2. `seed.aha_fired` 带 channel（toast|silent）与 90s 降级结果。
  3. `closure.effective` 读取 commit 响应 `effectiveClosure`。
  4. 发射失败不影响阅读/结案主流程。
  5. 事件名与 PRD §9 完全一致（供第 11 章指标消费）。
- **开放问题**：埋点上报通道：新增 `POST /reader/api/events` 端点 vs 仅本地缓冲供看板读取——影响 FR-15 数据来源，需拍板（OQ-02）。
- **测试要点**：事件发射点与字段单测（抽取 emit 函数）；失败静默断言。

### SEED-REQ-23 · 指标看板数据管道（北极星 + 过程 + 护栏）

- **PRD 依据**：§11 ｜ **FR**：FR-15 ｜ **优先级**：P2 ｜ **复杂度**：M ｜ **依赖**：SEED-REQ-05、SEED-REQ-06、SEED-REQ-12
- **描述**：PRD §11：北极星 `weekly_aha_learners`；过程指标 `seed_reunion_rate`（≥60%）、`capture_rate`（40–70%）、`aha_per_active_week`（中位 1.5–3）；结果指标 `closure_to_next_read_rate`（≥55%）、`revisit_upgrade_rate`（≥30%）；护栏 `duplicate_closure_rate`（有效存档判定拦截率，监控 ≥5%）、`post_closure_abandon_rate`。数据源 `aha_events`/`seed_journal`/`lesson_closures` + `effectiveClosure`；以聚合函数或导出脚本形式交付（看板 UI 本身不在 v1.0 硬性范围）。
- **数据模型**：指标口径见第 4.6 节全表（八项）
- **涉及文件**：`apps/lingq/backend/src/services/statistics-service.ts`、`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/routes/statistics.ts`
- **验收标准**：
  1. 每个指标有可单测的聚合函数与明确口径文档（注释）。
  2. `weekly_aha_learners` = 周内 ≥1 次 aha 的去重活跃学习者数。
  3. `duplicate_closure_rate` 由 `effectiveClosure=false` 占比计算。
  4. 聚合全部 `COALESCE` 隔离；可由构造数据复现。
5. `closure_to_next_read_rate` 以 `lesson_closures` 同用户时间序列推导（结案后 48h 内存在下一篇结案记录）；`post_closure_abandon_rate` 以 14 天内无后续结案且无新 capture 推导——**不依赖新埋点事件**（审稿发现原口径悬空，此处闭环）。
- **测试要点**：各指标构造数据复现断言；空数据/单用户边界。

### SEED-REQ-24 · retired 静默退场调度（SEED_RETIRE_AFTER=8）

- **PRD 依据**：§3.2、§10 ｜ **FR**：FR-02 ｜ **优先级**：P1 ｜ **复杂度**：S ｜ **依赖**：SEED-REQ-07
- **描述**：PRD §3.2/§10：连续 8 篇未重逢的词静默退出种子池——`seed_state='retired'`、`seed_priority=0`，转为普通 recognizable 词由既有跨 2 篇 silent_exposures 通道自然晋升；不通知、不扣任何东西、不制造损失感；在 commit/ripe 计算路径上惰性触发（不引入定时任务依赖）；retired 词不再 ripe、不出现在 companions carrying 列表。
- **数据模型**：`SEED_RETIRE_AFTER=8`（篇）；retired 持久化：`seed_state='retired', seed_priority=0`
- **涉及文件**：`apps/lingq/backend/src/services/seed-service.ts`、`apps/lingq/backend/src/services/closure-service.ts`
- **验收标准**：
  1. 8 篇未重逢（以结案篇计）后 ripe 计算路径置 `seed_state='retired'`/`seed_priority=0`。
  2. retired 词不再出现在 `GET /lessons/:id/seeds` 与 `/seeds/companions?state=carrying`。
  3. 无任何用户可见通知/扣除（无 toast、无负向文案）。
  4. retired 词的 silent_exposures 既有晋升通道不受影响。
  5. 参数 `SEED_RETIRE_AFTER` 可配置（供 §13-2 按 retired 率回调）。
- **测试要点**：8 篇边界断言（7 篇仍 awaiting，第 8 篇 retired）；retired 后不下发/不列表断言；无通知副作用断言（事件仅内部 `seed.retired` 埋点）。

---

## 7. 里程碑规划与出口准则

按依赖拓扑与优先级分四个里程碑；每个里程碑的出口准则（exit criteria）即验收门禁，未达标不得进入下一里程碑。

| 里程碑 | 范围（需求） | 目标 | 出口准则 |
|---|---|---|---|
| **M1 数据与服务端内核** | SEED-REQ-01/02/03/05/07/09/10/24 | 词库新列 + 两张新表 + 状态机 + ripe + capture 端点 + 对账与 retired 全部落地 | ① 迁移幂等（新旧库双路径）；② capture 单测全绿（幂等/零 review_records/closure 不可变/409）；③ 状态机迁移矩阵单测全绿；④ `npm run build:backend` + 既有后端测试集零回归（含更新后的 closure-service.test.ts）；⑤ `contract-check` 通过 |
| **M2 iPad 啊哈体验** | SEED-REQ-04/08/11/15/17/18/19/20 | ripe 下发 + 老熟人标记 + 即时判定 + 动效 toast + 词友记 + 触发横幅 | ① `node --check shell/public/ipad/*.js` 通过；② 五条判定纯函数单测（含预加载译文否决回归）；③ 手测清单（真机滚动掠过/动效仅一次/隐私模式降级）签字；④ 端到端：造 3 篇语料实测一次完整「带走→重逢→秒懂」闭环 |
| **M3 结案与晋级改造** | SEED-REQ-06/12/13/14/21/23 | 默认 3 颗 + effectiveClosure + awaitingSeeds + 选择增强 + BOSS 战 + 指标聚合 | ① effectiveClosure 三分支单测；② Δ 0.15/0.25 边界与 BOSS 三分支单测；③ summary 聚合无 N+1（查询计数断言）；④ 既有 lesson-summary / v3-release-lock / authorization-isolation 全绿 |
| **M4 埋点与灰度** | SEED-REQ-16/22 + 全量回归 | Web 收窄呈现 + 事件族 + 看板数据 + 上线灰度 | ① 前端 `reader-state-regression.test.tsx` 扩展用例通过；② 事件发射点与字段单测；③ 指标构造数据复现；④ 全量 `npm test` 三门禁通过；⑤ 灰度开关（按用户或百分比）与回滚方案就绪 |

**排期约束**：M1 内部 SEED-REQ-07（ripe）与 SEED-REQ-09（capture）是关键路径；SEED-REQ-14（选择增强）依赖 M1 的 SEED-REQ-12 但可延后至 M3，不阻塞主链路。Web 端全部需求遵循 §13-4 收窄（不做即时 capture）。

---

## 8. 非功能需求（NFR）

| ID | 类别 | 要求 | 关联需求 |
|---|---|---|---|
| NFR-01 | 性能 | `GET /lessons/:id/seeds` 与 `POST /seeds/capture` 不得触发全篇重算（无 `previewLessonClosure`/`computeFocusBlockers` 调用），以查询计数或耗时断言验证 | SEED-REQ-07/08/09 |
| NFR-02 | 性能 | `lessons/summary` 的 `awaitingSeeds` 批量单次聚合，禁止 N+1 查询 | SEED-REQ-13 |
| NFR-03 | 性能 | 结案预览保持既有 <200ms 纯计算约束，种子选择增强不得引入 LLM 阻塞 | SEED-REQ-14 |
| NFR-04 | 兼容性 | 新列/新表/新接口完全向后兼容既有 `lesson-summary.test.ts`、`v3-release-lock.test.ts`、`authorization-isolation.test.ts`、`reader-state-regression.test.tsx` | 全部 |
| NFR-05 | 兼容性 | 双主题（warm/light/sepia/dark）与 iPad 触控 44px 热区；动效仅 transform，不影响布局 | SEED-REQ-15/18 |
| NFR-06 | 数据安全 | 全部种子表读写 `COALESCE(user_id,'')` 隔离；运行期状态不落在源码树；VITEST 磁盘隔离守卫延续 | 全部 |
| NFR-07 | 文案 | 零负向措辞、零外部积分句式（「+N 分/获得积分」类一律禁止） | SEED-REQ-18/20 |
| NFR-08 | 依赖 | 不引入定时任务（retired 惰性触发）、不引外部埋点 SDK、iPad 侧原生 ESM 无构建 | SEED-REQ-22/24 |

---

## 9. 可追溯性矩阵（Traceability Matrix）

| 需求 ID | FR | PRD 依据 | 主要落点 | 核心验证 |
|---|---|---|---|---|
| SEED-REQ-01 | FR-02 | §8.1 | db/schema.sql、db/database.ts、closure-service.ts | database.test.ts 迁移幂等 + 列存在性 |
| SEED-REQ-02 | FR-02 | §3.1 | services/seed-service.ts（新建） | 迁移矩阵单测 + 双路径字段一致性 |
| SEED-REQ-03 | FR-03 | §8.2 | db/schema.sql、db/database.ts | 建表/索引断言 + USER_SCOPED_TABLES 覆盖 |
| SEED-REQ-04 | FR-03 | §5.3、§9 | routes/closure.ts（或新 seeds router） | 双用户隔离 + 过滤 + 400 |
| SEED-REQ-05 | FR-04 | §8.3 | db/schema.sql、db/database.ts | 建表/索引断言 + channel 白名单 |
| SEED-REQ-06 | FR-04 | §11 | services/seed-service.ts、statistics-service.ts | 构造事件序列指标断言 |
| SEED-REQ-07 | FR-06 | §3.2 | services/seed-service.ts、closure-service.ts | 窗口边界 + 冷却 2 篇 + 空兜底 |
| SEED-REQ-08 | FR-06 | §5.4、§9 | routes/closure.ts、server.ts | ripe 边界下发 + 隔离 + 无全量重算 |
| SEED-REQ-09 | FR-05 | §4.1、§9 | services/seed-service.ts、routes/closure.ts | 幂等 + 零 review_records + 409 |
| SEED-REQ-10 | FR-02 | §3.1、§8.1 | vocabulary/review/seed-service | seed_state 对账 + review_records 计数 |
| SEED-REQ-11 | FR-05 | §4.1、§13-1 | shell/public/ipad/*、routes/closure.ts | 补账幂等 + 队列降级评审 |
| SEED-REQ-12 | FR-11 | §6.5、§9 | services/closure-service.ts、routes/closure.ts | 默认 3 颗 + effectiveClosure 分支 |
| SEED-REQ-13 | FR-11 | §6.3、§9 | services/lesson-summary.ts | 聚合断言 + cursor 409 回归 |
| SEED-REQ-14 | FR-01 | §3.2、§5.1 | services/closure-service.ts、seed-service.ts | 既有 carryOver 回归 + 互斥分区 |
| SEED-REQ-15 | FR-07 | §5.4 | shell/public/ipad/* | data-seed 条件纯函数 + 动效仅一次 |
| SEED-REQ-16 | FR-07 | §5.3、§5.4、§13-4 | frontend Reader/* | 无 capture 请求断言 + tooltip 首行 |
| SEED-REQ-17 | FR-08 | §3.3、§4.1 | shell/public/ipad/app.js、api.js | evaluateAha 五条否决纯函数 |
| SEED-REQ-18 | FR-09 | §4.2、§4.3 | shell/public/ipad/* | 冷却纯函数 + 文案快照 |
| SEED-REQ-19 | FR-10 | §5.3 | shell/public/ipad/* | 两态分组 + 排序 + 空态 |
| SEED-REQ-20 | FR-13 | §6.3 | shell/public/ipad/* | 横幅条件分支 + 文案断言 |
| SEED-REQ-21 | FR-12 | §7.1、§7.2 | closure-service.ts、course/lib/gist-quiz.ts | Δ 分级 + BOSS 三分支 + 不惩罚 |
| SEED-REQ-22 | FR-14 | §9 | shell/public/ipad/*、frontend ReaderPage.tsx | 事件发射点与字段 + 失败静默 |
| SEED-REQ-23 | FR-15 | §11 | statistics-service.ts、routes/statistics.ts | 各指标构造数据复现 |
| SEED-REQ-24 | FR-02 | §3.2、§10 | services/seed-service.ts、closure-service.ts | 8 篇边界 + 不下发 + 无通知 |

**FR 覆盖自检**：FR-01（REQ-14）、FR-02（01/02/10/24）、FR-03（03/04）、FR-04（05/06）、FR-05（09/11）、FR-06（07/08）、FR-07（15/16）、FR-08（17）、FR-09（18）、FR-10（19）、FR-11（12/13）、FR-12（21）、FR-13（20）、FR-14（22）、FR-15（23）——PRD 第 14 章 15 条功能需求全覆盖，无悬空编号。

---

## 10. 开放问题（Open Questions）

| ID | 问题 | 影响 | 归属 |
|---|---|---|---|
| OQ-01 | PRD §14 需求表将 FR-07/08/09 的端写成 iPad + Web，与 §13-4「Web v1.0 只呈现词友记与老熟人 tooltip」冲突 | SEED-REQ-16 落地范围；本 SRS 以 §13-4 收窄为准，需产品确认 | 产品 |
| OQ-02 | 埋点上报通道：新增 `POST /reader/api/events` 端点 vs 仅本地缓冲供看板读取 | FR-15 数据来源（SEED-REQ-22/23） | 产品 + 架构 |
| OQ-03 | iPad 前端无自动化测试基建，队列持久化/降级、动效仅一次、真机滚动掠过依赖手测清单 | SEED-REQ-11/15/17/18/19 的验收方式 | 工程 |
| OQ-04 | `computeLocalRevisitMetrics` 绝对 shortcut 的收敛方式待定（Δ 阈值分级替换单阈值后） | SEED-REQ-21 | 架构 |

（上游 PRD 第 13 章开放问题中，「啊哈即时性边界」已由本 SRS 的双轨制（SEED-REQ-09/11）落地为决策；「重逢窗口参数」「推送策略」「词友记入口层级」仍以上游为准。）

---

## 11. 风险与缓解（含拆解审稿纪要）

本 SRS 由五组并行拆解 + 双独立审稿（一致性/完整性）产出。审稿共提出 40 项问题（6 blocker / 20 major / 14 minor）与 18 项覆盖缺口；写入前已重编号为单一 SEED-REQ 体系并逐条对账。下表记录**主要审稿发现及其最终处置**，作为开发期的防回归检查单。

| # | 审稿发现（摘要） | 严重度 | 处置 |
|---|---|---|---|
| R-01 | 五组拆解各自编号，SEED-REQ-01~24 三重重定义 | blocker | 已由汇总层重编号为单一体系（本文件）；追溯矩阵（第 9 章）逐条对账 |
| R-02 | capture 准入状态三批口径互相矛盾（awaiting→captured vs reunion→captured） | blocker | 统一为 SEED-REQ-02 AC6 / REQ-09 AC6：允许 awaiting/reunion/consolidating，awaiting 直捕时事务内补 reunion 语义；retired/同篇拒绝 |
| R-03 | commit 时 seed_state 初值冲突（carried vs awaiting），会导致 ripe 篇距误判 | blocker | 以 PRD §3.1 为准：commit 写 `carried`，会话结束转 `awaiting`（SEED-REQ-12 AC4） |
| R-04 | `DEFAULT_CARRY_OVER_CAP` 4→3 必然打破 `closure-service.test.ts:739-776`（top-4 断言） | blocker | SEED-REQ-12 AC5 显式要求同步更新该用例与 :798 注释；列入 M1 出口准则 |
| R-05 | 验收文本被输入截断（两条 acceptance 半句） | blocker | 汇总层已重写为完整句（REQ-09 AC7、REQ-11 AC2） |
| R-06 | 新端点落点冲突（routes/closure.ts vs 新建 routes/seeds.ts） | major | 统一挂既有 closure router + server.ts 既有 lazy router 前缀模式覆盖 `/seeds/*`（第 5 章注） |
| R-07 | lineage「重逢篇序列」与 seed_journal 单值字段矛盾 | major | 定义为 `aha_events` 推导（最近 3 次），REQ-04 AC5 / REQ-19 / REQ-16 同步 |
| R-08 | Web 端范围三处冲突（PRD §14 vs §13-4 vs §4.2） | major | 收窄以 §13-4 为准；REQ-16 显式非目标（Web 不发 capture）；遗留待产品确认（OQ-01） |
| R-09 | `seed.retired` 被列为客户端埋点，与其「静默退场」语义冲突 | major | 改为服务端事件，客户端五件套（REQ-22） |
| R-10 | 「篇」计数三种口径混用（阅读中篇/结案篇/出现篇） | major | 唯一口径：已阅读篇数=结案凭证（§4.1）；G(w) 篇距=lesson_tokens；retired=结案篇计（REQ-24） |
| R-11 | 依赖成环（REQ-09 ↔ REQ-11） | major | 打断为：判定纯函数不依赖 capture；离线队列仅依赖服务端 capture 契约（REQ-11 deps 收敛为 REQ-09） |
| R-12 | 「第 N 篇」toast 与词友记差一 | major | 统一 `seed_met_count+1`（结识篇计第 1 篇），附录 A 增列口径 |
| R-13 | 存量 carried 词回填是悬空依赖（老用户种子永不 awake） | major | REQ-10 AC5 启动回填 + 降级不阻塞 |
| R-14 | capture 请求/响应契约与补账载荷字段未进任何验收 | major | 第 5 章契约表 + REQ-09 API 行 + REQ-11 同构要求 |
| R-15 | `closure_to_next_read_rate` / `post_closure_abandon_rate` 依赖不存在的开启事件 | major | 改由 `lesson_closures` 时间序列推导（REQ-23 AC5），不引新埋点 |
| R-16 | `seed_reunion_rate` / `capture_rate` 无聚合口径 | major | REQ-06 AC3 定义推导式并入 §4.6 口径表 |
| R-17 | PRD §3.4「数据来源全部已有」与 §8.2 新表矛盾 | minor | 随 PRD 勘误（§3.4 改为物化到 seed_journal） |
| R-18 | iPad 无自动化测试基建，动效/滚动/降级依赖手测 | minor | 保留手测清单 + OQ-03；后续可引入真机回归 |

**残余风险（开发期持续监控）**：① `p75(G(w))` 在稀疏词库上的稳定性（空历史兜底路径的覆盖率先行观测）；② 旧 iPad 滚动监听性能（passive + rAF 为底线，掉帧即降级为离开页面兜底）；③ 双轨 capture（即时/补账）在弱网下的重复兑付（幂等键已定义，需弱网实测）。

---

## 附录 A：常量与参数表

| 常量 | 值 | 出处 | 用途 |
|---|---|---|---|
| `SEED_DEFAULT_PER_LESSON` | 3 | PRD §9；SEED-REQ-12 | 默认带走颗数 |
| `SEED_MAX_PER_LESSON` | 5 | PRD §9；SEED-REQ-12 | 硬顶带走颗数 |
| `DEFAULT_CARRY_OVER_CAP` | 4 → **3** | 基线 → SEED-REQ-12 | preview 截断 |
| `MAX_CARRY_OVER_CAP` | 5（不变） | 基线 | commit 截断 |
| `AHA_CONFIRM_DELAY` | 600ms | PRD §3.3；SEED-REQ-17 | 静默确认窗口 |
| `MIN_PAGE_DWELL_MS` | 3000ms | PRD §3.3；SEED-REQ-17 | 有效驻留门控 |
| `SEED_RETIRE_AFTER` | 8（篇，可配置） | PRD §3.2；SEED-REQ-24 | 静默退场阈值 |
| consolidating 冷却 | 2（篇） | PRD §3.2；SEED-REQ-07 | 重新 ripe 间隔 |
| 重逢窗口上界 | `p75(G(w)) * 2` | PRD §3.2；SEED-REQ-07 | ripe 判定 |
| 90s 连击降级 | 90s | PRD §4.3；SEED-REQ-18 | 会话内 silent 降级 |
| Δ 阈值分级 | 1→2: 0.15；2→3: 0.25 | PRD §7.1；SEED-REQ-21 | revisitReady |
| `seed_met_count` 初始值 | 0 | SEED-REQ-01 | 「第 N 篇」计数 |
| 「第 N 篇」口径 | `seed_met_count+1`（结识篇计第 1 篇） | PRD §3.4/§5.3；SEED-REQ-18/19 | toast 与词友记统一，禁止差一 |
| toast / modal / quick-bubble / 动效层 z-index | 80 / 60 / 55 / (60, 80) 之间 | SEED-REQ-18 | 浮层级规范 |

## 附录 B：状态白名单与渠道值

- `words.seed_state`（服务端校验）：`carried` | `awaiting` | `reunion` | `consolidating` | `captured` | `retired`
- `aha_events.channel`（服务端校验）：`toast` | `silent`
- `seed_journal.state`（默认 `carrying`）：`carrying` | `captured`
- 词友记查询 `state` 参数：`carrying`（覆盖 awaiting/reunion/consolidating）| `captured`（非法值 400）

