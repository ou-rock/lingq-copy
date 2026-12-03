# 02 — spec / ticket / review 结构检查

**What to build:** `npm run check` 会校验 `.scratch/<feature>/` 下的 spec、ticket、review 结构，缺字段、编号断档、依赖指向不合法时失败。

**Blocked by:** 01 — `npm run check` 入口与 skill 格式检查

**Status:** ready-for-agent

**Demo path:** fixture 中放一个 `Blocked by: 03` 的 `02-*.md` 和一个缺 `## Spec` 节的 review.md，检查器报两条错误；真实仓库的 `agent-docs-checker` 与 `agent-guardrails` 两个目录为绿。

**Seam:** `scripts/guardrails/check-artifacts.mjs` 的 `main([root])`。能抓住：结构违规。漏掉：内容是否正确、是否真正纵向切片。

## Acceptance Criteria

- [ ] 只检查含 `spec.md` 或 `issues/` 的 `.scratch/<feature>/`，散落的 `.scratch/*.md` 不检查
- [ ] spec 缺 Problem Statement / Solution / User Stories / Implementation Decisions / Testing Decisions / Out of Scope 任一标题时报错
- [ ] ticket 文件名必须是 `NN-<slug>.md`，编号从 01 连续
- [ ] ticket 必须有 What to build、Blocked by、Status、Demo path、Seam、Acceptance Criteria、Validation
- [ ] `Status` 只能是 `ready-for-agent` / `in-progress` / `blocked` / `done` / `wontfix`
- [ ] `Blocked by` 引用的编号必须存在且小于自身编号
- [ ] `Status: done` 的 ticket 中不能留 `- [ ]`
- [ ] 存在 review.md 时必须同时有 `## Standards` 与 `## Spec`

## Validation

- focused test：`node --test scripts/guardrails/check-artifacts.test.mjs`
- 运行时验证：`npm run check` 退出 0

## Comments

- 实施前先读 `docs/agents/templates/review.md` 和 `.scratch/agent-docs-checker/review.md`，确认现有 review 标题的实际写法，规则按模板对齐。
