# Application Design — AI 写作辅导

**整合文档**：本文档整合 `components.md`、`component-methods.md`、`services.md`、`component-dependency.md` 四份产物。详细内容请参阅对应文件；本文档提供概览与设计决策摘要。

---

## 设计决策摘要

| 决策点 | 采用方案 | 理由摘要 |
| --- | --- | --- |
| 反馈引擎组件边界 | 单一组件 `WritingFeedbackService`（Q1=A） | 三形态共用同一分析引擎（requirements.md 澄清 1） |
| 三形态组件划分 | 出题/批改分离：`ExercisePromptService` + `ExerciseGradingService`（Q2=C） | 出题与批改是不同易变关注点；三形态共享同一批改后端（反馈引擎） |
| 限流接入方式 | 独立服务 + 中间件外壳：`RateLimitService` + `rateLimiter`（Q3=C） | 核心计数逻辑可独立单测，中间件只是薄封装 |
| 前端状态管理 | 复用 external store 模式（Q4=A） | 支持跨组件甚至跨页面共享写作会话状态（如阅读器快捷入口预置语境） |
| 收藏与统计服务划分 | 独立服务：`WritingCollectionService` + `WritingStatisticsService`（Q5=A） | 与既有 `statistics-service.ts` 独立于 `vocabulary-service.ts` 的惯例一致 |
| 组件通信模式 | 后端直接函数调用；前端事件/回调（Q6=B） | 后端延续既有分层约定；前端用事件避免收藏与统计面板的直接耦合 |

---

## 组件总览

**后端**（8 个服务/中间件）：`WritingRecordService`、`ExercisePromptService`、`ExerciseGradingService`、`WritingFeedbackService`、`WritingLevelService`、`WritingCollectionService`、`WritingStatisticsService`、`RateLimitService` + `rateLimiter` 中间件

**前端**（6 个）：`writingStore`、`WritingPage`、`WritingEntryButton`、`FeedbackPanel`、`WritingRecordList`/`WritingCollectionList`/`WritingStatsPanel`

详见 `components.md`。

## 方法签名

详见 `component-methods.md`。关键接口：
- `WritingFeedbackService.analyze(input)` — 核心反馈分析入口
- `RateLimitService.checkSlidingWindow` / `checkDailyQuota` — 限流双检查
- `writingStore` 的 `getSnapshot`/`subscribe`/`submitForFeedback` — 前端状态契约

## 服务编排

详见 `services.md`。新增 14 个 API 端点，修改 3 个既有端点（仅接入限流中间件，业务逻辑不变）。

## 组件依赖

详见 `component-dependency.md`。无循环依赖；`RateLimitService` 与写作域其他服务无依赖关系，可独立于写作功能交付（对应 U1 优先于其余单元的顺序）。

---

## 与 execution-plan.md 单元划分的一致性校验

| 单元 | 本设计中对应组件 | 一致性 |
| --- | --- | --- |
| U1 平台治理与限流 | `RateLimitService`、`rateLimiter`、3 个既有端点的中间件挂载 | 一致 |
| U2 写作数据层 | `WritingRecordService`、`WritingCollectionService`（数据部分） | 一致 |
| U3 五维度反馈引擎 | `WritingFeedbackService`、`WritingLevelService` | 一致 |
| U4 三形态与出题 | `ExercisePromptService`、`ExerciseGradingService` | 一致 |
| U5 写作 API 与前端 | 路由层、`WritingStatisticsService`、全部前端组件 | 一致 |

## 故事覆盖校验

46 个故事全部有对应组件承载：
- E1（WS-01–14）→ `ExercisePromptService`、`ExerciseGradingService`、`WritingLevelService`、前端 `WritingPage`
- E2（WS-15–28）→ `WritingFeedbackService`、`WritingLevelService`、`FeedbackPanel`
- E3（WS-29–32）→ `WritingRecordService`、`WritingRecordList`
- E4（WS-33–36）→ `WritingCollectionService`、`WritingCollectionList`
- E5（WS-37–43）→ `WritingStatisticsService`、既有 `tts-service`（复用）、`WritingEntryButton`、`WritingStatsPanel`
- E6（WS-44–46）→ `ExerciseGradingService`/`WritingFeedbackService` 的错误处理路径、`RateLimitService` 的输入长度校验边界

无孤立组件，无无主故事。
