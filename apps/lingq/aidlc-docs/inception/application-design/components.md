# Components — AI 写作辅导

**范围**：本文档识别新增组件的边界与高层职责，不含详细业务规则（见各单元 Functional Design）。

**采用决策**：反馈引擎单一组件（Q1=A）；三形态按出题/批改分离（Q2=C）；限流独立服务 + 中间件外壳（Q3=C）；前端复用 external store 模式（Q4=A）；收藏与统计独立服务（Q5=A）；组件间用事件/回调处理跨组件通知（Q6=B）。

---

## 后端组件

### WritingRecordService
**类型**：Service
**职责**：写作练习记录的持久化与查询。管理草稿、反馈条目、修改历史的存取；提供按用户与语言过滤的记录列表；执行逐条与批量删除。
**对应单元**：U2 写作数据层
**对应故事**：WS-29 – WS-32

---

### ExercisePromptService
**类型**：Service
**职责**：按练习形态（渐进式/对照式/命题式）生成题目。渐进式生成填空/仿写/句型替换题；对照式提供中文输入引导；命题式结合用户已读课程主题与复习队列词汇生成写作题目。
**对应单元**：U4 三形态与出题
**对应故事**：WS-02 – WS-05、WS-07、WS-10 – WS-12

---

### ExerciseGradingService
**类型**：Service
**职责**：接收用户在各形态下的输入（填空答案、对照式中文意图、命题式自由文本），解读输入内容并调用 `WritingFeedbackService` 获取反馈；处理形态特有的批改逻辑差异（如渐进式的正误判定 vs 命题式的全文批改）。
**对应单元**：U4 三形态与出题
**对应故事**：WS-06、WS-08、WS-09、WS-13

---

### WritingFeedbackService
**类型**：Service
**职责**：三形态共用的五维度思维痕迹分析引擎。调用 LLM 产出结构化反馈（维度标注、问题定位、母语者表达建议、差异说明），并按沉浸式开关与 FR-03 语言策略确定反馈呈现语言。内部按维度组织分析函数，对外暴露单一分析接口。
**对应单元**：U3 五维度反馈引擎
**对应故事**：WS-15 – WS-28

---

### WritingLevelService
**类型**：Service
**职责**：计算用户在特定目标语言上的写作水平指标（level 3+ 已知词数 + 已读课程数），供 `ExercisePromptService` 与 `WritingFeedbackService` 调整题目难度与反馈严格度。
**对应单元**：U3 五维度反馈引擎（与 U4 共用）
**对应故事**：WS-28、WS-43

---

### WritingCollectionService
**类型**：Service
**职责**：写作专属表达收藏的持久化与查询。独立于现有 `words`/`phrases` 表，支持单词与多词短语两种形态，记录来源练习记录、语言、维度与添加时间。
**对应单元**：U2 写作数据层
**对应故事**：WS-33 – WS-36

---

### WritingStatisticsService
**类型**：Service
**职责**：基于当前现存的写作记录实时计算统计：累计字数、五维度错误分布、进步趋势。不维护独立的聚合表，避免与 FR-07.4 的删除即回退语义冲突。
**对应单元**：U5 写作 API 与前端（依赖 U2 数据层）
**对应故事**：WS-37 – WS-39

---

### RateLimitService
**类型**：Service
**职责**：核心限流计数逻辑，独立于 Express 中间件，可单独单测。提供滑动窗口计数与每日持久化配额两种检查，按用户与端点标识分别计数。
**对应单元**：U1 平台治理与限流
**对应故事**：无直接故事（FR-12，按 Q6=C 不写故事）

---

### rateLimiter（中间件）
**类型**：Express Middleware
**职责**：薄封装层，调用 `RateLimitService` 完成检查，超限时返回 429 与可重试时间。挂载于写作辅导端点与 3 个既有 AI 端点（`POST /api/lessons/:id/simplify`、`POST /api/phrases/scan`、`GET /api/settings/immersion/:language/definition`）。
**对应单元**：U1 平台治理与限流
**对应故事**：无直接故事

---

## 前端组件

### writingStore（external store）
**类型**：Frontend State Module
**职责**：跨组件共享的写作会话状态——当前形态、当前草稿、反馈结果、加载状态。复用现有 `frontend/src/utils/minimalist-mode.ts` 的 `useSyncExternalStore` 模式。
**对应单元**：U5 写作 API 与前端
**对应故事**：WS-01 – WS-14（形态切换与草稿状态跨组件读取）

> **设计说明**：用户选择 A（复用 external store），与 `ReaderPage.tsx` 的纯 `useState` 惯例不同。这一选择意味着写作会话状态被设计为可能跨组件甚至跨页面共享（例如阅读器内的快捷入口在跳转前预置语境）。若后续实现发现某些子状态（如单次输入框的临时文本）没有跨组件共享需求，可在该 store 之外用组件内 `useState` 处理，两种方式不互斥。

---

### WritingPage
**类型**：Page Component
**职责**：写作独立页面，承载三形态切换、当前题目展示、输入区、反馈展示、朗读控件。对应侧栏入口（FR-05.1）。
**对应单元**：U5 写作 API 与前端
**对应故事**：WS-01、WS-41、WS-43

---

### WritingEntryButton
**类型**：Reader Component
**职责**：阅读器内"基于本课练写"快捷入口。携带当前课程标识与语言跳转至 `WritingPage` 并预置语境。
**对应单元**：U5 写作 API 与前端
**对应故事**：WS-42

---

### FeedbackPanel
**类型**：Component
**职责**：展示反馈条目列表，包含维度标注、问题片段定位、建议、差异说明与朗读按钮；未知词悬浮释义复用现有词卡组件。
**对应单元**：U5 写作 API 与前端
**对应故事**：WS-15 – WS-18、WS-27、WS-40

---

### WritingRecordList / WritingCollectionList / WritingStatsPanel
**类型**：Component
**职责**：分别展示历史练习记录（含删除操作）、表达收藏列表（含删除操作）、写作统计视图。
**对应单元**：U5 写作 API 与前端
**对应故事**：WS-29 – WS-39
