# 01 — CLI 链接检查器

**What to build:** 一个可运行的 Markdown 本地链接检查 CLI。

**Blocked by:** None — can start immediately

**Status:** done

**Demo path:** 对包含坏链接的 fixture 运行，输出文件名、行号和目标路径，退出码为 1。

**Seam:** CLI 的 `main(argv)` 与导出的 `checkFile(file)`；测试通过公共入口验证行为，不测试私有 scanner。

## Acceptance Criteria

- [x] 能发现不存在的本地链接
- [x] 跳过外部 URL、锚点和代码围栏
- [x] 支持目录、查询串和 URL 编码
- [x] 无错误时退出码为 0
- [x] 有错误时退出码为 1

## Validation

- `node --test scripts/check-agent-docs.test.mjs`：4/4 通过。
- Red 证据：实现前运行测试，因 `ERR_MODULE_NOT_FOUND` 退出 1。
- Green 证据：实现后同一命令 4/4 通过。

## Comments

- 2026-12-03：完成零依赖 CLI 和单元测试。
