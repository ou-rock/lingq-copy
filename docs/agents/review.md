# 双轴代码审查

审查固定比较基点：

```bash
git diff <base>...HEAD
git log <base>..HEAD --oneline
```

## Standards 轴

检查：

- 项目文档化规范；
- 命名与领域词汇；
- 导入方向与模块边界；
- 错误处理与资源释放；
- 测试是否耦合实现；
- Fowler code smells。

工具已经强制执行的规则不重复报告。Baseline smell 是判断性 finding，不是硬性违规。

## Spec 轴

检查：

- 需求是否完整实现；
- 是否有范围蔓延；
- 验收标准是否真的可观察；
- 实现是否违背 Spec 中的不变量；
- 是否引入未请求的兼容层或抽象。

## 输出

使用 [templates/review.md](./templates/review.md)。两条轴分开报告，每条 finding 引用文件、hunk 和规范或 Spec 依据。

## 执行方式

默认顺序执行两轴审查。只有用户明确授权时才使用并行 subagent。
