# Application Design Plan — AI 写作辅导

**阶段**：Inception — Application Design
**前置产物**：`requirements.md`（12 FR + 5 NFR）、`stories.md`（6 Epic / 46 故事）、`execution-plan.md`（建议单元 U1-U5）

**范围边界**（本阶段不做）：不做详细业务规则设计（留待各单元的 Functional Design）；不做数据库字段级 schema（留待 Functional Design）；不做具体提示词文案（留待 Code Generation）。本阶段只做：组件识别、方法签名、服务编排、依赖关系。

---

## 第一部分：待你决策的问题

### Question 1 — 反馈引擎的组件边界

`execution-plan.md` 将"五维度反馈引擎"列为 U3，但它可以设计成一个组件或拆成多个：

A) **单一组件**：`WritingFeedbackService` 一个模块处理三形态共用的分析逻辑，内部按维度分函数但对外一个接口。

B) **按输出类型拆分两个组件**：`FeedbackAnalyzer`（负责调用 LLM 产出结构化反馈）与 `FeedbackFormatter`（负责按 FR-03 的语言策略与沉浸式开关格式化展示内容）。理由是"分析"与"呈现策略"是两类不同易变的关注点，沉浸式开关变化不该影响分析逻辑。

C) **按语言拆分**：每种目标语言一个反馈组件（复用 `rewrite-service`/`immersion-service` 现有的按语言分文件模式）。

D) **B + C 组合**：`FeedbackAnalyzer` 内部按语言分提示词模块，`FeedbackFormatter` 保持语言无关。

X) Other (please describe after [Answer]: tag below)

[Answer]: A

---

### Question 2 — 三形态的组件划分

A) **单一组件承载三形态**：`WritingExerciseService` 内部按 `mode` 参数分支处理渐进式/对照式/命题式。

B) **三个独立组件**：`ProgressiveExerciseService`、`ContrastiveExerciseService`、`ProposedExerciseService` 各自独立，共享 `WritingFeedbackService`。理由是三形态的出题逻辑差异较大（填空生成 vs 中文意图理解 vs 课程主题出题），独立更清晰。

C) **一个出题组件 + 一个批改组件**：`ExercisePromptService`（按形态生成题目）与 `ExerciseGradingService`（按形态解读用户输入并调用反馈引擎）分离。

X) Other (please describe after [Answer]: tag below)

[Answer]: C

---

### Question 3 — 限流模块的接入方式

FR-12 要求限流覆盖新写作端点与 3 个既有端点（simplify、词组扫描、沉浸式释义）。

A) **Express 中间件**：编写一个 `rateLimiter` 中间件，在 4 个端点的路由定义中分别挂载，与 `requireAuth` 中间件模式一致。

B) **服务层包装函数**：写一个 `withRateLimit(userId, endpointKey, fn)` 高阶函数，在各服务函数内部调用包装。

C) **独立限流服务 + 中间件外壳**：核心计数逻辑放在 `rate-limit-service.ts`（可独立单测），中间件只是薄封装调用该服务。

X) Other (please describe after [Answer]: tag below)

[Answer]: C

---

### Question 4 — 前端状态管理方式

现有极简模式使用 `useSyncExternalStore` 实现全局开关（`frontend/src/utils/minimalist-mode.ts`）。写作页需要管理：当前形态、当前草稿、反馈结果、加载状态。

A) **复用极简模式的 external store 模式**：为写作模块建一个类似的 store。

B) **组件内 useState/useReducer**：写作页作为独立页面，状态不需要跨组件共享，用页面级 state 管理即可。

C) **按现有页面惯例决定**：需要你告知现有 `ReaderPage.tsx` 或其他复杂页面的状态管理惯例是什么，以保持一致。

> **已核实**：`ReaderPage.tsx` 采用纯 `useState`（10+ 个独立 state 变量，如 `lesson`、`wordLevels`、`selectedWord`、`simplifying` 等），没有使用 `useReducer` 或页面级 external store。全局 external store 仅用于跨页面共享的横切状态（如极简模式开关、自动朗读设置），不用于页面私有状态。若写作页的状态不需要被其他页面读取，选 B 与现有惯例一致；若形态切换状态需要被阅读器页面感知（如从阅读器进入后需要正确预选形态与语境），仍可用页面级 state 配合路由参数传递，不需要 external store。

X) Other (please describe after [Answer]: tag below)

[Answer]: A

---

### Question 5 — 收藏与统计是否需要独立服务

A) **独立服务**：`WritingCollectionService` 与 `WritingStatisticsService` 各自独立，类似现有 `statistics-service.ts` 独立于 `vocabulary-service.ts`。

B) **归入记录服务**：收藏与统计的读取逻辑归入 `WritingRecordService`，不设独立服务，因为它们都是对同一张记录表的不同视图查询。

X) Other (please describe after [Answer]: tag below)

[Answer]: A

---

### Question 6 — 组件通信模式

A) **直接函数调用**：延续现有模式，服务之间通过直接 import 与函数调用通信（如 `rewrite-service` 直接 import `lesson-service` 的函数）。

B) **事件/回调**：某些跨组件通知（如"收藏后可能需要更新统计缓存"）通过事件机制处理。

X) Other (please describe after [Answer]: tag below)

[Answer]: B

---

## 第二部分：执行清单

- [x] 1. 依据 Question 1、2 的答案确定组件清单与职责边界
- [x] 2. 为每个组件定义方法签名（输入输出类型，不含详细业务规则）
- [x] 3. 依据 Question 3 确定限流模块的接口形状
- [x] 4. 依据 Question 5 确定服务层划分
- [x] 5. 生成 `components.md`：组件定义与高层职责
- [x] 6. 生成 `component-methods.md`：方法签名与高层用途
- [x] 7. 生成 `services.md`：服务定义与编排模式
- [x] 8. 生成 `component-dependency.md`：依赖矩阵与通信模式（依据 Question 6）
- [x] 9. 生成 `application-design.md`：整合上述四份文档
- [x] 10. 校验设计与 `execution-plan.md` 的 U1-U5 单元划分一致 → 全部一致，见 application-design.md
- [x] 11. 校验设计覆盖全部 46 个故事涉及的系统能力 → 无孤立组件，无无主故事
