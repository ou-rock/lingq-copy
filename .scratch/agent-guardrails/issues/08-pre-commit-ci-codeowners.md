# 08 — pre-commit、CI 接线与 CODEOWNERS

**What to build:** 提交前自动运行 `npm run check` 和暂存 diff 密钥扫描；暂存 `var/` 或 `.env` 被拒绝；CI 跑完整链路；守门脚本和基线文件受 CODEOWNERS 保护。

**Blocked by:** 01、02、03、05、06、07

**Status:** ready-for-agent

**Demo path:** 在启用 hooksPath 的克隆中暂存一个含 `sk-` 形态假密钥的文件，提交被拒并指出文件和行；暂存 `var/x` 被拒；正常提交通过且耗时小于 5 秒。

**Seam:** 导出的 `scanStagedDiff(diffText)` 纯函数与 hook 脚本退出码。能抓住：常见密钥形态、受禁路径。漏掉：无固定形态的密钥（由 GitHub push protection 兜底）。

## Acceptance Criteria

- [ ] `.githooks/pre-commit`（POSIX sh，Git for Windows 可执行）调用 `npm run check` 与 `node scripts/guardrails/scan-staged.mjs`
- [ ] 扫描规则：`sk-` 类 key、`*_API_KEY=` / `*_TOKEN=` 后跟非占位值、PEM 私钥头；`.env.example` 与测试中的明显假值（如 `sk-test-fake-key`）放行，放行规则写在脚本里
- [ ] 暂存路径以 `var/` 开头或为 `.env` / `**/.env` 时拒绝
- [ ] 报错只显示文件、行号和规则名，不回显匹配到的值
- [ ] `npm run setup` 增加 `git config core.hooksPath .githooks`
- [ ] CI 顺序：`npm run check` → 安装依赖 → build → `npm run typecheck` → `npm test`
- [ ] 新增 `.github/CODEOWNERS`，覆盖 `scripts/guardrails/**`、`.githooks/**`、`.github/workflows/**`、`AGENTS.md`、`docs/agents/**`、`.agents/skills/**`
- [ ] 若本机装有 gitleaks，hook 额外调用它；未安装时跳过且不失败

## Validation

- focused test：`node --test scripts/guardrails/scan-staged.test.mjs`
- 运行时验证：在临时克隆中按 Demo path 演示；不在主工作区制造假提交

## Comments

- CODEOWNERS 需要 GitHub 侧 ruleset 配合才生效，见 spec 的人工操作清单。本 ticket 只负责仓库内文件。
- 修改 `npm run setup` 会让后续运行者的本地 git 配置变化，在 README 或 `docs/agents/README.md` 中说明。
