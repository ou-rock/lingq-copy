# 05 — 测试不得污染源码树

**What to build:** `npm test` 在全部套件运行后，如果源码树出现了 `var/`、`tmp/`、`temp/`、`dist/`、`dist-course/` 之外的新改动，整体失败并列出路径；测试文件中出现指向正式 `var/` 的字面路径时，`npm run check` 失败。

**Blocked by:** 01 — `npm run check` 入口与 skill 格式检查

**Status:** ready-for-agent

**Demo path:** 在 fixture git 仓库中模拟一个"测试"向 `src/` 写文件，洁净检查报出该路径并退出 1；在已经有未提交改动的工作区运行，只报增量，不报既有改动。

**Seam:** 导出的快照比较函数 `diffPorcelain(before, after, allowedPrefixes)` 与静态检查器 `main([root])`。能抓住：新增污染、允许目录放行、既有脏状态不误报。漏掉：测试写入后又自行删除的瞬时污染。

## Acceptance Criteria

- [ ] `scripts/test-all.mjs` 在第一套前、最后一套后各取 `git status --porcelain` 快照
- [ ] 只比较增量；运行前已存在的改动不报
- [ ] 增量路径落在允许前缀内时放行
- [ ] 非 git 环境（无 `.git`）时跳过并打印一行说明，不失败
- [ ] 测试文件（`*.test.*`）中出现仓库根 `var/` 的字面路径拼接（如 `'var/reader'`、`path.join(ROOT, 'var'`）时报错；`mkdtempSync` 临时目录不受影响
- [ ] 对当前仓库运行 `npm test`，洁净检查本身不引入新失败

## Validation

- focused test：`node --test scripts/guardrails/source-tree.test.mjs`
- 运行时验证：`npm test` 末尾打印洁净检查结果

## Comments

- 若真实运行发现某个现有测试确实写入源码树，记入 Comments 并单独建基线修复 ticket，不在本 ticket 修。
