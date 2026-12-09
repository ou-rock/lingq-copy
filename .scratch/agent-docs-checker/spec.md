# Spec：Agent 文档链接检查器

## Problem Statement

Agent 工程体系依赖 `AGENTS.md`、`GLOSSARY.md`、`docs/agents/`、`docs/adr/` 和 Skills 中的上下文指针。链接失效会让 Agent 静默读取错误或过期信息，因此需要一个可重复运行的本地与 CI 守门检查。

## Solution

提供零依赖 CLI `scripts/check-agent-docs.mjs`：

- 扫描约定范围内的 Markdown；
- 检查本地链接目标是否存在；
- 跳过外部 URL、锚点和代码围栏；
- 输出文件名、行号和目标；
- 有失效链接时退出码为 1；
- 通过 `npm run check:agent-docs` 运行；
- 接入 CI，在安装依赖前执行。

## User Stories

1. As a langRock maintainer, I want Agent 文档链接自动检查, so that 上下文指针不会静默失效。
2. As a coding agent, I want 一个可读的失败清单, so that 我能快速定位并修复文档。
3. As a CI system, I want 在构建前检查 Agent 文档, so that 失效链接不会进入主分支。

## Implementation Decisions

- 使用 Node 标准库，零新增依赖。
- 扫描 `AGENTS.md`、`GLOSSARY.md`、`docs/adr/**/*.md`、`docs/agents/**/*.md`、`.agents/skills/**/*.md`。
- 公共 seam 为导出的 `extractLocalLinks`、`checkFile`、`collectMarkdownFiles` 和 CLI `main`。
- 测试通过公共函数与 CLI 行为验证，不测试私有解析细节。
- CI 在 `setup-node` 之后、安装依赖之前执行。

## Testing Decisions

- 好测试只验证可观察行为：发现缺失链接、跳过外部链接、支持目录/查询串/URL 编码、扫描范围正确。
- Seam：`checkFile(file)` 与 `collectMarkdownFiles(root)`。
- 能抓住：路径解析、行号、扫描范围、外部链接跳过。
- 会漏掉：Markdown 引用式链接、HTML 链接；当前范围明确不支持。
- Prior art：`scripts/*.test.mjs` 的 `node:test` 风格。

## Out of Scope

- 外部 URL 可达性检查。
- Markdown 拼写和格式检查。
- 全仓库所有 Markdown 扫描。
- HTML 链接和引用式链接。

## Further Notes

- 关联 artifact：`docs/agents/README.md`、`docs/agents/workflow.md`。
- 关联 skill：`tdd`、`code-review`、`retro`。
