# 04 — 删除 course 独立监听 3210

**What to build:** `course/app.ts` 不再能独立监听端口；shell 仍通过 `createCourseApp()` 挂载 `/course`，行为不变；listen 基线中的 deprecated 条目被删除。

**Blocked by:** 03 — 模块边界检查（import 棘轮 + listen 白名单）

**Status:** ready-for-agent

**Demo path:** 删除后运行 `npm run check`，若基线条目未同步删除会因"基线条目已失效"失败；同步删除后为绿；`npm test` 中 course URL 自检与契约自检结果与删除前一致。

**Seam:** 边界检查器（03）对真实仓库的结果，加现有 `shell/lib/contract-check.mjs` 与 `shell/lib/course-url-check.mjs`。能抓住：独立入口复活、挂载回归。漏掉：仓库外脚本是否还依赖 3210。

## Acceptance Criteria

- [ ] 删除 `require.main === module` 独立监听块
- [ ] `createCourseApp()` 导出与签名不变
- [ ] 全仓库 grep 不到 `3210` 作为 course 端口的引用（文档中的历史说明除外，需标注已废弃）
- [ ] `listen-baseline.json` 中对应条目删除，`npm run check` 为绿
- [ ] `npm test` 中 course 与 shell 相关套件结果与删除前一致

## Validation

- focused test：`npm run check`；`node shell/lib/contract-check.mjs`
- typecheck/build：`npm run build`
- 运行时验证：在 4320 demo 实例上访问 `/course/` 正常（不动 4310）

## Comments

- 实施前先 grep `apps/`、`scripts/`、`shell/`、`start*` 中对 `course/app` 直接运行的调用，确认没有活跃依赖。
