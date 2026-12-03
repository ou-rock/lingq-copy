---
name: to-tickets
description: 把 Spec 或当前计划拆成纵向 ticket graph，每个 ticket 可独立 demo、适合一个 fresh session，并记录阻塞关系。用于多会话实施规划。
disable-model-invocation: true
---

# To Tickets

把工作拆成 tracer-bullet tickets，而不是按层拆任务。

## 过程

1. 读取 Spec 或当前对话；必要时探索代码。
2. 寻找 prefactoring 机会，放在最前。
3. 每个 ticket 必须：
   - 穿透 schema/API/UI/tests；
   - 可独立 demo 或验证；
   - 适合一个 fresh context window；
   - 有明确 blocking edges。
4. 宽重构使用 expand → migrate → contract。
5. 用编号列表向用户展示标题、Blocked by、交付行为。
6. 用户确认粒度和依赖后，写入 `.scratch/<feature>/issues/NN-<slug>.md`。

## Ticket 必填

- What to build
- Blocked by
- Status
- Demo path
- Seam
- Acceptance criteria
- Validation

## 完成条件

- [ ] 一个 ticket 一个文件。
- [ ] 每个 ticket 都能回答“完成后能 demo 什么”。
- [ ] 编号按依赖顺序，blockers 在前。
- [ ] 用户已批准拆分。
