# System Architecture

## System Overview
系统由 React 单页前端、Node.js/Express API、SQLite 本地数据层及外部 AI/语音服务构成。认证后所有学习数据 API 均需要有效会话；服务端将用户身份注入请求上下文，并将所有业务查询限制在该用户范围内。

## Architecture Diagram

```mermaid
flowchart LR
  User[学习者] --> UI[React 前端]
  UI --> API[Express API]
  API --> Auth[认证和同源保护]
  API --> Learning[课程词汇复习统计服务]
  API --> AI[AI 学习服务]
  Learning --> DB[(SQLite)]
  AI --> DB
  AI --> LLM[DeepSeek 或火山方舟]
  API --> TTS[语音服务]
```

## Text Alternative
学习者在 React 前端完成课程、词汇、复习、统计和设置操作。前端通过同源 Express API 请求数据。Express 在验证会话和请求来源后，调用课程、词汇、复习、阅读辅助、AI 与语音服务。业务数据存入 SQLite；AI 服务可读取用户词汇上下文并调用 DeepSeek 或火山方舟。

## Components

| Component | Type | Responsibilities | Dependencies |
| --- | --- | --- | --- |
| `frontend` | Application | React 路由、受保护页面、阅读器、学习交互 | React、React Router、同源 API |
| `backend/src/server.ts` | API host | 安全头、JSON 限制、用户上下文、同源校验、受保护路由和惰性路由加载 | Express、认证中间件、路由 |
| Authentication | Service | 首位管理员、会话、用户/角色、请求用户上下文 | SQLite、HttpOnly Cookie 或 Bearer token |
| Lesson and import services | Service | 导入文本/文件、保存课程、生成 token、删除和查询课程 | Tokenizers、SQLite |
| Vocabulary and review services | Service | 词汇等级、释义、上下文、间隔复习 | SQLite |
| Reading-aid and immersion services | Service | 根据词汇等级计算阅读辅助，生成/保存目标语言释义 | Token 数据、词汇、LLM |
| AI learning services | Service | 词组扫描、认知极简改写；拟扩展为写作辅导 | 共享 LLM 客户端、课程、词汇、SQLite |
| Shared LLM client | Client | DeepSeek 优先、火山方舟备用、超时、用量与错误汇总 | 环境变量、Fetch API |
| SQLite database | Data store | 按用户隔离的持久化学习数据 | better-sqlite3 |

## Data Flow: Existing AI Course Simplification

```mermaid
sequenceDiagram
  participant U as 学习者
  participant F as React 阅读器
  participant A as Express API
  participant S as 改写服务
  participant D as SQLite
  participant L as LLM 提供方

  U->>F: 选择认知极简
  F->>A: POST 课程简化请求
  A->>S: 传入课程标识和会话用户
  S->>D: 查询归属课程与 Level 3+ 词
  S->>L: 发送目标语言提示和受限材料
  L-->>S: 返回改写内容
  S->>D: 创建新的课程和 token
  S-->>A: 返回新课程摘要
  A-->>F: 201 或复用结果
```

## Text Alternative: Existing AI Course Simplification
用户从阅读器发起认知极简请求。后端用当前会话用户查询其课程及 Level 3+ 词汇，向 LLM 发送目标语言提示和被标签化的课程材料。服务将结果保存为一门新课程并返回，原课程保留不变。

## Integration Points
- **LLM**：DeepSeek OpenAI-compatible API，失败时转至火山方舟；密钥仅从环境变量读取。
- **语音**：后端语音生成和缓存，前端负责播放与跟读体验。
- **数据库**：本地 SQLite 文件，经 `better-sqlite3` 同步访问。
- **浏览器存储**：阅读辅助与极简模式等局部 UI 偏好使用 LocalStorage。

## Infrastructure
未发现 CDK、Terraform、CloudFormation、容器编排或云部署模板。应用以本地 Node.js/SQLite 方式运行；桌面运行路径由现有 Electron 相关文件补充。