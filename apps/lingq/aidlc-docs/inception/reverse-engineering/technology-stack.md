# Technology Stack

## Programming Languages
- **TypeScript**：前端 UI、后端 API、服务与测试。
- **JavaScript / MJS**：构建辅助脚本与种子脚本。
- **SQL**：SQLite schema 和迁移逻辑。

## Frameworks and Libraries

| Technology | Declared Version | Purpose |
| --- | --- | --- |
| React | ^18.3.0 | 前端组件化 UI |
| React Router DOM | ^7.18.2 | 客户端路由和认证保护 |
| Vite | ^6.0.0 | 前端开发与生产构建 |
| Express | ^4.21.0 | 后端 REST API 与中间件 |
| better-sqlite3 | ^11.10.0 | SQLite 访问 |
| kuromoji | ^0.1.2 | 日语分词 |
| jieba-wasm | ^2.2.0 | 粤语/中文分词 |
| JSZip | ^3.10.1 | EPUB/ZIP 内容处理 |
| multer | ^1.4.5-lts.1 | 内存型导入上传处理 |
| uuid | ^10.0.0 | 标识符生成 |

## AI and External Integration
- **DeepSeek**：首选 OpenAI-compatible chat completion endpoint。
- **火山方舟**：LLM 故障转移供应商。
- **环境变量**：`DEEPSEEK_API_KEY`、`ARK_API_KEY` 和可选模型标识；密钥不进入前端或数据库。
- **TTS**：后端生成和本地缓存，前端播放。

## Build Tools
- **TypeScript** ^5.7.0：后端类型检查/编译，前端项目构建。
- **npm**：包脚本和依赖管理。
- **Vite**：前端 bundle 与预览。

## Testing Tools
- **Vitest** ^2.1.0：前后端测试运行器。
- **Supertest**：后端路由和认证边界集成测试。
- **fast-check** ^3.23.0：现有纯函数/规则的属性测试能力。

## Deployment Model
本地运行的前端开发/打包应用加 Node.js 后端；SQLite 数据文件和 TTS 缓存位于后端数据目录或由环境变量指定的位置。