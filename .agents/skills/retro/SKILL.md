---
name: retro
description: 回顾一次编码会话，提出 Agent 环境改进。用于功能完成、故障修复后或用户要求复盘。
disable-model-invocation: true
---

# Retro

改进下一次 Agent 运行的环境，而不是只评价本次代码。

## 过程

1. 读取本次会话的主要 artifact、diff 和验证结果。
2. 检查：
   - Navigation；
   - Automated checks；
   - Coding standards；
   - AGENTS 体积；
   - Tool economy；
   - No-op 指令；
   - Information access。
3. 机械错误优先建议 lint/test/CI；判断性错误才写规范。
4. 使用 `docs/agents/templates/retro.md` 写入 `docs/agents/retro-YYYY-MM-DD.md`。

## 约束

- 只提出改进，不直接修改代码。
- 每条建议引用本次会话的具体证据。
- 最多 5 条，按严重度排序。
- 不为了凑数写泛泛建议。

## 完成条件

- [ ] retro 文件存在。
- [ ] 每条建议有证据。
- [ ] 机械问题有自动化检查建议。
- [ ] 后续 ticket 已识别或明确无需 ticket。
