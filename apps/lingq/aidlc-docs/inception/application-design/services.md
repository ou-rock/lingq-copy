# Services — AI 写作辅导

**范围**：服务定义、职责与编排模式。延续现有 routes/services 分层——路由做 HTTP 校验与状态码映射，服务承载业务逻辑（NFR-05.2）。

---

## 服务清单与编排角色

| 服务 | 角色 | 编排对象 |
| --- | --- | --- |
| `WritingRecordService` | 数据编排 | 被 `ExerciseGradingService`、`WritingCollectionService`、`WritingStatisticsService`、路由层调用 |
| `ExercisePromptService` | 出题编排 | 调用 `WritingLevelService`、`llm-client`、`lesson-service`（只读）、`review-service`（只读） |
| `ExerciseGradingService` | 批改编排 | 调用 `WritingFeedbackService`、`WritingRecordService` |
| `WritingFeedbackService` | 核心分析 | 调用 `llm-client`、`WritingLevelService` |
| `WritingLevelService` | 指标计算 | 调用 `vocabulary-service`（只读）、`lesson-service`（只读） |
| `WritingCollectionService` | 数据编排 | 调用 `WritingRecordService`（校验来源记录归属） |
| `WritingStatisticsService` | 只读聚合 | 调用 `WritingRecordService` |
| `RateLimitService` | 横切治理 | 被 `rateLimiter` 中间件调用；不依赖写作域其他服务 |

---

## 请求编排流程

### 流程 1：渐进式练习提交（WS-06）

```
路由 POST /api/writing/progressive/submit
  → rateLimiter('writing-feedback') 中间件检查
  → ExerciseGradingService.gradeProgressiveAnswer(prompt, answer, userId)
      → WritingFeedbackService.analyze(...)
          → WritingLevelService.getWritingLevel(userId, language)
          → llm-client.chat(...)
      → WritingRecordService.createRecord(...) 与 attachFeedback(...)
  → 路由返回 GradingResult
```

### 流程 2：命题式出题（WS-11、WS-12）

```
路由 GET /api/writing/proposed/prompt
  → ExercisePromptService.generateProposedPrompt(language, userId, level)
      → WritingLevelService.getWritingLevel(...)
      → lesson-service（只读，取用户课程主题）
      → review-service（只读，取复习队列词汇）
      → llm-client.chat(...)
  → 路由返回 ProposedPrompt
```

### 流程 3：既有端点接入限流（FR-12，U1）

```
路由 POST /api/lessons/:id/simplify
  → rateLimiter('lesson-simplify') 中间件（新增）
  → requireAuth（既有）
  → rewrite-service.simplifyLesson(...)（不修改）
```

> 三个既有端点（`simplify`、`phrases/scan`、`immersion/:language/definition`）仅在路由层插入 `rateLimiter` 中间件调用，服务层业务逻辑不变。这与 `execution-plan.md` 风险评估一致：改动集中在新增中间件层。

### 流程 4：收藏（WS-33，跨组件通知）

```
路由 POST /api/writing/collection
  → WritingCollectionService.addCollectionItem(...)
      → WritingRecordService.getRecord(sourceRecordId, userId) 校验来源归属
      → 写入 writing_collection 表
  → 触发前端事件 'writing:collection-changed'（Q6=B 事件/回调）
      → WritingStatsPanel 若已挂载则监听该事件重新拉取统计
```

> **Q6=B 的落地位置说明**：跨组件通知仅在**前端**使用事件机制（如收藏变化后通知统计面板刷新）。后端服务之间的调用仍是直接函数调用（如 `WritingCollectionService` 直接调用 `WritingRecordService` 的函数），与 NFR-05.2 的既有分层约定一致。后端不引入事件总线或消息队列，避免为单机单进程应用引入不必要的复杂度。

---

## API 端点清单（新增）

| 方法 | 路径 | 服务 | 限流 |
| --- | --- | --- | --- |
| GET | `/api/writing/progressive/prompt` | ExercisePromptService | writing-feedback |
| GET | `/api/writing/contrastive/prompt` | ExercisePromptService | writing-feedback |
| GET | `/api/writing/proposed/prompt` | ExercisePromptService | writing-feedback |
| POST | `/api/writing/progressive/submit` | ExerciseGradingService | writing-feedback |
| POST | `/api/writing/contrastive/submit` | ExerciseGradingService | writing-feedback |
| POST | `/api/writing/proposed/submit` | ExerciseGradingService | writing-feedback |
| GET | `/api/writing/records` | WritingRecordService | 无 |
| GET | `/api/writing/records/:id` | WritingRecordService | 无 |
| DELETE | `/api/writing/records/:id` | WritingRecordService | 无 |
| DELETE | `/api/writing/records` (batch) | WritingRecordService | 无 |
| POST | `/api/writing/collection` | WritingCollectionService | 无 |
| GET | `/api/writing/collection` | WritingCollectionService | 无 |
| DELETE | `/api/writing/collection/:id` | WritingCollectionService | 无 |
| GET | `/api/writing/stats` | WritingStatisticsService | 无 |

**修改的既有端点**（仅接入限流中间件）：

| 方法 | 路径 | 新增限流 key |
| --- | --- | --- |
| POST | `/api/lessons/:id/simplify` | lesson-simplify |
| POST | `/api/phrases/scan` | phrase-scan |
| GET | `/api/settings/immersion/:language/definition` | immersion-definition |

> 所有新增端点均挂载于 `requireAuth`（NFR-05.3），并遵循现有会话派生 `userId` 原则，不信任请求体中的用户标识。
