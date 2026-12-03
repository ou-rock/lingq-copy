---
name: code-review
description: 对固定基点到 HEAD 的 diff 做 Standards 与 Spec 双轴审查。用于分支、PR、WIP 或用户要求 review since X。
---

# Code Review

两条轴分开审查，避免一条轴掩盖另一条。

## 过程

1. 固定比较基点并确认 diff 非空：
   ```bash
   git diff <base>...HEAD
   git log <base>..HEAD --oneline
   ```
2. 查找 Spec 来源：commit message、用户指定路径、`.scratch/`、`docs/`。
3. 查找规范来源：`AGENTS.md`、`docs/agents/`、`CONTRIBUTING.md`、`CODING_STANDARDS.md`。
4. 顺序执行两轴审查；只有用户明确授权才使用并行 subagent。
5. 使用 `docs/agents/templates/review.md` 输出。

## Standards

- 项目规范；
- 领域命名；
- 模块边界；
- 错误处理与资源释放；
- Fowler smells。

工具已覆盖的规则不重复报告；smell 是判断性 finding。

## Spec

- 漏项；
- 范围蔓延；
- 验收标准不可观察；
- 实现违背不变量；
- 未请求的抽象或兼容层。

## 完成条件

- [ ] Standards 和 Spec 分开报告。
- [ ] 每条 finding 有文件和依据。
- [ ] 没有合并或重排两条轴。
- [ ] 最严重项分别明确。
