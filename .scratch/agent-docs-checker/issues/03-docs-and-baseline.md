# 03 — 文档与基线修复

**What to build:** 修复本次体系引入的文档指针，并记录可重复执行的基线。

**Blocked by:** 01 — CLI 链接检查器

**Status:** done

**Demo path:** `npm run check:agent-docs` 通过，fresh session 可从 `docs/agents/README.md` 找到全部流程。

**Seam:** Markdown 本地链接检查器与 `docs/agents/README.md` 索引。

## Acceptance Criteria

- [x] `docs/agents/domain.md` 不把可选 `GLOSSARY-MAP.md` 写成失效链接
- [x] `docs/agents/README.md` 链接全部有效
- [x] 修复 `README.md` 与 `docs/ARCHITECTURE.md` 的失效 AGENT-GUIDE 指针
- [x] 记录当前 focused test 既有失败，避免与本次回归混淆

## Validation

- `npm run check:agent-docs`：通过。
- `git -c core.whitespace=cr-at-eol diff --check`：通过。

## Comments

- 2026-12-03：保留仓库既有 CRLF 行尾，不做批量格式化。
