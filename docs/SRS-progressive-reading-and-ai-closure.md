# 系统需求规格说明书（信号层面）：渐进式阅读与 AI 阶段性结案

> **文档编号**：SRS-PROG-CLOSURE-v1.0  
> **上游 PRD**：[`docs/PRD-progressive-reading-and-ai-closure.md`](./PRD-progressive-reading-and-ai-closure.md)  
> **关联架构**：[`docs/ARCHITECTURE.md`](./ARCHITECTURE.md) · [`docs/COMPREHENSION-DESIGN.md`](./COMPREHENSION-DESIGN.md)  
> **适用边界**：langRock 阅读沉浸后端（`/reader/api/*`）与 iPad 轻阅读器（`/ipad/`），兼容并共享 Web `/reader/` 与 SQLite 词库。  
> **核心定位**：把阅读过程中的**隐式行为信号**与**轻量化显式信号**进行去噪、归因、状态迁移与回流，在不增加人工标注负担的前提下，驱动词汇流畅度光谱演化、材料阶段性结案与四维理解度画像校准。

---

## 1. 系统边界与信号数据流架构

系统围绕「**信号采集 → 信号去噪与三路分流 → 原子状态迁移 → 四维理解度回流 → 本地重访成长检测 → 自适应脚手架渲染**」构建闭环。

```mermaid
flowchart TB
    subgraph Client["前端信号采集端（/ipad/）"]
        SIG_EXP["显式信号<br/>轻气泡点击 / 词卡展开 / 句译 / 自评 / 主旨微测"]
        SIG_IMP["隐式信号<br/>页面可见性驻留 dwellMs / 翻页覆盖 / 连读倍速"]
        RENDER["自适应脚手架渲染<br/>聚焦卡点高亮 / 按需注音 / 2层轻气泡 / 成长对比条"]
    end

    subgraph API["网关与阅读 API（/reader/api/*）"]
        EP_BLOCK["GET /lessons/:id/focus-blockers"]
        EP_PREV["POST /lessons/:id/closure/preview"]
        EP_COMM["POST /lessons/:id/closure/commit"]
        EP_LATEST["GET /lessons/:id/closure/latest"]
        EP_SUM["GET /lessons/summary?closureStage=..."]
        EP_ACT["POST /lessons/:id/closure/micro-activation"]
        EP_GIST["GET/POST /lessons/:id/closure/gist-quiz*"]
    end

    subgraph Engine["后端信号引擎（closure-service.ts）"]
        DENOISE["信号去噪门控<br/>dwellMs ≥ 3000ms 或页面内有交互"]
        TRIAGE["三路自动分流器<br/>Silent Pass / Deferred Parked / Carry-over Seeds (≤5)"]
        STATE["词汇流畅度与课程结案状态机<br/>跨篇去重 / 摩擦降级 / 零 SRS 膨胀"]
        REVISIT["本地重访成长检测<br/>Δ理解度 ≥ 15%"]
    end

    subgraph Persistence["持久化与四维画像"]
        DB["SQLite (lingq.db)<br/>words 扩展字段 + lesson_closures 快照"]
        PROFILE["四维理解度引擎<br/>learner-profile.ts / irt-comprehension.ts / calibration.jsonl"]
    end

    SIG_EXP --> EP_PREV
    SIG_IMP --> EP_PREV
    SIG_EXP --> EP_COMM
    SIG_IMP --> EP_COMM
    EP_BLOCK --> RENDER
    EP_LATEST --> RENDER
    EP_SUM --> RENDER
    EP_PREV --> DENOISE --> TRIAGE
    EP_COMM --> STATE --> DB
    STATE --> PROFILE
    DB --> REVISIT --> EP_LATEST
    DB --> REVISIT --> EP_SUM
```

---

## 2. 信号分类与采集契约（Signal Taxonomy）

系统将所有输入信号划分为三类：**显式信号（Explicit）**、**隐式信号（Implicit）** 与 **派生信号（Derived）**。所有前端轨迹在会话中低开销暂存，随翻页、页面隐藏或点击「AI 结案」批量提交，**禁止在单次点词或翻页时阻塞主线程或触发写库网络请求**。

### 2.1 显式信号（`SIG-EXP-*`）

| 信号 ID | 名称 | 载荷结构（TypeScript 口径） | 触发时机与语义 |
| --- | --- | --- | --- |
| `SIG-EXP-01` | 查词摩擦信号 `lookedUpWords` | `{ word: string; baseForm?: string; count: number; expandedDetail?: boolean; sentenceIndex?: number }[]` | 轻触词打开第一层轻气泡记 `count += 1`；展开第二层完整词卡或点击「详情/词典」置 `expandedDetail = true`。`count = 1` 且未展开视为轻量确认（典型如「裕福」）；`count ≥ 2` 或 `expandedDetail = true` 视为**明确查词卡壳**。 |
| `SIG-EXP-02` | 句法/篇章阻塞信号 `translatedSentences` | `number[]`（句子索引 `sentenceIndex`） | 用户点击「AI 翻译」整句时记录所在 `sentenceIndex`。该句内所有词**不得**记入无摩擦放行，并作为语法/篇章摩擦证据。 |
| `SIG-EXP-03` | 词汇状态手工覆写 | `PUT /words/:word/status`、`PUT /words/:word/known`、`POST /words/:word/definition` | 用户主动指定 `level ∈ {1..5}` 或保存释义时同步刷新 `fluency_stage`，其中 `level = 4` 清零 `seed_priority`。 |
| `SIG-EXP-04` | 结案体感自评 `selfRating` | `'gist' \| 'smooth' \| 'hard' \| null` | 结案抽屉内 1-tap 可选校准：`gist -> 0.72`、`smooth -> 0.90`、`hard -> 0.45`，作为主观理解观测 `y` 输入四维 IRT 模型。 |
| `SIG-EXP-05` | L1 中文主旨微测 `gistQuizCorrect` | `selectedIndex ∈ {0,1,2,3} → y ∈ {0, 1}` | 复用 `gist-quiz.ts` 产出的母语四选一推断题结果，作为最硬的篇章理解客观标签 `y ∈ {0, 1}`。 |
| `SIG-EXP-06` | 微活用与带走词微调 | `carryOverWords?: string[]` | 允许用户在结案预览中勾选/取消带走种子词，服务端强制校验硬上限 `≤ 5`（默认选 4 个）。 |

### 2.2 隐式信号（`SIG-IMP-*`）

| 信号 ID | 名称 | 载荷结构与采集方式 | 抗噪门控（Anti-Noise Gate）与认知含义 |
| --- | --- | --- | --- |
| `SIG-IMP-01` | 页面有效阅读驻留 `visitedPages` & `dwellMsPerPage` | `visitedPages: number[]`<br>`dwellMsPerPage: Record<string, number>` | 前端结合页码切换与 `document.visibilityState` 计时，切后台时自动暂停累计。<br>**有效阅读页判定**：若传入 `dwellMsPerPage`，页面 `p` 必须满足 `dwellMsPerPage[p] ≥ 3000ms` **或** 页内存在主动查词/句译交互，方计为「有效已读页」；快速连翻（<3 秒扫过）不产生无摩擦曝光。若未传 `dwellMsPerPage`（例如历史或极简调用），则采信去重后的合法 `visitedPages`。 |
| `SIG-IMP-02` | 无摩擦曝光正样本 `silentPass` | 后端依据有效已读页内 token 与查词/句译差集计算（也支持前端辅助回传） | 出现在**有效已读页**、本轮**未触发查词**、且所在句**未触发整句翻译**的未流畅内容词。避免将未翻到的后半篇文章误判为“已看懂”。 |
| `SIG-IMP-03` | 带走种子词跨篇复现信号 `reencounterSeed` | 词库中 `seed_priority > 0 && seed_lesson_id !== currentLessonId` | 在另一篇新文章中遇到先前某篇结案带走的种子词（如「裕福」）：<br>- 若在有效已读页内**未查词、未句译**扫过 → 触发跨篇语境秒懂快通道，直接晋升 `fluent` 并清零 `seed_priority`；<br>- 若仍点开轻气泡 → 保留在 `recognizable`，等待后续复现。 |
| `SIG-IMP-04` | 连读与听力语速信号 | `readAlongUsed?: boolean`<br>`playbackRate?: number` | 记录连读开关与倍速（`0.75..1.5`），在计算语速负载及更新 `learner_discourse.comfortCps` 时提供观测样本。 |

### 2.3 派生信号（`SIG-DER-*`）

| 信号 ID | 名称 | 计算定义 | 用途 |
| --- | --- | --- | --- |
| `SIG-DER-01` | 聚焦卡点评分 `blockerScore` | 结合全文频次、词性权重、标题共现、流畅度缺口、跨篇种子加成计算每页 Top 4–8 卡点词 | 驱动聚焦模式（Focus Mode）与最小集预加载优先级。 |
| `SIG-DER-02` | 查词摩擦率 `frictionRate` & 句译比 `sentenceTranslateRate` | `frictionRate = (effectiveLookups / max(1, readContentTokenOccurrences)) * 100`<br>`sentenceTranslateRate = translatedInReadPages / max(1, readSentenceCount)` | 决定建议结案阶段（Stage 1/2/3）与四维理解度残差更新。 |
| `SIG-DER-03` | 本地重访成长增量 `deltaUnderstanding` | `currentUnderstanding - snapshot.estimatedUnderstanding`（基于本地 `words` 实时重算，零 LLM 成本） | 当 `stage < 3` 且 `deltaUnderstanding ≥ 0.15`（或满足更高阶段直通阈限）时，点亮 `revisitReady = true`。 |

---

## 3. 核心状态机与系统不变量

### 3.1 词汇认知流畅度光谱状态机（兼容 `words.level 1..5`）

`words` 表保留 `level ∈ {1..5}` 既有语义与触发器，同时新增流畅度字段：`fluency_stage`、`silent_exposures`、`last_silent_lesson_id`、`lookup_count`、`seed_priority`、`seed_context`、`seed_lesson_id`。

```mermaid
stateDiagram-v2
    [*] --> blind : "新词 / level=1"
    blind --> recognizable : "点词查释义 / 选为带走种子 / level=2"
    blind --> fluent : "跨2篇无摩擦曝光(last_silent_lesson_id != current)"
    recognizable --> fluent : "跨2篇无摩擦曝光 OR 跨篇种子首次无摩擦扫过"
    fluent --> recognizable : "单篇查词 >=2次 OR 展开完整词卡(重置 silent_exposures=0)"
    fluent --> active : "手工标为已认识 / 课程输出攻克 (level=4, seed_priority=0)"
    recognizable --> active : "手工标为已认识 / level=4"
    blind --> active : "手工标为已认识 / level=4"
```

#### 状态迁移铁律（Invariants）

1. **INV-01（跨篇去重）**：同一篇文章内多次出现同一词，单次结案最多累加 `silent_exposures + 1`；若 `last_silent_lesson_id === lessonId`（同一篇文章重复结案），**不得**重复累加 `silent_exposures`。
2. **INV-02（跨篇晋升阈值）**：默认 `SILENT_PROMOTE_THRESHOLD = 2`（在 2 篇不同文章的有效已读页中无摩擦通过）。对于已有跨篇带走标记的种子词（`seed_priority > 0 && seed_lesson_id !== lessonId`），仅需 **1 次**跨篇无摩擦扫过即可直接晋升 `fluent`（`level = 3`）并清零 `seed_priority = 0`。
3. **INV-03（摩擦回落）**：处于 `fluent`（`level = 3`）的词若在阅读中被主动查词 `count ≥ 2` 或 `expandedDetail === true`，降级回 `recognizable`（`level = 2`），重置 `silent_exposures = 0`。
4. **INV-04（`level = 4/5` 保护）**：`level = 4`（`active`）与 `level = 5`（用户主动忽略）不受 `silentPass` 自动覆盖或降级；尤其 `level = 5` 永远不进入卡点高亮、带走种子或复习队列。
5. **INV-05（零 SRS 膨胀 / Zero SRS Bloat）**：`parked`（阶段封存词）、`carryOver`（结案带走种子词）与 `silentPass`（无摩擦放行词）**绝对禁止**自动写入 `review_records` SRS 闪卡队列；`review_records` 仅响应用户显式存义或手工设级。

### 3.2 材料（课程包）阶段生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> Unread : "无 lesson_closures 记录 (stage=0)"
    Unread --> Stage1 : "AI 结案 · 懂大意 (stage=1)"
    Unread --> Stage2 : "AI 结案 · 读通畅 (stage=2)"
    Unread --> Stage3 : "AI 结案 · 已内化 (stage=3)"
    Stage1 --> RevisitReady : "本地检测 deltaUnderstanding >= 0.15 或 currentUnderstanding >= 0.85"
    Stage2 --> RevisitReady : "本地检测 deltaUnderstanding >= 0.15 或 currentUnderstanding >= 0.95"
    RevisitReady --> Stage2 : "再次 AI 结案升级快照"
    RevisitReady --> Stage3 : "再次 AI 结案升级快照"
    Stage1 --> Stage2 : "主动重开并升级结案"
    Stage2 --> Stage3 : "主动重开并升级结案"
```

---

## 4. 量化判定规则与三路分流算法

### 4.1 聚焦模式关键卡点（Key Blockers，每页 4–8 词）

对课程内非流畅内容词（`!isNonWordToken(text)`、非功能词 POS、`level < 3` 且 `level !== 5`、`fluency_stage ∉ {'fluent','active'}`）：
- 词频：`articleFreq`（全篇出现次数）；
- 词性权重 `posWeight`：名词/动词/形容词/形状词 `1.0`，副词 `0.6`，其余内容词 `0.75`；
- 流畅度缺口 `stageWeight`：`blind (1.25)`、`recognizable (1.0)`；
- 长度加成 `lengthBonus`：`min(1.4, 1 + (len - 1) * 0.08)`；
- 标题加权：`+2.5`（若出现在课程标题中）；
- 跨篇种子加权：`+1.8`（若 `seed_priority > 0 && seed_lesson_id !== lessonId`）。
- 单页目标数量：`targetCount = min(pageCandidates.length, clamp(round(pageCandidates.length * 0.28), 4, 8))`。

### 4.2 建议阶段推荐（Recommended Stage）

设有效已读页内内容词熟练度加权覆盖率为 `readUnderstanding`（`active=1.0, fluent=0.92, recognizable=0.58, blind=0.15`），且已读页比例 `readRatio = effectiveReadPages.length / totalPages`：
- **Stage 3（已内化）**：`readRatio >= 0.8` 且 `readUnderstanding >= 0.92` 且 `frictionRate <= 1.5` 且 `sentenceTranslateRate <= 0.08`。
- **Stage 2（读通畅）**：`readRatio >= 0.5` 且 `readUnderstanding >= 0.78` 且 `frictionRate <= 5.0`。
- **Stage 1（懂大意）**：其余情况（包括仅读了前 20%–30% 即主动收尾的场景）。

### 4.3 三路自动分流规则

针对本篇所有非流畅内容词（按 `baseForm`/词形规范去重，排除 `level = 4/5` 与 `fluency_stage ∈ {'fluent','active'}`）：
1. **路 1 · 无摩擦放行（`silentPass`）**：位于有效已读页、未在 `lookedUpWords` 中出现、且所在任何已读句均未在 `translatedSentences` 中出现。
2. **路 3 · 精选带走（`carryOver`，上限默认 4、硬上限 5）**：优先从有效已读页中**未进入 `silentPass` 的词**或**处于 `recognizable` 且频次/关键度高的词**按杠杆分排序取 Top `N`（`N ≤ 5`）：
   - 加分项：`recognizable`（`+3.0`，即「裕福」类半生不熟词优先）；被轻查 `1–2` 次（`+2.4`）；关键卡点或标题词（`+1.6`）；跨句重复出现（`+min(2.0, freq * 0.5)`）；展开详情卡壳（`+1.2`）。
   - 每个带走词绑定本篇最短且可读性最佳的一句原句语境 `sentence` 与核心释义 `definition`。
3. **路 2 · 阶段封存（`parked`）**：未读页码中的生词 + 已读页中未进 `silentPass` 且未被选入 `carryOver` 的低杠杆/低频难词。只记入结案快照 `parked_words_json`，不污染词库与 SRS 队列。

---

## 5. 四维理解度画像回流契约（衔接 `COMPREHENSION-DESIGN.md`）

在 `commitLessonClosure` 事务成功后，对受四维模型支持的语种（`japanese → 'ja'`、`german → 'de'`）执行旁路回流（异常静默降级，绝不阻断结案提交）：
1. **账号隔离**：全程包裹于 `withCourseOwner(userId ?? null, ...)`，确保多用户下 `learner-profile.json` 与 `calibration.jsonl` 严格按用户目录隔离。
2. **语法维度（`learner_grammar`）**：
   - 将有效已读句中**未点句译**句子抽出的构式记为正曝光（`recordGrammarExposure(..., { friction: false })`）；
   - 将**点过句译**句子抽出的构式记为语法摩擦（`recordGrammarExposure(..., { friction: true })`）。
3. **领域与篇章维度（`learner_domains` & `learner_discourse`）**：
   - 使用 `inferDomainsFromText` 推断题材标签；
   - 依据优先级 `gistQuizCorrect` > `selfRating` > `estimatedUnderstanding` 计算真实理解观测 `y ∈ [0, 1]`；
   - 若使用连读且提供了 `playbackRate`，按平均字符速率估算 `speechCps` 并更新 `comfortCps`；
   - 调用 `applyComprehensionFeedback`（`irt-comprehension.ts`）与 `recordCalibrationSamples`（`calibration.jsonl`，样本类型 `actualType: 'closure'`）。
4. **测试隔离保护**：当 `process.env.VITEST` 为真且未显式设置 `LEARNER_PROFILE_PATH` / `IMMERSO_DATA_DIR` 时跳过磁盘旁路写入，确保既有 Vitest 套件零文件副作用。

---

## 6. 数据模型与 HTTP 接口契约

### 6.1 SQLite 增量结构

1. **新增 `lesson_closures` 表**（加入 `USER_SCOPED_TABLES`）：
   - 主键 `id`、外键 `lesson_id REFERENCES lessons(id) ON DELETE CASCADE`、`user_id`、`stage IN (1,2,3)`、`closed_at`、`self_rating IN ('gist','smooth','hard')`、`pages_read`、`total_pages`、`friction_rate`、`sentence_translate_rate`、`estimated_understanding`、`carry_over_words_json`、`parked_words_json`、`silent_passed_words_json`、`vocab_snapshot_json`、`ai_summary`、`gist_quiz_correct`、`read_along_used`、`playback_rate`。
2. **`words` 表增量列**（在 `v3.0 words_v3` 迁移后幂等 `ALTER TABLE` 补齐并按 `level` 一次性回填 `fluency_stage`）：
   - `fluency_stage TEXT NOT NULL DEFAULT 'blind'`
   - `silent_exposures INTEGER NOT NULL DEFAULT 0`
   - `last_silent_lesson_id TEXT`
   - `lookup_count INTEGER NOT NULL DEFAULT 0`
   - `seed_priority REAL NOT NULL DEFAULT 0`
   - `seed_context TEXT`
   - `seed_lesson_id TEXT`

### 6.2 HTTP 接口契约（挂于 `/reader/api`）

| 方法 | 路径 | 职责与权限要求 | 关键入参 / 出参 |
| --- | --- | --- | --- |
| `GET` | `/lessons/:id/focus-blockers` | 返回本篇每页聚焦卡点词与跨篇种子词（仅限课程所属用户，否则 404） | Query: `sentencesPerPage?`<br>Res: `{ lessonId, totalPages, pages:[{ pageIndex, blockers, blockerScores, reencounterSeeds }], allBlockers, allReencounterSeeds }` |
| `GET` | `/lessons/:id/closure/latest` | 返回最新结案快照及基于当前本地词库实时重算的重访成长对比（非本人课程返回 404） | Res: `{ closure: LessonClosureSummary \| null }` |
| `POST` | `/lessons/:id/closure/preview` | 结合阅读轨迹做信号去噪与三路分流预览（纯计算 <200ms，不阻塞 LLM） | Body: `ReadingTrajectoryInput`<br>Res: `{ lessonId, pagesRead, totalPages, frictionRate, sentenceTranslateRate, estimatedUnderstanding, recommendedStage, aiSummary, silentPass, parked, carryOver, maxCarryOver }` |
| `POST` | `/lessons/:id/closure/commit` | 原子提交结案快照、推进 `fluency_stage` / `silent_exposures` / `seed_priority` 并异步/旁路回流四维画像 | Body: `{ stage, trajectory, selfRating?, carryOverWords?, silentPassWords?, parkedWords?, gistQuizCorrect?, aiSummary? }`<br>Res: `201 { closure, promotedWords, seedWords, parkedCount }` |
| `POST` | `/lessons/:id/closure/micro-activation` | 可选 10 秒换场景语境微活用卡生成（LLM 超时/不可用时确定性兜底） | Body: `{ seeds: [{ word, reading?, gloss?, sentence? }] }`<br>Res: `{ cards: MicroActivationCard[] }` |
| `GET` | `/lessons/:id/closure/gist-quiz` | 获取或生成 1 题 L1 简体中文主旨微测（复用 `gist-quiz.ts`） | Res: `{ quiz: PublicGistQuiz }` |
| `POST` | `/lessons/:id/closure/gist-quiz/answer` | 判分并返回解析与客观观测 `y ∈ {0,1}` | Body: `{ selectedIndex: 0..3 }`<br>Res: `{ correct, answerIndex, explanation, y }` |
| `GET` | `/lessons/summary`（扩展） | 新增 `closureStage ∈ {all, unread, closed, stage1, stage2, stage3, revisit}`；未结案条目保持既有返回结构无冗余字段 | Res: `{ items, nextCursor }` |

---

## 7. 前端交互与非功能需求（iPad `/ipad/`）

1. **低延迟要求**：聚焦卡点计算与轻气泡第一层（利用已有定义/预加载词典）应即时响应（< 50ms）；结案预览不依赖阻塞性远程 LLM 调用（< 200ms）。
2. **心理减负文案铁律**：界面严禁出现“放弃阅读”“未完成”“失败”等负向措辞；统一采用「现阶段先学到这里 · 交由 AI 结案」等正向引导。
3. **双主题与四纸张兼容**：聚焦高亮、跨篇虚线种子标、轻气泡与半屏结案抽屉必须兼容 `warm` / `light` / `sepia` / `dark` 四套纸张主题，并满足 iPad 触控最小 44px 热区要求。
4. **跨端兼容**：新增字段与接口完全向后兼容桌面端 `/reader/` 与现有 `lesson-summary.test.ts`、`v3-release-lock.test.ts`、`authorization-isolation.test.ts`。

---

## 8. 信号需求验证矩阵（Traceability Matrix）

| 需求项 | 对应信号/机制 | 自动化验证用例 |
| --- | --- | --- |
| `REQ-SIG-01` | 页面驻留去噪（`< 3000ms` 忽略、`≥ 3000ms` 采信） | `closure-service.test.ts`（dwell gate 测试） |
| `REQ-SIG-02` | 未读页生词自动进入 `parked`，不误判为 `silentPass` | `closure-service.test.ts`（partial read & parked 测试） |
| `REQ-SIG-03` | 跨篇去重（`last_silent_lesson_id`）与跨 2 篇自动晋升 `fluent` | `closure-service.test.ts`（cross-lesson promotion 测试） |
| `REQ-SIG-04` | 带走种子词跨篇复现 1 次无摩擦扫过快通道晋升 `fluent` | `closure-service.test.ts`（seed re-encounter fast-track 测试） |
| `REQ-SIG-05` | `fluent` 词多次点查/展开词卡后回落 `recognizable` | `closure-service.test.ts`（friction demotion 测试） |
| `REQ-SIG-06` | 带走种子上限硬约束 `≤ 5` 且 `parked/carryOver` 不写 `review_records` | `closure-service.test.ts`（cap & zero-SRS bloat 测试） |
| `REQ-SIG-07` | 本地重访成长检测（`Δ ≥ 0.15` 触发 `revisitReady`） | `closure-service.test.ts`（revisit growth 测试） |
| `REQ-SIG-08` | 结案信号隔离回流四维 `learner-profile` | `closure-service.test.ts`（4D IRT feedback & owner isolation 测试） |
| `REQ-SIG-09` | HTTP 接口参数校验、多用户 404 隔离与 `summary?closureStage=` 筛选 | `closure.test.ts` & `lesson-summary.test.ts` |
