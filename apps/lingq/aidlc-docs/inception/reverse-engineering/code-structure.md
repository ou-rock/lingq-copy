# Code Structure

## Build System
- **Type**: npm workspaces by convention, with independently installable `frontend` and `backend` packages.
- **Backend**: TypeScript compilation through `tsc`; Vitest in single-run mode.
- **Frontend**: TypeScript project build plus Vite production bundle; Vitest in single-run mode.
- **Desktop/support**: workspace scripts and source files support local desktop packaging and startup.

## Module Hierarchy

```text
frontend/src
|- auth/                 登录状态与受保护路由
|- api/client.ts         同源 API 契约与请求封装
|- pages/                课程、阅读器、复习、统计、设置等页面
|- components/Reader/    阅读、词卡、阅读辅助和顶栏组件
|- components/Layout/    应用壳、侧栏与移动导航
`- utils/                TTS、主题、极简模式等前端工具

backend/src
|- server.ts             Express 安全和路由装配
|- routes/               HTTP 参数校验和响应映射
|- services/             业务逻辑、LLM 和数据操作
|- db/                   SQLite 初始化、迁移和 schema
|- middleware/auth.ts    会话与同源保护
|- tokenizers/           各语种的分词实现
`- parsers/              SRT、ASS、EPUB 等输入解析
```

## Key Modules Relevant to the Proposed Writing Coach

| File | Purpose | Relevance |
| --- | --- | --- |
| `backend/src/services/llm-client.ts` | 提供带超时和供应商故障转移的聊天调用 | 直接复用为写作反馈模型调用边界 |
| `backend/src/services/rewrite-service.ts` | 查询用户已知词，安全地调用 LLM，并生成新课程 | 复用已知词、目标语言提示、输入限制和错误语义 |
| `backend/src/services/immersion-service.ts` | 生成受 Level 3+ 约束的目标语言释义 | 定义“目标语言思维”的现有产品语义 |
| `backend/src/services/phrase-scanner-service.ts` | 请求/解析/校验结构化 LLM 输出 | 复用输出 JSON 验证和提示注入隔离思路 |
| `backend/src/routes/lessons.ts` | 导入、查询、删除和课程 AI 路由 | 可借鉴请求参数与课程归属检查模式 |
| `backend/src/middleware/auth.ts` | 提取会话用户、拒绝跨站状态变更和未登录请求 | 新 API 必须运行在该保护边界内 |
| `frontend/src/App.tsx` | 受保护 SPA 路由 | 增加写作页的路由入口 |
| `frontend/src/components/Layout/Sidebar.tsx` | 共享主导航 | 新用户功能入口的导航位置 |
| `frontend/src/api/client.ts` | 前端 API 类型和错误转换 | 新写作请求/响应的统一契约位置 |
| `frontend/src/pages/ReaderPage.tsx` | 课程内 AI 行为和状态管理 | 可选的“基于本课练写”入口参考 |

## Design Patterns
- **Route/service separation**：路由校验 HTTP 输入并映射状态码；服务执行业务逻辑与数据操作。
- **Current-user scoping**：服务接收由会话派生的 `userId`，不从请求正文信任用户标识。
- **Lazy router loading**：真实服务器将重量级路由延迟加载，以改善认证壳启动速度。
- **Provider failover**：共享 LLM 客户端按顺序尝试已配置供应商。
- **Defensive LLM integration**：使用标签包围非可信材料、长度上限、结构化输出解析和数量限制。
- **User-preserving AI creation**：现有 AI 改写创建新课程，不覆盖原始学习材料。

## Critical Dependencies

| Dependency | Declared Version | Usage |
| --- | --- | --- |
| React | ^18.3.0 | 前端 UI 与页面组件 |
| react-router-dom | ^7.18.2 | 客户端受保护路由 |
| Express | ^4.21.0 | HTTP API 与中间件 |
| better-sqlite3 | ^11.10.0 | 本地关系数据存储 |
| Vitest | ^2.1.0 | 前后端单元和集成测试 |
| fast-check | ^3.23.0 | 纯函数与业务规则属性测试 |
| kuromoji / jieba-wasm | ^0.1.2 / ^2.2.0 | 日语和粤语分词 |

## Existing Test Conventions
服务测试使用隔离临时 SQLite 文件和 stubbed `fetch`；路由测试使用 Supertest；授权测试确认未认证请求为 401、跨用户数据不可访问或触发 AI 操作。前端测试使用 Vitest 和路由/静态渲染验证，前端生产构建同时执行 TypeScript 校验。