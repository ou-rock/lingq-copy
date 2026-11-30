# PRD：阅读理解度与 AI 结案增强规范（Reader Comprehension & Closure Enhancements）

> **文档状态**：正式增强基线 v1.0（2026-11-29，基于已落地生产代码与 M1/M2 一致性对齐基线整理）  
> **适用范围**：langRock 阅读沉浸后端（`/api/*` 与统一网关 `/reader/api/*`）、Web 阅读器（`/reader/`）及 iPad 轻阅读器（`/ipad/`）  
> **关联基线文档**：[`docs/PRD-progressive-reading-and-ai-closure.md`](./PRD-progressive-reading-and-ai-closure.md) · [`docs/SRS-progressive-reading-and-ai-closure.md`](./SRS-progressive-reading-and-ai-closure.md) · [`docs/READER-COMPREHENSION-DESIGN.md`](./READER-COMPREHENSION-DESIGN.md) · [`docs/COMPREHENSION-DESIGN.md`](./COMPREHENSION-DESIGN.md) · [`docs/ARCHITECTURE.md`](./ARCHITECTURE.md)  
> **一句话定位**：**在严格遵守三份核心阅读基线文档与 `ARCHITECTURE.md` 已知架构边界的前提下，正式沉淀并规范化已落地的 52 项超前增强能力（Track A 24 项 + Track B 28 项），打通渐进式阅读结案、最小集预加载、多端容错与词级理解度闭环。**

---

## 第 1 章：背景、基线边界与三层职责划分

### 1.1 为什么需要本增强 PRD

在「渐进式阅读与 AI 阶段性结案（Track A）」与「Reader 词级理解度与重点词引导（Track B）」两大特性落地与全仓核对过程中，工程团队在满足三份核心基线文档（[`PRD-progressive-reading-and-ai-closure.md`](./PRD-progressive-reading-and-ai-closure.md)、[`SRS-progressive-reading-and-ai-closure.md`](./SRS-progressive-reading-and-ai-closure.md)、[`READER-COMPREHENSION-DESIGN.md`](./READER-COMPREHENSION-DESIGN.md)）的基础上，针对真实阅读流畅度、多端协同、长尾延迟兜底、防碰撞与测试隔离追加了大量生产级增强。

为避免“文档只写理念、代码另有隐性逻辑”或将既有 Course 基线误标为新功能，本 PRD 对 M1/M2 对齐后的真实代码进行全量盘点，将全部 **52 项已验证增强能力**（Track A `A-01`–`A-24`，Track B `B-01`–`B-28`）纳入正式规范。

### 1.2 三重边界划分：基线修复 vs Course 基线 vs 本 PRD 增量

1. **纯基线对齐修复（M1/M2 Conformance Fixes，不计入超前增强）**
   - **Track A M1 纯对齐项**：`idx_lesson_closures_lookup` 索引与 `nextMonotonicClosureTimestamp`（消除 `SCAN lc` / `TEMP B-TREE`）、`review-service.ts` 同步 `fluency_stage`、`findWordWithBaseForm` 词族查重、`GERMAN_STOPWORDS` 长度过滤修复、`computeWholeLessonVocabState` 重访基线口径对齐、`<3000ms` 驻留门控去噪与 `sentenceIndex` 作用域校验、`actualType: 'closure'` 与 `gist-quiz.ts` 测试隔离、`innerHTML` 转 `textContent` 防 XSS、`underline` 模式清除已流畅词下划线及 `44px` 触控热区。
   - **Track B M2 纯对齐项**：统一 `20_000ms` 翻译超时（移除死常量 `TIMEOUT_MS = 3000`）、`wordKey(word)` 大小写对齐修复德语名词高亮与反写、`dictionary-inflight.test.ts` 目录隔离、`/comprehension/:language/:word` 的 `req.user?.id` 权限收口与 `baseForm` 回退。
   - **被 M1/M2 修正并同步反映到本 PRD 的增强面**：`readUnderstanding` 会话查词惩罚（`A-07`）、iPad 书架 7 档筛选胶囊（`A-15`）、`state.bubbleTarget` 解耦与长按/左滑手势及 `✓ 我已秒懂` 去噪（`A-12`）、结案抽屉切档清空 `aiSummary`（`A-13`）、`level >= 4` 清零 `seed_priority`（`A-24`）、`shouldUseDiskCache()`（`B-13`）、`assignQuestionIds` 碰撞消歧（`B-02`）、`key: word` 与服务端 `readerLevel < 4` 强守卫（`B-09`/`B-10`）、`resolveWordStatus`（`B-28`）、`L1/L2/L3` 批量评测与 `L1` 专属清理（`B-19`）。

2. **Course 侧基线（[`COMPREHENSION-DESIGN.md`](./COMPREHENSION-DESIGN.md)）与 Reader 新增强对照**

| 能力维度 | `COMPREHENSION-DESIGN.md`（Course 侧基线） | Reader 侧新增强 / 工程扩展（本 PRD 规范范围） |
| --- | --- | --- |
| **三级判定链** | §4.1：`Jev` → `StepFun`（`judgeWithChat`）→ 本地启发式（`0..5`） | 新增 `local-chat`（`LANGROCK_CHAT_MODE=local`）与多提供方故障转移（`DeepSeek → Ark → StepFun`）；降级 LLM 结果写回 `jev-cache`；`out.error` 透传原始 `jevError`；`assignQuestionIds` 碰撞消歧（`B-02`） |
| **显式状态标签** | Course 侧未传递 `learner_status` | `READER-COMPREHENSION-DESIGN.md` 定义 `L0/L1` 省略、`L2` `learning`、`L3` `near mastery`、`L4` `known`；**本 PRD 增量**：`L5 = 'ignored (already known)'`（`B-01`） |
| **60 秒熔断冷却** | §4.1：仅作用于 `judgeComprehension` | 扩展至同时熔断 `judgeArticleImpact` 与 `analyzeTextDemand`；`localChatSelected()` 开启时跳过冷却（`B-03`） |
| **基础偏序闭合** | §4.3：250 个 N5+N4 基础汉字，`≥ 50` 非基础已知词置 `foundation_covered: true` | 在 Reader 侧 `judgeComprehension` 复用（`READER-COMPREHENSION-DESIGN.md` 未展开），保留记录（`B-04`） |
| **文本需求剖析** | §14.2：`TextDemandProfile` 永久缓存与 `computeSpeechCps`（Course 4D 专用） | 实现层补充 3 行中文背景导读 `domainBrief`、`heuristicTextDemand` 与 `local-chat` 兜底（Course 模块复用，非 Reader HTTP 直调） |
| **TypeSafe 客户端** | §3, §9：`POST /v1/systemone` 基础请求与 `JEV_CACHE_DIR` | 新增按账号隔离的并发请求合并 `shareInFlight`、`TYPESAFE_TIMEOUT_MS`（`15_000ms`）、`TYPESAFE_CONFIG_PATH` 与 `HTTP_*/BAD_*` 严格错误归一化（`B-07`） |

### 1.3 跨轨道共享面

以下后端与网关接口同时服务 Track A（iPad 轻阅读）与 Track B（Web Reader 理解度），两轨共享同一份 SQLite 词库与缓存内核：

| 共享面 | 所属代码文件 | Track A 用途 | Track B 用途 |
| --- | --- | --- | --- |
| `GET /api/words/:language`（网关 `/reader/api/words/:language`） | `apps/lingq/backend/src/routes/vocabulary.ts`、`db/reader-word-key.ts`、`db/database.ts` | 携带 `?lessonId=` 过滤并下发 `fluencyStage`、`silentExposures`、`lookupCount`、`seedPriority`（`A-01`） | 通过 `readerWordKeySql` 与 `idx_words_reader_key` 实现大小写敏感的词条精确匹配（`B-12`） |
| `PUT /api/words/batch-status`（网关 `/reader/api/words/batch-status`） | `apps/lingq/backend/src/routes/vocabulary.ts`、`services/vocabulary-service.ts` | iPad 端「本页全部标记为已掌握」（`level = 4`）（`A-17`） | Web 端「熟词清理」一键批量改级（支持 `level 1..5`，含 `level = 5` 忽略）（`B-11`） |
| `resolveWordStatus` & `updateWordStatus` | `apps/lingq/backend/src/services/vocabulary-service.ts`、`services/review-service.ts` | `level >= 4`（含 `level = 5`）清零 `seed_priority`（`A-24`） | 单词/批量理解度按 `exact → LOWER → baseForm` 解析 `readerLevel`（`B-28`） |
| `POST /api/translate/preload` 与 `translation-cache.ts` | `apps/lingq/backend/src/services/preload-service.ts`、`services/translation-cache.ts`、`routes/vocabulary.ts` | iPad 单页/全篇最小集预加载与 `/reader/api/tts` 路径重写（`A-10`） | 共享 `translation-cache.json`、`shouldUseDiskCache()` 测试隔离与防注入提示词（`B-13`） |

---

## 第 2 章：Track A —— 渐进式阅读与 AI 结案后端增强（`A-01`..`A-09`、`A-18`..`A-24`）

```mermaid
flowchart TB
    Req["前端轨迹 / 分页参数<br/>sentencesPerPage ∈ [4, 48] (默认 16)"] --> Block["focus-blockers<br/>posWeight 兜底 0.85 / 小页全量保留"]
    Req --> Prev["closure/preview"]
    Prev --> ReadU["readUnderstanding<br/>扣减单次会话查词惩罚 min(0.4, cnt*0.15)"]
    Prev --> Triage["三路分流增强<br/>bestSentence(12..85/目标42) + 2层释义兜底<br/>+ carryOver 互斥加分与 1.5/2.0 门槛"]
    Triage --> Comm["closure/commit"]
    Comm --> FirstEnc["首次建词(level=1, 零 review_records)<br/>+ word_contexts 同步<br/>+ catalog revision 自增"]
    Comm --> Summary["0ms 模板 aiSummary<br/>+ revisitReady 实时重算 / Stage 1->3 跃迁"]
    Comm --> IRT["4D IRT 旁路回流<br/>closure-v1 Demand + auto-grammar 归因"]
```

### 2.1 分页、卡点评分与句法/释义启发式规则

1. **后端与 iPad 统一分页策略与边界钳制（`A-18`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`SENTENCES_PER_PAGE_DEFAULT = 16`，`buildPages`）、[closure.ts](../apps/lingq/backend/src/routes/closure.ts)（`parseTrajectory`）、[shell/public/ipad/app.js](../shell/public/ipad/app.js)（`SENTENCES_PER_PAGE = 16`, `SENTENCES_PER_PARAGRAPH = 4`）。
   - **增强行为**：`parseTrajectory` 接收可选整型 `sentencesPerPage >= 4`；`buildPages` 将每页句数钳制在 `[4, 48]` 区间（默认 `16`），`FocusBlockersResponse` 回显最终生效的 `sentencesPerPage`，确保前后端页码索引严格一致。
2. **卡点词性缺省权重与小页保留策略（`A-19`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`posScoreWeight` 与 `computeFocusBlockers`）。
   - **增强行为**：对于未标注 `part_of_speech` 的 token（如德语、粤语或未携带词性字段的分词），`posScoreWeight(null)` 取 **`0.85`**（介于副词 `0.6` 与名/动/形 `1.0` 之间）；当单页候选词总数 `<= 4` 时直接保留全部候选词（`sorted.length`），不强制截断或凑数。
3. **聚焦原句挑选与双层释义兜底（`A-06`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`bestSentence`、`getWordDefinitionHint`）。
   - **增强行为**：
     - `bestSentence` 优先从有效已读页句子中筛选字符长度处于 **`12..85`** 的句子，并以 **`Math.abs(len - 42)`**（越接近 `42` 字符越优先）挑选可读性最佳例句；
     - `getWordDefinitionHint` 采用两层查询：先查 SQLite `word_definitions`（匹配 `word` 或 `baseForm`，`ORDER BY id DESC LIMIT 1`），未命中再查 `translation-cache`（[`getCachedWordDefinitions`](../apps/lingq/backend/src/services/translation-cache.ts)，同样支持 `baseForm` 回退）。
4. **阶段推荐中的会话查词惩罚隔离（`A-07`，M1 更新）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`previewLessonClosure`）。
   - **增强行为**：将动态会话惩罚从全篇 `estimatedUnderstanding` 剥离：`estimatedUnderstanding` 严格保持全篇词库基线权重均值（用于重访对比）；而 **`readUnderstanding`** 在已读页内容词基础上施加单次会话查词扣分 **`min(0.4, lookupCountSession * 0.15)`**（单词扣分后下限保底 **`0.1`**），专门驱动 `recommendClosureStage` 的 Stage 1/2/3 推荐。
5. **带走种子词互斥加分、门槛与晋升防重复（`A-20`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`previewLessonClosure` Track 3 分流）。
   - **增强行为**：
     - `lookupCountSession === 1` 记 **`+2.4`**，`lookupCountSession >= 2 || expandedSession` 记 **`+2.1`**（二者互斥，不叠加 `+1.2`）；
     - 同一词族若已通过 `silentPass` 满足 `willPromoteToFluent = true`，其全部形态立即从 `carryOver` 候选中剔除，防止“刚晋升流畅又被当种子带走”；
     - 候选词准入门槛为 **`score >= 1.5 || lookupCountSession > 0`**；若该词族同时出现在 `silentByFamily` 中，则要求更高门槛 **`score >= 2.0`**，确保纯盲区首次无摩擦扫过的词留在 `silentPass`。

### 2.2 结案快照、首次建词、零 LLM 总结与重访跃迁增强

1. **未入库生词的首次建词与零 SRS 记账（`A-21`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`commitLessonClosure` Step 1 & Step 2）。
   - **增强行为**：对于尚未存在于 `words` 表的生词，在结案提交时按规范 `baseForm`（或词面）以 `level = 1, fluency_stage = 'blind'` 落库：`lookedUpWords` 记入 `lookup_count = totalCount`，`silentPass` 记入 `silent_exposures = 1, last_silent_lesson_id = lessonId`，从而让跨篇无摩擦曝光从第 1 篇即可累积，同时**零写入 `review_records`**。
2. **带走种子词自动同步 `word_contexts`（`A-04`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`commitLessonClosure` Step 3）。
   - **增强行为**：在 `commit` 事务内，对每条非空 `seed.sentence` 的带走词去重检查并写入 `word_contexts(user_id, word_text, language, lesson_id, sentence, created_at)`，使 iPad 结案带走的原句语境直接复用到 Web `/reader/` 词卡语境面板，仍保持零 `review_records` 写入。
3. **结案接口拓展字段与扁平兼容载荷（`A-03`）**
   - **代码位置**：[types/index.ts](../apps/lingq/backend/src/types/index.ts)（`ReadingTrajectoryInput`、`ClosurePreviewResponse`、`ClosureCommitResponse`、`VocabSnapshot`）、[closure.ts](../apps/lingq/backend/src/routes/closure.ts)。
   - **增强行为**：
     - `ClosurePreviewResponse` 新增 `effectiveReadPages: number[]`、`readCoverageRatio: number` 与完整 `snapshot: VocabSnapshot`（含 `totalContentWords, blind, recognizable, fluent, active, parked, estimatedUnderstanding, baselineFluentRatio, parkedWords, blockerWords`）；
     - `POST /api/lessons/:id/closure/commit` 支持当 `body.trajectory` 缺省时回退解析根节点扁平字段（`parseTrajectory(body.trajectory ?? body)`），并在响应中新增 **`demotedWords: string[]`**（因本次反复查词或展开详情从 `fluent` 回落为 `recognizable` 的词列表）。
4. **增强重访对比指标与 Stage 1→3 自动直通推荐（`A-02`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`computeLocalRevisitMetrics`）、[types/index.ts](../apps/lingq/backend/src/types/index.ts)（`RevisitStatus`、`LessonClosureSummary`）、[lesson-summary.ts](../apps/lingq/backend/src/services/lesson-summary.ts)。
   - **增强行为**：
     - `GET /api/lessons/:id/closure/latest`、`POST /api/lessons/:id/closure/commit` 与 `GET /api/lessons/summary` 返回的 `LessonClosureSummary` 除基础 `revisitReady` 与 `deltaUnderstanding` 外，新增：**`previousBlockerCount`**、**`currentBlockerCount`**（通过 `resolveWordRow` 实时核验 `snapshot.blockerWords`）、**`parkedTotal`**、**`parkedNowMastered`**（`level >= 3 || stage === 'fluent' || stage === 'active'`）以及 **`suggestedNextStage: 2 | 3 | null`**；
     - 当 `stage === 1` 且 `revisitReady` 为真时，若 `currentUnderstanding >= 0.94`，直接推荐 **`suggestedNextStage = 3`**（跨级直通 Stage 3），否则推荐 `2`；`stage === 2` 时推荐 `3`。
5. **零 LLM 结案摘要与 `revisit` 内存分页过滤（`A-22`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`buildClosureAiSummary`）、[lesson-summary.ts](../apps/lingq/backend/src/services/lesson-summary.ts)（`listLessonSummaries`）。
   - **增强行为**：`buildClosureAiSummary` 使用零延迟确定性中文模板生成阶段摘要，确保 `preview`/`commit` 响应 `< 200ms`；当 `GET /api/lessons/summary?closureStage=revisit` 时，SQL 先过滤最新阶段 `IN (1, 2)`（不带 SQL `LIMIT`），再经 `getBatchClosureSummaries` 批量实时计算 `revisitReady` 后于内存中按 `limit` 切片并签发游标 `nextCursor`。
6. **目录版本号失效与跨表词库扩展同步（`A-05`、`A-24`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)、[lesson-catalog.ts](../apps/lingq/backend/src/db/lesson-catalog.ts)、[vocabulary-service.ts](../apps/lingq/backend/src/services/vocabulary-service.ts)、[review-service.ts](../apps/lingq/backend/src/services/review-service.ts)、[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)。
   - **增强行为**：
     - `commitLessonClosure` 递增 `lesson_catalog_revision`，使游标翻页中的旧游标干净返回 `409`（`LessonCursorError`）而非漏行或重复；
     - `GET /api/words/:language`（可选 `?lessonId=`）下发 `WordFluencyMeta`（`fluencyStage`, `silentExposures`, `lookupCount`, `seedPriority`, `seedContext?`, `seedLessonId?`），带 `Cache-Control: private, no-cache` 与 `Vary: Cookie, Authorization`（`A-01`）；
     - `updateWordStatus` 与 `applyReviewResult` 对所有 **`level >= 4`**（含忽略态 **`level = 5`**）统一清零 `seed_priority = 0`（`A-24`）。

### 2.3 四维回流增强、微活用卡/主旨微测与网关懒加载路由

1. **合成 `closure-v1` `TextDemandProfile` 与自动 `grammar` 归因（`A-08`）**
   - **代码位置**：[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`feedbackToLearnerProfile`）、[calibration.ts](../apps/lingq/backend/src/course/lib/calibration.ts)。
   - **增强行为**：针对 `ja`/`de` 课程，结案后旁路合成 `version: 'closure-v1'` 的启发式需求侧对象（`syntaxDemand = clamp(0.3 + allPatterns.length * 0.04, 0.2, 0.9)`、`discourseDemand = clamp(0.35 + (translatedSet.size / totalReadSentences) * 0.5, 0.2, 0.9)`、`domainDemand = dailyOnly ? 0.25 : 0.6`、`speechCps = readAlongUsed ? clamp(5.5 * (playbackRate || 0.9), 2, 16) : null`）；当 `gistQuizCorrect` 与 `selfRating` 均缺省时以 `clamp(estimatedUnderstanding, 0.25, 0.95)` 作为观测 `y`；当 `translatedSet.size > 0 && estimatedUnderstanding >= 0.8` 时自动附带 `attribution: ['grammar']`。在 `VITEST` 且未配置 `LEARNER_PROFILE_PATH`/`IMMERSO_DATA_DIR`/`CALIBRATION_PATH` 时自动跳过磁盘写入。
2. **微活用卡生成规则、2 卡上限与主旨微测隔离标志（`A-09`）**
   - **代码位置**：[types/index.ts](../apps/lingq/backend/src/types/index.ts)（`MicroActivationCard`）、[closure.ts](../apps/lingq/backend/src/routes/closure.ts)、[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)（`generateMicroActivationCards`）、[gist-quiz.ts](../apps/lingq/backend/src/course/lib/gist-quiz.ts)。
   - **增强行为**：`POST /api/lessons/:id/closure/micro-activation`（网关 `/reader/api/lessons/:id/closure/micro-activation`）强制将 `seeds` 截断至最多 **2** 张卡；LLM 路径调用 `tier: 'flash'`（`maxTokens: 240`, `temperature: 0.4`, `timeoutMs: 10_000`, `label: 'ClosureMicroActivation'`），超时或 `VITEST` 环境自动回退日/德/通用确定性挖空模板（`＿＿＿`），返回 `{ word, reading?, gloss, originalSentence, freshSentence, clozeSentence, freshTranslation, source: 'llm' | 'heuristic' }`。`GET /api/lessons/:id/closure/gist-quiz` 与 `POST /api/lessons/:id/closure/gist-quiz/answer`（网关 `/reader/api/lessons/:id/closure/gist-quiz*`）按 `lesson-${lesson.id}` 键缓存，并在 `VITEST` 下自动启用 `noCache` 与 `skipLlm`（除非显式设置 `CLOSURE_ENABLE_LLM_IN_TEST`）。
3. **结案与卡点路由懒加载拦截（`A-23`）**
   - **代码位置**：[server.ts](../apps/lingq/backend/src/server.ts)。
   - **增强行为**：`server.ts` 在通用 `/api/lessons` 之前通过正则 `^/lessons/[^/]+/(?:closure|focus-blockers)(?:/|$)` 将请求路由至 `lazyClosureRouter`，避免结案或聚焦卡点请求触发加载 `jsdom`、`kuromoji`、`jieba`、`JSZip` 等重型课程导入工具链。

---

## 第 3 章：Track A —— 最小集预加载与 iPad 轻阅读端（`/ipad/`）增强（`A-10`..`A-17`）

### 3.1 后端最小集预加载引擎与前端编排（`A-10`）

- **代码位置**：[preload-service.ts](../apps/lingq/backend/src/services/preload-service.ts)、[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)、[tts.ts](../apps/lingq/backend/src/routes/tts.ts)、[shell/public/ipad/api.js](../shell/public/ipad/api.js)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)。
- **接口路径**：`POST /api/translate/preload`（网关：`POST /reader/api/translate/preload`）。
- **核心增强规则**：
  1. **服务端双级缓存 + 批处理**：单次上限 `MAX_WORDS_PER_REQUEST = 40`、`MAX_SENTENCES_PER_REQUEST = 24`；先命中 `translation-cache` 与磁盘 `tts-service`；未命中词句按 `LLM_BATCH_MAX_WORDS = 16`、`LLM_BATCH_MAX_SENTENCES = 10` 合并为紧凑 JSON 调用 LLM（`tier: 'flash'`, `maxTokens: 1400`, `temperature: 0.1`, `timeoutMs: 28_000`, `label: 'PreloadTranslate'`）；缺失 TTS 按 `TTS_CONCURRENCY = 2`（默认 `rate = 0.9`）先句后词并发合成。
  2. **统一网关 TTS 路径重写**：当 `req.baseUrl.startsWith('/reader')` 时，自动将返回中的 `/api/tts/...` 重写为 `/reader/api/tts/...`。
  3. **iPad 前端三段式编排**：`collectMinimalSetForPage` 排除 `level >= 3 / fluent / active` 词，按 `(blocker ? 2 : 0) + (seed ? 1 : 0)` 排序，在聚焦模式下取前 **`12`** 个优先词（无焦点词时回退 **`8`** 个）；`autoPreloadCurrentAndNext` 自动预热当前页（状态pill `备课中…` → `本页就绪`）并静默接力下一页（`全篇就绪`）；`preloadWholeLesson` 支持从当前页向前环绕整篇预热并支持再次点击中止（`已停止后台预加载`），同步灌注 `audio.js` TTS 内存缓存并实时点亮已打开的 `#inspector` 句译。

### 3.2 iPad 轻阅读交互、二层气泡与结案抽屉增强（`A-11`..`A-13`）

1. **翻页实时跨篇种子“语境秒懂”轻提示（`A-11`）**
   - **代码位置**：[shell/public/ipad/app.js](../shell/public/ipad/app.js)（`checkSilentSeedOnPageLeave`、`goToPage`）。
   - **增强行为**：离开某页时若该页驻留 `>= 3000ms`，为页内首个位于未翻译句、未查词且此前未弹窗（`silentToastedSeeds`）的 `reencounterSeed`（`level < 3` 且非 `fluent`/`active`）弹出轻提示 `✨ 语境秒懂「${k}」，将自动晋升流畅态`。
2. **一层轻气泡 `✓ 我已秒懂`、认知徽章与手势增强（`A-12`，M1 更新）**
   - **代码位置**：[shell/public/ipad/index.html](../shell/public/ipad/index.html)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)、[shell/public/ipad/ipad.css](../shell/public/ipad/ipad.css)。
   - **增强行为**：
     - 气泡 `#qb-badge` 按认知态展示 `🌱 带走再遇` / `半熟待激活` / `已流畅`；
     - 气泡内释义按 `state.wordDefs → state.preloadedWordDefs (0ms) → GET /reader/api/dictionary/:language/:word` 三级解析；
     - 点击 `#btn-qb-known`（`✓ 我已秒懂`）乐观置为 `level = 4` / `fluency = 'active'` 并调用 `PUT /reader/api/words/:word/known`，同时从 `state.trajectory.lookedUpWords` 中**去噪**（`count <= 1 && !expandedDetail` 直接删除该次记录；`count > 1` 则 `count -= 1`）；
     - 将 `state.bubbleTarget` 与 `state.selection` 解耦以保证 `#inspector` 同步，支持词元 **480ms 长按**直达完整词卡（`expandTokenDirectToInspector`）及气泡 **左滑手势**（`dx < -48 && |dx| > |dy| * 1.4`）展开详情。
3. **末页结案按钮、书签清理与抽屉选词保护（`A-13`，M1 更新）**
   - **代码位置**：[shell/public/ipad/index.html](../shell/public/ipad/index.html)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)。
   - **增强行为**：文章尾部 `.article-footer` 常驻 `#btn-footer-closure`（`✓ 现阶段先学到这里 · AI 结案`）；提交结案成功后若匹配当前课程则清理 `localStorage['langrock.ipad.lastRead']`；抽屉内支持手动切换 Stage `1/2/3`（若与推荐阶段不一致，`sameStage` 守卫自动置空 `preview.aiSummary` 由服务端重算对应阶段摘要）及交互式增删带走词芯片（硬上限 `maxCarryOver = 5`）。

### 3.3 PWA 认证引导、多维书架、iOS WebKit 连读与排版辅助（`A-14`..`A-17`）

1. **PWA 清单、首任管理员引导与路由记忆（`A-14`）**
   - **代码位置**：[shell/server.mjs](../shell/server.mjs)、[shell/public/ipad/manifest.webmanifest](../shell/public/ipad/manifest.webmanifest)、[shell/public/ipad/index.html](../shell/public/ipad/index.html)、[shell/public/ipad/api.js](../shell/public/ipad/api.js)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)。
   - **增强行为**：网关挂载零构建原生 ES Module SPA `/ipad/` 及回退 `/ipad/{*path}`；支持独立 PWA 安装、`GET /reader/api/auth/me` 首任管理员初始化检测与 `POST /reader/api/auth/register-first-admin` 注册、Hash 深链 `#/lesson/:id`、按课页码记忆 `langrock.ipad.page.<id>` 与继续阅读横幅 `langrock.ipad.lastRead`。
2. **多维书架筛选（含 `/counts` 与全部 7 档阶段胶囊）及三模快捷导入（`A-15`，M1 更新）**
   - **代码位置**：[lessons.ts](../apps/lingq/backend/src/routes/lessons.ts)、[lesson-summary.ts](../apps/lingq/backend/src/services/lesson-summary.ts)、[shell/public/ipad/index.html](../shell/public/ipad/index.html)、[shell/public/ipad/api.js](../shell/public/ipad/api.js)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)。
   - **增强行为**：
     - `#lib-stage-tabs` 完整暴露后端 7 档 `CLOSURE_STAGE_FILTERS`（`all/unread/closed/stage1/stage2/stage3/revisit`：`全部/待开启/已结案/Stage 1/Stage 2/Stage 3/✨ 可升级`）；
     - 书架联动 `GET /api/lessons/counts`（自动切换到最多课程语种）、排序（`date`/`progress`）、CEFR 等级（`A1..C2`）、`260ms` 防抖搜索、游标分页（`limit = 24`）及书架日夜切换按钮；
     - 3 模式快捷导入弹窗（`#import-lang` 提供 `japanese` / `german` / `cantonese` 3 语种，对应 `LANG_META` 中含 `courseId` 的语种）：网页 URL（`POST /reader/api/lessons/import-url`）与粘贴文本（`POST /reader/api/lessons`）携带幂等键 `Idempotency-Key: ipad_<ts>_<rand>`，YouTube 模式直连 `POST /api/v1/import/youtube`（不携带 `Idempotency-Key`），均支持导入后直开阅读。
3. **iOS WebKit 单 `<audio>` 连读引擎与时间轴对齐（`A-16`）**
   - **代码位置**：[shell/public/ipad/audio.js](../shell/public/ipad/audio.js)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)、[shell/public/ipad/api.js](../shell/public/ipad/api.js)。
   - **增强行为**：针对 iOS WebKit 自动播放限制，在首次 `pointerdown` 时用静音 `SILENT_WAV` 解锁单实例 `HTMLAudioElement`；维护 `${lang}|${rate}|${text}` 会话内存缓存并与预加载打通；`alignTimingsToTokens`（14 字符前瞻、`35ms` 轮询逐词高亮与自动滚屏）在缺少逐词时间戳时基于 `loadedmetadata` 时长加权回退；连读时预合成 `idx + 1` 句，支持 `#btn-readalong-from-here`（从此连读）与浏览器 `speechSynthesis` 兜底。
4. **词组标选、`Aa` 排版控制、整页标熟与键盘/触控手势（`A-17`）**
   - **代码位置**：[shell/public/ipad/index.html](../shell/public/ipad/index.html)、[shell/public/ipad/app.js](../shell/public/ipad/app.js)、[shell/public/ipad/ipad.css](../shell/public/ipad/ipad.css)。
   - **增强行为**：两步点选创建/加载/删除多词短语（`POST /api/phrases`、`GET /api/phrases/:lessonId`、`DELETE /api/phrases/:phraseId`，均走网关 `/reader/api/...`）；`Aa` 面板持久化至 `localStorage['langrock.ipad.prefs']`（4 套纸张主题 + `<meta name="theme-color">`、字号 `17..34px` 步进 2、`serif/sans`、行距 `1.8/2.08/2.38`、标记样式 `tint/underline/quiet`、语速 `0.75..1.15x`、`autoSpeak`/`focusMode`/`adaptiveRuby` 调用 `GET /reader/api/lessons/:id/reading-aids` 且含离线 `katakanaToHiragana` 兜底）；横屏折叠侧栏与竖屏 `46dvh` 抽屉适配；`#btn-mark-page-known` 整页批量标熟（`PUT /reader/api/words/batch-status`）并兼容单字改级与存义（`PUT /reader/api/words/:word/status`、`POST /reader/api/words/:word/definition`）；左右划页（`|dx| > 72 && |dx| > |dy| * 1.8`）与外接键盘快捷键（`ArrowLeft`/`ArrowRight`/`Escape`/`1..4`）。

---

## 第 4 章：Track B —— 词级理解度引擎与多端容错增强（`B-01`..`B-15`、`B-26`..`B-28`）

### 4.1 贝叶斯判定链、`L5` 忽略态、`local-chat` 与防碰撞机制（`B-01`..`B-05`）

1. **`L5` 忽略态显式状态映射（`B-01`）**
   - **代码位置**：[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)（`EXPLICIT_STATUS_LABELS`、`HEURISTIC_UNDERSTANDS`、`buildJudgePrompt`）。
   - **增强行为**：在基线 `L0–L4` 之上扩展 `EXPLICIT_STATUS_LABELS[5] = 'ignored (already known)'` 与 `HEURISTIC_UNDERSTANDS[5] = 1.0`，向 Jev `state.phrases[qid]` 与后备 LLM 提示词透传忽略状态。
2. **三级判定链扩展：`local-chat`、后备结果缓存与 `assignQuestionIds`（`B-02`，M2 更新）**
   - **代码位置**：[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)（`chatSource`、`judgeWithChat`、`assignQuestionIds`、`judgeComprehension`）、[local-chat.ts](../apps/lingq/backend/src/ai/local-chat.ts)。
   - **增强行为**：
     - `ChatSource = 'local-chat' | 'stepfun' | 'llm'` 识别本地模型（`LANGROCK_CHAT_MODE=local`，标签 `'本地模型'`）、`StepFun` 与多提供方（DeepSeek/火山方舟）；
     - 当 `localChatSelected()` 为真时，跳过 `keyPresent()` / `inCooldown()` / Jev，直接路由 `judgeWithChat`；
     - 后备 LLM 判定结果（非 `noCache` 时）写回 `jev-cache`（`CACHE_VERSION = 'v4'`），同时在 `out.error` 保留原始 `jevError` 供前端展示降级原因；
     - **`assignQuestionIds`**：针对词根碰撞、空键或 `effort:` 前缀键生成唯一 `qid`（`${base}#${suffix}`），彻底消除批量分块中词条结果互相覆盖（`judgeComprehension` 与 `judgeArticleImpact` 共用）。
3. **60 秒熔断冷却扩展至全文影响度与文本需求剖析（`B-03`）**
   - **代码位置**：[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)（`inCooldown`、`enterCooldown`、`judgeArticleImpact`、`analyzeTextDemand`）。
   - **增强行为**：`judgeComprehension` 触发的 60 秒全局冷却期同时作用于 `judgeArticleImpact` 与 `analyzeTextDemand`，在 Jev 不可用期间零等待直接降级（`localChatSelected()` 开启时豁免冷却）。
4. **基础偏序闭合 `foundationSolid` 与单次调用 `itemLimit` 降级（`B-04`、`B-05`）**
   - **代码位置**：[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)。
   - **增强行为**：复用 Course 侧 `FOUNDATION_KANJI`（250 字）与 `>= 50` 非基础已知词置 `foundation_covered = true`（`B-04`）；单次调用默认 `itemLimit = 40`、`knownLimit = 600`，超出 `itemLimit` 的词条按 `heuristicVerdict(item)` 确定性降级，零额外模型计费（`B-05`）。

### 4.2 启发式影响度兜底、并发合并与 5 语种适配（`B-06`..`B-10`）

1. **确定性 `heuristicImpact` 影响度兜底与缓存键（`B-06`）**
   - **代码位置**：[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)（`heuristicImpact`、`judgeArticleImpact`、`impactCacheKey`）。
   - **增强行为**：在本地模型模式、无密钥、冷却期、缺失 `noul` 或 Jev 报错时，按确定性公式计算影响度：基础分 `0.25` + 标题共现 `+0.35` +（全系列/全文频次 `>= 4` 加 `+0.30`，`>= 2` 加 `+0.18`）+ 跨课分布（`totalParts > 1 && partsAppeared >= 2` 加 `+0.12`）+ 实词词性（名词/动词/形容词 `+0.12`），钳制至 **`[0.05, 0.95]`**。缓存版本 `IMPACT_CACHE_VERSION = 'impact-v4'`，上限 `80` 词，`IMPACT_CHUNK = 8`，`IMPACT_CONCURRENCY = 4`。
2. **按账号隔离的并发请求合并与客户端加固（`B-07`）**
   - **代码位置**：[in-flight.ts](../apps/lingq/backend/src/course/lib/in-flight.ts)（`shareInFlight`、`pendingDecisions`）、[typesafe.ts](../apps/lingq/backend/src/course/typesafe.ts)。
   - **增强行为**：`shareInFlight` 读取 `courseOwner()`；**未认证/无 owner 时 fail-closed 直接跳过合并**；同账号并发相同请求按 `SHA-256([owner, url, apiKey, timeout, body])` 合并复用单次上游调用；`typesafe.ts` 支持 `TYPESAFE_TIMEOUT_MS`（默认 `15_000ms`）与 `TYPESAFE_CONFIG_PATH`，严格校验并归一化 `NO_KEY / QUESTIONS_REQUIRED / BAD_QUESTION / TimeoutError / HTTP_<status> / BAD_RESPONSE / BAD_ANSWER`，且主动取消未读 HTTP 响应体防止连接泄露。
3. **5 语种全量支持与 `/batch` 双形态输入/系列元数据（`B-08`、`B-09`，M2 更新）**
   - **代码位置**：[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)、[dictionary-service.ts](../apps/lingq/backend/src/services/dictionary-service.ts)。
   - **接口路径**：`POST /api/comprehension/:language/batch`（网关 `/reader/api/comprehension/:language/batch`）、`GET /api/comprehension/:language/:word`（网关 `/reader/api/comprehension/:language/:word`）。
   - **增强行为**：
     - `JEV_LANG_MAP` 与词典服务完整覆盖 `japanese(ja) / german(de) / cantonese(zh) / italian(it) / korean(ko)` 5 语种（`B-08`）；
     - `/batch` 将单次输入截断至 **`500`** 词，支持纯字符串或 `{ word, baseForm?, isPhrase?, count?, partOfSpeech? }` 对象数组，缺省 `lessonId` 时回退使用请求体中的 `articleTitle`/`articleText`，以 **`key: word`** 映射词条防 `baseForm` 碰撞，并在响应中附加 `seriesInfo: { totalParts, cleanChars, impactLimit }`（`B-09`）。
4. **影响度候选预过滤、优先级排序与服务端 `readerLevel < 4` 强守卫（`B-10`，M2 更新）**
   - **代码位置**：[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)。
   - **增强行为**：送入 `judgeArticleImpact` 前剔除 `readerLevel >= 4`、`understands >= 0.60` 及日语功能词（`助詞/助動詞/記号/接続詞/感動詞/フィラー/補助記号`）；在 `.slice(0, impactLimit)` 前按 **`inTitle > partsAppeared desc > seriesCount desc > understands asc`** 排序；服务端写回 `isKeyBlocker` 时强制校验 **`cand.readerLevel < 4 && understands < 0.60 && impact >= 0.60`**。

### 4.3 持久化翻译缓存、词典隐私脱敏、LLM 故障转移与词库状态解析（`B-11`..`B-15`、`B-26`..`B-28`）

1. **原子批量改级与课程作用域大小写敏感查词（`B-11`、`B-12`）**
   - **代码位置**：[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)、[vocabulary-service.ts](../apps/lingq/backend/src/services/vocabulary-service.ts)、[reader-word-key.ts](../apps/lingq/backend/src/db/reader-word-key.ts)、[database.ts](../apps/lingq/backend/src/db/database.ts)。
   - **接口路径**：`PUT /api/words/batch-status`（网关 `/reader/api/words/batch-status`）、`GET /api/words/:language?lessonId=...`（网关 `/reader/api/words/:language`）。
   - **增强行为**：`PUT /words/batch-status` 在单个 SQLite 事务内原子更新 `level 1..5`（`level=4` 调 `markAsKnown`，其余调 `updateWordStatus`）；`GET /words/:language?lessonId=` 校验课程归属（无效返回 `400`，跨用户返回 `404`），利用 `readerWordKeySql`（匹配 JS `.trim()` 的 25 个 Unicode 空白字符）与表达式索引 `idx_words_reader_key` 实现毫秒级按课精确查词，并与前端 `VITE_READER_LESSON_WORDS` / `localStorage['reader.lessonWords']` 开关协同。
2. **磁盘翻译缓存、Vitest 隔离开关与防提示词注入（`B-13`，M2 更新）**
   - **代码位置**：[translation-cache.ts](../apps/lingq/backend/src/services/translation-cache.ts)、[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)、[dictionary-service.ts](../apps/lingq/backend/src/services/dictionary-service.ts)。
   - **接口路径**：`GET /api/translate/:language?text=...`（网关 `/reader/api/translate/:language`）。
   - **增强行为**：`<getDataDirectory()>/translation-cache.json`（`version: 1`）上限 `MAX_WORDS = 6000`（每词最多 4 条释义）与 `MAX_SENTENCES = 4000`，通过 `SAVE_DEBOUNCE_MS = 400` 原子写入（`.tmp` + `renameSync` + `unref()`）；**`shouldUseDiskCache()`** 在 `VITEST` 真且 `LINGQ_DATA_DIR` 未设置时强制使用内存隔离桶 `__vitest_memory__`；整句翻译与词典 AI 翻译分别用 `<sentence>` / `<term>` 标签隔离用户输入并统一 `timeoutMs = 20_000ms`。
3. **两级词典内存缓存、并发合并、隐私脱敏与清洗重试（`B-14`、`B-27`，M2 更新）**
   - **代码位置**：[dictionary-service.ts](../apps/lingq/backend/src/services/dictionary-service.ts)、[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)。
   - **接口路径**：`GET /api/dictionary/:language/:word`（网关 `/reader/api/dictionary/:language/:word`）。
   - **增强行为**：
     - 成功缓存 `CACHE_TTL = 300_000ms`（5 分钟），失败缓存 `FAILURE_TTL = 30_000ms`（30 秒），超过 `500` 条触发淘汰；`pendingLookups` 合并并发查词，支持 `?retry=1` 绕过失败缓存；
     - 异常错误信息经隐私脱敏，仅暴露缺密钥/本地配置（`500`）、超时（`20000ms`）或 `400..599` 状态码，绝不泄露上游原始响应体或请求头；
     - `fetchJisho` 携带浏览器 `USER_AGENT`（`10_000ms` 超时，最多 3 词条 × 2 义项，显式处理 `403`/`429`）；
     - AI 词典输出自动清洗序号前缀并丢弃空行或 `>= 100` 字符长句（最多保留 3 条），若结果为空则抛出错误使其进入 `30s` 失败缓存（可通过 `?retry=1` 重试）而不污染磁盘缓存（`B-27`）。
4. **多提供方 LLM 故障转移、参数调优与结构化遥测（`B-15`）**
   - **代码位置**：[llm-client.ts](../apps/lingq/backend/src/services/llm-client.ts)、[local-chat.ts](../apps/lingq/backend/src/ai/local-chat.ts)。
   - **增强行为**：默认按 `DeepSeek → 火山方舟 (Ark) → StepFun` 顺序故障转移（未配置密钥跳过），或通过 `LANGROCK_CHAT_MODE=local` 独占路由本地模型（校验 `http:/https:` 无凭据参数并禁用重定向）；暴露 `primaryProviderName()` 与 `describeProviders()`；按引擎微调参数（StepFun 最低 `1024` tokens + `reasoning_effort: 'low'`，DeepSeek/Ark 关闭 `thinking`，默认 `timeoutMs = 30_000ms`），记录 `cachedTokens` 与标准完成/降级/失败事件。
5. **词库路由懒加载与 `resolveWordStatus` / `rememberWordContext`（`B-26`、`B-28`，M2 更新）**
   - **代码位置**：[server.ts](../apps/lingq/backend/src/server.ts)、[shell/server.mjs](../shell/server.mjs)、[vocabulary-service.ts](../apps/lingq/backend/src/services/vocabulary-service.ts)、[vocabulary.ts](../apps/lingq/backend/src/routes/vocabulary.ts)。
   - **增强行为**：`server.ts` 经 `lazyVocabularyRouter` 按需挂载 `/api/(vocabulary|words|phrases|dictionary|translate|comprehension)` 并对 `/health` 与 `/reader/health` 静默日志；网关在 dev 模式代理 `/reader/api/* → :3001/api/*`，prod 模式进程内挂载 `readerApp`（`B-26`）。`resolveWordStatus` 按账号隔离顺序执行 `精确词形 → LOWER(text) → baseForm 精确/小写` 解析（注：SQLite 内置 `LOWER()` 仅折叠 ASCII）；`rememberWordContext` 在同一事务内校验 `origin: { lessonId, position }` 归属并刷新上下文排序（`B-28`）。

---

## 第 5 章：Track B —— Web 阅读器交互与前端状态协同增强（`B-16`..`B-25`）

```mermaid
flowchart LR
    WordClick["点词打开 CardArea<br/>GET /comprehension/:lang/:word (b=1)"] -->|"understands &lt; 0.60"| Keep["更新 keyBlockerWords<br/>刷新 ArticleArea tooltip"]
    WordClick -->|"understands &gt;= 0.60"| Clear["同步移出 keyBlockerWords<br/>消除正文高亮与提示横幅"]
    WordClick -->|"写回 singleWordProbs"| Panel["WordListPanel<br/>仅对 L1 词勾选熟词清理<br/>L2/L3 参与批量评估(b=4)与重点学"]
    Panel -->|"一键标已知/忽略"| Batch["PUT /words/batch-status"]
    TopBar["ReaderTopBar 状态灯"] -->|"useBackendHealth"| Health["GET /health<br/>15s/3s 心跳 + 后台暂停"]
```

### 5.1 词卡理解度渲染、阻塞横幅、重试与沉浸词卡联动（`B-16`、`B-22`、`B-25`）

1. **`CardArea` 理解概率渲染、来源徽章与自动重评（`B-16`）**
   - **代码位置**：[CardArea.tsx](../apps/lingq/frontend/src/components/Reader/CardArea.tsx)。
   - **增强行为**：进度条三色分段（`>= 75%` 绿色 `#4caf50`、`>= 45%` 琥珀 `#f59e0b`、`< 45%` 蓝色 `#6cb0ff`）；来源胶囊区分 `Jev` / `估算` / `AI` 并附带上下文 Tooltip；当 `[word, language, baseForm, isPhrase, level]` 任一变化时通过 `AbortController` 取消旧请求并自动重评；`level >= 4` 时自动隐藏 `🎯 重点学习` 影响度横幅。
2. **词典重试流、短语成员编辑与快捷键（`B-22`、`B-25`）**
   - **代码位置**：[CardArea.tsx](../apps/lingq/frontend/src/components/Reader/CardArea.tsx)、[ReaderPage.tsx](../apps/lingq/frontend/src/pages/ReaderPage.tsx)。
   - **增强行为**：
     - 任一 `DictionaryResult` 含 `.error` 时显示「重试词典查询」，递增 `lookupAttempt` 触发 `?retry=1` 绕过 `30s` 失败缓存；点击已保存短语内的词元展示「属于词组「...」」+「编辑词组」快捷跳转；滑块覆盖 `1..4`，忽略态 `level = 5` 通过 `-` 快捷键或右侧批处理触发（`B-25`）；
     - 沉浸词卡模式开启（`immersion === true`）或配置未就绪（`immersion === null`）时延后母语词典请求，直至用户点击「查看母语释义」；阅读器支持 `1/2/3/4`（附带 `{ lessonId, position }`）与 `-`（置为 `level 5`）快捷键，且屏蔽输入法合成态及输入框焦点（`B-22`）。

### 5.2 正文重点词高亮、双向数据主权反写与句译去重（`B-17`、`B-18`、`B-23`）

1. **正文主题自适应重点词高亮与精确匹配（`B-17`，M2 更新）**
   - **代码位置**：[ArticleArea.tsx](../apps/lingq/frontend/src/components/Reader/ArticleArea.tsx)、[word-key.ts](../apps/lingq/frontend/src/utils/word-key.ts)。
   - **增强行为**：采用大小写保留的 `wordKey(token.text) = token.text.trim()` 查询 `keyBlockerWords`（修复德语大写名词漏亮），未掌握词附加 `.is-key-blocker` 与 `data-key-blocker="true"` 及悬停 Tooltip（`重点学习：不理解可能影响全文理解（理解概率 X% · 全文影响 Y%）`），并适配三套视觉主题：下划线模式 `2.5px solid #f97316`、深色纸张 `rgba(249,115,22,0.32)` + `#ffedd5`、浅色纸张 `#ffedd5` + `#9a3412`。
2. **`ReaderPage` 双向 `keyBlockerWords` 反写与切课重置（`B-23`，M2 更新）**
   - **代码位置**：[ReaderPage.tsx](../apps/lingq/frontend/src/pages/ReaderPage.tsx)（`handleCardComprehensionLoaded`）。
   - **增强行为**：左侧 `b=1` 精判不仅反写右侧 `singleWordProbs`，还同步双向更新 `keyBlockerWords`：若 `understands >= 0.60` 立即将词移出 `keyBlockerWords`（正文橙红高亮与词卡提示横幅同步消失）；若 `< 0.60` 则更新其最新概率用于 Tooltip 展示；切换课程（`lesson?.id`）时清空 `singleWordProbs` 与 `keyBlockerWords`。
3. **课内整句翻译去重与失败剔除（`B-18`）**
   - **代码位置**：[ArticleArea.tsx](../apps/lingq/frontend/src/components/Reader/ArticleArea.tsx)。
   - **增强行为**：`translations` ref Map 以 `JSON.stringify([language, text])` 为键合并同一课内的重复句译点击，请求报错时自动删除该条目以允许立即重试，卸载课程时自动清理。

### 5.3 右侧生词筛查状态机、连载展示与后端心跳指示灯（`B-19`..`B-21`、`B-24`）

1. **`WordListPanel` `L1/L2/L3` 联合筛查、`!isTriageActive` 门控与降级横幅（`B-19`、`B-24`，M2 更新）**
   - **代码位置**：[WordListPanel.tsx](../apps/lingq/frontend/src/components/Reader/WordListPanel.tsx)。
   - **增强行为**：
     - 批量评估提交全部未掌握词 `unmasteredEntries`（`level < 4`：`L1/L2/L3`），确保 `L2/L3` 词也能被识别为重点阻塞词；而「熟词清理」勾选框**严格限定 `L1` 词**（`newWordSet`），切换阈值至 `全部 (0)` 时不自动全选；
     - 当 `newEntries.length === 0` 时自动切至 `triageMode = 'key'`；当切换至已收藏标签页时通过 `isTriageActive = tab === 'new' && triageOpen` 收起展开工具栏（`triageControls`）；
     - 收起态下保留环境指示器（`level < 4` 重点词左侧 `3px solid #f97316` 橙边 + 橙点，`level === 1` 词保留内联概率胶囊）；
     - 展示连载聚合影响度文案：`影响全系列 X% · 共 Y 次 (A/B 课)` vs `影响全文 X% · 出现 Z 次`；
     - 当 `/batch` 返回 `available: false` 且含 `error` 时，展示非阻塞琥珀警示条 `Jev 暂不可用，已用本地估算：${res.error}`（`B-24`），仍允许完成本地估算筛选与清理。
2. **后端连接心跳 Hook 与顶栏状态灯（`B-20`）**
   - **代码位置**：[useBackendHealth.ts](../apps/lingq/frontend/src/hooks/useBackendHealth.ts)、[ReaderTopBar.tsx](../apps/lingq/frontend/src/components/Reader/ReaderTopBar.tsx)。
   - **增强行为**：探测网关静默接口 `GET /health`（首次延迟 `5_000ms`、单次超时 `3_000ms`、在线轮询 `15_000ms`、离线轮询 `3_000ms`、`reconnected` 恢复横幅展示 `3_500ms`），支持 `document.hidden` 自动暂停及 `online`/`offline`/`visibilitychange` 事件驱动；`ReaderTopBar` 渲染 `data-testid="backend-status-light"`（`role="status"`, `aria-live="polite"`）。*(注：在 `LANGROCK_DEV=1` 开发模式下 `:4310/health` 由网关响应，若 `:3001` 后端重启则状态灯仍显示绿点；生产模式下 `readerApp` 与网关同进程，可精确反映进程可用性。)*
3. **前端 API 信号取消、幂等键与灰度特性开关（`B-21`）**
   - **代码位置**：[client.ts](../apps/lingq/frontend/src/api/client.ts)。
   - **增强行为**：`getWordComprehension`、`getBatchWordComprehension` 及课表/词库读取方法全量透传 `AbortSignal`；`request()` 统一将 `{ message || error || res.statusText }` 与 `x-request-id` 封装为 `ApiError`；导入接口附带 `Idempotency-Key`；支持 `VITE_READER_LESSON_SUMMARY` / `localStorage['reader.lessonSummary']` 与 `VITE_READER_LESSON_WORDS` / `localStorage['reader.lessonWords']` 双重前端灰度开关。

---

## 第 6 章：增量数据模型与统一 HTTP 接口契约

### 6.1 SQLite 索引、表字段与磁盘缓存结构增量

| 存储载体 | 路径 / 表名 | 增量结构与不变量 |
| --- | --- | --- |
| **SQLite 索引** | `idx_words_reader_key`（[database.ts](../apps/lingq/backend/src/db/database.ts) + [reader-word-key.ts](../apps/lingq/backend/src/db/reader-word-key.ts)） | `CREATE INDEX IF NOT EXISTS idx_words_reader_key ON words(COALESCE(user_id, ''), language, ${readerWordKeySql('text')})`；加速按课精确查词 |
| **SQLite 索引** | `idx_lesson_closures_lookup`（[schema.sql](../apps/lingq/backend/src/db/schema.sql)、[database.ts](../apps/lingq/backend/src/db/database.ts)） | `ON lesson_closures(lesson_id, COALESCE(user_id, ''), closed_at DESC, id DESC)`；消除 `lesson_summary` 筛选中的 `SCAN lc` 与 `TEMP B-TREE` |
| **SQLite 目录版本** | `lesson_catalog_revision`（[lesson-catalog.ts](../apps/lingq/backend/src/db/lesson-catalog.ts)） | 每次 `commitLessonClosure` 原子自增 `revision`，使失效分页游标精确返回 `409` |
| **SQLite 语境关联** | `word_contexts`（[closure-service.ts](../apps/lingq/backend/src/services/closure-service.ts)） | `commitLessonClosure` 为带走种子词补充去重原句，**零写入 `review_records`** |
| **Jev 词级/影响缓存** | `var/course/jev-cache/*.json`（[comprehension.ts](../apps/lingq/backend/src/course/comprehension.ts)） | 词级 `CACHE_VERSION = 'v4'`（含降级 LLM 回写缓存）；影响度 `IMPACT_CACHE_VERSION = 'impact-v4'` |
| **持久化翻译缓存** | `<dataDir>/translation-cache.json`（[translation-cache.ts](../apps/lingq/backend/src/services/translation-cache.ts)） | `version: 1`，`MAX_WORDS = 6000`（每词 `≤ 4` 释义），`MAX_SENTENCES = 4000`，`400ms` 防抖原子重写，受 `shouldUseDiskCache()` 保护 |

### 6.2 后端与统一网关 HTTP 接口契约全表

| 方法 | 后端路径（`/api/*`） | 网关路径（`/reader/api/*` 等） | 权限与路由层 | 增强入参 / 出参 / 状态码与超时 |
| --- | --- | --- | --- | --- |
| `GET` | `/api/words/:language` | `/reader/api/words/:language` | `requireSession` + `lazyVocabularyRouter` | 可选 `?lessonId=`（无效 `400`，跨用户 `404`）；返回含 `fluencyStage, silentExposures, lookupCount, seedPriority, seedContext?, seedLessonId?`；带 `Cache-Control: private, no-cache` |
| `PUT` | `/api/words/batch-status` | `/reader/api/words/batch-status` | `requireSession` + `lazyVocabularyRouter` | Body: `{ language, level: 1..5, words: string[] }`（空/非法 `400`）；事务返回 `{ updated, level, words }` |
| `GET` | `/api/comprehension/:language/:word` | `/reader/api/comprehension/:language/:word` | `requireSession` + `lazyVocabularyRouter` | 支持 5 语种；`resolveWordStatus` 解析 `readerLevel`；返回 `{ word, language, understands, effort, source, model, available, error }` |
| `POST` | `/api/comprehension/:language/batch` | `/reader/api/comprehension/:language/batch` | `requireSession` + `lazyVocabularyRouter` | 支持 5 语种；`items` 上限 `500`；可传 `articleTitle/articleText` 兜底；返回 `results`（按 `word` 映射，`isKeyBlocker` 强校验 `readerLevel < 4`）及 `seriesInfo: { totalParts, cleanChars, impactLimit }` |
| `GET` | `/api/dictionary/:language/:word` | `/reader/api/dictionary/:language/:word` | `requireSession` + `lazyVocabularyRouter` | 支持 5 语种与 `?retry=1`；`pendingLookups` 合并；Jisho `10_000ms`、AI 翻译 `20_000ms`；失败错误隐私脱敏 |
| `POST` | `/api/translate/preload` | `/reader/api/translate/preload` | `requireSession` + `lazyVocabularyRouter` | 上限 40 词 / 24 句；LLM 批大小 16 词 / 10 句（`28_000ms`）；TTS 并发 2；网关自动前缀 `/reader/api/tts/...` |
| `GET` | `/api/translate/:language` | `/reader/api/translate/:language` | `requireSession` + `lazyVocabularyRouter` | Query: `text`；`<sentence>` 防注入包裹；`translation-cache.json` 命中即时返回；超时 `20_000ms` |
| `GET` | `/api/lessons/counts` | `/reader/api/lessons/counts` | `requireSession` + `lessons.ts` | 返回当前用户各语种课程数 `Record<string, number>`，驱动书架语种 Tab 自动选择 |
| `GET` | `/api/lessons/summary` | `/reader/api/lessons/summary` | `requireSession` + `lessons.ts` | `closureStage ∈ {all,unread,closed,stage1,stage2,stage3,revisit}`；`revisit` 在内存中按 `revisitReady` 筛选分页 |
| `GET` | `/api/lessons/:id/focus-blockers` | `/reader/api/lessons/:id/focus-blockers` | `requireSession` + `lazyClosureRouter` | Query: `sentencesPerPage?`（钳制 `4..48`，默认 `16`）；回显 `sentencesPerPage`；跨用户 `404` |
| `GET` | `/api/lessons/:id/closure/latest` | `/reader/api/lessons/:id/closure/latest` | `requireSession` + `lazyClosureRouter` | 返回含 `previousBlockerCount, currentBlockerCount, parkedTotal, parkedNowMastered, suggestedNextStage (2\|3\|null)` |
| `POST` | `/api/lessons/:id/closure/preview` | `/reader/api/lessons/:id/closure/preview` | `requireSession` + `lazyClosureRouter` | 扩展返回 `effectiveReadPages, readCoverageRatio, snapshot: VocabSnapshot`；`readUnderstanding` 含会话查词扣分 |
| `POST` | `/api/lessons/:id/closure/commit` | `/reader/api/lessons/:id/closure/commit` | `requireSession` + `lazyClosureRouter` | 兼容扁平轨迹载荷；写 `word_contexts` 零写 `review_records`；递增 `lesson_catalog_revision`；`201` 增返 `demotedWords` |
| `POST` | `/api/lessons/:id/closure/micro-activation` | `/reader/api/lessons/:id/closure/micro-activation` | `requireSession` + `lazyClosureRouter` | `seeds` 上限 `2`；LLM `10_000ms` 超时或 `VITEST` 自动回退确定性模板 |
| `GET`/`POST` | `/api/lessons/:id/closure/gist-quiz*` | `/reader/api/lessons/:id/closure/gist-quiz*` | `requireSession` + `lazyClosureRouter` | 按 `lesson-${id}` 缓存；`VITEST` 下默认 `noCache` 与 `skipLlm` |
| `POST` | —（gateway） | `/api/v1/import/youtube` | 同源网关 | iPad 快捷导入弹窗 YouTube 模式复用统一网关导入端点（不携带 `Idempotency-Key`） |
| `GET` | `/health` | `/reader/health` | 公开静默路由 | 供前端 `useBackendHealth` 心跳探测，不输出 HTTP 访问日志 |

---

## 第 7 章：工程运维、性能防护与测试隔离规范

### 7.1 懒加载路由、并发控制与长尾超时统一

1. **后端按需懒加载与静默心跳**（`A-23`、`B-26`）：`server.ts` 将阅读辅助、结案/卡点、词汇/理解度/翻译分别挂载于 `lazyReadingAidsRouter`、`lazyClosureRouter`、`lazyVocabularyRouter`，确保轻阅读交互冷启动不加载重型分词与导入依赖；`/health` 与 `/reader/health` 列入 `quietRoutes` 避免 15s 心跳刷屏日志。
2. **全链路超时与并发矩阵**：

| 链路 | 超时 / 并发 / 缓存上限 | 所在文件 |
| --- | --- | --- |
| **整句翻译 / 词典 AI 翻译** | 统一 `20_000ms` | `routes/vocabulary.ts`、`services/dictionary-service.ts` |
| **沉浸式释义生成** | `20_000ms`（`generateImmersionDefinition`） | `services/immersion-service.ts` |
| **Jisho 外部词典请求** | `10_000ms`；成功缓存 `5m`，失败缓存 `30s`，容量 `>500` 淘汰 | `services/dictionary-service.ts` |
| **TypeSafe Jev 请求** | 默认 `15_000ms`（`TYPESAFE_TIMEOUT_MS`）；同账号 `shareInFlight` 合并；全局 `60_000ms` 熔断冷却 | `course/typesafe.ts`、`course/lib/in-flight.ts`、`course/comprehension.ts` |
| **通用 LLM 客户端** | 默认 `30_000ms`；`DeepSeek → Ark → StepFun` 自动故障转移 | `services/llm-client.ts` |
| **微活用卡生成** | `10_000ms`，最多 `2` 张卡 | `services/closure-service.ts` |
| **最小集批量预加载** | LLM 批调用 `28_000ms`（16 词 / 10 句）；TTS 并发 `2` | `services/preload-service.ts` |
| **Web 心跳探测器** | 初始 `5_000ms`，超时 `3_000ms`，在线 `15_000ms`，离线 `3_000ms`，恢复提示 `3_500ms` | `hooks/useBackendHealth.ts` |

### 7.2 测试隔离防护与零副作用契约

1. **翻译磁盘缓存隔离**（`B-13`）：[`shouldUseDiskCache()`](../apps/lingq/backend/src/services/translation-cache.ts) 仅在 `!process.env.VITEST || Boolean(process.env.LINGQ_DATA_DIR?.trim())` 时启用磁盘读写，未配置临时数据目录的 Vitest 测试自动隔离到 `__vitest_memory__`，严禁污染工作区 `var/reader/translation-cache.json`。
2. **四维画像与微活用卡/主旨微测隔离**（`A-08`、`A-09`）：[`closure-service.ts`](../apps/lingq/backend/src/services/closure-service.ts)、[`learner-profile.ts`](../apps/lingq/backend/src/course/lib/learner-profile.ts) 与 [`calibration.ts`](../apps/lingq/backend/src/course/lib/calibration.ts) 在 `VITEST` 下若未显式设置 `LEARNER_PROFILE_PATH` / `IMMERSO_DATA_DIR` / `CALIBRATION_PATH` 则跳过四维画像与校准日志磁盘写入（其中 `learner-profile.ts` 在未设 `LEARNER_PROFILE_PATH` 且未设 `IMMERSO_DATA_DIR` 时跳过写入，`calibration.ts` 在未设 `CALIBRATION_PATH` 且未设 `IMMERSO_DATA_DIR` 时跳过写入）；`generateMicroActivationCards` 在 `VITEST` 下无条件跳过外部 LLM 调用并回退本地模板，而 `getLessonClosureGistQuiz` / `answerLessonClosureGistQuiz`（调用 `gist-quiz.ts`）在 `VITEST` 下默认启用 `noCache` 并跳过外部 LLM 调用，除非显式开启 `CLOSURE_ENABLE_LLM_IN_TEST`。

---

## 第 8 章：非目标（Non-Goals）与已知架构边界遵循

### 8.1 明确不做什么（Non-Goals）

- ❌ **不把结案轨迹或带走词写入 `review_records`**：`parked`、`carryOver`、`silentPass` 与首次建词（`level = 1`）绝不自动生成 SRS 复习任务，严守零 SRS 膨胀原则。
- ❌ **不让右侧批量评估覆盖左侧单问精判**：数据主权始终归属左侧 `b=1` 精判（`singleWordProbs` 与双向 `keyBlockerWords` 同步），右侧 `b=4` 仅作筛选初值。
- ❌ **不在 `L2/L3` 上开放批量一键标熟勾选**：`L2/L3` 词仅参与批量评估与重点阻塞词高亮，「熟词清理」勾选框严格限定于 `L1` 词，且阈值选为「全部」时不自动勾选。
- ❌ **不在测试期默认触发外部网络或污染仓库磁盘**：无显式隔离目录环境变量时，`translation-cache`、四维回流与微测 LLM 一律处于内存隔离或确定性兜底态。
- ❌ **不因增强功能顺手重构既有跨端边界**：不替换前端 3 处本地语种常量，不跨区修改两套 SRS 算法，不强升 Express 4 版本。

### 8.2 已知架构边界遵循（`ARCHITECTURE.md` Ch. 6 `B-1`..`B-10` 与向后兼容不变量）

| # | 边界 / 不变量 | 现状与约束 | 本 PRD 增强实现的遵循方式 |
| --- | --- | --- | --- |
| **B-1** | Reader 前端 3 处本地 `LANGUAGES` 常量 | `ImportModal` / `LessonListPage` / `SettingsPage` 保留本地常量 | iPad 端在 `app.js` 维护自身 `LANG_META`；后端路由仅收口共享 `TargetLanguage` 类型，未顺手改动 Web 前端常量 |
| **B-2** | Reader 与 Course 双套 SRS 并存 | 迁移期禁止单向改写任一侧调度数据 | 结案 `silentPass` / `carryOver` / `parked` 零写入 `review_records`；仅 `PUT /words/batch-status` 复用既有 `markAsKnown` / `updateWordStatus` |
| **B-3** | Express 5（shell/course）与 Express 4（reader）同进程 | Reader 路由异步错误处理需保持 Express 4 `try/catch` 语义 | 所有新增/增强异步路由（`/comprehension/*`、`/dictionary/*`、`/translate/*`、`/closure/micro-activation`、`/gist-quiz*`）均采用显式 `try/catch` |
| **B-4** | `apps/lingq/backend/dist/server.js` 为跨模块构建产物 | shell 网关依赖构建后的 dist | 全部后端增强（含 `lazyClosureRouter`、`lazyVocabularyRouter`）均编译进 `dist/server.js` 并保持向后兼容 |
| **B-5 / B-6** | Course 占用根路径静态别名与 `/index.html` 离线契约 | 新资源不可占用根路径命名空间 | iPad 轻阅读器独立挂载于 `/ipad/`，未侵入根路径静态别名 |
| **B-7 / B-10** | 三套测试体系并存与 WSL IO 负载边界 | 保持各套件独立可跑与零测试互相污染 | 新增 `VITEST` 内存隔离守卫（`shouldUseDiskCache`、`closure-service`、`gist-quiz`），不改变 `npm test` 架构 |
| **B-8** | `selfJSON` 进程内 HTTP 自引用 | shell 不得直接 `require` reader 路由层 | iPad 全部请求走同源 `/reader/api/*` 与 `/api/v1/import/youtube` 网关 HTTP 契约，完整保留 Cookie 与中间件栈 |
| **B-9** | dev 代理为裸 `http.request` | `/reader/api/* → :3001/api/*` 仅 dev 用途 | `preload-service` 通过 `req.baseUrl.startsWith('/reader')` 适配 `/api/tts` 前缀；`/health` 遵循现有网关路由语义 |
| **R1.C** | 未结案课程返回结构、索引计划与多用户 404 隔离 | `GET /api/lessons/summary` 零 `TEMP B-TREE`、无冗余字段、跨用户返回 `404` | `idx_lesson_closures_lookup` 覆盖全部过滤查询；未结案条目不输出 `closure` 字段；所有新路由严格校验 `req.user?.id` 归属 |

### 8.3 全量覆盖自检索引（`A-01`..`A-24` & `B-01`..`B-28`）

| 编号 | 所属章节 | 核心增强摘要 | 编号 | 所属章节 | 核心增强摘要 |
| --- | --- | --- | --- | --- | --- |
| `A-01` | §2.2 / §6.2 | `/words/:language?lessonId=` 与 `WordFluencyMeta` | `B-01` | §4.1 | `L5` 忽略态 `EXPLICIT_STATUS_LABELS[5]` |
| `A-02` | §2.2 / §6.2 | 重访阻断/封存统计与 Stage 1→3 直通（`>=0.94`） | `B-02` | §4.1 | `local-chat`、后备缓存写回与 `assignQuestionIds` |
| `A-03` | §2.2 / §6.2 | `sentencesPerPage`、`snapshot`、扁平轨迹与 `demotedWords` | `B-03` | §4.1 | 60s 熔断扩展至 `judgeArticleImpact` / `analyzeTextDemand` |
| `A-04` | §2.2 / §6.1 | 带走种子自动去重写入 `word_contexts` | `B-04` | §4.1 | `foundationSolid` 250 基础汉字偏序闭合复用 |
| `A-05` | §2.2 / §6.1 | `lesson_catalog_revision` 自增防游标错页 | `B-05` | §4.1 | `itemLimit = 40` / `knownLimit = 600` 溢出启发式降级 |
| `A-06` | §2.1 | `bestSentence`（`12..85`/目标 `42`）与双层释义兜底 | `B-06` | §4.2 | 确定性 `heuristicImpact` 兜底与 `impact-v4` |
| `A-07` | §2.1 | `readUnderstanding` 独占会话查词惩罚（`min(0.4, cnt*0.15)`） | `B-07` | §4.2 | `shareInFlight` 按账号隔离合并与 `typesafe.ts` 加固 |
| `A-08` | §2.3 | `closure-v1` `TextDemandProfile` 与 `grammar` 自动归因 | `B-08` | §4.2 | `JEV_LANG_MAP` 与词典 5 语种支持 |
| `A-09` | §2.3 | 2 张微活用卡模板兜底与 `gist-quiz` 测试开关 | `B-09` | §4.2 / §6.2 | `/batch` 500 上限、`key: word`、文本兜底与 `seriesInfo` |
| `A-10` | §3.1 / §6.2 | `preload-service.ts` 与 iPad 三段式最小集预加载 | `B-10` | §4.2 | 影响度预过滤排序与服务端 `readerLevel < 4` 守卫 |
| `A-11` | §3.2 | iPad 翻页实时种子“语境秒懂” toast | `B-11` | §4.3 / §6.2 | `PUT /api/words/batch-status` 事务支持 `level 1..5` |
| `A-12` | §3.2 | `✓ 我已秒懂` 轨迹去噪、`bubbleTarget` 与长按/左滑手势 | `B-12` | §4.3 / §6.1 | `?lessonId=` 大小写敏感词键 `idx_words_reader_key` |
| `A-13` | §3.2 | 末页结案 CTA、`lastRead` 清理与 `sameStage` 摘要守卫 | `B-13` | §4.3 / §7.2 | `translation-cache.json`、`shouldUseDiskCache()` 与防注入 |
| `A-14` | §3.3 | iPad PWA、`auth/me` 首任管理员引导与 Hash 路由 | `B-14` | §4.3 | 词典两级内存缓存、`pendingLookups` 合并与隐私脱敏 |
| `A-15` | §3.3 / §6.2 | 书架 `/counts`、7 档阶段胶囊与 3 模快捷导入 | `B-15` | §4.3 | `DeepSeek → Ark → StepFun` 故障转移、参数调优与遥测 |
| `A-16` | §3.3 | iOS WebKit 单 `<audio>` 连读、`alignTimingsToTokens` | `B-16` | §5.1 | `CardArea` 概率色条、来源徽章、Tooltip 与自动重评 |
| `A-17` | §3.3 | 2-tap 短语、`Aa` 排版、整页标熟与手势快捷键 | `B-17` | §5.2 | `ArticleArea` 精确 `wordKey` 高亮与 3 套主题调色盘 |
| `A-18` | §2.1 | `SENTENCES_PER_PAGE_DEFAULT = 16` 与 `[4, 48]` 钳制 | `B-18` | §5.2 | 课内整句翻译 Map 去重与失败剔除重试 |
| `A-19` | §2.1 | `posScoreWeight(null) = 0.85` 与小页 `<= 4` 全保留 | `B-19` | §5.3 | `WordListPanel` `L1/L2/L3` 评测、`L1` 清理与 `!isTriageActive` |
| `A-20` | §2.1 | `carryOver` 互斥加分、`1.5/2.0` 门槛与晋升剔除 | `B-20` | §5.3 / §7.1 | `useBackendHealth` 心跳与 `ReaderTopBar` 状态灯 |
| `A-21` | §2.2 | `silentPass` / `lookedUpWords` 首次建词（零 SRS） | `B-21` | §5.3 | 前端 `AbortSignal`、`Idempotency-Key` 与双灰度开关 |
| `A-22` | §2.2 | `0ms` 确定性 `aiSummary` 与 `revisit` 内存分页 | `B-22` | §5.1 | 词卡沉浸延迟查词与 `1/2/3/4/-` 快捷键 |
| `A-23` | §2.3 / §7.1 | `server.ts` `lazyClosureRouter` 懒加载拦截 | `B-23` | §5.2 | `ReaderPage` 双向同步更新 `keyBlockerWords` 与切课重置 |
| `A-24` | §2.2 | `level >= 4`（含 `level = 5`）清零 `seed_priority` | `B-24` | §5.3 | `WordListPanel` 空 `L1` 自动切重点学与降级警示条 |
| — | — | — | `B-25` | §5.1 | `CardArea` `?retry=1` 重试与短语成员编辑跳转 |
| — | — | — | `B-26` | §4.3 / §7.1 | `lazyVocabularyRouter`、静默 `/health` 与网关双模映射 |
| — | — | — | `B-27` | §4.3 | AI 词典释义格式清洗与空输出可重试保护 |
| — | — | — | `B-28` | §4.3 | `resolveWordStatus` 四步解析与 `rememberWordContext` |
