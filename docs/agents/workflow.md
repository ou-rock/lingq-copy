# Agent 工作流

所有非平凡代码工作遵循同一条主流程：

```text
idea
  → grill-with-docs
  → to-spec
  → to-tickets
  → 每个 ticket 一个 fresh session
      → tdd
      → code-review
  → retro
```

## 1. Idea

用一句话写清用户问题或目标行为。不要直接开始写代码。

## 2. Grill With Docs

- 把需求拆成设计树。
- 每轮询问所有 prerequisites 已解决的 frontier 问题。
- 每个问题给推荐答案。
- 事实由 Agent 查找，决策由用户确认。
- 术语澄清后立即更新 `GLOSSARY.md`。
- 难以反悔的决策写入 ADR。
- 用户确认共同理解后才进入 Spec。

## 3. Spec

使用 [templates/spec.md](./templates/spec.md)。Spec 是多会话事实源，必须包含：

- Problem Statement
- Solution
- User Stories
- Implementation Decisions
- Testing Decisions
- Out of Scope

Spec 不写容易过期的文件路径和代码片段。

## 4. Tickets

使用 [templates/ticket.md](./templates/ticket.md)。每个 ticket：

- 是纵向切片，穿透 schema/API/UI/tests；
- 可独立 demo；
- 适合一个 fresh session；
- 有 blocking edges；
- 有 Demo path 和 Seam；
- 验收标准在 base commit 上必须能够失败。

宽重构使用 expand → migrate → contract，不硬拆纵向切片。

## 5. 实施

每个 ticket 使用 fresh session，只读取 Spec、ticket 和必要的代码上下文。执行：

1. 重读目标文件；
2. 写失败测试；
3. 写最小实现；
4. 跑 focused tests；
5. 跑 typecheck/build；
6. 提交前检查暂存文件。

默认顺序执行，不自动启用 subagent 或 worktree。

## 6. Review

使用 [templates/review.md](./templates/review.md)，分两条轴：

- **Standards**：项目规范、Fowler smells、工具已覆盖的规则不重复报告。
- **Spec**：需求漏项、范围蔓延、实现错误。

两条轴分开报告，不合并或重排 finding。

## 7. Retro

使用 [templates/retro.md](./templates/retro.md)。回顾本次会话：

- 导航；
- 自动化检查；
- coding standards；
- AGENTS 体积；
- 工具经济性；
- no-op 指令；
- 信息访问。

机械错误优先变成 lint/test/CI；判断性错误才写进规范。

## 8. 完成标准

- Spec、tickets、review、retro 均可持久读取。
- 新 session 只靠 artifact 即可继续工作。
- 每个验收标准都有可观察证据。
- 既有失败与本次失败分开记录。
