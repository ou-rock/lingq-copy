# 代码层面逻辑问题清单：GIF 评审暴露的 langRock 种子词系统根因（ISSUES）

> 上游输入：[`REVIEW-ooui-gif-modifications.md`](./REVIEW-ooui-gif-modifications.md)（16 支 GIF 的 OOUI 评审单）
> 本文性质：**把 GIF 表面症状追到真实代码根因**。每个问题给出：GIF 表现 → 根因（文件:行）→ 违反的 OOUI 原则 → 实证 → 逻辑级修复 → 优先级。
> 实证方式：静态走查 + **真实服务端到端复现**（独立演示库 `/tmp/demo/data`，新构建 dist，mock Jev；下列「实证」条目均为 2026-11-29 实测输出）。
> 涉及实现：`shell/public/ipad/seed-aha.js`（227 行纯函数）、`apps/lingq/backend/src/services/seed-service.ts`（1113 行）、`routes/closure.ts`、`db/database.ts` 迁移、`app.js` 接线。

---

## 0. 摘要

| 指标 | 数 |
|---|---|
| 代码级逻辑问题 | **12**（P0 × 3，P1 × 6，P2 × 3） |
| 实测复现的问题 | 4 个（L-01 静态确认、L-02 实测作弊成功、L-05 实测回填被跳、L-12 同 L-02） |
| 已验证正确的核心机制 | 9 项（见第 3 章） |
| 端到端链路 | carried → awaiting → reunion → captured → 词友记 **实测全线贯通** |

**结论**：种子词系统的服务端状态机与纯函数判定层质量很高（问题集中在外围接线与契约），但存在 **1 个可作弊的数据完整性漏洞（L-02）**、**1 个新旧机制双轨残留（L-01）**、**1 个迁移守卫缺陷（L-05）** 三个必须进 M1 出口准则的硬伤。

---

## 1. P0 硬伤（进 M1 出口准则）

### L-01 新旧双轨并存：旧「翻页 toast」机制未移除

- **GIF 表现**：D-06「跨篇种子秒懂」——反馈滞后（翻页才弹）、文案说「将自动晋升流畅态」但什么都没发生。
- **根因**：`app.js:1183-1210` `checkSilentSeedOnPageLeave()` 仍在 `goToPage()`（`app.js:2124`）被调用。它使用**旧三件套**：旧数据源 `state.reencounterSeeds`（focus-blockers 的 `allReencounterSeeds`，不含 capture 后状态）、旧状态 `state.trajectory.silentToastedSeeds`、旧文案 `✨ 语境秒懂「X」，将自动晋升流畅态`。而新机制（`fireAha`/`evaluateAha`/`captureSeed`）才是真正收服的路径。
- **后果**：① 同一词可能先被新机制 capture（toast「秒懂『X』！这是你和它的第 2 篇」），翻页时旧机制再弹一次「语境秒懂…将自动晋升」——**双 toast + 撒谎文案**；② 旧数据源不知道 capture，已收服的词仍会被旧机制「晋升」；③ 两套状态（silentToastedSeeds vs capturedSeeds）可能漂移。
- **OOUI 违反**：对象同一性（同一个「秒懂」事件有两个信源）、反馈贴近本体（翻页事件 ≠ 词元事件）。
- **修复**：删除 `checkSilentSeedOnPageLeave` 及其调用、`silentToastedSeeds`、`reencounterSeeds`（确认无其他使用者后）；`goToPage` 只保留 `resetAhaPageState()`。旧机制的合理内涵（驻留≥3s、未查词、未译句）已全部被 `evaluateAha` 覆盖。

### L-02 `captureSeed` 不校验词元篇章归属（可作弊 + 脏数据）

- **GIF 表现**：无直接 GIF（评审单外发现，端到端验证时暴露）。
- **根因**：`seed-service.ts:582-660` `captureSeed` 校验了 lesson 存在、owner 隔离、是种子、未收服、非同篇、ripe——但**从不检查该词是否真的出现在 `lessonId` 的 `lesson_tokens` 中**（对比：`getLessonSeeds` 有 `tokenSet.has(candidate.row.text)` 检查）。
- **实证**（实测）：
  ```
  POST /seeds/capture {word:"カフェ", lessonId:"よく行く店(不含カフェ)"} → captured:true
  POST /seeds/capture {word:"ある",  lessonId:"海辺の町(不含ある)"}   → captured:true
  ```
  两次均成功写库：`seed_journal.reunion_lesson_id` 指向不含该词的课文，lineage 造假、metCount 虚增。
- **后果**：① 数据完整性——词友记的「重逢《X》」可能是谎言；② 作弊向量——不读文章就能刷收服（未来若挂奖励即被刷）；③ 与服务端自己的 `getLessonSeeds` 口径不一致（一个查归属一个不查）。
- **OOUI 违反**：直接操作的真实性（「在这篇文章里收服它」必须发生在这篇文章里）。
- **修复**：capture 事务内增加 `SELECT 1 FROM lesson_tokens WHERE lesson_id=? AND text=? LIMIT 1`（与 getLessonSeeds 同源），不存在则 `{captured:false, reason:'not-in-lesson'}`；补单测。

### L-05 回填守卫使用 ALTER 前快照，部署首跳后种子休眠

- **GIF 表现**：无直接 GIF（E-04「词友记」在真实数据上会空很久）。
- **根因**：`db/database.ts:290` `const wordColumns = tableColumns(...)` 在全部 `ALTER TABLE` **之前**取样；`database.ts:333` 的回填守卫 `if (wordColumns.includes('seed_state') && ...)` 用的是这份旧快照。于是：**首次带新代码启动**时列刚被 ADD、快照里没有 → 回填被跳过；存量种子（`seed_priority>0`）全部 `seed_state=NULL` → 不参与 ripe → 老用户的种子词直到下次重启才进入轨道。
- **实证**（实测）：全新演示库首启后 7 个存量种子 `seed_state` 全为 NULL；干净二次启动（列已在快照中）+ 首个触库请求后 7 个全部正确回填为 `carried`——证明 SQL 正确、仅守卫快照过期。
- **后果**：部署日老种子静默休眠（正是评审单 R-13「悬空依赖」的复发形态）；且回填是**惰性**的（`getDatabase` 首请求才跑迁移），运维上看不到启动日志佐证。
- **修复**：守卫改为 ALTER 之后重新取样（或直接无条件执行——该 UPDATE 幂等且廉价）；迁移完成后补一条 info 日志（回填行数）便于运维观测。

---

## 2. P1 核心体验（M2 出口准则）

### L-03 consolidating 态的客户端契约断裂（PRD §4.2 文案永不可达）

- **GIF 表现**：E-02「重逢老熟人」——评审规格要求「巩固态重逢气泡显示『再给它一次机会』」，真实代码里这条文案**永远不可能出现**。
- **根因**：服务端 `seed-service.ts:512-524` `getLessonSeeds` 把 ripe 词一律回报 `seedState:'reunion'`（冷却中的 consolidating 词直接不下发）；客户端 `app.js:1220`（scheduleAhaConfirm 早退）与 `app.js:1477`（`consolidatingBubbleText` 分支）判断的 `seedState === 'consolidating'` 因此永为假。`writeSeedConsolidating` 只在结案 commit 时写（`closure-service.ts:1640`），从不经 seeds 接口回报。
- **后果**：PRD §4.2 的「巩固态重逢」体验（同会话内重逢篇查词 → 气泡换文案、不动效）不可达；seed-aha.js 的 `consolidatingBubbleText` 是死代码。
- **修复**（二选一，推荐①）：① 客户端改为按**会话内查词历史**判定气泡文案（`state.trajectory.lookedUpWords.has(k)` → 显示巩固文案），与服务端归一化不冲突；② 或服务端在 seeds 响应中回报真实 state 并由客户端决定。同步删除死代码分支或补齐其触发路径。

### L-04 GET 请求写状态（REST/OOUI 违例）

- **GIF 表现**：无直接 GIF（L-02 验证时发现 GET /lessons/:id/seeds 改了库）。
- **根因**：`seed-service.ts:485-536` `getLessonSeeds` 内部执行 `markSeedsAwaitingForOtherLessons`（carried→awaiting）、`writeSeedReunion`（metCount+1）、`writeSeedRetired`。代码注释自认「idempotent because the transition only fires from a non-reunion state」——幂等性有守卫，但**读接口有副作用**的本质没变。
- **后果**：① 缓存/预取/重试/健康检查都会推领域状态；② 「翻开一篇课文」这个读动作被偷偷升级为领域事件，与 SRS「carried→awaiting = 带走篇会话结束」的显式事件模型悖逆；③ 多端并发打开同一课文会产生迁移竞争（有事务兜底但语义模糊）。
- **修复**：状态迁移下沉到显式事件端点（如 `POST /lessons/:id/open`，iPad 打开课文时调用一次）；GET 保持纯读。若坚持现状，至少在接口文档标注副作用并加幂等键。

### L-06 「篇」计数以通用 `updated_at` 为凭证（复习可无意完成冷却）

- **GIF 表现**：无直接 GIF（ ripe 判定审计发现）。
- **根因**：`evaluateSeedRipe`（`seed-service.ts:216`）用 `lessonsSinceTouch = countLessonsClosedSince(updated_at)` 判 consolidating 冷却，而 `updated_at` 是 words 表通用字段——任何复习、改级、存义都会刷新它。学习者复习几个词就可能「无意完成」某词的 2 篇冷却。
- **后果**：冷却窗口语义漂移（PRD §3.2「重逢查词后需再隔 2 篇」实际变成「距下次任意 words 更新后 2 篇」）。
- **修复**：冷却计时改用专用字段 `seed_touched_at`（仅 consolidating 写入时刷新）或 seed_journal 事件时间戳，与通用 updated_at 解耦。

### L-07 一等对象无常驻栖息地（词友记只能横幅进入）

- **GIF 表现**：D-01/G-03——书架没有词友记入口，只有临时横幅。
- **根因**：`app.js:2993` 注释自认「词友记入口：书架横幅 + 返回书架」。种子词在 DB 是一等公民（5 个 seed_* 字段 + seed_journal 表 + 6 态状态机），UI 里却只有瞬时虚线和一次性 toast；横幅本身还有 `daysSinceLastRead >= 3` 的门槛（`seed-aha.js:120`），新学习者前 3 天完全看不到词友世界。
- **修复**：书架工具行常驻「词友记 · N」胶囊（`awaitingSeeds` 已由 summary 下发，SEED-REQ-13 已实现），横幅降级为「有新词友成熟」时的次级提醒。

### L-09 词元视觉状态无单一解析器（CSS 层叠隐含优先级）

- **GIF 表现**：G-04——正文词元同时承载 5+ 种底色/下划线，优先级靠 CSS 书写顺序 + `!important`（fluent 退场）隐式表达。
- **根因**：`refreshTokenDecorations`（`app.js:976-1010`）分别写 `data-lvl/data-fluency/data-blocker/data-seed`，最终视觉由 `ipad.css` 中层叠决定；`[data-fluency="fluent"] { ... !important }` 与种子/卡点规则的相互作用没有单一事实源。
- **后果**：新增态（如 captured 过渡态）时优先级不可推理；评审单 G-04 的四层优先级（选中>种子>卡点>新词）无法在代码中一处断言。
- **修复**：抽 `resolveTokenVisual(state)` 纯函数（seed-aha.js 已立纯函数先例），返回唯一视觉态（含优先级），data-* 仅作为落地结果；配套纯函数单测。

### L-10 结案模态超载（单模态六个领域对象）

- **GIF 表现**：D-05/E-01——三路统计 + 带走芯片 + 体感 + 活学卡 + 主旨微测同屏。
- **根因**：`index.html` 结案抽屉单结构承载 Stage 状态机、词汇三路分流、种子词选择、体感校准、微活用卡、主旨微测六个对象，无渐进披露。
- **修复**：默认态只留 Stage 切换 + 三路统计 + 3 颗芯片；体感/加餐收纳为 34px 胶囊，点选 240ms 展开（与 E-01 评审规格一致；原型已按此重绘，真实端同规格落地）。

### L-11 反馈与本体脱节的残留（toast 距词元 682px）

- **GIF 表现**：D-06/E-03——词元在 y≈212 淡出，toast 在屏幕底部 y≈894。
- **根因**：新机制已做到视口+600ms（`scheduleAhaConfirm`），但兑付出口仍是屏幕底部 `showToast`；词元上方没有近场反馈层。
- **修复**：按 E-03 规格加词元上方近场金色微标签「+1 词友 · 第 N 篇」（200ms 上浮 + 900ms 停留 + 250ms 淡出），底部 toast 延迟 150ms 淡入作「仪式确认」，形成双层节奏。

---

## 3. P2 打磨（M3/M4）

- **L-08 顶栏系统任务占用一级操作位 + 内部术语外泄**（D-04）：`#btn-preload` 备课中 pill 与「✓结案/聚焦/连读」并列，把内部预加载任务升格为一级对象；toast 文案「全篇 3 页**最小集**已预热完成」泄露内部术语。修复：降级为页码右侧 8px 状态点（蓝呼吸/绿常亮），点击展开轻浮层；文案去术语。
- **L-12 Web 降级提示无容器**（D-10）：`WordListPanel.tsx` Jev 降级文案是裸文本行。修复：琥珀轻横幅容器（`rgba(245,158,11,0.12)` + 左 3px `#d97706`），淡入 200ms。
- **L-13（原 L-04 的一半，Rest 化）若不做**，至少在 `docs/API.md` 为 `/lessons/:id/seeds` 标注副作用与幂等语义。

---

## 4. 已验证正确的核心机制（9 项，勿动）

| # | 机制 | 证据 |
|---|---|---|
| 1 | `seed-aha.js` 纯函数化（evaluateAha 五条 / decideAhaChannel 稀缺 / 离线队列降级） | 代码走查 + 既有单测 1047 行 |
| 2 | 服务端六态状态机白名单 + `assertSeedTransition` 硬校验 | 代码走查 |
| 3 | capture 幂等 | **实测**：同词二次请求返回 `already-captured`，无重复事件 |
| 4 | capture 事务原子性 + awaiting/consolidating 直捕自动补 reunion 语义 | 代码走查（seed-service.ts:643-650） |
| 5 | 回填 SQL 正确（仅守卫快照缺陷） | **实测**：干净二启后 7/7 回填 |
| 6 | **种子快通道**：A 篇带走词在 B 篇被无摩擦扫过 → 结案 commit 时自动晋升 fluent | **实测**：演示库中 A 篇种子于 B 篇结案时晋升（seed_priority 清零、退出种子池） |
| 7 | 端到端全链路：carried → awaiting → reunion → captured → seed_journal | **实测**：`急` 收服，lineage 四段齐全（结识《日本の記憶》→ 重逢《海辺の町》→ 第 2 篇） |
| 8 | 多用户隔离（COALESCE(user_id,'')）与跨用户 404 | 代码走查 + 单测 |
| 9 | 视口 + 600ms 静默确认 + 反向操作取消 + rAF 节流 | 代码走查（app.js:1204-1276） |

---

## 5. 修复顺序建议（并入口径）

| 批次 | 内容 | 出口准则 |
|---|---|---|
| **M1-a（必须先修）** | L-02（篇章归属校验）、L-01（删旧轨）、L-05（回填守卫） | 三条各补单测；L-02 补「跨篇 capture 拒绝」用例；重跑种子特性全量测试 |
| **M1-b** | L-03（巩固态文案改会话判定）、L-04（GET 纯读化或文档标注）、L-06（seed_touched_at） | 状态机单测扩展；API 文档同步 |
| **M2** | L-07（常驻入口）、L-09（视觉单一解析器）、L-10（抽屉渐进披露）、L-11（近场微标签） | 与 E 轮原型同规格；iPad 手测清单 |
| **M3** | L-08、L-12、L-13 | 视觉走查 |

**与既有文档的关系**：L-01/L-03/L-07/L-08/L-09/L-10/L-11/L-12 已在 [`PLAN-ooui-gif-modifications.md`](./PLAN-ooui-gif-modifications.md) 的 W1/W2 有像素级规格，本文补充其**代码根因与实证**；L-02/L-05/L-06 为本文新发现，需回写 SRS（SEED-REQ-09 补篇章归属 AC、SEED-REQ-01/10 补守卫修复 AC、SEED-REQ-07 补冷却凭证 AC）。

---

## 6. 复现方式（审计可重放）

```bash
# 1) 构建 + 独立演示库起服务（mock Jev 指向 :4399）
npm run build:backend --prefix apps/lingq
LINGQ_DATA_DIR=/tmp/demo/data TYPESAFE_BASE_URL=http://127.0.0.1:4399 ... npm start -- --skip
# 2) L-02 复现：对不含该词的 lessonId 发 capture → captured:true（修复后应为 not-in-lesson）
# 3) L-05 复现：全新库首启后查 words.seed_state（存量种子为 NULL）；干净二启 + 触库请求后为 carried
# 4) 端到端正样本：对含该词的 lessonId 发 capture → captured:true + lineage 四段
```
