# Execution Plan — AI 写作辅导 (writing-coach)

> **历史说明**：本文档已被本轮新功能工作流重写。v1.0 基线（类 LingQ 应用初次构建）的执行计划已归档至 `execution-plan-v1.0-archive.md`。

**功能**：通过 AI 进行写作辅导，养成对应语言的思维
**前置产物**：反向工程 8 份、`requirements.md`（12 FR + 5 类 NFR）、`stories.md`（6 Epic / 46 故事）、`personas.md`（P1/P2/P3）
**扩展配置**：Security Baseline 全量强制；PBT Partial 模式（PBT-02/03/07/08/09 阻塞）

---

## 1. 详细分析摘要

### 1.1 转型范围（Brownfield）

- **转型类型**：Application-layer feature addition，非架构转型
- **主要变更**：在既有 React + Express + SQLite 架构内新增一个功能域（写作辅导），复用既有 LLM 客户端、认证边界、TTS、分层约定
- **部署模型变更**：无。仍为本地 Node.js + SQLite，Electron 封装路径不变
- **基础设施变更**：无。无 CDK / Terraform / CloudFormation，无云资源、负载均衡器、API 网关、CDN

### 1.2 变更影响评估

| 影响区域 | 有无 | 说明 |
| --- | --- | --- |
| **用户可见变更** | 是 | 新增侧栏「写作」页面、阅读器内「基于本课练写」入口、三种练习形态交互、反馈展示、收藏列表、写作统计 |
| **结构性变更** | 否 | 不改变系统架构。新增服务与路由遵循既有 routes/services 分层 |
| **数据模型变更** | 是 | 新增 4 张表：写作练习记录、反馈条目、写作收藏、AI 每日配额计数 |
| **API 变更** | 是 | 新增写作相关受保护端点；**修改 3 个既有 AI 端点**以接入限流（simplify、词组扫描、沉浸式释义） |
| **NFR 影响** | 是 | Security Baseline 全量强制；新增限流机制（FR-12）；PBT Partial 强制；反馈延迟需前端进行中状态 |

### 1.3 组件关系映射

- **主要组件**：`backend/src/services`（新增写作服务）、`backend/src/routes`（新增写作路由）、`frontend/src/pages`（新增写作页）
- **共享组件（复用，不修改契约）**：
  - `backend/src/services/llm-client.ts` — 供应商容错与超时
  - `backend/src/middleware/auth.ts` — 会话与同源保护
  - `backend/src/services/tts-service.ts` — 已验证 `POST /api/tts` 接受 `{ text, language, rate }`，不依赖课程
  - `frontend/src/api/client.ts` — API 契约与错误转换
  - 现有词卡组件 — FR-03.3 未知词释义展示
- **被修改的既有组件**：
  - `backend/src/services/rewrite-service.ts` 调用链 — 接入限流
  - 词组扫描与沉浸式释义端点 — 接入限流
  - `backend/src/db/schema.sql` 与 `database.ts` — 新增表与迁移
  - `frontend/src/App.tsx` 与 `Sidebar.tsx` — 路由与导航入口
  - `frontend/src/components/Reader/ReaderTopBar.tsx` — 快捷入口
- **依赖组件**：写作服务读取 `lessons`、`words`、`review_records`（只读），不修改其数据

| 相关组件 | 变更类型 | 变更原因 | 优先级 |
| --- | --- | --- | --- |
| 写作服务与路由 | Major（新增） | 核心功能 | Critical |
| 数据库 schema 与迁移 | Minor（新增表） | 记录、收藏、配额持久化 | Critical |
| 限流模块 | Major（新增） | FR-12 | Important |
| 既有 3 个 AI 端点 | Minor（接入限流） | FR-12.1 | Important |
| 前端写作页与组件 | Major（新增） | FR-01、FR-02、FR-05 | Critical |
| 前端导航与阅读器入口 | Configuration-only | FR-05.1、FR-05.2 | Important |

### 1.4 风险评估

- **风险等级**：Medium
- **回滚复杂度**：Moderate
- **测试复杂度**：Complex

**风险构成**：

| 风险 | 等级 | 说明与应对 |
| --- | --- | --- |
| 修改既有 AI 端点（限流） | Medium | 这是唯一触及存量功能的改动。既有 4 个端点共用 `llm-client`，改动集中在新增中间件层而非业务逻辑；既有 577 项后端测试构成回归网 |
| 新增数据表迁移 | Low-Medium | 仅新增表，不修改既有表结构，不影响存量数据。回滚为删表 |
| AI 反馈质量不确定 | Medium | 主观且无法自动断言。已通过 `stories.md` 的 12 条正向样例锚定 + 13 项失败清单建立可复核依据 |
| 五维度单次调用可行性 | Medium | `requirements.md` 待验证假设 1。若实测不足需拆分多次调用，影响延迟与成本，属设计阶段需先行验证的事项 |
| 跨 5 语言提示词质量 | Medium | 五种语言各需独立提示词，工作量与质量风险均集中于此。沿用 `rewrite-service` 与 `immersion-service` 的按语种提示词组织方式降低不确定性 |
| 无 UI 端到端自动化 | Low | 既有已知约束（BrowserAct CLI 不稳定）。新页面验收以 API 层测试 + 人工浏览器验收为主 |

---

## 2. 工作流可视化

```mermaid
flowchart TD
    Start(["用户请求：AI 写作辅导"])

    subgraph INCEPTION["INCEPTION PHASE"]
        WD["Workspace Detection<br/><b>COMPLETED</b>"]
        RE["Reverse Engineering<br/><b>COMPLETED</b>"]
        RA["Requirements Analysis<br/><b>COMPLETED</b>"]
        US["User Stories<br/><b>COMPLETED</b>"]
        WP["Workflow Planning<br/><b>COMPLETED</b>"]
        AD["Application Design<br/><b>EXECUTE</b>"]
        UG["Units Generation<br/><b>EXECUTE</b>"]
    end

    subgraph CONSTRUCTION["CONSTRUCTION PHASE"]
        FD["Functional Design<br/>per unit<br/><b>EXECUTE</b>"]
        NFRA["NFR Requirements<br/>per unit<br/><b>EXECUTE</b>"]
        NFRD["NFR Design<br/>per unit<br/><b>EXECUTE</b>"]
        ID["Infrastructure Design<br/><b>SKIP</b>"]
        CG["Code Generation<br/>per unit<br/><b>EXECUTE</b>"]
        BT["Build and Test<br/><b>EXECUTE</b>"]
    end

    subgraph OPERATIONS["OPERATIONS PHASE"]
        OPS["Operations<br/><b>PLACEHOLDER</b>"]
    end

    Start --> WD
    WD --> RE
    RE --> RA
    RA --> US
    US --> WP
    WP --> AD
    AD --> UG
    UG --> FD
    FD --> NFRA
    NFRA --> NFRD
    NFRD --> ID
    ID --> CG
    CG --> BT
    BT --> OPS
    OPS --> End(["Complete"])

    style WD fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style RE fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style RA fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style US fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style WP fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style AD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style UG fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style FD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style NFRA fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style NFRD fill:#FFA726,stroke:#E65100,stroke-width:3px,stroke-dasharray: 5 5,color:#000
    style ID fill:#BDBDBD,stroke:#424242,stroke-width:2px,stroke-dasharray: 5 5,color:#000
    style CG fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style BT fill:#4CAF50,stroke:#1B5E20,stroke-width:3px,color:#fff
    style OPS fill:#FFF59D,stroke:#F57F17,stroke-width:2px,color:#000
    style Start fill:#CE93D8,stroke:#6A1B9A,stroke-width:3px,color:#000
    style End fill:#CE93D8,stroke:#6A1B9A,stroke-width:3px,color:#000

    linkStyle default stroke:#333,stroke-width:2px
```

### 文本替代

```
用户请求：AI 写作辅导
   |
   v
INCEPTION PHASE
   Workspace Detection      -- COMPLETED
   Reverse Engineering      -- COMPLETED
   Requirements Analysis    -- COMPLETED
   User Stories             -- COMPLETED
   Workflow Planning        -- COMPLETED (本文档)
   Application Design       -- EXECUTE
   Units Generation         -- EXECUTE
   |
   v
CONSTRUCTION PHASE (按单元循环)
   Functional Design        -- EXECUTE (每单元)
   NFR Requirements         -- EXECUTE (每单元)
   NFR Design               -- EXECUTE (每单元)
   Infrastructure Design    -- SKIP
   Code Generation          -- EXECUTE (每单元)
   Build and Test           -- EXECUTE (全单元完成后)
   |
   v
OPERATIONS PHASE
   Operations               -- PLACEHOLDER
   |
   v
Complete
```

---

## 3. 各阶段执行决策

### 🔵 INCEPTION PHASE

- [x] **Workspace Detection** — COMPLETED
  - **理由**：已确认 Brownfield，npm workspaces 下 backend + frontend
- [x] **Reverse Engineering** — COMPLETED
  - **理由**：8 份产物已生成，识别出可复用的 LLM 客户端、已知词查询、提示注入隔离等既有能力
- [x] **Requirements Analysis** — COMPLETED
  - **理由**：12 项 FR + 5 类 NFR，经两轮 23 问澄清
- [x] **User Stories** — COMPLETED
  - **理由**：命中 4 项 High Priority 指标；产出 3 Persona + 46 故事 + 反馈质量验收锚点
- [x] **Workflow Planning** — COMPLETED（本文档）
- [ ] **Application Design** — **EXECUTE**
  - **理由**：需要新组件与服务层设计。写作服务、五维度反馈引擎、限流模块三者的职责边界与方法契约尚未定义；限流模块要被 4 个端点共用，其接口设计错误会波及既有功能。这正是 Application Design 的适用场景（新组件、方法与业务规则需定义、服务层设计、组件依赖需澄清）
- [ ] **Units Generation** — **EXECUTE**
  - **理由**：本功能明显可分解为多个独立单元（详见第 4 节）。46 个故事跨越后端服务、数据层、限流治理、前端页面四个关注面，一次性设计与实现会导致单次上下文过载且难以验证。分解后可逐单元完成设计与代码并独立验证

### 🟢 CONSTRUCTION PHASE

- [ ] **Functional Design** — **EXECUTE**（每单元）
  - **理由**：新增 4 张数据表需要 schema 设计；五维度反馈的结构化输出格式、错误分布聚合口径、水平指标计算规则均属需详细设计的业务逻辑。同时 PBT-01 要求在此阶段识别可测属性
- [ ] **NFR Requirements** — **EXECUTE**（每单元）
  - **理由**：Security Baseline 已全量强制启用，安全要求必须逐单元评估；FR-12 限流属性能与滥用防护范畴；PBT-09 要求在此阶段确认框架选型（已有 fast-check）
- [ ] **NFR Design** — **EXECUTE**（每单元）
  - **理由**：NFR Requirements 执行，按规则必须配套 NFR Design。限流的滑动窗口与每日配额组合策略、输入验证层、错误信息脱敏、日志不含草稿正文等模式需落为设计
- [ ] **Infrastructure Design** — **SKIP**
  - **理由**：无基础设施变更。项目为本地 Node.js + SQLite，无云资源、无容器编排、无 IaC 模板。部署模型不因本功能改变。这与 `code-quality-assessment.md` 中记录的既有状态一致
- [ ] **Code Generation** — **EXECUTE**（ALWAYS，每单元）
  - **理由**：实现阶段
- [ ] **Build and Test** — **EXECUTE**（ALWAYS）
  - **理由**：需运行既有 577 后端 + 95 前端测试验证限流改动未破坏存量功能，并验证新增单元测试与 PBT

### 🟡 OPERATIONS PHASE

- [ ] **Operations** — PLACEHOLDER
  - **理由**：当前为占位阶段，构建与测试活动在 CONSTRUCTION 阶段完成

---

## 4. 单元分解建议

以下为 Units Generation 阶段的输入建议，最终分解在该阶段确认。

| 单元 | 范围 | 覆盖故事 | 依赖 |
| --- | --- | --- | --- |
| **U1 平台治理与限流** | 限流模块、每日配额表与迁移、接入 4 个 AI 端点 | 无直接故事（FR-12，Q6=C） | 无 |
| **U2 写作数据层** | 练习记录表、反馈条目表、收藏表、迁移、按用户隔离查询 | WS-29 – WS-36 的数据基础 | U1（共享迁移机制） |
| **U3 五维度反馈引擎** | 五语言提示词、结构化输出解析与校验、反馈语言策略、水平指标计算 | WS-15 – WS-28 | U1、U2 |
| **U4 三形态与出题** | 渐进式/对照式/命题式服务、课程与复习词取材、推荐逻辑 | WS-01 – WS-14 | U3 |
| **U5 写作 API 与前端** | 受保护路由、写作页、三形态 UI、反馈展示、收藏、统计、TTS、导航与阅读器入口 | WS-37 – WS-46、WS-41 – WS-43 | U2、U3、U4 |

**关键路径**：U1 → U2 → U3 → U4 → U5。U3 是核心，其结构化输出格式决定 U4 与 U5 的契约。

**建议的先行验证**：U3 开始前应先验证 `requirements.md` 待验证假设 1（五维度能否单次 LLM 调用稳定产出）。若不成立，U3 的设计需改为多次调用，并影响 U5 的加载状态设计。

---

## 5. 模块更新策略

- **更新方式**：Sequential（单元间存在契约依赖）
- **关键路径**：U1 与 U2 的数据迁移必须先于 U3；U3 的输出格式必须先于 U5 的展示层
- **协调点**：
  - `db/schema.sql` 与 `database.ts` 迁移由 U1、U2 共同触及，需避免迁移顺序冲突
  - `frontend/src/api/client.ts` 的类型契约由 U5 统一定义，须与 U3 输出格式一致
  - 限流模块被 4 个端点共用，其接口在 U1 冻结后不应再改
- **测试检查点**：
  - U1 完成后立即运行全量既有测试，确认限流接入未破坏存量 AI 功能
  - U3 完成后以五语言样例锚定验证反馈质量
  - U5 完成后执行前后端联调与人工浏览器验收
- **回滚策略**：各单元的数据表迁移仅新增不修改，回滚为删表；限流改动集中在中间件层，回滚为摘除中间件调用

---

## 6. 成功标准

**主要目标**：使用者能在五种目标语言下通过三种递进的练习形态获得五维度思维痕迹反馈，并将反馈沉淀为可回顾的记录、收藏与统计。

**关键交付物**：
- 写作辅导后端服务（三形态出题、五维度反馈引擎、水平自适应）
- 写作数据层（练习记录、反馈条目、收藏）
- 全 AI 端点限流（滑动窗口 + 每日持久化配额）
- 写作前端页面（三形态交互、反馈展示、收藏管理、统计、TTS）
- 侧栏入口与阅读器快捷入口
- 单元测试 + PBT（PBT-02/03/07/08/09）+ 路由授权边界测试

**质量门禁**：
- 既有 577 项后端测试与 95 项前端测试全部通过（验证限流改动无回归）
- 新增单元测试与属性测试通过
- 后端 `tsc --noEmit` 与前端 `npm run build` 无错误
- 路由授权边界测试通过：未认证 401、跨用户记录不可达
- 五语言样例锚定验收：12 条样例的实际反馈命中期望维度
- 13 项失败判定清单全部不触发
- Security Baseline 适用规则全部合规，无阻塞性发现
- PBT Partial 模式下 PBT-02/03/07/08/09 全部合规

**验收方式说明**：AI 反馈质量无法自动断言，以 `stories.md` 的正向样例锚定与失败清单作为可复核依据，最终由使用者在真实语言场景中确认。

---

## 7. 阶段数量统计

- **INCEPTION**：7 个阶段，5 已完成，2 待执行（Application Design、Units Generation）
- **CONSTRUCTION**：6 个阶段，5 执行（Functional Design、NFR Requirements、NFR Design、Code Generation 按单元循环；Build and Test 一次），1 跳过（Infrastructure Design）
- **OPERATIONS**：1 个占位阶段
- **单元数**：建议 5 个（U1 – U5），最终由 Units Generation 确认
