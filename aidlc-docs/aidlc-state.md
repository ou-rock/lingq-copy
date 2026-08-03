# AI-DLC State Tracking

## Project Information
- **Project Type**: Greenfield
- **Start Date**: 2025-07-27T10:00:00Z
- **Current Version**: 2.0.0
- **Current Stage**: INCEPTION - Requirements Analysis (极简模式)

## Workspace State
- **Existing Code**: No
- **Reverse Engineering Needed**: No
- **Workspace Root**: c:\Users\DELL\lingq项目

## Code Location Rules
- **Application Code**: Workspace root (NEVER in aidlc-docs/)
- **Documentation**: aidlc-docs/ only
- **Structure patterns**: React + TypeScript frontend, Node.js + Express backend

## Stage Progress

### 🔵 INCEPTION PHASE
- [x] Workspace Detection — COMPLETED (Greenfield detected)
- [x] Reverse Engineering — SKIPPED (Greenfield project)
- [x] Requirements Analysis — COMPLETED (10 requirements defined)
- [x] User Stories — SKIPPED (Personal project, single user)
- [x] Workflow Planning — COMPLETED
- [x] Application Design — SKIPPED
- [x] Units Generation — SKIPPED

### 🟢 CONSTRUCTION PHASE
- [x] Functional Design — SKIPPED
- [x] NFR Requirements — SKIPPED
- [x] NFR Design — SKIPPED
- [x] Infrastructure Design — SKIPPED
- [x] Code Generation — COMPLETED
- [x] Build and Test — COMPLETED

### 🟡 OPERATIONS PHASE
- [ ] Operations — PLACEHOLDER

## Current Status
- **Lifecycle Phase**: CONSTRUCTION (v2.0 极简模式)
- **Current Stage**: Code Generation — COMPLETED
- **Next Stage**: 人工验收（浏览器端）
- **Status**: v2.0 全部 10 项改动已实施；backend 431 测试通过，frontend 构建通过

---

## v2.0 极简模式 (Minimalist Mode)

**方案**: `implementation_plan.md`
**预览**: `demo-minimalist-mode.html`（单界面双状态切换，按 M 键或点右上开关）
**变更记录**: `CHANGELOG.md`

### 关键决策（2026-07-25 用户确认）
1. **AI 改写产物 = 新增课程** — 不覆盖原课程，标题加 `（认知极简版）`，原文可回溯
2. **极简模式 = 全局开关** — 不直接替换现有设计

> 决策 2 修正了方案的实现路径：原方案为直接删除 `cardAccent`、单句模式等代码，
> 改为全局开关后这些元素在标准模式下保留，仅在极简模式下条件隐藏。
> 代价是两套视觉都需维护。

### 实施范围（全部完成）
| 模块 | 文件 | 类型 | 状态 |
| --- | --- | --- | --- |
| 全局开关状态 | `frontend/src/utils/minimalist-mode.ts` | NEW | [x] |
| 订阅 hook | `frontend/src/hooks/useMinimalist.ts` | NEW | [x] |
| 课程列表降噪 | `frontend/src/pages/LessonListPage.tsx` | MODIFY | [x] |
| 阅读器视图精简 | `frontend/src/components/Reader/ArticleArea.tsx` | MODIFY | [x] |
| 认知极简入口 + 模式开关 | `frontend/src/components/Reader/ReaderTopBar.tsx` | MODIFY | [x] |
| simplify 调用与跳转 | `frontend/src/pages/ReaderPage.tsx` | MODIFY | [x] |
| 中性强调色 | `frontend/src/styles/tokens.ts` | MODIFY | [x] |
| 莫兰迪 palette | `frontend/src/styles/reader-theme.ts` | MODIFY | [x] |
| 设置页开关区块 | `frontend/src/pages/SettingsPage.tsx` | MODIFY | [x] |
| AI 降级改写服务 | `backend/src/services/rewrite-service.ts` | NEW | [x] |
| simplify 接口 | `backend/src/routes/lessons.ts` | MODIFY | [x] |
| 前端 API 封装 + 错误键修复 | `frontend/src/api/client.ts` | MODIFY | [x] |
| 改写服务测试 | `backend/src/services/rewrite-service.test.ts` | NEW | [x] |
| 路由端到端测试 | `backend/src/routes/simplify-route.test.ts` | NEW | [x] |

### 验证结果
- backend: `vitest run` → 26 文件 / 431 测试全部通过（新增 24 个）
- backend: `tsc --noEmit` 无错误
- frontend: `npm run build` 通过（tsc -b + vite build）
- 运行时: 两端 dev server 启动正常，`POST /api/lessons/:id/simplify` 实测返回 404 语义正确

### 待确认
- `rewrite-service.ts` 未加限流。现有防护：输入截断 6000 字符 + 拒绝二次改写
- DeepSeek API key 硬编码在 3 处旧代码并已提交，建议迁移至环境变量并轮换


## 2026-08-03 Test Run

- [x] Build and Test — COMPLETED (automated tests, production builds, source/package Electron smoke tests)
- [ ] Browser functional audit — BLOCKED (frontend/backend services were not listening on 5173/3001; BrowserAct CLI unavailable)
- [ ] Dependency security audit — FAILED (2 high react-router/react-router-dom advisories)

### Latest Test Results
- Backend: 40 test files, 577 tests passed
- Frontend: 11 test files, 95 tests passed
- Backend build: passed
- Frontend build: passed
- Electron source smoke: passed
- Electron packaged smoke: passed
- Dependency audit: failed with 2 high-severity advisories in react-router/react-router-dom
- Working tree: pre-existing modifications preserved; no business-code edits made by this test run
