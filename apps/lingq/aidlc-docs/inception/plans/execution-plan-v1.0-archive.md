# Execution Plan

## Detailed Analysis Summary

### Change Impact Assessment
- **User-facing changes**: Yes — 全新的 Web 应用，包含阅读器、复习系统、统计仪表盘
- **Structural changes**: Yes — 全新的前后端架构
- **Data model changes**: Yes — 全新的数据库 schema（词汇、课程、复习记录等）
- **API changes**: Yes — 全新的 REST API（课程、词汇、复习、统计、设置）
- **NFR impact**: Low — 个人使用，无高并发需求

### Risk Assessment
- **Risk Level**: Low
- **Rollback Complexity**: Easy（Greenfield，无现有系统受影响）
- **Testing Complexity**: Moderate（涉及多语言分词、间隔重复算法、跨文章同步）

## Workflow Visualization

```
User Request
     |
     v
+---------------------------------------+
|     🔵 INCEPTION PHASE                |
+---------------------------------------+
| ✅ Workspace Detection    — COMPLETED |
| ⏭️  Reverse Engineering   — SKIPPED   |
| ✅ Requirements Analysis  — COMPLETED |
| ⏭️  User Stories          — SKIPPED   |
| ✅ Workflow Planning      — COMPLETED |
| ⏭️  Application Design   — SKIPPED   |
| ⏭️  Units Generation     — SKIPPED   |
+---------------------------------------+
     |
     v
+---------------------------------------+
|     🟢 CONSTRUCTION PHASE             |
+---------------------------------------+
| ⏭️  Functional Design    — SKIPPED   |
| ⏭️  NFR Requirements     — SKIPPED   |
| ⏭️  NFR Design           — SKIPPED   |
| ⏭️  Infrastructure Design— SKIPPED   |
| 🔨 Code Generation       — EXECUTE   |
| 🧪 Build and Test        — EXECUTE   |
+---------------------------------------+
     |
     v
+---------------------------------------+
|     🟡 OPERATIONS PHASE               |
+---------------------------------------+
| 📋 Operations            — PLACEHOLDER|
+---------------------------------------+
     |
     v
  Complete
```

## Phases to Execute

### 🔵 INCEPTION PHASE
- [x] Workspace Detection — COMPLETED
  - **Rationale**: 确认为全新 Greenfield 项目
- [x] Reverse Engineering — SKIPPED
  - **Rationale**: 无现有代码需要分析
- [x] Requirements Analysis — COMPLETED
  - **Rationale**: 已完成 10 个需求的定义（含沉浸式模式）
- [x] User Stories — SKIPPED
  - **Rationale**: 个人项目，单一用户角色，需求已足够清晰
- [x] Workflow Planning — COMPLETED (本文档)
  - **Rationale**: 建立执行计划和跟踪体系
- [ ] Application Design — SKIPPED
  - **Rationale**: tasks.md 中已包含完整的组件结构和技术栈决策，design.md 已定义接口
- [ ] Units Generation — SKIPPED
  - **Rationale**: tasks.md 已将系统分解为 15 个主任务（含子任务），依赖图已明确

### 🟢 CONSTRUCTION PHASE
- [ ] Functional Design — SKIPPED
  - **Rationale**: 需求验收标准已含足够的业务逻辑细节（间隔重复算法、状态转换规则等）
- [ ] NFR Requirements — SKIPPED
  - **Rationale**: 个人项目，无严格性能/安全/扩展性需求
- [ ] NFR Design — SKIPPED
  - **Rationale**: NFR Requirements 已跳过
- [ ] Infrastructure Design — SKIPPED
  - **Rationale**: 本地自托管 SQLite，无需云基础设施设计
- [ ] Code Generation — **EXECUTE** (ALWAYS)
  - **Rationale**: 核心实现阶段，按 tasks.md 波次依赖图执行 15 个任务
- [ ] Build and Test — **EXECUTE** (ALWAYS)
  - **Rationale**: 验证所有代码正确运行，property-based testing 确保核心不变量

### 🟡 OPERATIONS PHASE
- [ ] Operations — PLACEHOLDER
  - **Rationale**: 未来部署/监控工作流

## Technical Stack Decision (Already Made)
- **Frontend**: React + TypeScript
- **Backend**: Node.js + Express + TypeScript
- **Database**: SQLite (better-sqlite3) — 个人使用，无需分布式数据库
- **Testing**: vitest + fast-check (property-based testing)
- **Tokenizers**: nodejieba（粤语）, MeCab（日语）, 空格分词（德语/意大利语）

## Code Generation Strategy
按 tasks.md 中定义的 14 波次依赖图执行：
1. Wave 0-1: 项目结构、接口定义、数据库 schema
2. Wave 2-3: 字幕解析器 + 分词器 + property tests
3. Wave 4-6: 词汇服务、导入服务 + property tests
4. Wave 7-8: 复习服务、统计服务、课程管理 + property tests
5. Wave 9-10: 沉浸式模式、REST API 层
6. Wave 11-13: React 前端（阅读器、课程管理、复习/统计）

## Estimated Timeline
- **Total Stages to Execute**: 2（Code Generation + Build and Test）
- **Total Tasks**: 15 主任务，~40 子任务
- **Estimated Duration**: 视单次会话容量，预计 3-5 次会话

## Success Criteria
- **Primary Goal**: 可运行的类 LingQ 个人语言学习网站
- **Key Deliverables**:
  - 后端 API 服务器（课程导入、词汇管理、复习调度、统计、沉浸式模式）
  - 前端阅读器（分词着色、卡片区、句子视图）
  - 前端复习页面（多种卡片样式）
  - 前端统计仪表盘
  - Property-based tests 覆盖核心不变量
- **Quality Gates**:
  - 所有 property tests 通过
  - 所有单元测试通过
  - 前后端可联调运行
