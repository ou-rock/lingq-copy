# 06 — 契约三方同步（server ↔ contract ↔ API.md）

**What to build:** 现有契约自检在"contract 中的路由都已注册"之外，再检查"server 注册的 `/api/v1/*` 都在 contract 中"和"contract 中每条路由都出现在 `docs/API.md`"。

**Blocked by:** None — can start immediately

**Status:** ready-for-agent

**Demo path:** 在 `server.mjs` 新增一条未写入 contract 的 `/api/v1/x` 路由，契约自检报"已注册但不在契约中"；从 API.md 删掉一条路由说明，自检报"契约路由未写入 API 文档"。

**Seam:** `shell/lib/contract-check.mjs` 的退出码与输出（已有运行时 seam）。能抓住：三方任一方向漂移。漏掉：请求/响应 schema 是否一致。

## Acceptance Criteria

- [ ] server 注册但不在 `contract.ROUTES` 中的 `/api/v1/*` 路由报错（method + path）
- [ ] `contract.ROUTES` 中不出现在 `docs/API.md` 的路由报错
- [ ] 路径参数按统一形式比较（如 `:id` 与 `{id}` 视为相同），比较规则写在脚本注释里
- [ ] 原有正向检查与静态路由健康检查保持不变
- [ ] 当前仓库运行为绿；若有既有漂移，在本 ticket 内补齐 contract 或 API.md

## Validation

- focused test：`node shell/lib/contract-check.mjs`
- 运行时验证：`npm test` 中"shell（API 契约自检）"通过

## Comments

- 实施前先读 `shell/server.mjs` 的路由注册方式与 `docs/API.md` 的路由书写格式。能从 express `app._router.stack`（或 express 5 的 `app.router.stack`）可靠枚举时用运行时方式；有代理转发或动态挂载导致枚举不完整时，改为静态扫描 `server.mjs`，并在 Comments 记录取舍。
- 若补齐既有漂移需要改 `/api/v1` 契约本身，按 `langrock-api-change` 流程：先改 `packages/shared/contract.js`。
