# Integration Test Instructions

## Automated Integration Coverage
The backend Vitest suite includes route-level and service integration coverage for authentication, authorization isolation, discovery, imports, reading aids, review, rewrite, statistics, TTS, and tokenizer flows.

```cmd
npm.cmd run test:backend
```

## Desktop Integration Coverage
The Electron smoke tests start a real Electron process and verify the embedded backend and renderer together.

```cmd
npm.cmd run desktop:test
npm.cmd run desktop:test:packaged
```

## Current Result — Writing Coach Construction (2026-08-07)
- 路由/服务集成：PASS。写作 API 覆盖会话认证、跨用户记录不可达、1001 字符拒绝、记录级联删除、收藏归属与统计实时重算。
- AI 限流集成：PASS。写作、课程简化、词组扫描、沉浸式释义均挂载 `rateLimiter`；请求成功后才计费，失败释放预留额度。
- 浏览器端真实用户旅程：未在本轮重新运行。后续应使用隔离数据目录、正常登录流程和临时端口做一次 UI/API 交叉复核。

## Cleanup
The desktop smoke scripts use temporary user-data directories and clean up their child processes. Existing project data was not used for write-oriented browser testing.
