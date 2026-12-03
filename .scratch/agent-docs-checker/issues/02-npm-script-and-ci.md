# 02 — npm script 与 CI 守门

**What to build:** 将文档检查接入项目命令和 CI，使失效链接在合并前失败。

**Blocked by:** 01 — CLI 链接检查器

**Status:** done

**Demo path:** 运行 `npm run check:agent-docs`；CI 在安装依赖前执行同一命令。

**Seam:** `package.json` script 与 GitHub Actions step；验证命令退出码和 CI 配置。

## Acceptance Criteria

- [x] 提供 `npm run check:agent-docs`
- [x] 提供 `npm run test:agent-docs`
- [x] `npm test` 包含文档检查单测
- [x] CI 在安装依赖前运行 `npm run check:agent-docs`

## Validation

- `npm run check:agent-docs`：扫描 25 个文件，无失效链接。
- `npm run test:agent-docs`：4/4 通过。
- `node -e JSON.parse(package.json)`：通过。

## Comments

- 2026-12-03：CI step 位于 `setup-node` 之后、依赖安装之前。
