# Spec：Agent Guardrails（把规则变成会失败的检查）

**Status:** ready-for-agent

## Problem Statement

langRock 的 Agent 规则（模块边界、数据目录、契约先行、skill 格式、spec/ticket 结构、测试基线）目前只写在 AGENTS.md、`docs/agents/` 和 skills 里。Agent 和人都可能违反而不被发现：

- reader 与 course 之间已有大量双向 import，新增跨界依赖时没有任何信号；
- `course/app.ts` 仍保留独立监听 3210 的旧入口，与"shell 是唯一入口"冲突；
- 契约检查只覆盖 contract → server 一个方向；
- `npm test` 有 6 个既有失败，新增失败会被淹没；
- skill / ticket 格式错误只能靠人工发现（例如 `grill-with-docs` 完成条件漏了 `[ ]`）；
- 没有 pre-commit，没有密钥扫描，main 没有分支保护。

## Solution

一组零新增依赖的 node 检查脚本，统一由 `npm run check`（静态、秒级）和 `npm test`（运行时）调用，接入 pre-commit 与 CI。存量违规用**棘轮基线**管理：基线内的旧违规暂时允许；新增违规失败；基线里已修复却未删除的条目也失败，保证基线只缩不涨。

判断类规则（Fowler smells、seam 选择、ticket 是否纵向切片）不进检查，留在 skills 与双轴审查中。

## User Stories

1. As a maintainer, I want new reader↔course imports to fail CI, so that coupling stops growing while I decide on facades.
2. As a maintainer, I want the baseline to fail when a listed edge disappears, so that cleanups are locked in.
3. As a maintainer, I want `packages/shared` to fail if it imports `apps/` or `shell/`, so that shared stays the single source of truth.
4. As a maintainer, I want any production `listen()` outside the whitelist to fail, so that no module opens a new port or origin.
5. As a maintainer, I want the legacy 3210 standalone listener removed, so that shell is the only entry point.
6. As a maintainer, I want tests that write outside `var/` / `tmp/` / build outputs to fail, so that runtime state never leaks into source.
7. As a maintainer, I want test files that reference the formal `var/` path to fail, so that tests never touch 4310 data.
8. As a maintainer, I want server-registered `/api/v1/*` routes missing from `contract.js` to fail, so that contract-first is enforced both ways.
9. As a maintainer, I want every contract route to appear in `docs/API.md`, so that docs cannot drift.
10. As a maintainer, I want one `npm run typecheck` command, so that agents know exactly what to run.
11. As a maintainer, I want only *new* test failures to turn CI red, so that known baseline failures stop hiding regressions.
12. As a maintainer, I want a known failure that starts passing to fail the check until removed from the baseline, so that the baseline shrinks.
13. As an agent, I want skill frontmatter, name/directory match and checklist format validated, so that malformed skills are caught before use.
14. As an agent, I want spec/ticket/review structure validated, so that a fresh session can rely on every artifact having the required fields.
15. As a maintainer, I want staged diffs scanned for secrets and `var/` / `.env` rejected before commit, so that keys never reach git history.
16. As a maintainer, I want guardrail scripts and baselines owned via CODEOWNERS, so that an agent cannot silently loosen them.

## Implementation Decisions

- **零新增依赖。** 沿用 `scripts/check-agent-docs.mjs` 的风格：ESM、`node:fs`/`node:path`、导出纯函数 + `main(argv)` 返回退出码、`node:test` 单测、中文错误输出 `file:line: 原因`。不引入 dependency-cruiser；gitleaks 只作为可选外部二进制，不进 npm。
- **目录：** 检查脚本与基线放在 `scripts/guardrails/`，基线为 JSON，条目排序稳定，便于 diff 审查。
- **统一入口：** `npm run check` 依次跑全部静态检查（skills、artifacts、boundaries、agent-docs），任一失败即失败。静态检查不依赖 `node_modules`，CI 中放在 `npm ci` 之前。
- **reader / course 边界（决策 A：冻结现状）：**
  - 范围：`apps/lingq/backend/src/`，排除 `*.test.ts` 与 `dist/`。
  - `course/**` 为 course 侧，其余为 reader 侧。
  - 边的粒度：`importer 文件 → 被 import 文件`（相对仓库根路径）。
  - 当前存在两个方向的边（reader → course/comprehension、config、stepfun、typesafe、context-expand、lib/*；course → services/llm-client、ai/egress、ai/local-chat），全部进基线。
  - 将来需要新能力时，针对该能力建显式 facade（决策 C），不在本 Spec 内。
- **`listen()` 白名单：** `shell/server.mjs`、`backend/src/index.ts`、`backend/src/desktop.ts`、`backend/src/services/local-scan.ts`（及 `local-scan-phone.ts`，若其中有监听）。测试文件和 `shell/lib/*-check.mjs` 自检脚本中的 `listen(0)` 放行。`course/app.ts` 的独立监听作为 deprecated 基线条目，由单独 ticket 删除。
- **local-scan 绑定 `0.0.0.0` 合法：** 局域网扫码登录，只广告私有 IPv4，校验私网地址/Host/Origin，随机 token，2 分钟 TTL，连接数与超时限制。白名单只认文件位置；安全不变量由现有 local-scan 测试保护，不得删除。
- **源码树洁净：** `test-all.mjs` 在全部套件前后各取一次 `git status --porcelain` 快照，比较**增量**（本地工作区可能本来就脏）。增量中出现 `var/`、`tmp/`、`temp/`、`dist/`、`dist-course/` 之外的路径即失败。
- **契约三方同步：** 扩展现有 `shell/lib/contract-check.mjs`，不新建平行检查。反向方向从 express 路由栈取已注册的 `/api/v1/*` 路由；取不到时退回静态扫描，由 ticket 实施时读 `server.mjs` 决定。
- **测试基线：** `scripts/guardrails/known-failures.json`。vitest 套件按 `文件 + 用例名` 记录；非 vitest 套件（如 course URL 自检）按套件记录。新失败或基线条目转绿都让 `npm test` 失败。
- **pre-commit：** 提交 `.githooks/pre-commit`，跑 `npm run check` 加暂存 diff 的密钥扫描。`npm run setup` 增加 `git config core.hooksPath .githooks`（用户运行 setup 时才改本地 git 配置）。
- **明确不做的兼容层：** 不为旧独立 3210 入口保留开关；不为 `lingq-rosetta` 做跨仓库检查。

## Testing Decisions

- 好测试只验证公共行为：每个检查器测 `main(argv)` 的退出码与输出，以及导出的纯函数，fixture 用 `mkdtempSync` 临时仓库，不读写正式 `var/`。
- 测试 seam：每个检查器的 CLI 入口（`main(argv)` 加一个临时根目录参数），与 `check-agent-docs.mjs` 相同。
- 这个 seam 能抓住：规则误报和漏报、基线增删逻辑、退出码、错误定位。
- 这个 seam 会漏掉：真实仓库的存量是否已全部进基线（由"对真实仓库运行 `npm run check` 为绿"这一验收项覆盖），以及 CI/hook 接线（由运行时验证覆盖）。
- 可复用的 prior art：`scripts/check-agent-docs.test.mjs`（临时目录 fixture 模式）、`shell/lib/contract-check.mjs`（运行时路由断言）。

## Out of Scope

- 判断类规则自动化（12 个 Fowler smells、seam 选择、纵向切片、重言式测试）。
- "改了 src 没改测试"警告层（W1），待硬检查稳定后另立 spec。
- reader/course facade 重构（决策 B/C）。
- 前端（`apps/lingq/frontend`）与 `apps/immerso` 旧代码的边界检查。
- 跨仓库 AGENTS.md 漂移检查。
- 修复 6 个既有测试失败本身（只进基线；修复各自单独建 ticket）。

## Further Notes

- 关联 ADR：0001 单一 origin 单一进程、0003 运行时数据与密钥分离。
- 关联 GLOSSARY 术语：reader、course。
- **人工操作清单（不走 agent ticket，需仓库管理员在 GitHub 上完成）：**
  - main 分支 ruleset：禁止 force push 与删除；必须经 PR 合并；必须通过 CI status check；required approvals = 1；要求 code owner 审批。
  - 开启 secret scanning 与 push protection。
  - 未开启以上设置前，CODEOWNERS 只有提示作用。
- **旧工作区 `c:\Users\DELL\lingq-rosetta`：** 无 remote，最后提交 2026-11-20，有 321 项未提交改动。标记为 archive，不删除，不再作为开发入口；在其 AGENTS.md 顶部加一行指针指向权威仓库 `E:\Langrock`。该操作不属于本仓库 ticket。
