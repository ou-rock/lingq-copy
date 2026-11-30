# langRock 理解度闭环 · 架构与演进设计

> 目标：机制能反映使用者真实水平，学习记录反馈到之后的学习；
> 学的词汇越多，理解复杂词汇/表达/句子/文章的概率越高。
>
> **阅读边界**：
> - **第 1–13 节**记录初版（单词汇维度）基线架构、实测数据与四维诊断难点的根因分析。
> - **第 14 节**为四维可测理解度架构的正式演进设计与落地验收结果——**Phase 1–3 已全量落地，四组消融实验（Exp-1 ~ Exp-4）与全仓测试全部自动化通过**。

---

## 1. 一句话概括

字幕 → 句子 → 词组 → **候选池** → Jev 判「能理解吗 + 该花多大力气」→ 按缺口重排成学习清单；
学完的词**回流词库** → 词库变厚 → 下次概率上升 → 更难的词组才进清单。

---

## 2. 数据流

```
TranscriptAPI 字幕（任意形状）
   │  transcriptapi.ts normalizeTranscript()      ← 统一成 {text,start,duration}
   ▼
[{text,start,duration}]
   │  analyze.ts cleanSentences()                 ← 合并(gap≤1.5s) + 拆分(句末标点)
   ▼
句子 [{text,start,end}]
   │  analyze.ts tokenizeDetailed()               ← reader 真实分词器：日 MeCab / 德 Space
   ▼
token 流（含助词与重复）
   ├─► 内容词账目：覆盖率（助词/记号/语气词不进分母）
   └─► 词段抽取：n=2..5 滑窗 + 边界规则 + 同频次保留最长
   ▼
候选池（analyzeCandidates，不截断）
   │
   ├─► judgeComprehension()  ── Jev / StepFun / 启发式
   │       输入：已掌握词库（预算内）+ 词组
   │       输出：understands(0-1) + effort(四档)
   ▼
按 (1 - understands) 重排 → 缺口清单
   ├─► understands≥0.9 且 effort=skip → 移出到 alreadyUnderstood
   ▼
用户学习（四步微课 + 二刷）
   │
   ├─► feedLearnedWords()  攻克词 → reader words 表 level 4  ← 闭环关键
   ├─► recordCalibration() 预测 vs 实际 → calibration.jsonl
   └─► course review FSRS（原有，不变）
```

---

## 3. 模块清单

| 文件 | 职责 | 状态 |
|---|---|---|
| `course/typesafe.ts` | Jev System One 客户端（`/v1/systemone`） | 已落地 |
| `course/comprehension.ts` | 词级熟悉度判定 + 无词库 `TextDemandProfile` 剖析与永久缓存 + 免费语速 `computeSpeechCps` | Phase 1 升级 |
| `course/lib/grammar-patterns.ts` | 零人工语法构式抽取（日 JLPT N5–N1 196 条 + 德 CEFR A1–C1 73 条，真实 Kuromoji 25/25 命中） | Phase 2 落地 |
| `course/lib/learner-profile.ts` | 学习者状态持久化（`learner_grammar`/`discourse`/`domains` + 偏序闭合 + 幂等 5 类存量信号回收） | Phase 2 落地 |
| `course/lib/irt-comprehension.ts` | 合取阻塞 IRT 引擎（`P = P_v·(1−b_g)·(1−b_d)·(1−b_w)`）与在线贝叶斯/Elo 残差更新 | Phase 3 落地 |
| `course/lib/gist-quiz.ts` | 可选 1 题 L1（简体中文）篇章主旨微测生成、永久缓存与判分 | Phase 3 落地 |
| `course/lib/vocab-feedback.ts` | 学习记录回流到 reader 词库（`words` 表 level 4） | 已落地 |
| `course/lib/calibration.ts` | 正负样本预测校准（`intro_mark`/`cloze`/`quiz`/`rewatch_rating`/`gist_quiz`/`simplify` + 分档偏差 `bias`） | Phase 1 升级 |
| `course/lib/reader-vocab.ts` | reader 词库读取 + 分词器桥接 | 已落地 |
| `course/library/analyze.ts` | 缺口分析引擎（复用 MeCab `streams` 旁路抽构式 + 语速 + `vocabCoverage` 诚实口径） | Phase 1–2 升级 |
| `course/context-expand.ts` | 语境拓展（跨情境重复的生成侧） | 已落地 |
| `course/routes/api.ts` | `/library/plan`、`/progress/video-session`、`/library/gist-quiz`、`/library/gist-quiz/answer` 编排 | Phase 1–3 升级 |
| `services/phrase-service.ts` / `rewrite-service.ts` / `exercise-service.ts` | Reader 侧实时行为信号回流（level 4 短语语法卡壳 / 认知极简降级 / 写作形态语序语体反馈） | Phase 2 接线 |
| `frontend/.../ComprehensionPanel.tsx` / `LibraryVideoView.tsx` / `VideoLearnView.tsx` | 词级「词熟 X%」、四维先验置灰、按 `primaryBottleneck` 分流、1-tap 回执/残差归因与中文主旨微测 UI | Phase 1–3 落地 |

---

## 4. 理解度判定（`comprehension.ts`）

### 4.1 三级判定链

```
Jev (TypeSafe System One)  ──失败──►  StepFun LLM  ──失败──►  本地启发式
   校准过的判别模型                  通用 chat 模型            readerLevel 映射表
```

- **Jev**：`POST /v1/systemone`，`questions` 是字典，每词问 2 个问题（Noul 概率 + Choice 档位）
- **StepFun**：Jev 被区域封锁（HTTP 451）时兜底，复用 `llm-client.ts`（已加 StepFun provider，凭据读 `var/course/stepfun.json`）
- **启发式**：`readerLevel → understands` 固定映射（0→0.15, 1→0.25, 2→0.45, 3→0.70, 4→0.97, 5→1.0）
- **冷却**：连续失败进 60s 冷却，冷却期跳过整条链，避免每次请求白等超时

### 4.2 成本控制（词库预算）

词库可无限涨，单次 input token 不能跟着涨（实测 ~10.5 token/词）。

**预算 600 词**，超预算时：
1. **相关性优先**：从待判词组提取 2 字语素，收词库里含这些语素的词（判「食べました」时能拿到「食べる」）
2. **固定步长抽样补足**：给模型一个稳定的「学习者整体水平」参照
3. 步长由总数与缺口决定 ⇒ 同一词库 + 同一词组选出同一批词 ⇒ **缓存键稳定**

实测：全量 2264 词 = 22516 in；预算 600 词 = 12957 in（↓43%），判别力不降。

### 4.3 基础闭合（词汇学习是偏序）

**原理**：掌握高级词几乎必然蕴含掌握低级词，反向概率极低。所以词库应按**向下闭合**理解，不是字面成员。

**实现**：`foundationSolid(known)` — 词库里出现 ≥50 个非基础词（含 N5+N4 这 250 个基础汉字之外的汉字）时，置 `foundation_covered: true`，并在 prompt 里说明「基础词即便没列也应视为已掌握」。

**实测**（构造「有 76 个高级词但完全不含 `食べる`/`飲む`/`行く`」的不完整词库）：

| 词组 | 不完整词库 | 完整词库 |
|---|---|---|
| 水を飲みます | **76%** | 95% |
| 学校に行く | **87%** | 93% |
| 大きい家 | **74%** | 94% |

没有崩塌。字面成员判定会掉到 10% —— 那时「`飲む` 不在列表里」直接决定判定，而真实原因是数据不全。

### 4.4 信息覆盖判据（不是词汇贵贱）

prompt 判据是「词组的**信息承载部分**是否被覆盖」，并明确：

> 功能词（助词/助动词/语气词）承载信息少，不该左右判定。

这与 `analyze.ts` 的设计一致——助词/记号不进理解度分母，语气词权重压到 0.15。

### 4.5 缓存

- 键：`sha1(version | lang | knownHash | key | surface | kind | tokens | readerLevel | hint)`
- 存储：`var/course/jev-cache/<sha1>.json`
- 实测：首次 3.1s，二次 **0.12s** 且 `usage: null`（零计费）
- `CACHE_VERSION` 用于提示词迭代后自然失效

---

## 5. 缺口分析（`analyze.ts`）

### 5.1 两遍式

```
第一遍 analyzeCandidates()  → 完整候选池（不截断）
   ↓ 送 Jev 判定
第二遍 analyzeVideo(comprehension) → 带概率重排 + 已理解移出
```

**为什么两遍**：comprehension 改变打分，第二遍选出的条目可能与第一遍不同。只判第一遍的 keyWords 会让新入选条目没有概率（前端显示「懂 —」）。

### 5.2 打分公式

```
单词: score = count^0.7 × 词性权重 × (1 − understands) × 长度加成
词段: score = count^0.7 × max(内容词词性权重) × 0.85
             × max(1 − understands) × 长度加成
```

- `count^0.7`：频次对数，防止高频语气词霸榜
- 词性权重：名詞/動詞/形容詞/形状詞 = 1，副詞 = 0.55，感動詞 = 0.2，助詞/助動詞/記号 = 0
- `1 − understands`：Jev 概率可用时**替换** reader 词级惩罚（更细，能识别透明派生）
- 词段缺口取「最不懂的那个组成词」——整句能否懂由最弱环节决定

### 5.3 词段（真实语境搭配）

- n=2..5 滑窗，**保留标点 token** 保证 surface 是字幕原文原样
- 边界规则：不能以动词词干（`さ`/`逃げ`）或助词起收；助动词只能结尾且限礼貌体/否定
- ≥2 个内容词才算搭配（挡住「がっかりさ」这类半句）
- 同频次下保留最长代表
- 词段最多占缺口列表一半

### 5.4 「要不要学」的决策

`understands ≥ 0.9` 且 `effort === 'skip'` → 移出缺口列表，进 `alreadyUnderstood`（不悄悄消失，用户看得到「这些我确实会」）。

---

## 6. 学习闭环

### 6.1 回流（`vocab-feedback.ts`）

**修复的断裂**：course 侧原先完全不写 reader 的 `words` 表。用户在视频里学的 30 个词只进 course 自己的 FSRS 队列，reader 词库一个都没长。

**时机**：完成二刷时（`rewatchCompleted`）——那一刻「攻克」是已确认事实。

**语义**：
- 词库没有 → 新增 level 4
- 有但 level < 4 → 升级到 4
- 已 level 4 → 不动
- level 5（主动忽略）→ 不动，尊重用户决定
- 失败降级：不影响会话提交本身

### 6.2 校准（`calibration.ts`）

提交时把「模型预测的 understands」与「用户实际攻克」对照，append-only 落 `var/course/calibration.jsonl`。

**已知局限**：目前只记「完成二刷」一种事件（`actual` 恒 true），所以分档命中率恒为 1——能告诉你模型在哪个概率档做预测，还算不出高估/低估。**要算偏差需要补记负样本**（预测高但用户放弃/跳过的视频）。

---

## 7. 词库现状

| level | 数量 | 含义 |
|---|---|---|
| 4 | 2264 | 已掌握（pinhok 核心词 600 + 原有 1 + 学习回流） |
| 3 | 924 | 接近掌握（pinhok 后段 144 + N2 反推 782） |
| 2 | 562 | 学习中（N1 反推） |
| 1 | 189 | 未学会（原有课文导入） |
| **合计** | **3940** | |

**来源**：pinhok 主题词表 744 词（可下载、可解析）+ AnchorI JLPT 汉字表反推 3049 词。

**已知缺陷**：词库偏窄。`経済`/`政策`/`会議`/`政府` 这些 N1 常用词不在库内——因为 AnchorI 汉字表只收 2136 字，`経`/`済`/`問`/`題` 不在其中，被一律当成最生僻处理。用普通日语文本测匹配率只有 10-43%。

**最靠谱的补法**：用户提供词表文件（Anki 卡组/Excel/CSV），放到 `C:\Users\DELL\` 下。

---

## 8. 关键实测数据

### 8.1 核心曲线（词库累积并集）

| 词组 | L1 简单词 | L1+L2 中级 | L1+L2+L3 高级 |
|---|---|---|---|
| 水を飲みます | 96% | 95% | 95% |
| 環境問題について考える | 13% | 65% | **72%** |
| 政府は新しい枠組みを提案した | 8% | 18% | **92%** |
| この傾向を考慮する必要がある | 8% | 29% | **85%** |
| 課題達成に向けた具体的な方針 | 11% | 18% | **75%** |

基础词组高位平台（边际递减），高端词组跃升——「学的词汇越多，越能理解复杂词汇」成立。

> 第一版验证失败过：构造了**互斥**词库（B 里没有 `食べる`），那不是机制失效，是造了不存在的学习者。

### 8.2 真实视频端到端

```
reader: available=true, wordCount=3940
jev:    available=true, model=jev-1.14.0, 15525 in / 2662 out
        knownSent=600, knownTruncated=true
coverage: 10% → 22%
缺口 30 条，全部有判定
概率分布: 15×6, 46-51×24
```

### 8.3 降级实测

Jev 被区域封锁（451）时：`available:false` + 错误原因透出 + 概率全部回落启发式（15%/25%）+ **不报错**。链路按设计工作。

---

## 9. 配置与密钥

| 文件 | 内容 | git |
|---|---|---|
| `var/course/typesafe.json` | Jev key + baseUrl + model | 已忽略（`.gitignore:10`） |
| `var/course/stepfun.json` | StepFun key + ttsModel/ttsVoice/asrModel | 已忽略 |
| `var/course/jev-cache/` | 词级熟悉度判定缓存 | 已忽略 |
| `var/course/text-demand/` | 无词库 `TextDemandProfile` 永久缓存（跨用户共享） | 已忽略 |
| `var/course/learner-profile.json` | 学习者四维画像持久化（按 `lang` 隔离） | 已忽略 |
| `var/course/gist-quiz/` | L1 中文主旨微测永久缓存 | 已忽略 |
| `var/course/calibration.jsonl` | 正负样本校准日志（含 `actualType`/`attribution`） | 已忽略 |

环境变量可覆写：`TYPESAFE_API_KEY` / `TYPESAFE_BASE_URL` / `TYPESAFE_MODEL` / `JEV_CACHE_DIR` / `TEXT_DEMAND_CACHE_DIR` / `LEARNER_PROFILE_PATH` / `GIST_QUIZ_CACHE_DIR` / `CALIBRATION_PATH` / `STEPFUN_CHAT_MODEL`。

---

## 10. 端点

| 端点 | 作用 |
|---|---|
| `GET /course/api/library/plan?video=&courseId=` | 缺口分析 + 词级熟悉度 + 无词库 `textDemand` + 四维 `comprehensionProfile` |
| `POST /course/api/progress/video-session` | 学习会话；回流词库 + 正负样本校准（`introMarks`/`cloze`/`quiz`/`rewatchRating`/`attribution`/`gistQuiz`）+ 在线 IRT 更新 |
| `GET /course/api/library/gist-quiz?video=&courseId=` | 获取或生成 1 题 L1（简体中文）主旨/推断微测（永久缓存） |
| `POST /course/api/library/gist-quiz/answer` | 提交主旨微测作答，判分并回流在线 IRT 与 `calibration.jsonl` |
| `GET /course/api/models` | Jev/StepFun 能力自检 |
| `POST /course/api/library/contexts` | 语境拓展（跨情境重复） |
| `POST /api/v1/tts` | 统一发音（已补全 voice/tone 透传） |

`/library/plan` 响应包含向后兼容字段及新增的 `textDemand`、`comprehensionProfile`、`analysis.grammarPatterns`、`analysis.speechCps` 与词级 `vocabCoverage`。

---

## 11. 测试

- backend：**63 文件 / 818 测试**（含 `grammar-patterns.test.ts` 17 用例、`learner-profile.test.ts` 25 用例、`comprehension-ablation.test.ts` 8 用例：Exp-1 ~ Exp-4 消融 + 负样本校准 + 在线 IRT + 主旨微测 + 幂等 5 源回收）
- frontend：**30 文件 / 270 测试**（含 `comprehension-ui.test.tsx` 3 用例：词熟口径、先验置灰、主瓶颈分流、条件残差归因与主旨微测闭环）
- `scripts/test-all.mjs`：全量 vitest + `dev-all` 冒烟（5/5）+ course URL 自检 + shell 契约自检 + 字幕导入归属校验，前后端 `tsc --noEmit` 零错误

测试全程隔离（`TYPESAFE_CONFIG_PATH` / `JEV_CACHE_DIR` / `TEXT_DEMAND_CACHE_DIR` / `LEARNER_PROFILE_PATH` / `GIST_QUIZ_CACHE_DIR` / `CALIBRATION_PATH` / `LINGQ_DATA_DIR` 指向临时目录），不打真实 API、不花额度。

---

## 12. 已知限制与下一步

| # | 限制 | 影响 |
|---|---|---|
| 1 | 词库偏窄（缺 `経済`/`政策` 等） | 匹配率 10-43%，概率系统性偏低 |
| 2 | 校准只有正样本 | 算不出高估/低估，无法自动修正 |
| 3 | Jev 曾被区域封锁（451） | 已恢复，但随时可能再发生；StepFun 兜底质量较低 |
| 4 | `/library/plan` 首次 3-11s | Jev 调用阻塞首屏 |
| 5 | 日语活用变形靠 baseForm 回退 | 「食べる/食べた/食べます」视为一个词，但词干切片偶发不匹配 |

**建议优先级**：① 用户提供词表文件（解决 1，收益最大）→ ② 补负样本校准（解决 2）→ ③ 判定改异步不阻塞首屏（解决 4）。

---

## 13. 难点诊断：三个测不出的维度（现状问题）

### 13.1 难点陈述

系统目前只接入了一个真实数据源：**reader 的 `words` 表**（3940 条，level 1-5，由用户学习行为产生）。

因此 `/api/library/plan` 当前返回的「理解概率」**只是词汇覆盖概率**，不是完整理解度。但它叫「理解概率」、前端展示为「懂 X%」——**名不副实**。

### 13.2 控制实验证据（2026-11-23）

同一段日经新闻体文字，只改变传给 Jev 的词库：

| | A 无词库 | B 6 个基础词 | C 35 个高级词 |
|---|---|---|---|
| **词汇阻塞** v | 0.28 | **0.75** | 0.22 |
| 语法阻塞 g | 0.26 | 0.48 | 0.27 |
| 篇章阻塞 d | 0.20 | 0.24 | 0.23 |
| 世界知识阻塞 w | 0.32 | 0.48 | 0.33 |

- **只有词汇随真实数据变化**（0.28 → 0.75 → 0.22）
- 另三个只随「词库大小暗示的学习者水平」轻微浮动，**不随真实能力变化**——Jev 拿不到那些数据
- B 组三个数一起涨，是「词少 ⇒ 推断初学者 ⇒ 什么都可能阻塞」，属从词汇反推，非测量

**结论：当前把词库与文本混在同一次调用里问语法 / 篇章 / 世界知识，得到的只是受词库规模污染的文本难度先验，不是学习者能力诊断。**

### 13.3 为什么不能靠 prompt 绕过

Jev 是 System One 判别模型，只做「给定 state + 问题 → 概率」。它没有学习者的语法历史、阅读/听力历史、背景知识。prompt 里写再多「请判断语法掌握度」，它也只会从词库规模反推——这是**信息不足与变量混淆**，不是 prompt 工程问题。

### 13.4 问题裁决（原待决问题结论）

1. **词汇覆盖概率能否代表理解概率？**
   **不能。** 语言习得侧（Laufer & Nation 覆盖率阈限研究：95% 勉强阅读、98% 基本理解）表明词汇覆盖是理解的**必要不充分条件**（上界门槛）。词/表达级应诚实改称「词汇熟悉度 / 覆盖度」，篇/视频级再给出四维综合理解度及各维置信状态。
2. **是否退回「只测词汇，其余靠手工标注」？**
   **不退回，也不做手工标注。** 早期构想的两个陷阱已明确规避：
   - 不做手工标注语法表：`analyze.ts` 的 MeCab 分词流已切出完整功能词/助词/助动词，只需停止丢弃并做确定性构式匹配；
   - 不把 `/library/plan` 自身预测累积成篇章能力：拿模型预测喂回学习者状态会形成自证循环，必须用真实行为信号 + 极轻实测探针观测。

完整演进方案见第 14 节。

---

## 14. 正式演进设计：四维可测理解度架构（Phase 1–3 已落地验收）

> **状态**：**Phase 1 → Phase 2 → Phase 3 已全量落地并通过自动化验收**（2026-11-23），向后兼容既有 `/library/plan` 与 `/progress/video-session` 契约，四组消融控制实验（Exp-1 ~ Exp-4）全部变绿。

### 14.1 核心思路：双侧解耦 + 粒度分层 + 残差归因

把「让 Jev 凭词库猜全部四个维度」拆成**多维 IRT（项目反应理论）+ 认知诊断**架构：

```
文本/视频 s                                   学习者 u
  │                                             │
  ├─► 文本需求侧 β(s)（客观、无词库、永久缓存）   ├─► 学习者状态侧 θ_u（真实行为 + 轻探针）
  │     · 词汇需求：内容词 + 频次                 │     · words 表（已有）
  │     · 语法需求：构式集合 G(s) + β_g(s)        │     · learner_grammar（构式账本 + θ_g）
  │     · 篇章需求：语速 speechCps + β_d(s)       │     · learner_discourse（θ_d, σ²_d, comfort_cps）
  │     · 领域需求：主题向量 W(s) + β_w(s)        │     · learner_domains（题材累积 + θ_w）
  │                                             │
  └──────────────────────┬──────────────────────┘
                         ▼
          词级：Jev 判 vocabCoverage（已有强项）
          篇级：本地合取阻塞模型 P = P_v · (1−b_g) · (1−b_d) · (1−b_w)
                + 逐维标注 basis: "observed" | "text_prior"
                         │
                         ▼
     学习与反馈闭环（回收 VideoLearnView / reader 信号 + 1-tap 回执 / 可选主旨微测）
                         │
                         ├─► 回流 words / learner_grammar / learner_domains
                         └─► 在线更新 θ_g, θ_d, θ_w 与 calibration.jsonl（正负样本齐全）
```

三个刚性原则：
1. **双侧解耦**：文本客观需求 `β(s)` 绝不接收用户词库，彻底消除 §13.2 B 组的词库混淆效应；Jev 在无词库条件下给出的文本难度先验从「缺陷」变为 IRT 方程的客观输入项。
2. **粒度分层**：
   - **词 / 词段级**：只谈**词汇熟悉度 / 透明派生覆盖**（Jev 现有强项）；
   - **句 / 从句级**：谈**语法构式与句法负载**；
   - **视频 / 文章级**：谈**篇章连贯、语速听辨、题材背景**与**综合理解度**。
3. **诚实不确定度**：任何维度在观测样本不足（`n < 3`）时，必须显式标注 `basis: "text_prior"`（文本先验·待校准），绝不伪装成已诊断的学习者能力。

### 14.2 文本需求侧（Learner-Independent，按 `videoId` / `lessonId` 永久缓存）

新增只读、跨用户共享的文本剖析产物 `TextDemandProfile`（缓存于 `var/course/text-demand/<lang>-<id>.json`）：

```ts
interface TextDemandProfile {
  version: string;
  lang: 'ja' | 'de';
  /** 从 MeCab 功能词流自动匹配出的语法构式（零 LLM 成本）。 */
  grammarPatterns: Array<{ id: string; label: string; level: number; count: number }>;
  /** 语法复杂度需求 0..1（来自不传词库的 Jev score 先验 + 句法统计）。 */
  syntaxDemand: number;
  /** 篇章连贯需求 0..1（指代省略/语体/逻辑跨度，不传词库的 Jev score 先验）。 */
  discourseDemand: number;
  /** 视频专属：实际语速（有效字符数 / 秒），由字幕 start/duration 免费算出；文章为 null。 */
  speechCps: number | null;
  /** 题材/领域标签（如 daily / news_econ / tech / culture / academic）与背景前提密度 0..1。 */
  domains: string[];
  domainDemand: number;
  source: 'jev' | 'stepfun' | 'heuristic';
}
```

四个维度的文本侧提取方式：
- **词汇 v**：保持现有 `analyze.ts` MeCab 内容词流 + 真实语境词段不变。
- **语法 g（零人工标注）**：`analyze.ts` 已对每句产出完整 MeCab `streams`（含 `surface`/`key`/`pos`/`posDetail`/`base`），目前在内容词循环里直接跳过了 `助詞`/`助動詞`/`接続詞`/功能词。新增旁路 `extractGrammarPatterns(streams, lang)`，直接在同一次分词流上做确定性规则匹配：
  - 日语：覆盖 JLPT N5–N1 核心 ~150 条高频构式（如 `〜ようにする`、`〜わけではない`、`〜ざるを得ない`、`〜にもかかわらず`、`〜てしまう`、被动/使役/使役被动助动词链、条件/让步接续等）；
  - 德语：覆盖 CEFR A1–C1 核心句法特征（从句引导词 `weil/obwohl/damit/während` + 句尾动词框、情态动词、被动 `werden + Partizip II`、Konjunktiv II 等）。
  - 同时用 1 次**不传词库**的 Jev `score` 判整篇句法复杂度 `syntaxDemand`。
- **篇章与语速 d**：
  - 语速 `speechCps` 直接由清洗后的字幕时间戳计算（总有效字数 / 总有效发声时长），零 API 成本；
  - 篇章连贯度 `discourseDemand` 由同一次无词库 Jev `score` 给出。
- **世界知识 / 题材 w**：同一次无词库 Jev 调用附带 `choice`（题材域）与 `score`（背景前提密度 `domainDemand`），按 `videoId` 永久缓存，不随用户词库变化重复计费。

### 14.3 学习者状态侧（零人工标注 + 存量信号回收 + 低摩擦探针）

#### A. 回收仓库已有但当前被丢弃的行为信号

| 来源模块 | 已有数据/交互 | 当前状态 | 接入后的诊断语义 |
|---|---|---|---|
| `VideoLearnView.tsx`（图音初识） | `introMarks`（逐词点击「认识/不认识」） | 仅前端 state，未提交 | 直接写入 `calibration.jsonl` 形成**真实正负样本**（修复 §6.2 / §12 #2 只有正样本缺陷） |
| `VideoLearnView.tsx`（切片听辨） | `ClozeStep` 逐题 `ok: boolean` + 切片语速 | 仅本地提示，未提交 | 真实语速下的**听力切分与语境还原**观测，更新 `comfort_cps` 与 `θ_d` |
| `VideoLearnView.tsx`（快速复测） | `QuizStep` 逐题 `ok: boolean` | 仅算总分，未提交 | 巩固校验信号 + 校准样本 |
| `VideoLearnView.tsx`（二刷验收） | `rewatchMode`（`off`/`captions`/`lookup`） | 未提交 | 无字幕完成 vs 依赖字幕/查词，区分真实听懂与辅助理解 |
| `lingq.db` · `lessons` + `lesson_tokens` | 已导入/已读文章正文与分词 | 未接入理解度 | 自动提取隐式**语法构式暴露** + **历史消费领域分布**（`learner_domains`） |
| `lingq.db` · `phrases` | 阅读时用户手动框选的短语/整句 | 未接入理解度 | 若句内内容词已为 level 4 仍框选查义 ⇒ **高纯度非词汇（语法/习语）卡壳信号** |
| `rewrite-service.ts` | 用户触发「认知极简版」降级改写 | 未接入理解度 | 原文句法/篇章超出当前舒适区的明确负样本 |
| `lingq.db` · `writing_feedback_items` | `DIM-MORPHOLOGY`/`DIM-ORDER`/`DIM-REGISTER` 反馈 | 未接入理解度 | 产出侧的语法形态、语序、语体弱项证据 |
| `lingq.db` · `discovery_sources` | 用户订阅源与主题 | 未接入理解度 | 领域兴趣弱先验 |

#### B. 最小低摩擦实测探针（补齐真·篇章 Ground Truth）

1. **二刷结束 1-tap 理解度回执 + 条件残差归因（3 秒）**：
   - 在 `VideoLearnView` / `LibraryVideoView` 点击「完成学习」时展示一行必选/可跳过轻选项：
     `这次整体听懂/看懂了多少？` → `基本全懂 (90%+)` / `懂大半 (70%)` / `懂一半 (50%)` / `很吃力 (<30%)`（映射为观测值 `y ∈ {0.95, 0.70, 0.50, 0.25}`）。
   - **仅当出现「高词汇覆盖但低实感理解」残差时**（`vocabCoverage >= 0.85` 且 `y <= 0.55`），自动展开一行多选归因：
     `词大多认识但没懂，主要卡在？` → `[句式/语法绕]` `[语速太快/连读]` `[上下文没跟上]` `[话题背景不熟]`。
   - **设计价值**：日常无打扰；一旦触发，是在控制词汇变量 `v` 后的高信噪比**残差归因（Residual Attribution）**，直接把误差定向归因到 `g / d / w`。
2. **可选 1 题 L1（中文）篇章主旨微测**：
   - 二刷完成或 Reader 完读后提供 1 道**母语（中文）四选一主旨/推断题**（问因果/立场而非单词释义；用母语避免混入外语产出能力），按 `videoId`/`lessonId` 缓存复用，答对/答错作为最硬的篇章理解客观标签 `y ∈ {0, 1}`。

#### C. 学习者状态持久化结构

新增三份轻量状态（可落盘于 `var/course/learner-profile.json` 或 `lingq.db` 新表，按 `lang` 隔离）：

- **`learner_grammar`（与 `words` 同构）**：
  `{ patternId, lang, exposures, frictions, level(1..4), updatedAt }`
  全局语法能力 `θ_g` 由已掌握构式（`level >= 3`）的难度分布推算，同样遵循**偏序向下闭合**（掌握大量 N2/N1 构式 ⇒ 基础 N5/N4 构式默认覆盖）。
- **`learner_discourse`**：
  `{ mu, variance, observations, comfortCps, cpsObservations }`
  维护篇章理解能力估计 `mu ∈ [0, 1]`、后验方差 `variance`（决定置信度）与听力舒适语速 `comfortCps`（字/秒）。
- **`learner_domains`**：
  `Record<domain, { completed, avgOutcome, selfReported, familiarity, observations }>`
  冷启动允许用户自选兴趣域给弱先验（如 `+0.15`，`observations: 0`），之后完全由真实消费与理解回执驱动。

### 14.4 数学合成与在线校准

#### 1. 合取阻塞模型（Conjunctive Blocking / Noisy-AND）

篇章/视频理解是**木桶/合取关系**（认识 100% 单词但不懂长难句语法，理解度不是 75% 而是受阻），因此综合理解概率采用合取生存乘积：

```
P_comprehend(u, s) = P_v(u, s) × (1 − b_g(u, s)) × (1 − b_d(u, s)) × (1 − b_w(u, s))
```

- **词汇通过率 `P_v(u, s)`**：沿用现有 MeCab + `words` + Jev 词级透明派生覆盖率（并对 95%/98% 阈限敏感）。
- **语法 / 篇章 / 领域阻塞率 `b_k(u, s)`**（1PL IRT 逻辑斯蒂模型，`k ∈ {g, d, w}`）：

```
b_k(u, s) = sigmoid( α_k × (β_k(s) − θ_{u,k}) )
```

  - 语法侧 `β_g(s)` 结合 `syntaxDemand` 与本篇「未掌握语法构式占比」；
  - 篇章侧 `β_d(s)` 在视频场景下合并 `discourseDemand` 与语速超载项 `max(0, speechCps − comfortCps)`；
  - 领域侧 `θ_{u,w}` 取 `s.domains` 在 `learner_domains` 中的加权熟悉度。

#### 2. 在线贝叶斯 / Elo 参数更新

每收到一次真实理解观测 `y`（二刷回执 / 主旨微测 / 听辨结果 / 降级改写），计算预测残差 `δ = y − P_comprehend(u, s)`，按责任权重 `r_k` 更新非词汇三维：

```
θ_{u,k} ← clamp( θ_{u,k} + η_k × r_k × δ, 0, 1 )
variance_k ← max( σ_min², variance_k × (1 − γ_k) )
observations_k ← observations_k + 1
```

- 有显式残差归因勾选时：`r_k` 集中分配给用户勾选的维度（例如勾选「语速太快」⇒ 更新 `comfortCps` 与 `θ_d`）；
- 无显式归因时：`r_k ∝ variance_k × b_k(u, s)`（不确定度越高、且本篇该维需求越高的维度承接更多更新梯度）；
- 同时将含正负样本的记录写入 `calibration.jsonl`（扩展 `actualType: 'intro_mark' | 'cloze' | 'quiz' | 'rewatch_rating' | 'gist_quiz' | 'simplify'` 与 `attribution?: string[]`）。

#### 3. Jev 的重新定位

- **保留 Jev 最不可替代的两处**：① 词/表达级的透明派生与信息覆盖判定；② 无词库污染的文本需求 `TextDemandProfile` 一次性打标（永久缓存）。
- **四维合成与在线更新放在本地 IRT 引擎**：零额外 token 成本、严格单调可微、每次学习反馈毫秒级生效，并能精确输出每维的观测样本数与置信度。

### 14.5 接口契约、展示口径与学习动作分流

`/course/api/library/plan` 在向后兼容既有字段的基础上，明确拆分**词级**与**篇级**输出：

1. **词 / 词段级（诚实改名）**：
   - `KeyWordEntry` 新增 `vocabCoverage`（与现有 `understands` 同值，逐步废弃模糊命名），前端词片展示改为「词熟 X%」或「覆盖 X%」，不再泛称「懂 X%」。
2. **视频 / 篇章级（新增 `comprehensionProfile`）**：
   ```json
   {
     "overall": 0.64,
     "dimensions": {
       "vocab":     { "blocking": 0.12, "basis": "observed",   "observations": 3940 },
       "grammar":   { "blocking": 0.28, "basis": "observed",   "observations": 18, "unseenPatterns": ["〜ざるを得ない"] },
       "discourse": { "blocking": 0.22, "basis": "text_prior", "observations": 1,  "speechCps": 6.4 },
       "domain":    { "blocking": 0.15, "basis": "text_prior", "observations": 0,  "domains": ["news_econ"] }
     },
     "primaryBottleneck": "grammar"
   }
   ```
   - `observations < 3` 的维度前端显式标灰并提示「先验估计·待校准」，杜绝虚假精确感。
3. **按主瓶颈分流学习动作（呼应 Laufer & Nation 阈限）**：
   - `vocab` 为主瓶颈（词汇覆盖 < 85%）→ 保持当前四步生词预习微课；
   - `vocab` 已过线（≥ 90%）但 `grammar` 为主瓶颈 → 优先展示本视频未掌握的语法构式切片与结构拆解；
   - `discourse`（高语速）为主瓶颈 → 推荐 0.75× 慢速切片听辨与影子跟读；
   - `domain` 为主瓶颈 → 展示 3 行中文背景导读后再看原片。

### 14.6 验收标准：四组独立消融控制实验

本设计落地后，必须通过以下 4 组自动化控制实验（直接对标并终结 §13.2 的失败现象）：

| 实验 | 唯一变动变量 | 固定变量 | 通过标准 |
|---|---|---|---|
| **Exp-1（复测 §13.2）** | 只变词库 A（空）/ B（6 基础词）/ C（35 高级词） | `grammar`/`discourse`/`domain` 状态为空 | `v` 显著变化；`g`/`d`/`w` 阻塞值**完全恒定**且均标注 `basis: "text_prior"`（彻底消除 B 组伪漂移） |
| **Exp-2（语法消融）** | 固定词库 C，仅将 `learner_grammar` 从 N5 升至 N1 | 词库、语速/篇章、领域 | `g` 阻塞显著下降且 `basis: "observed"`；`v`/`d`/`w` 数值不动 |
| **Exp-3（语速/篇章消融）** | 固定词库与语法，仅改变 `speechCps` 或通过回执/听辨更新 `comfortCps` 与 `θ_d` | 词库、语法、领域 | `d` 阻塞随真实语速与历史单调变化；`v`/`g`/`w` 不动 |
| **Exp-4（领域消融）** | 固定其余三维，仅将 `learner_domains["news_econ"]` 从 0 篇增至 10 篇高理解完成 | 词库、语法、篇章 | `w` 阻塞显著下降且 `basis: "observed"`；`v`/`g`/`d` 不动 |

### 14.7 分阶段落地状态与实测消融证据（2026-11-23）

| 阶段 | 状态 | 核心交付与验证结果 |
|---|---|---|
| **Phase 1：口径诚实化 + 补齐负样本** | ✅ 已落地验收 | 1. 无词库 `TextDemandProfile` + `var/course/text-demand/` 永久缓存 + 免费 `speechCps`；<br>2. 词级 `vocabCoverage` 与前端「词熟 X%」诚实口径、`basis: "observed" \| "text_prior"`；<br>3. `VideoLearnView`/`LibraryVideoView` 回收 `introMarks`/`clozeResults`/`quizResults`/`rewatchMode` + 1-tap 回执 + 条件残差归因，`calibration.jsonl` 产出正负样本与分档偏差 `bias` |
| **Phase 2：零人工语法 & 领域画像** | ✅ 已落地验收 | 1. `grammar-patterns.ts` 复用 `analyze.ts` MeCab `streams`（日 N5–N1 196 条 + 德 A1–C1 73 条），修复 Kuromoji `助詞` 拆分与 N1 误报，真实 Kuromoji JLPT 基准 **25/25（100% 命中）**；<br>2. `learner-profile.ts` 实现 `learner_grammar`/`discourse`/`domains` 持久化、偏序向下闭合与 `theta.g` 联动、三维后验方差；<br>3. 幂等 `bootstrapFromReader` 与 `phrase-service`/`rewrite-service`/`exercise-service` 实时 hook 全量接线 |
| **Phase 3：合取 IRT 闭环 + 主旨微测** | ✅ 已落地验收 | 1. `irt-comprehension.ts` 合取乘积与在线贝叶斯/Elo 残差归因更新；<br>2. `gist-quiz.ts` + `/library/gist-quiz` + `/library/gist-quiz/answer`（L1 中文四选一永久缓存与判分闭环）；<br>3. `ComprehensionPanel.tsx` 上线四维先验置灰（`observations < 3`）与按 `primaryBottleneck` 分流入口（生词微课 / 未掌握构式拆解 / 0.75× 慢速听辨 / 3 行中文背景导读） |

#### 自动化消融控制实验实测输出（`comprehension-ablation.test.ts`）

| 实验 | 变动条件 | 词汇 `v` | 语法 `g` | 篇章 `d` | 领域 `w` | 结论 |
|---|---|---|---|---|---|---|
| **Exp-1（复测 §13.2）** | A 空词库 → B 6 词 → C 35 词（其余为空） | `0.943 → 0.717 → 0.090` | `0.691` 恒定（`text_prior`） | `0.738` 恒定（`text_prior`） | `0.863` 恒定（`text_prior`） | ✅ 彻底消除 §13.2 B 组词库混淆漂移 |
| **Exp-2（语法消融）** | `learner_grammar` N5 → N1（固定词库/篇章/领域） | `0.109` 不动 | `0.691 → 0.201`（`observed`） | `0.738` 不动 | `0.863` 不动 | ✅ 语法阻塞 −0.490，零跨维泄漏 |
| **Exp-3（语速/篇章消融）** | `speechCps` 4.5 → 10.5；6 次高语速听懂训练 | `0.090` 不动 | `0.691` 不动 | `0.638 → 0.881 → 0.522`（`observed`） | `0.863` 不动 | ✅ 语速与训练单调响应，零跨维泄漏 |
| **Exp-4（领域消融）** | `learner_domains["news_econ"]` 0 → 10 篇高理解完成 | `0.090` 不动 | `0.691` 不动 | `0.738` 不动 | `0.863 → 0.261`（`observed`） | ✅ 领域阻塞 −0.602，零跨维泄漏 |
