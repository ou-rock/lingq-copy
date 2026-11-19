# Build Instructions

## Environment
- OS: Windows
- Package manager: npm
- Backend: Node.js + TypeScript
- Frontend: React + Vite + TypeScript
- Desktop: Electron + electron-builder

## Commands

```cmd
npm.cmd run build:backend
npm.cmd run build:frontend
```

For the desktop build and packaged smoke test:

```cmd
npm.cmd run desktop:test
npm.cmd run desktop:test:packaged
```

## Expected Results
- Backend TypeScript compilation succeeds and copies `schema.sql` to `backend/dist`.
- Frontend `tsc -b` and Vite production build succeed.
- Electron smoke tests report backend health `200`, renderer readiness, and secure window settings.

## Current Result — Writing Coach Construction (2026-08-07)
- `npm.cmd run build:backend`: PASS — TypeScript 编译完成，并复制 `schema.sql` 到 `backend/dist`。
- `npm.cmd run build:frontend`: PASS — TypeScript project build 与 Vite production build 完成；包含懒加载的 `WritingPage` 产物。
- 本轮未运行 Electron 打包冒烟；写作功能的后端/API/UI 自动化与生产 Web 构建已验证。
