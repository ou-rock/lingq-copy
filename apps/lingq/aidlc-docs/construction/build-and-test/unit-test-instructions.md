# Unit Test Execution

## Commands

```cmd
npm.cmd run test:backend
npm.cmd run test:frontend
```

## Current Result — Writing Coach Construction (2026-08-07)
- Backend: 42 个测试文件、585 项测试通过（含写作记录/收藏隔离、反馈 JSON/范围校验、每日配额重启、并发限流预留、写作路由）。
- Frontend: 13 个测试文件、97 项测试通过（含写作会话清理、反馈范围展示与移动导航）。
- Failures: 0。

## Non-blocking Output
The frontend suite emits expected diagnostic output for corrupted localStorage data and React `useLayoutEffect` server-render warnings; the related tests still pass.
