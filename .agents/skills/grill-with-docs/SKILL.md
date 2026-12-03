---
name: grill-with-docs
description: 通过分层访谈澄清需求，并同步维护 GLOSSARY.md 与 ADR。用于新功能、重构、跨会话规划或需求含糊的代码工作。
disable-model-invocation: true
---

# Grill With Docs

把模糊想法访谈成可执行的共同理解，并把领域术语和长期决策写回仓库。

## 过程

1. 阅读 `GLOSSARY.md`、相关 ADR 和目标代码。
2. 把需求画成设计树：每个决策分支指向依赖它的后续决策。
3. 每轮询问所有 prerequisites 已解决的 frontier 问题：
   - 编号；
   - 给推荐答案；
   - 让“是”接受推荐答案；
   - 依赖尚未回答问题留到下一轮。
4. 事实自己查；决策交给用户。
5. 术语澄清后立即更新 `GLOSSARY.md`。
6. 只有同时满足“难以反悔、令人意外、存在真实取舍”才写 ADR。
7. 重复直到 frontier 为空。
8. 用户确认共同理解后才结束；未确认前不实施。

## 完成条件

- [ ] 每个分支都有明确答案或明确的 Out of Scope。
- [ ] GLOSSARY 已记录新术语或冲突已解决。
- [ ] 必要 ADR 已写入 `docs/adr/`。
- [ ] 用户确认可以进入 Spec 或实施。
