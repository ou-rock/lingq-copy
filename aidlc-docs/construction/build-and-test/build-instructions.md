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

## Current Result
All build commands executed in this test run passed.
