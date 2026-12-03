# 03 — 模块边界检查（import 棘轮 + listen 白名单）

**What to build:** `npm run check` 冻结 reader↔course 现有 import 边：新增边失败，基线中已消失的边也失败；`packages/shared` import `apps/` 或 `shell/` 失败；白名单外的生产代码 `listen()` 失败。

**Blocked by:** 01 — `npm run check` 入口与 skill 格式检查

**Status:** ready-for-agent

**Demo path:** 在 fixture 的 reader 侧文件里新增一条 `import ... from '../course/x'`，检查器报"新增跨界 import"；删掉基线里的一条边对应的 import，检查器报"基线条目已失效，请从基线删除"；对真实仓库为绿。

**Seam:** `scripts/guardrails/check-boundaries.mjs` 的 `main([root])`，以及导出的 import 解析函数。能抓住：新增边、失效基线、shared 反向依赖、白名单外 listen。漏掉：动态 `require()` 拼接路径、运行时实际打开的端口。

## Acceptance Criteria

- [ ] 解析 `apps/lingq/backend/src/**/*.ts` 的静态 `import ... from`、`export ... from`、`import('...')` 与 `require('...')` 字面量路径；排除 `*.test.ts`
- [ ] `course/**` 为 course 侧，其余为 reader 侧；只记录跨侧的边，格式 `importer → target`（仓库相对路径、正斜杠）
- [ ] 生成命令 `node scripts/guardrails/check-boundaries.mjs --write-baseline` 写出排序稳定的 `scripts/guardrails/import-baseline.json`
- [ ] 新增边报错并提示：需要新能力时建显式 facade，或经评审后更新基线
- [ ] 基线中存在但代码中已消失的边报错
- [ ] `packages/shared/**` import `apps/` 或 `shell/` 报错（无基线）
- [ ] 生产代码中的 `.listen(` 只允许出现在 spec 列出的白名单文件；测试文件与 `shell/lib/*-check.mjs` 放行
- [ ] `apps/lingq/backend/src/course/app.ts` 的监听作为 deprecated 条目记在 `listen-baseline.json`
- [ ] 真实仓库运行为绿

## Validation

- focused test：`node --test scripts/guardrails/check-boundaries.test.mjs`
- 运行时验证：`npm run check` 退出 0；`--write-baseline` 输出与提交的基线一致

## Comments

- 实施前用脚本实际生成基线，再与 spec 中列出的已知边人工核对一次，确认 course → `services/llm-client`、`ai/egress`、`ai/local-chat` 三类反向边都已收录。
- 确认 `local-scan-phone.ts` 是否含 `listen()`；不含则不进白名单。
