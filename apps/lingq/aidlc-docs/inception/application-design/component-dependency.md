# Component Dependency — AI 写作辅导

## 依赖矩阵

| 组件 | 依赖于 | 被依赖 |
| --- | --- | --- |
| `RateLimitService` | 无写作域依赖；新增配额表 | `rateLimiter` 中间件 |
| `rateLimiter` | `RateLimitService` | 4 个受限端点的路由定义 |
| `WritingLevelService` | 既有 `vocabulary-service`（只读）、`lesson-service`（只读） | `ExercisePromptService`、`WritingFeedbackService` |
| `WritingFeedbackService` | 既有 `llm-client`、`WritingLevelService` | `ExerciseGradingService` |
| `ExercisePromptService` | `WritingLevelService`、既有 `lesson-service`（只读）、既有 `review-service`（只读）、既有 `llm-client` | 路由层、`WritingEntryButton`（前端，间接经 API） |
| `ExerciseGradingService` | `WritingFeedbackService`、`WritingRecordService` | 路由层 |
| `WritingRecordService` | 新增数据表 | `ExerciseGradingService`、`WritingCollectionService`、`WritingStatisticsService`、路由层 |
| `WritingCollectionService` | `WritingRecordService`（校验来源归属） | 路由层 |
| `WritingStatisticsService` | `WritingRecordService` | 路由层 |
| `writingStore`（前端） | `writingApi` | `WritingPage`、`FeedbackPanel`、`WritingEntryButton` |
| `WritingEntryButton`（前端） | `writingStore`（预置语境）、路由跳转 | 阅读器 `ReaderTopBar` |

**无循环依赖**：所有依赖方向单向指向既有只读服务或新增数据层，`WritingFeedbackService` 不反向依赖 `ExercisePromptService` 或 `ExerciseGradingService`。

---

## 通信模式（Q6 = B 的落地范围）

- **后端服务间**：直接函数调用（import + 调用），延续 NFR-05.2 既有约定。**不引入事件总线**。
- **前端跨组件通知**：使用浏览器原生事件或轻量 pub-sub（如自定义 `EventTarget` 或复用 `writingStore` 的 `subscribe` 机制）处理"操作 A 完成后组件 B 需要感知"的场景，典型案例：
  - 收藏成功后，若统计面板已挂载，重新拉取统计（避免收藏与统计产生直接的组件间 prop 传递耦合）
  - 删除记录后，记录列表与统计面板同时刷新

### 事件清单（前端）

| 事件名 | 触发时机 | 监听方 |
| --- | --- | --- |
| `writing:collection-changed` | 收藏项新增或删除后 | `WritingCollectionList`、`WritingStatsPanel`（若已挂载） |
| `writing:record-deleted` | 记录逐条或批量删除后 | `WritingRecordList`、`WritingStatsPanel` |

> 事件机制通过 `writingStore` 内部的 `subscribe` 扩展实现，不新增独立的事件总线依赖库。

---

## 依赖关系图

```mermaid
flowchart LR
  Router[写作路由层]
  Grading[ExerciseGradingService]
  Prompt[ExercisePromptService]
  Feedback[WritingFeedbackService]
  Level[WritingLevelService]
  Record[WritingRecordService]
  Collection[WritingCollectionService]
  Stats[WritingStatisticsService]
  RateLimit[RateLimitService]
  LLM[既有 llm-client]
  Lesson[既有 lesson-service 只读]
  Review[既有 review-service 只读]
  Vocab[既有 vocabulary-service 只读]

  Router --> Grading
  Router --> Prompt
  Router --> Record
  Router --> Collection
  Router --> Stats
  Router --> RateLimit

  Grading --> Feedback
  Grading --> Record
  Prompt --> Level
  Prompt --> Lesson
  Prompt --> Review
  Prompt --> LLM
  Feedback --> Level
  Feedback --> LLM
  Level --> Vocab
  Level --> Lesson
  Collection --> Record
  Stats --> Record
```

### 文本替代

```
写作路由层
  -> ExerciseGradingService -> WritingFeedbackService -> WritingLevelService -> 既有 vocabulary-service（只读）
                                                                              -> 既有 lesson-service（只读）
                             -> WritingFeedbackService -> 既有 llm-client
  -> ExercisePromptService  -> WritingLevelService（同上）
                             -> 既有 lesson-service（只读）
                             -> 既有 review-service（只读）
                             -> 既有 llm-client
  -> WritingRecordService（数据层，被 Grading/Collection/Stats 共用）
  -> WritingCollectionService -> WritingRecordService（校验来源归属）
  -> WritingStatisticsService -> WritingRecordService
  -> RateLimitService（独立，无写作域依赖，被 rateLimiter 中间件调用）
```

---

## 既有组件的影响面（Brownfield 交叉检查）

| 既有组件 | 影响类型 | 说明 |
| --- | --- | --- |
| `backend/src/services/llm-client.ts` | 只读复用 | 不修改接口，`WritingFeedbackService`/`ExercisePromptService` 直接调用 `chat()` |
| `backend/src/services/lesson-service.ts` | 只读复用 | 复用 `getLessonWithTokens` 等既有查询，不新增写操作 |
| `backend/src/services/review-service.ts` | 只读复用 | 读取复习队列词汇，不修改复习调度逻辑 |
| `backend/src/services/vocabulary-service.ts` | 只读复用 | 复用已知词查询模式（与 `rewrite-service.getKnownWords` 一致） |
| `backend/src/routes/lessons.ts` | 修改 | 新增 `rateLimiter('lesson-simplify')` 中间件挂载 |
| `backend/src/routes/vocabulary.ts` | 修改 | 新增 `rateLimiter('phrase-scan')` 中间件挂载 |
| `backend/src/routes/settings.ts` | 修改 | 新增 `rateLimiter('immersion-definition')` 中间件挂载 |
| `backend/src/db/schema.sql` / `database.ts` | 修改 | 新增 4 张表迁移，遵循既有 additive migration 模式 |
| `frontend/src/App.tsx` | 修改 | 新增写作页路由 |
| `frontend/src/components/Layout/Sidebar.tsx` | 修改 | 新增写作入口 |
| `frontend/src/components/Reader/ReaderTopBar.tsx` | 修改 | 新增 `WritingEntryButton` |
| `frontend/src/api/client.ts` | 修改 | 新增 `writingApi` 方法集 |
