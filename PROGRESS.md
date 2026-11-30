# PROGRESS.md — Seed Companion & Aha Loop 落地进度

> 唯一任务来源：本次会话 objective（PRD/SRS-seed-companion-aha-loop，SEED-REQ-01~24，M1–M4）。
> 规则：每完一项立刻更新；拿不准写 `BLOCKED.md` 跳过继续。

## 目标 / 顺序 / 最大风险（≤10 行）

1. 目标：把结案种子词升级为「跨篇重逢 → 无摩擦秒懂 → 可收集词友」闭环（24 条 SEED-REQ，M1 后端内核 → M2 iPad → M3 结案/BOSS → M4 Web 即时 + 埋点 + 回归）。
2. 顺序：Task 0 基线 → M1（迁移/seed-service/ripe/capture/对账）→ M3（默认 3 颗/effectiveClosure/awaitingSeeds/Δ 分级/指标）→ M2（iPad 接口 + 纯函数 + 闭环）→ M4（Web 即时 capture/埋点/开关/全量回归）。M3 先于 M2 是因为 iPad 契约依赖 M1/M3 的服务端形状。
3. 最大风险：① 双 fluent 晋升路径（silentPass isSeedHit 与 capture）字段组漂移 → 用 seed-service 统一写入；② `DEFAULT_CARRY_OVER_CAP` 4→3 打破既有断言（SRS R-04 已授权改 `closure-service.test.ts:739-776` 与 `closure-service.ts:798` 注释）；③ 基线存在时间相关 flaky（closure-service 单调时间戳用例），验收时需复跑区分。

## Task 0 · 基线（2026-11-29 WSL2 实测）

| 命令 | 结果 |
|---|---|
| `node scripts/check-native.mjs` | ✓ `依赖平台校验通过` |
| `node shell/lib/contract-check.mjs` | ✓ `契约自检通过：7 条 /api/v1 路由全部注册` |
| `node --check shell/public/ipad/app.js` / `api.js` | ✓ 均 OK |
| backend `npx vitest run` | Test Files 6 failed \| 74 passed (80)；Tests 8 failed \| 965 passed (973) |
| frontend `npx vitest run` | Test Files 1 failed \| 36 passed (37)；Tests 2 failed \| 367 passed (369) |

**后端确定性红灯（既有，禁止修）**：
- `src/services/llm-client.test.ts` 3 failed（failover/describeProviders）
- `src/course/srs.test.ts` 1 failed（词汇提取覆盖全部课程且无重复）
- `src/course/public-catalog.test.ts` 1 failed（TTS 私有教材缓存）

**后端既有 flaky（非本次引入，复跑即绿）**：
- `src/services/closure-service.test.ts`「advances monotonic closed_at … .1」：当 `Date.now()` 毫秒以 `1` 开头（100–199ms）时 `formatSqlTimestampMs` 产出 `…T12:50:34.150Z`，断言 `not.toContain('.1')` 误判。单跑 3/3 复跑全绿；全量跑约 10% 概率红。
- `src/course/curriculum.test.ts` 1 failed（全量并发下）、`src/routes/materials.test.ts` 1 failed（56s，疑并发超时）——单跑/复跑未再复现。

**前端既有红灯**：`src/course/__tests__/catalog.test.ts` 2 failed（版本回切哈希断言）。

## 关键决策记录（我替领导拍的板）

- Web 即时秒懂：做即时 `POST /seeds/capture`（PRD §14 > §13-4 收窄口径），代价=后续加开关关。
- 埋点（OQ-02）：不开 `/reader/api/events`，双端本地缓冲，指标由既有表推导。
- `computeLocalRevisitMetrics`（OQ-04）：仅拆 Δ 为 1→2 ≥0.15、2→3 ≥0.25，绝对 shortcut（currentUnderstanding ≥0.85/0.95）保留为兜底。
- 灰度开关（M4）：环境变量 `SEED_AHA_ENABLED`（默认开）。
- iPad 动效/滚动/隐私模式（OQ-03）：逻辑抽纯函数单测，真机体验列手测清单。

## 任务进度

- [x] Task 0 基线与文档通读 — 完成（基线见上；PRD/SRS 已通读）
- [x] Task 1 · M1 后端内核（REQ-01/02/03/05/07/09/10/24）— 见下节
- [ ] Task 2 · M3 结案与 BOSS 战（REQ-06/12/13/14/21/23）
- [ ] Task 3 · M2 iPad 体验（REQ-04/08/11/15/17/18/19/20）
- [ ] Task 4 · M4 Web 即时体验与回归（REQ-16/22）

## Task 1 · M1 落地明细（2026-11-29）

**改动文件**（全部在白名单内）：
- `db/schema.sql`：`words` 增 `seed_state` / `seed_carried_at` / `seed_met_count`；新建 `seed_journal`、`aha_events` 两表 + `idx_seed_journal_user` / `idx_aha_events_user_time`（PRD §8.2/§8.3 逐字一致）
- `db/database.ts`：`USER_SCOPED_TABLES` 增补两表；`words` 三列幂等 `ALTER TABLE ADD COLUMN`；存量回填（`seed_priority>0 AND seed_state IS NULL` → `carried` + `updated_at` 兜底），失败降级 `log.warn('OPERATION_DEGRADED')` 不阻塞启动
- `types/index.ts`：`SEED_STATES`/`AHA_CHANNELS`/`SEED_JOURNAL_STATES` 白名单 + `SeedState`/`AhaChannel`/`CompanionItem`/`LessonSeedItem`/`SeedCaptureRequest/Response`/`PendingAhaEvent`；`ClosureCommitRequest.pendingAhaEvents`、`ClosureCommitResponse.effectiveClosure/replayedAhaCount`
- `services/seed-service.ts`（新建）：状态机（`canTransitionSeedState`/`assertSeedTransition` + 合法边表）、统一持久化写入（`writeSeedCarried/Awaiting/Reunion/Consolidating/Captured/Retired`）、`ripe(w)`（`computeWordLessonGaps` → `percentile75` → `reunionWindowLessons`；`evaluateSeedRipe` 纯函数）、`getLessonSeeds`（相遇事件副作用：仅 awaiting/consolidating→reunion 且 met_count+1，幂等）、`captureSeed`（单事务、幂等、零 `review_records`、零 closure UPDATE、bump revision）、`replayPendingAhaEvents`（离线补账共用幂等）、`listCompanions`、`countAwaitingSeeds`、`reconcileSeedStateAfterMastered`
- `services/closure-service.ts`：`DEFAULT_CARRY_OVER_CAP` 4→3（`SEED_DEFAULT_PER_LESSON=3`/`SEED_MAX_PER_LESSON=5`）；carryOver 改走 `writeSeedCarried` + `recordSeedCarry`；commit 事务首步 `markSeedsAwaitingForOtherLessons`；重逢查词置 `consolidating`；silentPass 种子晋升补 `seed_state='captured'`/`seed_met_count+1`（INV-S06 双路径字段一致）；响应增返 `effectiveClosure` + `replayedAhaCount`
- `services/vocabulary-service.ts` / `services/review-service.ts`：level≥4 清零 `seed_priority` 时同步 `seed_state='captured'`（SEED-REQ-10）
- `routes/closure.ts`：新增 `POST /seeds/capture`、`GET /seeds/companions`、`GET /lessons/:id/seeds`；commit 解析 `pendingAhaEvents`
- `server.ts`：分流正则覆盖 `/seeds/*` 与 `/lessons/:id/seeds` → 既有 lazy closure router
- 测试：新建 `services/seed-service.test.ts`（29 例）；`db/database.test.ts` 增补表/索引断言

**验收输出（实际命令）**：
```
$ cd apps/lingq/backend && npm run build
> tsc && node scripts/copy-assets.js
Copied src/db/schema.sql -> dist/db/schema.sql          # 0 error

$ npx vitest run src/db/database.test.ts src/services/seed-service.test.ts \
    src/routes/closure.test.ts src/services/closure-service.test.ts \
    src/services/vocabulary-service.test.ts src/services/review-service.test.ts
 Test Files  6 passed (6)
      Tests  115 passed (115)

$ node shell/lib/contract-check.mjs
契约自检通过：7 条 /api/v1 路由全部注册
```

**反向验证（INV-S01 零 review_records）**：在 `captureSeed` 事务内临时插入一条 `review_records` INSERT →
```
 Test Files  1 failed (1)
      Tests  2 failed | 27 passed (29)
   × ... captures in one transaction with the exact field set and zero review_records
   × ... keeps commit/capture free of review_records writes
```
还原后（`grep -c TEMP-REVERSE` = 0）：
```
 Test Files  1 passed (1)
      Tests  29 passed (29)
TSC OK
```

**SEED-REQ-12 AC5 授权例外的连带修正（需领导确认，见 BLOCKED.md B-01）**：
`closure-service.test.ts:739-776` 已按授权由 top-4→top-3（`toHaveLength(3)`、标题改 top-3）。同一文件 `:637` 的 `estimatedUnderstanding/currentUnderstanding` 断言值 `0.322` 也是「默认 4 颗」的派生值（4×0.58+6×0.15=3.22/10），默认 3 颗后确定性变为 `0.279`（3×0.58+7×0.15=2.79/10）——已同步更新并在测试内注释推导过程。该用例被测的不变量（delta=0、revisitReady=false）未放宽。

**实现口径说明**：
- 「巩固态重逢」气泡：服务端只在 commit 的 `lookedUpWords` 命中 `reunion` 种子时置 `consolidating`；冷却期内不 ripe 故不下发（SRS REQ-08 AC1 明确「冷却不出现」），iPad 端对「本篇查过词的 ripe 词」按巩固态文案渲染（无动效）。
- `G(w)` 篇距 = 词在两篇 `lessons`（按 `imported_at, id` 排序）序列中的位置差；p75 线性插值；空历史兜底窗口 3 篇。
- `carried→awaiting` 由「读取/结案另一篇」惰性触发（`markSeedsAwaitingForOtherLessons`）。
- 离线补账复用 `captureSeed` 同一幂等键（`(COALESCE(user_id,''), word, language)` + `seed_state='captured'` 早退）。


## Task 2 · M3 落地明细（2026-11-29）

**改动文件**（全部在白名单内）：`services/closure-service.ts`、`services/lesson-summary.ts`、`services/seed-service.ts`、`services/statistics-service.ts`、`routes/statistics.ts`、`services/seed-service.test.ts`

- REQ-13 `awaitingSeeds`：`lesson-summary.ts` 一次 `countAwaitingSeeds` 聚合（无 N+1），仅在 >0 时输出该字段以保持既有「exactly the legacy summary fields」契约（NFR-04）。
- REQ-14 选择增强：carryOver 打分新增「本次卡壳强度」（struggle，`SEED_STRUGGLE_WEIGHT`）与「预计即将重逢」（跨篇复发间隔预测，`SEED_RECURRENCE_WEIGHT`）两项；**两者只作用于排序，不参与准入门槛**（`score >= 1.5 || lookupCountSession > 0` 仍按基线分判定），保证既有 carryOver 用例零回归；两项均可由环境变量置 0 关闭。
- REQ-21 Δ 分级：`REVISIT_DELTA_THRESHOLD_STAGE3 = 0.25`，`computeLocalRevisitMetrics` 按 `closure.stage` 选阈值（1→2 用 0.15，2→3 用 0.25）；绝对 shortcut（currentUnderstanding ≥0.85/0.95）保留为兜底（OQ-04 我拍的板）。
- REQ-21 BOSS 战：新增纯函数 `evaluateStageBossGate`（1→2 须答对 1 题；2→3 须答对且自评阶段=3，否则需连续两篇各答对 1 题——由 `prevStage`/`gistQuizCorrect`/`selfRating` 推导），commit 响应增返 `bossGate`；**判定为建议性**：答错不清零、不拦截结案（PRD 铁律 1「存档随时自由」），客户端收到 `passed:false` 时只显示温和文案「主线还没完全抓住，过两天再来」。徽章仍只信系统重算的 `suggestedNextStage`。
- REQ-06/23 指标：`seed-service.ts` 新增 `computeAhaMetrics(db, {since, until, userId})`，一次算出 PRD §11 八项（`weeklyAhaLearners`/`ahaPerActiveWeek`/`captureRate`/`seedReunionRate`/`closureToNextReadRate`/`revisitUpgradeRate`/`duplicateClosureRate`/`postClosureAbandonRate`），口径写入函数注释；`statistics-service.getAhaMetrics` + `GET /api/stats/seed-metrics?since=&until=`（注册在 `/:language` 之前，避免被当语种吞掉）。`seed_reunion_rate` 用 `seed_journal.reunion_count>0` + 结识后前 10 次结案窗口判定；`duplicate_closure_rate` 由连续同篇结案的 carry/silent/understanding 三字段未变推导（未新增 closure 列，INV-S02 不被破坏）。

**验收输出**：
```
$ npx vitest run src/services/{closure-service,lesson-summary,seed-service,statistics-service,vocabulary-service,review-service}.test.ts \
    src/routes/{closure,v3-release-lock,authorization-isolation}.test.ts src/db/database.test.ts
 Test Files  10 passed (10)
      Tests  157 passed (157)
```

## Task 3 · M2 iPad 落地明细（2026-11-29）

**改动文件**（全部在白名单内）：`shell/public/ipad/{app.js,api.js,ipad.css,index.html}` + 新建 `shell/public/ipad/seed-aha.js`（原生 ESM 纯函数模块）+ `shell/public/ipad/seed-aha.test.mjs`（node --test）

- `api.js`：新增 `getLessonSeeds` / `captureSeed` / `getSeedCompanions`（同源 `/reader/api/*`）。
- `seed-aha.js`（纯函数，无 DOM/网络）：`evaluateAha`（秒懂五条，含「预加载译文不否决」）、`decideAhaChannel`（每页 1 次 toast + 90s 降级）、`shouldMarkSeed`、`formatCarriedDate`/`companionOrdinal`/`reunionBadgeText`/`consolidatingBubbleText`/`ahaToastText`、`shouldShowAwaitingBanner`/`awaitingBannerText`、`createAhaQueue`（localStorage 持久化 + 隐私模式降级内存）、`normalizeAhaEvent`、`emitAnalytics`。
- `app.js`：开篇拉取 `GET /lessons/:id/seeds` 合并进 `reencounterSeeds`（失败静默为空，保留 focus-blockers 既有来源）；`data-seed` 改由 `shouldMarkSeed` 驱动（render 与 `refreshTokenDecorations` 同步增删）；气泡首行改 `reunionBadgeText`（巩固态用 `consolidatingBubbleText` 且不动效）；滚动 passive + rAF 节流 → 词元入视口播 400ms「点头」（每词每页一次）并进入 600ms 静默确认；点词/查词/展开词卡/主动点译/翻页均取消待确认计时器；确认后 `evaluateAha` → `decideAhaChannel` → `POST /seeds/capture`，成功播 600ms 点亮→淡出并 toast，失败入待发队列；结案 commit 携带 `pendingAhaEvents` 并在成功后 drain；五件套埋点本地缓冲（`seed.carried`/`seed.reunion_seen`/`seed.aha_fired`/`closure.committed`/`closure.effective`，`seed.retired` 仅服务端）；书架「N 个词友正在下一篇文章里等你」横幅（`awaitingSeeds>0 且 ≥3 天未读`）+「词友记」二级页（陪伴中/已收服两态、lineage、空态文案、收服时间倒序）；徽章文案改「✨ 你变强了 · 这篇现在能读得更通」；结案带走区上限文案动态化（默认 3 / 上限 5）。
- `ipad.css`：`@keyframes aha-capture-flash`（600ms 点亮→淡出，仅 transform/opacity）、`@keyframes seed-nod`（400ms）、横幅与词友记卡片样式；动效层沿用 toast(80) > modal(60) > quick-bubble(55) 既有层级，未新增浮层冲突。
- `index.html`：新增 `awaiting-seeds-banner` 与 `view-journal`（词友记二级页 + 两态 tab）；带走区文案去掉硬编码 5。

**验收输出**：
```
$ node --check shell/public/ipad/{app,api,seed-aha}.js     # 均 OK
$ node --test shell/public/ipad/seed-aha.test.mjs
# tests 18 / # pass 18 / # fail 0
$ node shell/lib/contract-check.mjs
契约自检通过：7 条 /api/v1 路由全部注册
```

**3 篇语料闭环测试**（`seed-service.test.ts` 末尾两个用例，走真实服务层、不 mock SQLite）：
1. 「带走→重逢→秒懂→词友记」：commit 带走（`seed_state='carried'`）→ 结案另一篇转 `awaiting` → `getLessonSeeds` 下发 ripe 并置 `reunion`/`met_count=1` → `captureSeed` 置 `level=3/fluent/seed_priority=0/seed_state='captured'` 且 `review_records` 计数不变 → `listCompanions(state='captured')` 返回完整 lineage（结识篇/重逢篇/收服日期/第 N 篇）→ 二次 capture 幂等（`aha_events`/`seed_journal` 仍各 1 行）。
2. 离线补账：capture 失败入队 → 下次 commit 携带 `pendingAhaEvents` 补账（`replayedAhaCount=1`，事件表 +1）→ 同队列重复补账 `replayedAhaCount=0`（幂等）。
```
$ npx vitest run src/services/seed-service.test.ts
 Test Files  1 passed (1)
      Tests  35 passed (35)
```

**iPad 真机手测清单（OQ-03 半托：交领导亲验，不编造结论）**
1. 滚动掠过 ripe 词：400ms 点头动效仅一次；600ms 无反向操作后出现「✨ 秒懂『X』！这是你和它的第 N 篇」toast，词元 600ms 点亮→淡出后恢复普通文本。
2. 600ms 窗口内点词/查词/译句/翻页：toast 不出现（静默确认被取消）。
3. 同页第二个 ripe 词：只入词友记，不连放 toast；90s 内第二次同样降级。
4. 预加载已给译文的句中的 ripe 词：仍可秒懂（预加载译文不否决）；主动点译后不再秒懂。
5. 离线（飞行模式）秒懂后结案：事件不丢，下次有网时 commit 补账入词友记。
6. Safari 隐私模式：待发队列不崩溃（降级内存队列），刷新后队列按预期丢失（已知降级语义）。
7. 书架：陪伴中词友 ≥3 天未读时出现横幅；点击进入词友记；陪伴中/已收服两态分组、收服倒序、空态文案正确。
8. 结案抽屉：带走区显示「默认 N 颗 / 上限 5」；选超过 5 个被温和拒绝。
9. Stage 升级：答错主旨微测时结案仍可保存，仅提示「主线还没完全抓住，过两天再来」，徽章只显示系统重算的可升级信号。
10. 双主题（warm/light/sepia/dark）与聚焦模式下，种子词仍是唯一保留的纸面信号之一（`:not` 例外未被破坏）。

## 任务进度

- [x] Task 0 基线与文档通读 — 完成（基线见上；PRD/SRS 已通读）
- [x] Task 1 · M1 后端内核（REQ-01/02/03/05/07/09/10/24）— 见上节
- [x] Task 2 · M3 结案与 BOSS 战（REQ-06/12/13/14/21/23）— 见上节
- [x] Task 3 · M2 iPad 体验（REQ-04/08/11/15/17/18/19/20）— 见上节（后端闭环 + 纯函数 + 手测清单）
- [ ] Task 4 · M4 Web 即时体验与回归（REQ-16/22）

## Task 4 · M4 Web 即时体验与回归（2026-11-29）

**改动文件**（全部在白名单内）：`apps/lingq/frontend/src/{api/client.ts,pages/ReaderPage.tsx,pages/reader-state-regression.test.tsx,components/Reader/{ArticleArea,CardArea,SeedCompanions}.tsx}` + `apps/lingq/backend/src/routes/statistics.ts`、`services/seed-service.ts`（开关）

- **Web 即时 capture（覆盖 SEED-REQ-16，我拍的板）**：`api/client.ts` 新增 `getLessonSeeds` / `captureSeed` / `getSeedCompanions`；`ReaderPage` 开篇并发拉取本篇 ripe 词友与已收服词友记（失败静默降级为空，老熟人 tooltip 与「它的轨迹」不显示）；`ArticleArea` 对 ripe 词渲染 `data-seed="1"` + 纸面淡底虚线（不被 level 色盖掉）+ `title` 首行「🌱 老熟人 · M月D日 在《结识篇}」（巩固态用温和文案）；悬停即进入 600ms 静默确认，点词/查词取消；确认后 `POST /seeds/capture`（与 iPad 同一判定与幂等键），成功后词友离开种子池、每词一生一次。
- **词卡「它的轨迹」折叠区**：新建词友子组件 `components/Reader/SeedCompanions.tsx`（纯函数 + `CompanionLineage`），`CardArea` 新增 `companion`  prop；四段齐全（词 + 结识篇/原句 + 重逢序列最近 3 次 + 收服日期 + 第 N 篇 = `seed_met_count+1`）；从未遇见的词不显示（无图鉴恐吓）。
- **双端埋点（SEED-REQ-22）**：iPad `seed-aha.js` 与 Web `SeedCompanions.tsx` 各实现五件套本地缓冲（`seed.carried`/`seed.reunion_seen`/`seed.aha_fired`/`closure.committed`/`closure.effective`），`seed.retired` 仅服务端；不开 `/reader/api/events`（OQ-02 决策），指标由既有表推导；发射失败静默。
- **灰度开关**：后端 `SEED_AHA_ENABLED`（默认开，`0`/`false` 关）——`/seeds/capture` 与 `/seeds/companions` 返 503，`/lessons/:id/seeds` 返空数组（降级不报错）；前端 `VITE_SEED_AHA_ENABLED='0'` 同源关闭。

**验收输出**：
```
$ npm run build:backend --prefix apps/lingq      # 0 error
$ npm run build:frontend --prefix apps/lingq     # ✓ built（ReaderPage 111.69 kB）
$ npx vitest run src/pages/reader-state-regression.test.tsx
 Test Files  1 passed (1) / Tests  22 passed (22)   # 基线 20 → +2 新增
$ npx vitest run（前端全量）
 Test Files  1 failed | 36 passed (37) / Tests  2 failed | 369 passed (371)
   # 仅既有 catalog.test.ts 2 failed（与基线一致，零新增失败）
$ npx vitest run（后端全量）
 Test Files  5 failed | 76 passed (81) / Tests  7 failed | 1003 passed (1010)
   # 7 failed 全部为基线既有红灯（curriculum/llm-client×3/srs/materials/public-catalog），零新增
$ node shell/lib/contract-check.mjs              # 契约自检通过：7 条路由
$ node --check shell/public/ipad/{app,api,seed-aha}.js   # 均 OK
$ node --test shell/public/ipad/seed-aha.test.mjs        # 18/18
```

## 交付自检（硬指标）

1. **24 条需求落地**：REQ-01~24 全部有着落（M1 内核 / M2 iPad / M3 结案与 BOSS / M4 Web 即时 + 埋点 + 灰度开关）。
2. **前后端 build / node --check / contract-check / 新增与受影响测试 / 3 篇语料闭环**：全过（输出见各 Task 节）。
3. **白名单外零改动**：`find -newermt` 复核，本次仅触碰白名单内 27 个文件（见上各节列名）。
4. **零 `git commit`/`reset`/`checkout`**：全程未执行任何 git 写操作。
5. **零 `review_records` 写入**：`captureSeed` 反向验证红→绿（Task 1 节贴输出）；闭环测试再断言一次计数不变。
6. **既有测试零新增失败**：前端 367→369 passed（2 failed 不变）；后端 965→1003 passed（7 failed 均为基线红灯，其中 closure-service 单调时间戳 flaky 本次未复现）。

**未决/需领导确认**：见 `BLOCKED.md`（B-01 SEED-REQ-12 AC5 连带断言 0.322→0.279；B-02 既有 flaky 记录）。
