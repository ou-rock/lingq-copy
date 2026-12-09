# 07 — typecheck 入口与测试失败棘轮

**What to build:** 根目录有 `npm run typecheck`；`npm test` 只在出现基线外的新失败、或基线内用例转绿时失败，6 个已知失败不再让结果变红。

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

**Demo path:** 当前仓库运行 `npm test`，6 个已知失败被标为"基线内"，整体退出 0；人为让一个原本通过的用例失败，整体退出 1 并标"新失败"；从基线删一条仍失败的条目，整体退出 1。

**Seam:** 导出的比较函数 `compareFailures(actual, baseline)` 与 `scripts/test-all.mjs` 的退出码。能抓住：新失败、转绿未删、基线条目格式错误。漏掉：被跳过（skip）的用例。

## Acceptance Criteria

- [ ] 根 `package.json` 增加 `typecheck`，覆盖 backend 与 frontend 的 `tsc`；命令与本次验证用的 `npx tsc -b` 等价
- [ ] reader vitest 以 JSON reporter 输出到 `tmp/`，按 `文件 + 用例全名` 汇总失败
- [ ] 非 vitest 套件按套件名记录失败
- [ ] `scripts/guardrails/known-failures.json` 收录 `docs/agents/testing.md` 中列出的 6 个已知失败，每条带 `reason` 和 `ticket` 字段
- [ ] 新失败 → 退出 1；基线条目转绿 → 退出 1 并提示删除；基线条目缺 `reason` → 退出 1
- [ ] `docs/agents/testing.md` 的 Known Baseline 段改为指向 `known-failures.json`，保持单一事实源

## Validation

- focused test：`node --test scripts/guardrails/failure-baseline.test.mjs`
- typecheck/build：`npm run typecheck`；`npm run build`
- 运行时验证：`npm test` 退出 0，输出中列出基线内失败

## Comments

- materials 30s 超时属于时间相关的不稳定失败。若它在某次运行中通过，会触发"转绿未删"。实施时可给该条目加 `flaky: true`，允许通过也允许失败，并在 Comments 记录原因。
