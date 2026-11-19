# Code Quality Assessment

## Test Coverage

- **Overall**: Good（以文件级与行为级覆盖判断；仓库未配置覆盖率阈值工具，因此无精确百分比）
- **测试文件规模**: `backend/src` 与 `frontend/src` 共 148 个 `.ts`/`.tsx` 文件，其中 51 个为测试文件（后端 40、前端 11）
- **最近一次完整执行**（记录于 `aidlc-state.md`，2026-08-03）: 后端 577 项通过、前端 95 项通过，前后端构建均通过
- **Unit Tests**: 覆盖分词器、解析器、词汇/复习/统计/阅读辅助/沉浸/改写等服务层
- **Integration Tests**: 通过 Supertest 覆盖认证、授权隔离、课程 AI 路由、阅读辅助路由、发现与安全头
- **Property-Based Tests**: 已安装 `fast-check`，用于纯函数与业务规则；覆盖范围有限而非全面
- **End-to-End / UI 自动化**: 缺口。真实浏览器点检依赖外部 BrowserAct CLI，历史记录中多次因环境不可用被记为 ENV

## Code Quality Indicators

- **Linting**: 未配置。工作区内未发现 `.eslintrc*`、`eslint.config.*` 或 `.prettierrc*`
- **Type Safety**: 强。后端 `npm run build` 执行 `tsc`；前端 `npm run build` 先执行 `tsc -b` 再 `vite build`，类型错误会阻断构建
- **Code Style**: 一致。服务层统一采用文件头注释、命名导出、路由/服务分层
- **Documentation**: 良好。`aidlc-docs/` 保留反向工程、审计与点检报告；源文件普遍带有职责说明注释
- **Security Boundary**: 明确。`middleware/auth.ts` 统一负责会话解析、未认证拒绝与状态变更请求的同源校验，并有专门的边界测试

## Technical Debt

| 项 | 位置 | 说明 |
| --- | --- | --- |
| 硬编码 API key 历史提交 | 旧代码 3 处（记录于 `aidlc-state.md`） | 已建议迁移至环境变量并轮换密钥；轮换状态未确认 |
| AI 接口缺少限流 | `backend/src/services/rewrite-service.ts` | 现有防护仅为输入截断 6000 字符与拒绝二次改写，无请求频率或配额控制 |
| 依赖安全公告未处置 | `react-router` / `react-router-dom` | 2 项 high 级公告，`npm audit --audit-level=high` 失败 |
| 依赖版本声明漂移 | `backend/package.json` 的 `uuid ^10.0.0` | 实际解析到根 hoist 的 14.0.1 |
| 无 lint 工具链 | 仓库根 | 代码风格与常见缺陷仅靠类型检查与评审保障 |
| 无覆盖率门禁 | `vitest` 配置 | 无法量化回归风险，新增功能的覆盖充分性只能人工判断 |
| 双套视觉需并行维护 | 极简模式全局开关 | 标准模式与极简模式两套渲染分支同时存在（2026-07-25 决策的已知代价） |
| UI 自动化不可靠 | 外部 BrowserAct CLI | 端到端 UI 回归无法稳定纳入常规流水线 |

## Patterns

### Good Patterns
- **路由/服务分层**：路由负责 HTTP 校验与状态码映射，服务承载业务规则与数据访问
- **当前用户作用域**：服务接收由会话派生的 `userId`，从不信任请求体中的用户标识
- **防御式 LLM 集成**：非可信材料使用标签包围、长度上限、结构化输出解析与数量限制
- **供应商容错**：共享 `llm-client` 按优先级尝试 DeepSeek 与 ARK，统一超时与用量汇总
- **AI 产物不破坏用户数据**：认知极简改写创建新课程，原课程完整保留
- **测试隔离**：服务测试使用临时 SQLite 文件并 stub `fetch`，避免污染真实数据与真实外呼

### Anti-patterns
- **密钥曾入版本库**（旧代码 3 处）：即使已迁移环境变量，历史提交中的密钥仍需轮换
- **AI 端点无速率限制**：`rewrite-service` 与后续新增 AI 端点存在成本与滥用风险
- **缺少静态检查层**：无 ESLint 导致未使用变量、隐式 any 之外的可疑模式无自动拦截

## Implications for the Proposed Writing Coach Feature
- 新增写作辅导服务应沿用现有分层、`userId` 作用域与 LLM 防御式集成模式，可直接复用 `llm-client`
- 由于 AI 端点普遍缺少限流，新功能引入前应明确是否补齐速率/配额控制，避免放大既有风险
- 新增服务需配套服务层单测与路由授权边界测试，以匹配现有测试约定
- UI 自动化不可靠意味着新页面的验收需要以 API 层测试 + 人工浏览器验收为主
