# 领域文档消费规则

## 探索前

- 读取 [GLOSSARY.md](../../GLOSSARY.md)。
- 如果根目录存在 `GLOSSARY-MAP.md`，按主题读取对应上下文。
- 读取 `docs/adr/` 中与当前区域相关的决策。

文件不存在时保持静默，不要为了补齐文档而打断任务；在 `grill-with-docs` 或真实决策出现时再创建。

## 命名与输出

- Issue 标题、测试名、重构提案和代码标识优先使用 GLOSSARY 的规范术语。
- 发现同一概念有多个叫法时，先澄清再写代码。
- 发现代码与 GLOSSARY 冲突时，显式提出“以哪个为准”，不要静默改写。

## ADR 冲突

如果提案与现有 ADR 冲突，必须显式标记：

> Contradicts ADR-000X, but worth reopening because ...

只有摩擦真实存在时才重新打开 ADR。理论上的替代方案不写入 ADR。
