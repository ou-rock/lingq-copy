# AI-DLC State Tracking

## Project Information
- **Project Type**: Brownfield（自 2026-08-06 起；1.0/2.0 期间为 Greenfield）
- **Start Date**: 2025-07-27T10:00:00Z
- **Current Version**: 2.0.0
- **Current Stage**: CONSTRUCTION - Build and Test COMPLETED (AI 写作辅导)

## Workspace State
- **Existing Code**: Yes（TypeScript / React + Express + SQLite，npm workspaces）
- **Reverse Engineering Needed**: No（产物已于 2026-08-06 生成）
- **Workspace Root**: c:\Users\DELL\lingq项目

## Extension Configuration
| Extension | Enabled | Mode | Decided At |
|---|---|---|---|
| Security Baseline | Yes | 全部 SECURITY-01..15 作为阻塞性约束 | Requirements Analysis |
| Property-Based Testing | Yes | Partial — 仅强制 PBT-02, PBT-03, PBT-07, PBT-08, PBT-09；其余为建议性 | Requirements Analysis |

## Active Workflow: AI 写作辅导 (writing-coach)
- **Requested**: 2026-08-06 — "可以通过AI功能进行写作辅导，养成对应语言的思维"
- **Stage Progress**:
  - [x] Workspace Detection — COMPLETED (Brownfield)
  - [x] Reverse Engineering — COMPLETED (8 artifacts, `aidlc-docs/inception/reverse-engineering/`)
  - [x] Requirements Analysis — COMPLETED (12 功能需求 + 5 类非功能需求；2 轮澄清共 23 问)
  - [x] User Stories — COMPLETED (3 Personas + 6 Epics / 46 stories，Part 1 与 Part 2 均完成)
  - [x] Workflow Planning — COMPLETED (`execution-plan.md`；风险 Medium；建议 5 个单元 U1-U5)
  - [x] Application Design — COMPLETED (8 后端组件 + 6 前端组件；14 新增端点 + 3 既有端点接入限流)
  - [x] Units Generation — COMPLETED (U3a Spike → U2 数据层 → U3 反馈引擎 → U4 服务/API → U5 前端与最终集成)

### 🟢 CONSTRUCTION PHASE — writing-coach
- [x] U3a LLM 可行性 Spike — COMPLETED (12/12 严格 JSON 可解析；旧 7/12 单维锚点规则经人工复核与替代维度策略修订)
- [x] U2 写作数据层 — COMPLETED (4 张加性表、用户隔离记录/收藏、实时统计、持久化配额)
- [x] U3 五维度反馈引擎 — COMPLETED (五语教练提示、严格 JSON/范围/语言策略校验、水平指标、PBT)
- [x] U4 三形态服务/API — COMPLETED (14 个受保护端点、服务端长度与归属校验)
- [x] U5 前端与最终集成 — COMPLETED (写作页面、导航/阅读器入口、TTS、历史/收藏/趋势、四类 AI 限流)
- [x] Functional Design — COMPLETED (实现遵循已批准的服务/方法/单元设计)
- [x] NFR Requirements — COMPLETED (安全、PBT、性能及可用性约束已落实)
- [x] NFR Design — COMPLETED (会话派生归属、输入限制、失效安全、滑动窗口 + 每日配额)
- [x] Infrastructure Design — SKIPPED (无基础设施变更，本地 Node.js + SQLite)
- [x] Code Generation — COMPLETED (U2–U5)
- [x] Build and Test — COMPLETED (backend 42/585，frontend 13/97；两端生产构建通过)

### Execution Plan Summary — writing-coach
- **风险等级**：Medium（唯一存量改动为 4 个 AI 端点接入限流）
- **待执行阶段**：Application Design、Units Generation、Functional Design、NFR Requirements、NFR Design、Code Generation、Build and Test
- **跳过阶段**：Infrastructure Design（无 IaC、无云资源、部署模型不变）
- **建议单元**：U1 平台治理与限流 → U2 写作数据层 → U3 五维度反馈引擎 → U4 三形态与出题 → U5 写作 API 与前端（Sequential）
- **先行验证事项**：U3 前需验证「五维度能否单次 LLM 调用稳定产出」（requirements.md 待验证假设 1）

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
- [x] Operations — PLACEHOLDER (Build and Test 已获用户批准；尚无已定义部署或监控工作流)

## Current Status
- **Lifecycle Phase**: CONSTRUCTION (writing-coach)
- **Current Stage**: 隔离环境功能点检 — COMPLETED（发现 1 条 P1 缺陷）
- **Next Stage**: 待决策 — 修复 SWIM-001（提示词区分硬错误与风格偏好 + 锚点回归测试），或先做其他 Operations 项
- **Status**: 初轮 33 项检查通过/部分通过，1 项 FAIL（SWIM-001），1 项 ENV（浏览器 CDP 授权受阻）；扩大真实文本复测新增 60 次提交，55 次空反馈，结果已补充至 SWIM-001。未修改业务代码。

### 2026-08-07 AI 写作辅导功能点检
- **方式**: 隔离后端 3002 + 临时前端 5174 + 独立数据目录（点检后删除）；正常首位管理员注册登录，无权限绕过
- **通过**: 鉴权边界（401/403/404）、跨用户数据隔离、草稿 1000 字符服务端强制、非法语种/维度拒绝、批量删除校验、三形态出题、记录留存与删除、删除后统计实时回退（36→0）、表达收藏含来源信息、写作端点滑动窗口限流（第 8 次 429）、既有 simplify 路由未被限流破坏、前端路由与双入口
- **P1 缺陷 SWIM-001**: 对含明确语法/语用错误的草稿返回空反馈。12 次采样中 10 次为空；日/韩/粤语锚点 9/9 全空。LLM 调用成功且 finish_reason=stop、输出仅 5 token，根因指向提示词抑制倾向过强而非解析失败。连带使 FR-09.2 五维度分布恒为全 0。工单：`tmp/work-orders/SWIM-001.md`
- **ENV**: 浏览器 DOM/视觉走查未执行（chrome-direct 230404 CDP 权限窗口超时）
- **报告**: `tmp/writing-coach-audit-report.html` / `.pdf`
- **测试覆盖缺口**: 既有 585 项后端测试全绿仍漏过 SWIM-001，因未断言「含已知错误的草稿不得返回空反馈」

### 历史状态（v2.0 极简模式，已完结）
- **Stage**: Code Generation — COMPLETED
- **Result**: v2.0 全部 10 项改动已实施；backend 431 测试通过，frontend 构建通过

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
