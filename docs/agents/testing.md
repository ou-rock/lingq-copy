# 测试与验证纪律

## Pre-agreed Seam

写测试前先确认公共边界，并说明：

- 这个 seam 能抓住什么；
- 这个 seam 会漏掉什么；
- 为什么它是当前最高、最合适的 seam。

没有确认 seam，不写测试。

## 好测试

- 通过公共接口验证可观察行为。
- 测试名描述能力，不描述实现。
- 期望值来自独立事实：已知字面量、worked example 或 Spec。
- 内部重构不应导致测试改写。

## 反模式

- mock 内部协作者。
- 测试私有方法。
- 通过副作用验证接口，例如绕过 service 直接查数据库。
- 期望值用与实现相同的方式重新计算。
- 先写完全部测试，再写全部实现。

## Mocking

只 mock 系统边界：

- 第三方 API；
- 时间与随机数；
- 文件系统（必要时）；
- 数据库（优先使用真实测试数据库）。

不要 mock 自己控制的内部模块。

## Red-Green

1. 写一个失败测试。
2. 写最少代码使其通过。
3. 跑下一个测试。
4. 重构放在 review 阶段。

## 隔离

- 测试不得读取或写入正式 `var/`。
- 使用 `mkdtempSync` 或内存数据库。
- 环境变量覆写必须在 `finally` 中还原。
- 不依赖上一个用例留下的全局桩。

## 验证层级

每个 ticket 至少运行：

```bash
# 单文件 focused test
# 对应包 typecheck/build
```

合并后运行：

```bash
npm run check:agent-docs
npm test
npm run build
```

如果全量测试有既有失败，必须记录基线并单独复跑，不能把既有失败算成本次回归。

## Known Baseline（2026-12-03）

当前 `npm test` 的既有失败：

- `apps/lingq/backend/src/course/library.test.ts:838`：硬编码 `/workspace/...` 官方课程包 fixture，当前环境不存在。
- `apps/lingq/backend/src/routes/materials.test.ts`：全量运行时 30s 超时。
- `apps/lingq/backend/src/services/llm-client.test.ts`：3 个 provider 配置断言与当前环境变量不一致。
- `shell/lib/course-url-check.mjs`：公开目录 `content-length` 超过 128KB 门禁。

修复这些问题时单独建 ticket，并在报告中注明“基线修复”，不要混入无关功能。
