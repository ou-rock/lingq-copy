# langRock Agent 工程体系

这里是 Agent 的长期工作入口。根 `AGENTS.md` 只承担常驻安全规则和导航；具体流程、模板、技能和守门检查都在本目录维护。

## 阅读顺序

1. [根 AGENTS.md](../../AGENTS.md)：运行环境、数据目录、密钥安全。
2. [GLOSSARY.md](../../GLOSSARY.md)：项目领域语言。
3. [domain.md](./domain.md)：如何消费 GLOSSARY 与 ADR。
4. [workflow.md](./workflow.md)：idea → spec → tickets → TDD → review → retro。
5. [testing.md](./testing.md)：测试 seam 与验证纪律。
6. [review.md](./review.md)：Standards / Spec 双轴审查。

## Artifact 地图

| Artifact | 位置 | 作用 |
|---|---|---|
| 领域词表 | `GLOSSARY.md` | 统一术语 |
| 架构决策 | `docs/adr/` | 记录难以反悔的取舍 |
| Spec | `.scratch/<feature>/spec.md` | 多会话需求事实源 |
| Tickets | `.scratch/<feature>/issues/NN-*.md` | 单会话纵向工作包 |
| Review | `.scratch/<feature>/review.md` | Standards 与 Spec 审查记录 |
| Retro | `docs/agents/retro-YYYY-MM-DD.md` | Agent 环境改进记录 |
| Skills | `.agents/skills/` | 可重复调用的工作流程 |

## 核心 Skills

- `grill-with-docs`：访谈澄清需求，维护 GLOSSARY / ADR。
- `to-spec`：把已确认对话合成 Spec。
- `to-tickets`：把 Spec 拆成 ticket graph。
- `tdd`：在约定 seam 上执行 red-green。
- `code-review`：Standards / Spec 双轴审查。
- `retro`：回顾会话并改进 Agent 环境。

## 试点 artifact

第一个完整 ticket graph 试点是 Agent 文档链接检查器：

- Spec：`.scratch/agent-docs-checker/spec.md`
- Tickets：`.scratch/agent-docs-checker/issues/`
- Review：`.scratch/agent-docs-checker/review.md`

后续功能按同一结构复制，不把试点目录当特殊例外。

## Retro

- 初始 retro：[retro-2026-12-03.md](./retro-2026-12-03.md)
- 新 retro 使用 [templates/retro.md](./templates/retro.md)，按日期追加。

## 守门命令

```bash
npm run check
npm run test:guardrails
npm run typecheck
npm test
npm run build
```

`npm run check` 依次运行 skill 格式、spec/ticket 结构、模块边界、测试路径与 Agent 文档链接等静态检查，不依赖 `node_modules`。CI 在安装依赖前执行该命令。

`npm run setup` 会执行 `git config core.hooksPath .githooks`，此后每次提交前自动运行 `npm run check` 并对暂存 diff 做密钥与禁路径扫描。若只想临时关闭，可把 `core.hooksPath` 改回默认。
