# Component Inventory

## Application Packages

| Package | Purpose |
| --- | --- |
| `frontend` | React/Vite 学习单页应用，含登录、课程、阅读器、词汇、复习、统计、发现、设置与账号页面。 |
| `backend` | Express/TypeScript API、SQLite 业务存储、导入/分词、学习服务、AI 集成、TTS 与桌面支持。 |

## Major Backend Components
- `routes/`：认证、课程、词汇、复习、统计、设置、语音、发现和阅读辅助 HTTP 路由。
- `services/`：认证、课程、导入、词汇、复习、统计、词典、阅读辅助、沉浸、LLM、改写、词组扫描和语音业务服务。
- `db/`：schema、数据库生命周期和迁移。
- `middleware/`：会话用户加载、认证与同源保护。
- `tokenizers/`：日语、粤语、德语、意大利语、韩语 tokenization。
- `parsers/`：SRT、ASS、EPUB 解析。

## Major Frontend Components
- `pages/`：受保护业务页面和登录页面。
- `components/Reader/`：文章区、词卡、顶栏、阅读辅助面板、视图切换。
- `components/Layout/`：桌面壳、侧栏、移动底栏。
- `api/client.ts`：共享 API 请求与类型。
- `auth/`：认证状态和路由保护。

## Infrastructure Packages
没有独立云基础设施包。部署为本地 Node.js 进程和 SQLite；可选桌面封装由工作区文件支持。

## Shared Packages
没有单独发布的共享 package。共享逻辑在各应用的 TypeScript 模块内复用，尤其是后端服务层和前端 API client。

## Test Packages
没有单独测试 package。测试与源模块共置：后端包含服务、路由、数据库、解析与认证边界测试；前端包含页面/组件/API 行为测试。

## Total Count
- **Application Packages**: 2
- **Infrastructure Packages**: 0
- **Standalone Shared Packages**: 0
- **Standalone Test Packages**: 0
- **Primary Source Components**: 20+ service/route/UI feature areas