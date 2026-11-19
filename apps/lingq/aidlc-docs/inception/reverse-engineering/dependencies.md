# Dependencies

## Internal Dependencies

```mermaid
flowchart TD
  Root[root workspace lingq-language-learner]
  FE[frontend lingq-frontend]
  BE[backend lingq-backend]
  Desktop[desktop Electron shell]
  Root --> FE
  Root --> BE
  Desktop --> BE
  Desktop --> FE
  FE -->|同源 HTTP 调用| BE
```

## Text Alternative
根 workspace 声明 `backend` 与 `frontend` 两个 npm workspace，并额外承载桌面封装所需的运行时依赖与 electron-builder 配置。前端在运行时通过同源 HTTP 调用后端 API，不存在编译期依赖。Electron 壳在打包时同时消费 `backend/dist` 与 `frontend/dist` 产物。

### root workspace depends on backend and frontend
- **Type**: Build / Runtime
- **Reason**: 统一提供 `dev:*`、`build:*`、`test:*` 与 `desktop:*` 脚本入口，并为 Electron 打包收集两端产物。

### desktop shell depends on backend and frontend build output
- **Type**: Runtime (packaging)
- **Reason**: `build.files` 中显式包含 `backend/dist/**/*.js`、`backend/dist/**/*.sql` 与 `frontend/dist/**/*`；`better-sqlite3` 与两端产物通过 `asarUnpack` 解包以支持原生模块加载。

### frontend depends on backend
- **Type**: Runtime only（无编译期引用）
- **Reason**: `frontend/src/api/client.ts` 以同源相对路径调用 `/api/*`，所有学习数据均来自后端。契约变化需要前后端同步修改，但不产生构建耦合。

## External Dependencies

### Backend runtime

| Dependency | Declared | Installed | License | Purpose |
| --- | --- | --- | --- | --- |
| express | ^4.21.0 | 4.22.2 | MIT | HTTP API、中间件、路由 |
| better-sqlite3 | ^11.10.0 | 11.10.0 | MIT | 同步 SQLite 访问（原生模块，Electron 需 rebuild） |
| cors | ^2.8.5 | 2.8.6 | MIT | 跨域策略配置 |
| multer | ^1.4.5-lts.1 | 1.4.5-lts.2 | MIT | 导入文件的内存型上传处理 |
| jszip | ^3.10.1 | 3.10.1 | MIT OR GPL-3.0-or-later | EPUB/ZIP 内容解包 |
| kuromoji | ^0.1.2 | 0.1.2 | Apache-2.0 | 日语分词词典与分析 |
| jieba-wasm | ^2.2.0 | 2.4.0 | MIT | 中文/粤语分词 |
| uuid | ^10.0.0 | 14.0.1（根 hoist） | MIT | 课程、token、会话等标识符生成 |

### Frontend runtime

| Dependency | Declared | Installed | License | Purpose |
| --- | --- | --- | --- | --- |
| react | ^18.3.0 | 18.3.1 | MIT | 组件化 UI |
| react-dom | ^18.3.0 | 18.3.1 | MIT | DOM 渲染 |
| react-router-dom | ^7.18.2 | 7.18.2 | MIT | 客户端路由与受保护路由 |
| qrcode | ^1.5.4 | 1.5.4 | MIT | 局域网访问二维码生成 |

### Root-level runtime (shared with desktop and backend services)

| Dependency | Declared | License | Purpose |
| --- | --- | --- | --- |
| @mozilla/readability | ^0.6.0 | Apache-2.0 | 网页导入正文抽取 |
| jsdom | ^29.1.1 | MIT | 网页导入的 DOM 解析环境 |
| iconv-lite | ^0.4.24 | MIT | 字幕/文本编码转换 |
| dotenv | ^16.4.7 | MIT | 本地环境变量加载（含 LLM API key） |
| https-proxy-agent | ^7.0.6 | MIT | 出网代理支持 |
| msedge-tts | ^2.0.7 | MIT | TTS 音频生成 |

### Build and test tooling

| Dependency | Declared | Installed | License | Purpose |
| --- | --- | --- | --- | --- |
| typescript | ^5.7.0 | 5.9.3 | Apache-2.0 | 前后端类型检查与编译 |
| vite | ^6.0.0 | 6.4.3 | MIT | 前端 dev server 与生产构建 |
| vitest | ^2.1.0 | 2.1.9 | MIT | 前后端测试运行器 |
| fast-check | ^3.23.0 | 3.23.2 | MIT | 纯函数与业务规则的属性测试 |
| ts-node-dev | ^2.0.0 | — | MIT | 后端开发期热重启 |
| electron | ^36.9.5 | — | MIT | 桌面运行时 |
| electron-builder | ^26.15.3 | — | MIT | 桌面安装包与便携版打包 |
| @electron/rebuild | ^4.2.0 | — | MIT | 为 Electron ABI 重建 better-sqlite3 |

## External Service Dependencies (non-package)

| Service | Interface | Configuration | Failure Behavior |
| --- | --- | --- | --- |
| DeepSeek | OpenAI-compatible chat completions | `DEEPSEEK_API_KEY` + 可选模型标识 | 首选供应商；失败转 ARK |
| 火山方舟 ARK | OpenAI-compatible chat completions | `ARK_API_KEY` + 可选模型标识 | 备用供应商；全部失败时服务抛错，路由映射 502 |
| Microsoft Edge TTS | `msedge-tts` 客户端 | 无密钥；本地音频缓存目录 | 生成失败时前端降级为无音频 |

## Dependency Observations Relevant to New Work
- 新增 AI 写作辅导应复用 `llm-client` 的供应商容错与超时策略，无需引入新的 LLM SDK 依赖。
- `uuid` 在 `backend/package.json` 声明为 `^10.0.0`，实际解析到根 workspace hoist 的 `14.0.1`。当前代码仅使用 `v4`，运行行为未受影响，但版本声明与实际安装不一致属于既有技术债。
- 已记录的 `react-router` / `react-router-dom` 2 项 high 级安全公告尚未处置（见 `aidlc-state.md` 2026-08-03 记录）。
