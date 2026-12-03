# 01 — `npm run check` 入口与 skill 格式检查

**What to build:** 运行 `npm run check` 会校验所有 skill 的格式和 AGENTS.md 体积，发现问题时输出 `文件:行: 原因` 并退出 1；修复当前仓库已有的格式问题后为绿。

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

**Demo path:** 在临时 fixture 里放一个 `name` 与目录名不一致、完成条件漏写 `[ ]` 的 SKILL.md，运行检查器得到两条错误、退出码 1；对真实仓库运行 `npm run check` 退出 0。

**Seam:** `scripts/guardrails/check-agent-skills.mjs` 的 `main([root])` 与导出的单文件校验函数。能抓住：规则误报/漏报、退出码。漏掉：skill 内容质量。

## Acceptance Criteria

- [ ] SKILL.md 缺 frontmatter、缺 `name` 或 `description` 时报错
- [ ] `name` 与所在目录名不一致时报错
- [ ] `## 完成条件` 段中以 `- ` 开头但不是 `- [ ]` / `- [x]` 的条目报错
- [ ] 仓库内 Markdown 引用的 `.agents/skills/<name>` 不存在时报错
- [ ] 根 `AGENTS.md` 超过约定行数上限时报错（上限写在脚本常量里，初始值取当前行数向上取整到 10）
- [ ] `npm run check` 依次运行 agent-skills 与已有 agent-docs，任一失败即失败
- [ ] 修复 `grill-with-docs/SKILL.md` 漏写 `[ ]` 的条目后，真实仓库为绿

## Validation

- focused test：`node --test scripts/guardrails/check-agent-skills.test.mjs`
- typecheck/build：不涉及 TS
- 运行时验证：`npm run check` 退出 0

## Comments
