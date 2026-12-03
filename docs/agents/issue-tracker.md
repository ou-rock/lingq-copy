# Issue Tracker：Local Markdown

langRock 当前使用本地 Markdown 作为 Agent issue tracker。

## 目录约定

```text
.scratch/<feature-slug>/
├── spec.md
├── issues/
│   ├── 01-<slug>.md
│   ├── 02-<slug>.md
│   └── 03-<slug>.md
└── review.md
```

- 一个功能一个目录。
- Spec 固定为 `spec.md`。
- 一个 ticket 一个文件，编号从 `01` 开始，按依赖顺序排列。
- 禁止把多个 ticket 合并成一个 `tickets.md`。
- 评论和追加记录写在文件末尾的 `## Comments`。

## 状态

每个 ticket 顶部记录：

```markdown
**Status:** ready-for-agent
```

常用状态：

- `ready-for-agent`：可直接由 fresh session 执行。
- `in-progress`：已认领。
- `blocked`：等待前置 ticket。
- `done`：验收完成。
- `wontfix`：明确不做，并记录原因。

## Frontier

- 本地 tracker 没有原生依赖图。
- 扫描 `issues/`，找出 `Status` 非 `done` / `wontfix` 且 `Blocked by` 全部完成的 ticket。
- 编号最小者优先。
- 默认一次只执行一个 ticket。

## 持久化策略

- 试点功能的 `.scratch/<feature>/` 作为正式 artifact 纳入 Git。
- 长期决策进入 `GLOSSARY.md` 或 ADR。
- 临时探索不要长期堆在 `.scratch/`。
