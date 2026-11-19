# Unit of Work Plan — AI 写作辅导

**阶段**：Inception — Units Generation
**输入**：已批准的 application design、execution plan、46 个用户故事。

## 规划决策（已批准）

| 问题 | 答案 | 决策 |
| --- | --- | --- |
| Q1 限流边界 | C | 限流服务和 4 个端点挂载在 U5；每日配额表在 U2 提前创建 |
| Q2 LLM 可行性 | B | U3 前增加 U3a Spike，只做五语言结构化反馈验证，不写产品代码 |
| Q3 U4/U5 边界 | C | U4 完成服务/API；U5 以三形态为前端子单元 |
| Q4 测试闸门 | A | 每个单元必须通过针对性测试和相关既有回归 |
| Q5 所有权 | B | U2/U3/U4 验收后冻结接口，支持后续协作交接 |
| Q6 U5 分组 | B | 按用户旅程：进入写作 → 练习/反馈 → 收藏 → 统计 → 最终集成 |
| Q7 生成审批 | A | 批准生成正式单元产物 |

## 正式单元与顺序

1. **U3a — LLM 可行性 Spike**：以 5 种语言、12 条质量锚点验证单次 LLM 调用的结构化五维反馈可行性；产出单次或多次调用策略，不创建产品代码。
2. **U2 — 写作数据层**：创建写作记录、反馈条目、写作收藏、每日 AI 配额四张表；实现记录与收藏数据访问和用户隔离。
3. **U3 — 五维度反馈引擎与水平指标**：实现 `WritingFeedbackService` 与 `WritingLevelService`；依 U3a 结论冻结 `FeedbackResult` 与语言策略。
4. **U4 — 三形态服务与 API 契约**：实现出题/批改服务和写作 API，冻结 `ExerciseSubmission`、`GradingResult`、`PromptContext`；不做前端。
5. **U5 — 写作前端与最终集成**：按用户旅程交付 UI、导航、阅读器入口、TTS、收藏/统计，并实现限流服务与 4 个 AI 端点挂载。

## 依赖与冻结点

- U3a → U3：U3a 通过后冻结 LLM 调用策略。
- U2 → U3/U4/U5：冻结记录、收藏、配额数据访问接口。
- U3 → U4/U5：冻结反馈维度、`FeedbackResult`、反馈语言策略。
- U4 → U5：冻结写作 API 请求/响应类型。
- 无循环依赖。U5 承接 FR-12；U2 只提前创建日配额表。

## 验证闸门

| 单元 | 必经检查 |
| --- | --- |
| U3a | 5 语言样例运行、解析检查、失败清单核对 |
| U2 | 迁移、数据服务、跨用户隔离、既有数据库相关测试 |
| U3 | 服务测试、样例锚定、PBT-02/03/07/08/09、LLM/沉浸/改写相关回归 |
| U4 | 三形态服务与路由、授权、长度限制、U2/U3 回归 |
| U5 | 全量前后端测试、生产构建、4 个 AI 端点限流回归、人工浏览器验收 |

## 已完成生成清单

- [x] 根据 Q1–Q6 固化单元边界、验证策略、协作冻结点和 U5 分组。
- [x] 生成 `application-design/unit-of-work.md`。
- [x] 生成 `application-design/unit-of-work-dependency.md`。
- [x] 生成 `application-design/unit-of-work-story-map.md`。
- [x] 验证无循环依赖；WS-01–WS-46 全部已映射；FR-11.3 与 FR-12 均有承接单元。
- [x] 更新 `aidlc-state.md` 与 `audit.md`。
