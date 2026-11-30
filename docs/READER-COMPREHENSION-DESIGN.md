# langRock Reader 词级理解度与重点词引导 · 设计与演进文档

> 关联文档：[COMPREHENSION-DESIGN.md](./COMPREHENSION-DESIGN.md)（Course 侧理解度闭环基线架构）
>
> **目标**：把 Jev（TypeSafe System One）理解度判别能力深度融入 Reader 阅读沉浸界面，让学习者在面对数百个“蓝词（新词）”时：
> 1. 看见每个词基于自身世界知识的**真实理解概率**；
> 2. 一键清理已具备世界知识的**高把握熟词**，消除视觉噪音；
> 3. 在正文、词卡与侧栏中**重点高亮阻塞全文（及整套连载视频）理解的核心生词**，引导有限精力优先攻克关键缺口。

---

## 1. 一句话架构

```mermaid
flowchart LR
    DB["全局已掌握词库 (words.level=4)"] --> Single["单词精判 GET /comprehension/:lang/:word (b=1)"]
    DB --> Batch["新词小批评估 POST /comprehension/:lang/batch (b=4, conc=6)"]
    Siblings["当前课 + 同系列兄弟课 (1/3..3/3)"] --> Clean["清洗 SRT 时间轴 + 头中尾三段采样"]
    Clean --> Impact["全文核心概念评估 judgeArticleImpact (b=8, 自适应上限 25..80)"]
    Batch --> Matrix["二维决策矩阵 (P, I)"]
    Impact --> Matrix
    Matrix --> CleanUp["熟词清理: L1 且 P >= 75% → 一键标已知/忽略"]
    Matrix --> Focus["重点高亮: level<4, P < 60%, I >= 60% → 正文橙红高亮 + 词卡提示 + 重点学列表"]
    Single -. "精判反写粗判 (数据主权)" .-> Matrix
```

---

## 2. 四组核心矛盾的辩证与统一

本特性在真实日语词库（2,311 个已掌握词）与三课连载字幕课（耐克创业史，4,213 字）上经历了四轮演进与实测，最终将四组表面冲突的逻辑统一起来：

### 2.1 平台词级 (`0/1/2/3/4`) vs. 真实世界知识（贝叶斯先验与后验）

- **问题本质**：LingQ/Reader 中的 `level 0 / 1`（蓝色新词）只代表**“平台尚未记录”**，并不代表“学习者不认识”。像 `に`、`大学` 属于学习者已有世界知识，绝不能当成 `marked unknown` 去扣分。
- **反面教训（`v2` 事故）**：曾把 `level 1` 标为 `new (level 1/4: marked unknown)` 传给 Jev，导致 `大学` 从 `83%` 暴跌至 `21%`，全课无一词 ≥75%。
- **贝叶斯统一口径（`v4`，已落地）**：
  - **`L0 / L1`（未观测 = Prior）**：**不传** `learner_status`，纯由 Jev 基于已掌握词库给出先验概率 $P_{\text{prior}}$（例如 `に 88%`、`大学 85%`）。
  - **`L2`（学习中 = 显式负向纠偏）**：传入 `learner_status: "learning (partially familiar)"`。若某词先验高（大数据猜你会），但学习者主动标黄表示“我其实不会、正在学”，概率**理应回落**，如实反映学习者真实盲区（实测 `創業 93% → 61%`、`受け入れ 41% → 30%`）。
  - **`L3 / L4`（接近掌握 / 已认识 = 显式正向证据）**：`L3` 传入 `near mastery`，`L4` 写入已掌握词库并传入 `known`，实测严格递增（`受け入れ 30% → 88% → 98%`、`創業 61% → 95% → 98%`）。

### 2.2 单问精判 vs. 批量粗判（`b=4` 拐点 + 精判反写粗判）

- **早期问题**：
  1. `v3` 批量提问的 `instructions` 写了泛指句 `"Can they understand the phrase?"` 未点名具体词条，导致 40 词一批的 296 个词全被拉平到 `0.45–0.46`；`v4` 改为显式点名 `Can this learner understand "${item.surface}"?` 后恢复区分度。
  2. 即使显式点名，当已掌握词库（2,311 词）超过 `knownLimit = 600` 时，40 词共享 600 词相关语素预算会导致相关词被稀释，同时 Jev 大批量存在向均值坍缩的漂移。
- **真实词库批大小消融实测（`noCache=true`，2,311 已掌握词）**：

| 词条 | `b=1` (基准) | **`b=4` (采用)** | `b=8` | `b=20` | `b=40` |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `に` | 88% | **88%** | 90% | 89% | 91% |
| `大学` | 85% | **95%** | 91% | 93% | 93% |
| `デザイン` | 74% | **79%** | 77% | 79% | 68% |
| `バスケットボール` | 63% | **67%** | 71% | 67% | 60% |
| `受け入れ` | 41% | **44%** | 54% (+13%) | 52% | 52% |
| `圧倒的` | 29% | **33%** | 41% (+12%) | 42% | 33% |
| `設立` | 28% | **34%** | **59% (+31%)** | 51% | 46% |
| `創業` *(已掌握)* | 93% | **93%** | 95% | 96% | 96% |

- **250 词预估成本（并发 6）**：`b=1` 需 ~11.7s / 103 万 input tokens；**`b=4` 仅需 ~2.6s / 31.8 万 tokens**，且偏差控制在 0%–6%；`b=8` 起即出现 +13%~+31% 漂移。
- **语素相关抽样反证**：若改用固定 600 词均匀抽样，已掌握词 `創業` 会从 `93%` 跌到 `28%`，`バスケットボール` 从 `63%` 跌到 `25%`——因此必须保留 `selectKnownWords` 语素优先抽样，并以 `b=4` 避免稀释。
- **数据主权原则**：绝不用右侧批量数字覆盖左侧词卡；相反，左侧词卡始终执行 `b=1` 单词精判，完成后通过回调**反写更新右侧列表**——若某词经单问精判跌出当前阈值（如 `76% → 56%`），自动取消勾选并移出「≥75% 熟词清理」列表，杜绝误标已知。

### 2.3 词级理解概率 ($P$) vs. 全文核心影响度 ($I$)（二维决策矩阵）

- **早期问题**：字幕课前 1,200 字充斥 SRT 序号与 `00:00:02,980-->00:00:08,919` 时间轴，且旧问法过于绝对（“不懂这一个词会不会毁掉全文”），导致核心词 `創業` 仅得 `35%`、全课「重点学」为 `0`。
- **改进**：清洗 SRT 时间轴 + 改为**核心主题/关键概念问法**（`Is "${item.surface}" a key topic or core concept word that matters for understanding this article?`）+ 每批 `8` 词并发（`IMPACT_CHUNK = 8`, `IMPACT_CONCURRENCY = 4`）。
- **改进后实测区分度**：`シューズ (9次) 90%`、`創業 (4次) 82%`、`バスケットボール (4次) 71%`、`大学 50%`、`伝説 49%`、`ブランド 44%`、`設立 30%`、`受け入れ 15%`、`圧倒的 14%`、`ただ 6%`（从 `10%–35%` 拉开至 **`6%–90%`**）。
- **二维决策矩阵**：

| 条件 | 分类 | UI 呈现 |
| :--- | :--- | :--- |
| `level === 1` 且 $P \ge 75\%$ | **熟词（已有世界知识）** | 右侧「✓ 熟词清理」默认勾选，支持切换 `≥75% / ≥65% / ≥85% / 全部`，一键批量标为已知（4）或忽略（5） |
| `level < 4` 且 $P < 60\%$ 且 $I \ge 60\%$ | **重点阻塞词** | 正文**橙红色底色 + 橙色下划线**重点高亮；词卡显示「🎯 重点学习：不理解此词会影响全文理解」；右侧「🎯 重点学」按 `(1 - P) × I` 排序 |
| 其余未掌握词 | **普通生词** | 标准浅蓝/浅黄高亮，自然阅读处理 |

### 2.4 文章长度自适应 & 多课连载联合评估

- **长度自适应**：
  - `cleanArticleExcerpt(raw, 1800)`：清洗 SRT 序号与 `-->` 时间轴；超过 1,800 字时采用**头 + 中 + 尾三段均衡采样**（各 ~600 字），确保中后段与连载后两课的核心概念进入上下文。
  - `adaptiveImpactLimit(cleanChars) = clamp(ceil(cleanChars / 60), 25, 80)`：短文自动收缩省额度（1,589 字 → 27 词），长文/多课系列自动扩容（4,213 字 → 71 词，上限 80）。
- **同系列兄弟课联合**：
  - 后端根据 `lessonId` 自动识别标题匹配 `(1/3)(2/3)(3/3)`（兼容中英文括号）或相同 `source_url` 的兄弟课；
  - 合并全系列正文用于头中尾采样，并在 SQLite `lesson_tokens` 上跨课聚合每个词的 **`seriesCount`（全系列总频次）** 与 **`partsAppeared`（出现课数，如 `3/3`）**。
- **耐克三课连载前后回测对比（真实 Jev 无缓存实测）**：

| 词条 | 第 1 课频次 | **3 课总频次** | 跨课覆盖 | 改前（单课） | **改后（3 课联合）** | 变化 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`販売`** | 2 次 | **12 次** | **3/3 课** | 65% | **84%** | **+19%** |
| **`シューズ`** | 6 次 | **14 次** | 2/3 课 | 89% | **90%** | +1% |
| **`鬼束`** | 2 次 | **13 次** | **3/3 课** | 85% | **80%** | -5% |
| **`くぼみ`**（局部细节） | 1 次 | 1 次 | 1/3 课 | 34% | **6%** | **-28%** |
| `し / い / さ / れ`（语法碎片） | 3–16 次 | 10–45 次 | 3/3 课 | 6%–11% | **8%–13%** | 稳压低分，零误报 |

---

## 3. API 契约与缓存规范

### 3.1 新增/增强接口（均挂在 `lazyVocabularyRouter`，经 `server.ts` 白名单放行）

| 接口 | 用途 | 关键参数与返回 |
| :--- | :--- | :--- |
| `GET /api/comprehension/:language/:word` | 词卡单词精判（`b=1`） | Query: `baseForm`, `isPhrase`；返回 `{ word, language, understands, effort, source, model, available, error }` |
| `POST /api/comprehension/:language/batch` | 本课新词小批评估（`b=4, conc=6`）+ 全文/全系列重点词影响度评估 | Body: `{ items, lessonId?, articleTitle?, articleText? }`；返回 `{ available, error, model, results, seriesInfo? }`，每词含 `understands, effort, source, impact?, isKeyBlocker?, seriesCount?, partsAppeared?` |
| `PUT /api/words/batch-status` | 熟词清理一键批量改状态 | Body: `{ language, level, words }`；单 SQLite 事务原子更新，返回 `{ updated, level, words }` |

### 3.2 磁盘缓存版本（`var/course/jev-cache/`）
- 词级理解概率：`CACHE_VERSION = 'v4'`（显式点名 + 贝叶斯 `learner_status` 口径）。
- 全文影响度：`IMPACT_CACHE_VERSION = 'impact-v4'`（含头中尾采样哈希 + `seriesCount` / `partsAppeared` / `totalParts`）。

---

## 4. 阅读器体验与稳定性配套

1. **AI 翻译超时与提供方显示修复**：
   - `step-3.7-flash` 实测响应在 5–12 秒波动，原 8s/10s/12s 超时线偏紧导致误杀；现将整句翻译（`GET /api/translate/:language`）与词典 AI 翻译（`fetchDeepL`）统一放宽至 **`20000ms`（20 秒）**。
   - 词典失败分支移除硬编码 `'AI翻译 (DeepSeek)'`，通过 `primaryProviderName()` 动态展示实际主提供方（如 `AI翻译 (StepFun)`），超时报错文案同步为 `20000ms`。
2. **后端连接状态指示灯**：
   - 新增 [useBackendHealth.ts](../apps/lingq/frontend/src/hooks/useBackendHealth.ts) 轻量探测网关静默路由 `/health`（在线每 15s、断连每 3s、页面切后台自动暂停）。
   - [ReaderTopBar.tsx](../apps/lingq/frontend/src/components/Reader/ReaderTopBar.tsx) 在 `langRock.` 品牌旁展示状态灯：正常为静默绿点，后端重启/断连时切换为红点 +「服务断开 · 重连中」，恢复后短暂提示「已恢复」。

---

## 5. 改动文件与验证清单

| 模块 | 文件 | 职责 |
| :--- | :--- | :--- |
| 后端 Jev 核心 | `apps/lingq/backend/src/course/comprehension.ts` | `v4` 贝叶斯口径、`cleanArticleExcerpt`、`adaptiveImpactLimit`、`judgeArticleImpact`（`impact-v4`） |
| 后端路由 | `apps/lingq/backend/src/routes/vocabulary.ts`、`server.ts` | 单词/批量理解概率、多课系列聚合、原子批量改状态、翻译 20s 超时 |
| 后端词典/LLM | `apps/lingq/backend/src/services/dictionary-service.ts`、`llm-client.ts` | `primaryProviderName()`、词典 AI 翻译 20s 超时与真实提供方报错文案 |
| 前端 API & Hook | `apps/lingq/frontend/src/api/client.ts`、`hooks/useBackendHealth.ts` | 理解概率/批量状态 API、`/health` 断连心跳 |
| 前端阅读器 UI | `ReaderPage.tsx`、`CardArea.tsx`、`ArticleArea.tsx`、`WordListPanel.tsx`、`ReaderTopBar.tsx` | 词卡理解概率与重点提示、精判反写粗判、正文橙红重点高亮、右侧双模式筛选、顶栏连接指示灯 |
| 自动化测试 | `backend/src/routes/comprehension.test.ts`、`course/comprehension.test.ts`、`services/dictionary-inflight.test.ts`、`frontend/src/pages/reader-state-regression.test.tsx` | 后端 21 + 8 测试通过、前端 17 测试通过，前后端 `npm run build` 均通过 |
