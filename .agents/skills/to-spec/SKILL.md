---
name: to-spec
description: 把当前已确认的对话和代码理解合成为持久 Spec，并发布到 .scratch/<feature>/spec.md。用于需求已澄清、需要多会话实施的工作。
disable-model-invocation: true
---

# To Spec

把已确认的设计合成可被 fresh session 独立读取的 Spec。不重新访谈用户。

## 过程

1. 读取当前对话、`GLOSSARY.md`、相关 ADR 和目标代码。
2. 草图测试 seam；优先已有 seam、最高 seam，理想只有一个。
3. 与用户确认 seam 选择。
4. 使用 `docs/agents/templates/spec.md` 写入 `.scratch/<feature>/spec.md`。
5. 标记为 `ready-for-agent`。

## 必须包含

- Problem Statement
- Solution
- User Stories
- Implementation Decisions
- Testing Decisions
- Out of Scope
- Further Notes

## 约束

- 不写容易过期的文件路径和代码片段。
- 原型产生的状态机、schema、类型形状可以保留精炼片段。
- 使用 GLOSSARY 的领域词汇。

## 完成条件

- [ ] Spec 文件存在。
- [ ] 测试 seam 已确认。
- [ ] Out of Scope 明确。
- [ ] fresh session 能只靠 Spec 理解目标。
