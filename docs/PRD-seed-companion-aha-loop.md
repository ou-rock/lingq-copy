# PRD：词友陪伴与啊哈时刻——种子词成长系统（Seed Companion & Aha Loop）

> **文档状态**：正式设计稿 v1.0（2026-11-29，基于已落地的渐进式阅读与 AI 结案体系，向「情感化成长闭环」演进）
> **适用范围**：iPad 轻阅读器（`/ipad/`，主载体）、Web 阅读器（`/reader/`，同步呈现）、后端 `/api/*` 与统一网关 `/reader/api/*`
> **关联基线文档**：[`PRD-progressive-reading-and-ai-closure.md`](./PRD-progressive-reading-and-ai-closure.md)（Stage 状态机与结案基线）· [`PRD-reader-and-closure-enhancements.md`](./PRD-reader-and-closure-enhancements.md)（52 项已落地增强）· [`SRS-progressive-reading-and-ai-closure.md`](./SRS-progressive-reading-and-ai-closure.md) · [`READER-COMPREHENSION-DESIGN.md`](./READER-COMPREHENSION-DESIGN.md) · [`ARCHITECTURE.md`](./ARCHITECTURE.md)（B-1~B-10 只读遵循）
> **一句话定位**：**把「结案带走的种子词」从隐性机制升级为可见、可期待、可收集的成长伙伴——学习者在后续文章中与当年啃不动的词重逢并无摩擦秒懂，获得「啊哈时刻」这一全产品最强正反馈，形成「阅读 → 带走 → 重逢 → 秒懂 → 更想读」的内啡肽闭环。**
> **本 PRD 的定位**：前两份 PRD 解决了「怎么读、怎么结案」；本 PRD 解决「为什么要回来读第二篇、第三篇」——即留存与热爱的引擎。
> **下游文档**：系统需求拆解见 [`SRS-seed-companion-aha-loop.md`](./SRS-seed-companion-aha-loop.md)（SEED-REQ-01~24，含里程碑与风险纪要）；本 PRD 第 13/14 章如有与 SRS 冲突，以 SRS 口径为准（SRS 拆解审稿后已回勘本 PRD 相应条目）。

---

## 第 1 章：背景与产品机会

### 1.1 已经具备但未被点燃的基础设施

渐进式阅读与 AI 结案体系（M1–M4 已落地并验收）已经建成一条完整的「种子词暗线」：

| 已有能力 | 出处 | 现状问题 |
|---|---|---|
| 结案带走 3–5 个种子词，绑定原句语境 | `closure-service.ts` `MAX_CARRY_OVER_CAP`、`word_contexts` | 带走即终点，学习者看不到「带走之后会发生什么」 |
| 跨篇重逢时纸面虚线标记 | `app.js` `reencounterSeeds` / `[data-seed="1"]` | 标记过淡，学习者不知道这是什么意思 |
| 翻页离开时「✨ 语境秒懂」toast + 自动晋升 | `checkSilentSeedOnPageLeave` | 时机滞后（离开页面才兑付）、庆祝过轻（一行小字）、每篇只 toast 一次无说明 |
| 词库全状态数据（`seed_lesson_id`/`seed_context`/`silent_exposures`） | `words` 表扩展字段 | 数据在，但没有面向学习者的「成长轨迹」呈现 |
| 重访成长对比（Δ≥15% → ✨ 可升级） | `computeLocalRevisitMetrics` | 强触发，但只作用于「已结案课文」，未与种子词叙事打通 |

**机会**：这套机制的原料（真实的努力、真实的重逢、真实的晋升）全部存在，缺的是**把它翻译成学习者能感知、能期待、能收集的情感体验**。语言学习类产品的通用困境是反馈周期以周计；种子词系统把反馈压缩到**单次会话内**（秒懂 toast）与**跨会话**（重逢与收服），这是本产品区别于打卡制产品的根本。

### 1.2 目标学习者画像与核心叙事

- **画像**：能读懂 60–85% 的进阶学习者；痛点不是「不认识词」，而是「查词疲劳 + 读完无成就感」。
- **核心叙事（对学习者说的一句话）**：
  > 「你啃不动的词，我会挑三五个陪你走。将来某一天，你在另一篇文章里遇见它——你会发现，自己不知道什么时候已经会了。」

这句话是产品的魂：奖励的内容不是积分，是**学习者自己过去的努力**（沉没成本的反转：痛苦是利息，重逢是兑付）。

### 1.3 与前两份 PRD 的关系（边界）

- 本 PRD **不改变** Stage 1/2/3 状态机、结案事务、零 `review_records` 等既有不变量（见基线 PRD 与增强 PRD）；
- 本 PRD **扩展**：种子词选择算法、重逢窗口、秒懂事件、词友记、成瘾循环与防滥用；
- 既有「可选 10 秒活学卡 / 主旨微测」在本 PRD 中被重新定位为 **Stage 晋级的验证关（BOSS 战）**。

---

## 第 2 章：设计哲学与三条铁律

| # | 铁律 | 含义 | 反面（明确不做） |
|---|---|---|---|
| **1** | **存档轨道与晋级轨道分离** | 结案（存档）随时自由、零门槛；一切可累计的价值（徽章、词友、升级）只挂在系统验证过的状态上 | 不把「随意结案」与「拿奖励」绑成同一个动作 |
| **2** | **内在奖励优先，稀缺即价值** | 正反馈来自「我的进步被看见/被记住/改变了世界」，不来自外部积分；种子词默认每篇 3 个（硬顶 5），啊哈不可批发 | 不断签清零、不做损失厌恶胁迫、不通货膨胀式发分 |
| **3** | **验证是生态的，不是问答的** | Stage 升级的凭据是系统对真实词库状态的重算（理解率 Δ、晋升数），主旨微测只做轻量把关 | 不让学习者自评直接兑换成就 |

> 铁律 2 的稀缺性量化依据：每颗种子是一张「啊哈彩票」，重逢即兑付。种子越多，单次兑付的惊喜越薄。3 颗是「每篇都有期待」与「每次兑现都珍贵」的平衡点（基线 PRD 开放问题 3 的结论，本 PRD 落地为 3）。

---

## 第 3 章：核心概念模型

### 3.1 词友生命周期状态机

```mermaid
stateDiagram-v2
    [*] --> Wild : 文中遭遇（陌生/查词）
    Wild --> Carried : 结案被选中带走（≤3/篇）
    Carried --> Awaiting : 进入等待重逢（本篇之后需隔 ≥1 篇）
    Awaiting --> Reunion : 在另一篇相遇（纸面"老熟人"标记）
    Awaiting --> Retired : 连续 8 篇未重逢（静默退场，不惩罚）
    Reunion --> Captured : 无摩擦扫过（驻留≥3s且未查词）→ 啊哈！
    Reunion --> Consolidating : 重逢时查了词（不惩罚，进入巩固期）
    Consolidating --> Reunion : 下次重逢（驻留要求不变）
    Captured --> [*] : 晋升 fluent、写入词友记、退出种子池
    Retired --> [*] : 转为普通 recognizable 词
```

状态定义与持久化（`words` 表新增字段，向后兼容）：

| 状态 | 触发 | 持久化 | 学习者可见 |
|---|---|---|---|
| `carried` | 结案带走 | `seed_priority=1.0, seed_lesson_id, seed_context, seed_state='carried', seed_carried_at` | 抽屉带走芯片 + 原句 |
| `awaiting` | 带走篇的阅读会话结束 | `seed_state='awaiting'` | 书架横幅「N 个词友在等你」 |
| `reunion` | ripe 后在非结识篇出现（相遇事件本身） | `seed_state='reunion', seed_met_count+1` | 纸面淡标记（只给会注意到的人） |
| `captured` | 啊哈确认 | `level=3, fluency_stage='fluent', seed_priority=0, seed_state='captured'` + 词友记条目 | 亮起→淡出动效 + toast |
| `consolidating` | 重逢时查词 | `seed_state='consolidating'` | 气泡：「这个词你 {date} 在《X》见过」 |
| `retired` | 连续 `SEED_RETIRE_AFTER=8` 篇未重逢 | `seed_state='retired', seed_priority=0` | 无（静默） |

### 3.2 重逢窗口算法（Reunion Window）

「恰到好处」必须可计算。设词 `w` 的历史跨篇出现间隔序列 `G(w)`（按 `lesson_tokens` 聚合的实际篇距）：

```
ripe(w) = (自带走后已阅读篇数 >= 1)                       // 检索需有点费力：合意困难
       AND (自带走后已阅读篇数 <= p75(G(w)) * 2)         // 但大概率还在遗忘曲线内
       AND (w 未处于 consolidating 冷却期内)              // 刚查过词的词不给重逢
```

- 设计意图：重逢发生在「**有点想不起来了，但努力一下就能懂**」的甜蜜带——这正是 Bjork 夫妇「合意困难（desirable difficulties）」中提取难度与记忆加固的倒 U 区间（见第 12 章引用 [R4]）。
- `consolidating` 冷却：重逢时查了词的词，需再隔 2 篇才重新 ripe。
- `retired`：超过 8 篇未重逢的词静默退出种子池（**不通知、不扣任何东西**），转为普通 recognizable 词，由既有的跨 2 篇 silent_exposures 通道自然晋升。

### 3.3 秒懂判定（Aha Detection）——精确规则

一次「啊哈」事件 `AhaEvent(w, lesson, page)` 当且仅当：

1. `w` 处于 `awaiting`/`consolidating` 态且 `ripe(w)` 为真（相遇后进入 `reunion`；capture 服务端准入口径以 SRS SEED-REQ-02/09 为准：awaiting 直捕时事务内自动补齐相遇语义）；
2. `w` 所在句**未被点句译**（`translatedSentences` 不含该句）；
3. 本次会话中 `w` **未被查词、未被展开完整词卡**（`lookedUpWords` 不含该词）；
4. 所在页驻留 `>= MIN_PAGE_DWELL_MS (3000ms)` 或页内发生过真实交互（既有 SIG-EXP 门控，防翻页机）；
5. `w` 尚未被收服过（每词一生一次，防复刷）。

**触发时机（对既有实现的修正）**：从「离开页面时」改为「**视线掠过 + `AHA_CONFIRM_DELAY=600ms` 静默确认**」——即学习者滚动/阅读掠过该词且 600ms 内无任何反向操作（回滚、点词）后，在认知发生的那一刻兑付。iPad 以滚动位置与阅读速度为信号；Web 以视口内停留与滚动事件为信号。实现细节留待需求拆解，判定规则以此为准。

**兑付频度（稀缺控制）**：每页至多 1 次 toast 级兑付；同页第二个起 `channel='silent'` 只记入词友记（「+1」），**不连放 toast**——防止奖励通货膨胀。

### 3.4 词友记（Companion Journal）

学习者的「收集册」。capture 时把 lineage **物化到新表 `seed_journal`**（PRD §8.2；既有 `seed_*` 字段提供结识信息，重逢序列由 `aha_events` 推导），`seed_journal` 是唯一真相源。每个已收服词一条 lineage：

```
吊り革 ─────────────────────────────────────────────
 结识  11/29 《朝の満員電車》  「吊り革につかまりながら、スマートフォンで単語を復習する。」
 重逢  12/03 《週末のカフェ》  第 2 篇 · 无摩擦扫过
 收服  12/03 · 啊哈时刻 ✓   「你和它的第 2 篇文章」（N = seed_met_count+1，结识篇计第 1 篇，toast 与词友记同口径）
```

呈现三态（借鉴宝可梦图鉴的「完全未知 / 已知未捕获 / 已知已捕获」，见 [R3]）：
- **陪伴中**（ awaiting/reunion/consolidating ）：可见、可期待，显示结识篇与原句；
- **已收服**（captured）：入册，显示完整 lineage，按收服日期排列；
- **从未遇见**：不显示（不做图鉴恐吓）。

---

## 第 4 章：啊哈时刻详细设计（Aha Moment Spec）

### 4.1 触发与兑付流程（iPad 主载体）

```mermaid
sequenceDiagram
    participant L as 学习者
    participant R as 阅读器(iPad)
    participant S as 服务端
    L->>R: 滚动掠过 ripe 种子词 w（600ms 无反向操作）
    R->>R: 本地判定：未查词/未译句/驻留≥3s
    R->>S: POST /reader/api/seeds/capture {word, lessonId, pageIndex, metCount}
    S->>S: 事务：level=3/fluent、seed_priority=0、写 seed_journal、写 aha_events
    S-->>R: {captured:true, lineage}
    R->>L: 动效：w 在纸面亮起→淡出（600ms）
    R->>L: Toast：✨ 秒懂『w』！这是你和它的第 N 篇
    Note over R,S: 失败/离线：事件入待发队列，<br/>下次结案 commit 时随轨迹补账（不丢）
```

### 4.2 动效与文案（分端）

| 端 | 动效 | 文案 |
|---|---|---|
| iPad | 词元 600ms「点亮 → 淡出」：底色由种子淡黄渐变为收服金，随后退场为普通文本（视觉上「被收走了」） | `✨ 秒懂『{词}』！这是你和它的第 {N} 篇` |
| iPad（巩固态重逢） | 无动效，气泡加一行溯源 | `这个词你 {M月D日} 在《{结识篇}》见过，再给它一次机会` |
| Web | v1.0 仅 tooltip/轻条呈现（即时 capture 收窄，渐变动效随 capture 延期，见 §13-4） | `✨ 秒懂『{词}』——它已进入你的词友记`（iPad 文案） |

**文案铁律**：不用「恭喜获得 +10 分」类外部奖励句式；始终指向「**你和它的关系**」（第 N 篇、词友记），把成就感锚在成长叙事上。

### 4.3 冷却与稀缺

- 每页 ≤1 次 toast；同页其余 `silent`（仅词友记 +1，Web 不展示）；
- 每词一生 1 次收服；
- 同一会话内连续两次 aha 间隔 `< 90s` 时，第二次降级为 `silent`（防止连击麻木化）。

---

## 第 5 章：神奇宝贝收服方案（Capture & Evolution）

### 5.1 进化阶段（词的一生命运）

| 阶段 | 游戏类比 | 系统语义 | 视觉 |
|---|---|---|---|
| 野生（wild） | 草丛遭遇 | 普通生词，level 1/2 | 常规新词标记（蓝/黄） |
| 同伴（carried/awaiting） | 收入同行队伍 | 种子词，等待重逢 | 结识篇后：书架「词友在等你」；重逢篇：淡标记 |
| 重逢（reunion） | 野外交战后认出旧宠 | ripe 后在别篇出现 | 极淡相识标记（仅留心者可见） |
| 收服（captured） | 收服成功 + 图鉴点亮 | 晋升 fluent + 入册 | 亮起→淡出 + toast |
| 错过（consolidating） | 对战失利逃逸 | 重逢时查词，不惩罚 | 气泡溯源文案 |

与宝可梦的**关键差异（超越点）**：进化不需要战斗胜利，需要的是「**真实地读懂了一次**」；且进化不可逆地改变了学习者的真实词汇状态（`fluency_stage`），不是数值贴图。

### 5.2 词汇图鉴三态

借鉴宝可梦图鉴「完全未知 / 已知未捕获 / 已知已捕获」的三态点亮机制 [R3]：

- 词友记只呈现 **陪伴中** 与 **已收服** 两态（从未遇见的词不进入图鉴，避免「图鉴恐吓」造成的完成焦虑——这是对收集欲的健康化裁剪）；
- 「陪伴中 → 已收服」的点亮是**离散事件**（一次啊哈点亮一格），制造「想把它填满」的收集动力，但总量受每篇 3 颗种子的稀缺闸门控制，永不通胀。

### 5.3 词友记（收集册）

- **入口**：书架页「词友记」二级页（iPad）；Web 阅读器词卡「它的轨迹」折叠区。
- **条目**：词、结识篇 + 原句、重逢篇序列、收服日期、「第 N 篇」计数。
- **排序**：默认按收服时间倒序（最近的成就最热）；可按结识篇分组。
- **空态文案**（新学习者）：「读完第一篇并结案，就会收到第一批词友。」
- **不做**：分享卡片、社交排行、词友死亡通知（伦理边界见第 10 章）。

### 5.4 相遇叙事：「老熟人」呈现

重逢篇中种子词的纸面表现（在既有 `[data-seed="1"]` 虚线 + 淡底基础上加强）：

- iPad：极淡的相识底 + 词元首次进入视口时 400ms 的「点头」微动效（scale 1→1.06→1，仅一次）；
- 鼠标悬停/长按预览（Web hover tooltip / iPad 气泡首行）：`老熟人 · {M月D日} 在《{结识篇}》`——**让「认出它」成为学习者可以主动发现的秘密，而不是系统广播**。发现感本身是奖励的一部分。

---

## 第 6 章：成瘾机制设计（Engagement Loop）

### 6.1 Hook 模型四步映射

以 Nir Eyal 的上瘾模型（触发 → 行动 → 多变的酬赏 → 投入）[R1] 为骨架，逐格填入本系统的真实机制：

| Hook 阶段 | 本系统实例 | 与 Duolingo 式设计的差异（超越点） |
|---|---|---|
| **触发**（外部） | 书架「✨ 可升级 Stage N」徽章；书架横幅「N 个词友在等你」；可选推送 | Duolingo 用「连胜将中断」的**恐惧**驱动 [R2]；本系统只用「你变强了 / 有老朋友在」的**召唤**驱动——零负向触发 |
| **行动** | 打开文章 → 读完一段 → 1-tap 结案 | 行动门槛已被聚焦模式/轻气泡/1-tap 结案压至极低（既有设计） |
| **多变的酬赏** | ① 啊哈 toast（**猎物奖励**：在陌生文本中认出旧词的惊喜，时机不可预测）② 晋升流畅（**自我奖励**：可感知的能力增长）③ 重访成长对比（自我奖励：世界因我而变） | 酬赏的内容是学习者**自己过去的努力**，而非外部发放的积分——不会贬值，不会通货膨胀 |
| **投入** | 结案存档（理解率/种子/徽章）、词友记积累、书架存档墙 | 投入物即资产：每篇文章都因阅读而永久变好读（世界被改变的实体证据） |

### 6.2 变比率奖励调度（Variable Ratio）

- 啊哈的不可预测性是天然的变比率强化（VR schedule）：学习者无法预知哪篇、哪个词会重逢——这与斯金纳箱中「不确定哪一次按杆有食」构成同款强化结构（经 Hook 模型的「猎物奖励」范畴引入，见 [R1]）；
- 调度纪律：每篇重逢种子数受 `ripe(w)` 与 3 颗/篇的闸门控制，保证「多数篇有 0–1 次、偶尔 1 次以上的惊喜」——惊喜密度太低则动力衰减，太高则麻木化；
- 度量目标（见第 11 章）：`aha_per_active_week` 中位数 1.5–3 次为健康带。

### 6.3 触发体系（Trigger System）

| 触发 | 位置 | 条件 | 语气 |
|---|---|---|---|
| 可升级徽章 | 书架卡片 | `revisitReady`（Δ≥15% 系统重算） | 「✨ 你变强了 · 这篇现在能读得更通」 |
| 词友在等你 | 书架顶栏 | 存在 `awaiting` 词友且 ≥3 天未读新文章 | 「3 个词友正在下一篇文章里等你」 |
| 继续阅读横幅 | 门户 | 存在未读完课程（既有） | 「接着读《X》· 上次到第 N 页」 |
| （可选）推送 | 系统推送 | 词友 ripe 且学习者 3 天未打开 | 「《X》里有个老朋友想见你」——灰度实验后启用 |

### 6.4 投入与资产化（Investment）

学习者每一次循环都在增厚三种资产，全部**可见**：

1. **书架存档墙**：每篇课的 Stage 徽章（Stage 1/2/3 · 懂大意/读通畅/能裸听）——从一片「待开启」灰到彩色徽章阵列，是收集欲的载体；
2. **词友记**：收服词的 lineage 集合（第 5.3 节）；
3. **世界本身**：文章因历次阅读而褪去蓝词（词库状态跃迁的实体化）——最强的一条，重访时「上次卡你的 24 个词今天只剩 6 个」。

### 6.5 防滥用与反刷（Anti-Gaming）

| 风险 | 设计对策 |
|---|---|
| 随意结案刷奖励 | **有效存档判定**：一次结案仅当发生实质变化（`silent_exposures` 有新增 / 真有词晋升或降级 / 带走词集合变化）才计入「有效结案」；原样重复结案只给「已保存」，不产生任何进度 |
| 自评 Stage 3 骗徽章 | 自评阶段与系统评定**分离呈现**（「Stage 3（自评）· 理解 62%」）；徽章只认系统重算 |
| 刷啊哈 | 每词一生 1 次 + 3000ms 驻留门控 + 未查词判定 + 每页 ≤1 次 + 90s 内连击降级；三重条件下无法脚本化 |
| 种子通胀 | 每篇默认 3 颗（硬顶 5）；`retired` 静默退场；啊哈总量受语料自然重逢率约束 |

---

## 第 7 章：晋级与验证（Stage 升级 = BOSS 战）

回答「升级不需要验证一下吗？」——**需要，且验证已经存在，只是从未被当作关卡**。

### 7.1 生态验证（主凭据）

Stage 1 → 2 / 2 → 3 的升级以系统对**当前真实词库**的重算为准（既有 `computeLocalRevisitMetrics` + `getBatchClosureSummaries`）：

- `revisitReady`：结案快照的 `estimatedUnderstanding` 与现时 `currentUnderstanding` 之差 `Δ ≥ 0.15`（Stage 1→2）/ `Δ ≥ 0.25`（2→3，更严）；
- Δ 的构成全部来自真实阅读轨迹（其他文章的 `silent_exposures` 累积与晋升），**刷不出来**。

### 7.2 轻量把关（BOSS 战）

复用既有主旨微测基础设施（`gist-quiz.ts`，1 题中文主旨）[基线 PRD §4.5]：

- Stage 1 → 2：升级时须答对 1 题主旨微测；
- Stage 2 → 3：须答对 1 题且自评阶段与系统推荐一致（或连续两篇各答对 1 题）；
- 答错：**不惩罚、不清零**，文案「主线还没完全抓住，过两天再来」——BOSS 战是温柔的守门员，不是筛子。

### 7.3 徽章授予以系统重算为准

书架徽章显示 `系统评定 Stage`；学习者自评仅作气泡内的小字备注。**承认努力，但只给验证过的成就**——这是铁律 1/3 的交汇点。

---

## 第 8 章：数据模型增量

全部增量遵循 ARCHITECTURE.md 第 6 章边界：SQLite 单库、`COALESCE(user_id,'')` 多用户隔离、运行期状态不落在源码树、零 `review_records` 写入。

### 8.1 `words` 表新增字段（迁移见 `db/database.ts`，索引同文件）

| 字段 | 类型 | 说明 |
|---|---|---|
| `seed_state` | TEXT | `carried` \| `awaiting` \| `reunion` \| `consolidating` \| `captured` \| `retired`（默认 NULL） |
| `seed_carried_at` | TEXT | 带走时间（ISO，用于「M月D日」展示） |
| `seed_met_count` | INTEGER | 重逢次数（「第 N 篇」计数） |

（`seed_priority` / `seed_lesson_id` / `seed_context` 已存在，本 PRD 复用。）

### 8.2 新表 `seed_journal`（词友记）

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

### 8.3 新表 `aha_events`（啊哈事件流，指标与调度依据）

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

---

## 第 9 章：接口与事件契约

| 方法 | 路径 | 职责 |
|---|---|---|
| `POST` | `/reader/api/seeds/capture` | 啊哈即时确认：事务内晋升 fluent + 写 `seed_journal` + 写 `aha_events`；幂等（同词二次请求返回 `{captured:false, reason}`）；失败时客户端入待发队列，下次 commit 补账 |
| `GET` | `/reader/api/seeds/companions?language=&state=` | 词友记列表（含 lineage），state ∈ `carrying` \| `captured` |
| `GET` | `/reader/api/lessons/:id/seeds` | 本篇 ripe 词友（驱动「老熟人」标记与悬停文案） |
| `POST` | `/reader/api/lessons/:id/closure/commit` | **扩展**：`carryOverWords` 上限由 5 调整为默认 3（`SEED_DEFAULT_PER_LESSON=3`，`SEED_MAX_PER_LESSON=5` 不变）；响应增返 `effectiveClosure: boolean`（有效存档判定） |
| `GET` | `/reader/api/lessons/summary` | **扩展**：条目增返 `awaitingSeeds: number`（书架横幅用） |

事件命名（客户端埋点五件套，供第 11 章指标）：`seed.carried` / `seed.reunion_seen` / `seed.aha_fired` / `closure.committed` / `closure.effective`；`seed.retired` 为服务端事件（静默退场，无客户端挂载点）。

---

## 第 10 章：非目标与伦理边界

- ❌ **不做断签清零**：不设连续天数惩罚，不用「连胜将中断」类胁迫文案（与基线 PRD 非目标一致，明确区别于 Duolingo streak 机制 [R2] 的负面用法）；
- ❌ **不做外部积分经济**：无宝石、无商店、无抽卡付费；所有奖励指向成长事实本身；
- ❌ **不社交排行、不分享裂变**（v1.0）；
- ❌ **不通知「词友流失」**：`retired` 静默退场，不制造损失感；
- ❌ **不改动既有结案事务不变量**：零 `review_records`、`lesson_closures` 不可变快照、`lesson_catalog_revision` 翻页失效、`withCourseOwner` 隔离、VITEST 磁盘隔离守卫——全部延续；
- ❌ **不做全语料图鉴**：词友记只收「与自己有关联的词」，不做「还有 9000 个词没学过」的完成度恐吓。

---

## 第 11 章：衡量指标

**北极星指标**：`weekly_aha_learners`——周内至少经历 1 次啊哈时刻的活跃学习者数（直接度量产品核心价值被送达）。

| 类型 | 指标 | 目标带 |
|---|---|---|
| 过程 | `seed_reunion_rate`（带走词在 10 篇内重逢的比例） | ≥ 60% |
| 过程 | `capture_rate`（重逢中无摩擦扫过即收服的比例） | 40–70%（过高说明种子太简单，过低说明窗口太晚） |
| 过程 | `aha_per_active_week` | 中位 1.5–3 次 |
| 结果 | `closure_to_next_read_rate`（结案后 48h 内开启新一篇） | ≥ 55% |
| 结果 | `revisit_upgrade_rate`（Stage 1 结案篇最终升级到 2/3） | ≥ 30% |
| 护栏 | `duplicate_closure_rate`（有效存档判定的拦截率） | 监控 ≥ 5% 即说明入口设计有问题 |
| 护栏 | `post_closure_abandon_rate`（结案后 14 天未回访） | 不升即健康 |

---

## 第 12 章：借鉴 · 超越 · 整合（References）

产品设计的辩证法：**借鉴被验证的机制，超越其局限，整合进自己的系统**。本 PRD 的四个外部参照及其处置如下。

### 12.1 参照系

| ID | 来源 | 机制要点 | 本设计如何借鉴 | 如何超越 | 如何整合 |
|---|---|---|---|---|---|
| [R1] | **Hook 上瘾模型**（Nir Eyal & Ryan Hoover，《Hooked》） | 触发 → 行动 → 多变的酬赏 → 投入的四步循环；猎物/社交/自我三类奖励 | 以四步循环为留存引擎的骨架；把啊哈设计为「猎物奖励」 | 酬赏内容不是产品发放的积分，而是**学习者自己过去的努力**——不会贬值 | 第 6.1 节四格映射表 |
| [R2] | **Duolingo Streak / 损失厌恶**（Tversky & Kahneman 1979 前景理论；Duolingo 连胜冻结实践） | 连续资产 + 断签清零 + 冻结道具，用「怕失去」托住留存 | 承认「连续资产」对习惯养成的效力，保留轻量连续性（如「词友在等你」） | **不用负向胁迫**：无断签、无清零、无「即将失去」通知；召唤而非驱赶 | 触发体系（6.3）只使用正向文案；连续性弱化为「等待重逢」 |
| [R3] | **宝可梦 收服 / 进化 / 图鉴三态**（Game Freak，1996–；图鉴「完全未知 / 已知未捕获 / 已知已捕获」点亮机制） | 收集欲 + 养成陪伴感 + 离散点亮的图鉴填充 | 词友记的图鉴三态、进化阶段、lineage 叙事 | 收服物是学习者**亲自挑选的真实词汇**；进化 = 真实记忆状态跃迁（`fluency_stage`），非数值；只收「有缘之词」，不做全图鉴 | 第 5 章整套收服方案 |
| [R4] | **合意困难 / 测试效应 / 间隔效应**（Bjork & Bjork, 2011, *Desirable difficulties*；Roediger & Karpicke 测试效应） | 有点费力的提取比流畅重学更能加固长期记忆；「刚好要忘但还没忘」时提取效果最佳 | 重逢窗口（3.2）把重逢调度到提取的甜蜜带；秒懂即一次成功的无提示提取 | 把「测试」包装成「**重逢**」——无考试感、无评分、无失败标记（查词 = 巩固期而非答错） | 3.2 算法 + 4.1 判定规则 |
| [R5] | **Aha Moment / Magic Number**（Facebook「10 天 7 好友」、Twitter「关注 30 人」；增长领域的激活指标方法论） | 找到令用户首次感知核心价值的关键行为并量化放大 | 定义产品的北极星为可重复的啊哈事件（而非一次性激活） | 经典 aha 是**一次性**激活指标；本产品的啊哈是**可重复、可变比率**的日常事件 | 第 11 章指标体系 |
| [R6] | **心流理论**（Csikszentmihalyi, 1975, *Flow*；挑战-技能平衡） | 全神贯注、即时反馈、主控感；挑战过高焦虑、过低无聊 | 聚焦模式/轻气泡保护阅读心流；结案作为优雅出口保留流的状态而非打断它 | 用词库状态**动态调节纸面干扰度**，把挑战持续维持在技能带内 | 阅读中体验（既有）+ 第 6 章循环 |

### 12.2 引用来源

- [R1] Hook 模型（Nir Eyal & Ryan Hoover）：《Hooked》及模型综述，见 <https://wiki.mbalib.com/wiki/%E4%B8%8A%E7%98%BE%E6%A8%A1%E5%9E%8B> 与中文译本导读 <https://www.cnblogs.com/apachecn/p/19167823>
- [R2] Duolingo 连胜与损失厌恶设计解析，见 <https://youdaoview.com.cn/product-loss-aversion-design-insight/> 与连胜冻结机制分析 <https://blogread.cn/it/article/8547>；前景理论原始概念（Tversky & Kahneman, 1979）参见 <https://d.wanfangdata.com.cn/Periodical/xdjsj-xby201728007>
- [R3] 宝可梦图鉴三态与收集机制分析，见网易游戏学堂《经久不衰的〈宝可梦〉系列如何做好基础体验》<https://api.academy.163.com/course/careerArticle?code=2d5b4d2b51a74f48a68d783e14b63925> 与《口袋妖怪》的取胜之道 <https://www.jiemian.com/article/515323.html>
- [R4] 合意困难（Bjork & Bjork, 2011）与测试效应（Roediger & Karpicke）的中文学术综述，见《利用测试促进学习：记忆心理学的研究进展与教育启示》<https://ncpssd.cn/Literature/articleinfo?id=40808640&type=journalArticle> 与财新《越难学，越好学》<https://weekly.caixin.com/2015-04-10/100799103.html>
- [R5] Aha Moment / Magic Number 方法论，见增长黑箱《首席增长官的北极星指标：新用户激活》<https://www.growthhk.cn/cgo/9912.html> 与虎嗅《对 CEO 来说，最重要的三件事是什么》<https://m.huxiu.com/article/168621.html>
- [R6] 心流理论（Csikszentmihalyi, 1975），见中文维基百科 <https://zh.wikipedia.org/zh-cn/%E5%BF%83%E6%B5%81%E7%90%86%E8%AE%BA>

---

## 第 13 章：开放问题（待拍板）

1. **啊哈的即时性边界**：`POST /seeds/capture` 即时兑付（反馈即时，但多一次请求）vs 随轨迹由下次 commit 批量补账（简单但滞后）——建议即时 + 离线补账双轨，灰度验证。
2. **重逢窗口参数**：`SEED_RETIRE_AFTER=8` 篇与 `p75(G(w))*2` 的宽度需用真实语料统计校准（先以 8 篇上线，按 `retired` 率回调）。
3. **推送策略**：「老朋友想见你」推送的灰度范围与频控（每周 ≤1）。
4. **Web 端范围**：iPad 承载全部机制；Web 端 v1.0 只呈现词友记与「老熟人」tooltip，不做即时 capture（避免双端事件竞争），后续按使用占比再议。
5. **词友记入口层级**：书架二级页 vs 门户卡片——A/B 决定。

---

## 第 14 章：需求拆解索引（下一阶段输入）

以下编号供系统需求拆解直接引用；每条对应本 PRD 的可验证条款。

| 需求 ID | 名称 | PRD 依据 | 端 |
|---|---|---|---|
| FR-01 | 种子词选择增强（struggle 加权 + 跨篇复发间隔预测） | §3.2、§5.1 | 服务端 |
| FR-02 | 种子状态机与 `words` 字段迁移（`seed_state`/`seed_carried_at`/`seed_met_count`） | §8.1 | 服务端 |
| FR-03 | `seed_journal` 词友记表与查询接口 | §8.2、§9 | 服务端 |
| FR-04 | `aha_events` 事件表与指标聚合 | §8.3、§11 | 服务端 |
| FR-05 | `POST /seeds/capture` 幂等即时收服（含离线补账） | §4.1、§9、§13-1 | 服务端 |
| FR-06 | 重逢窗口 `ripe(w)` 计算与 ripe 词下发 | §3.2、§9 | 服务端 |
| FR-07 | 「老熟人」纸面标记 + 悬停溯源文案 | §5.4 | iPad + Web |
| FR-08 | 啊哈即时判定（600ms 静默确认、驻留/查词/译句三否决） | §3.3、§4.1 | iPad（Web 按 §13-4 收窄，不做即时 capture） |
| FR-09 | 啊哈动效（亮起→淡出）与 toast 文案（含 N 篇计数、90s 连击降级） | §4.2、§4.3 | iPad（Web 按 §13-4 收窄） |
| FR-10 | 词友记 UI（收集册、lineage、空态） | §5.3 | iPad + Web |
| FR-11 | 结案改造：默认带走 3 颗 + 有效存档判定 + `awaitingSeeds` 下发 | §6.5、§9 | 服务端 + iPad |
| FR-12 | Stage 升级 BOSS 战（主旨微测接入升级流，Δ 阈值分级） | §7.1、§7.2 | 服务端 + iPad |
| FR-13 | 触发体系（可升级徽章新文案、词友在等你横幅） | §6.3 | iPad |
| FR-14 | 埋点（seed.* / closure.* 事件族） | §9 | 双端 |
| FR-15 | 指标看板（北极星 + 过程 + 护栏） | §11 | 数据 |

---

## 附录：全量覆盖自检索引

| 主题 | 章节 |
|---|---|
| 啊哈时刻（触发/判定/动效/文案/冷却） | §3.3、§4 |
| 神奇宝贝收服方案（进化五态/图鉴三态/词友记/相遇叙事） | §3.1、§5 |
| 成瘾机制（Hook 映射/变比率/触发/投入/防刷） | §6 |
| 晋级与验证（生态验证 + BOSS 战 + 徽章规则） | §7 |
| 数据模型与接口 | §8、§9 |
| 非目标与伦理 | §10 |
| 指标 | §11 |
| 借鉴·超越·整合 | §12 |
| 需求拆解索引 | §14 |




