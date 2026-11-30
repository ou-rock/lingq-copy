# shell —— langRock 统一网关

> **定位**：langRock 的**唯一入口**。默认 `:4310`，生产模式**单一进程**承载全部三个模块：
> 进程内挂载 reader（`/reader`）与 course（`/course`），门户在 `/`，跨模块统一能力在 `/api/v1/*`。
> 依赖：Node 22+、Express 5（本包自带）、`@langrock/shared`（workspace 内 `file:` 依赖）。
> 架构背景见 [`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)。

```
浏览器 ──► http://127.0.0.1:4310（唯一 origin）
             ├── /            门户 portal.html
             ├── /reader/*    reader 模块（进程内挂载 dist / dev 代理）
             ├── /course/*    course 模块（进程内挂载其 Express app）
             ├── /api/v1/*    跨模块统一能力（7 条契约路由）
             ├── /api/bridge/* legacy 别名（下一版移除）
             ├── /health      健康检查
             └── /shared/theme.js  共享设计令牌
```

---

## 1. 启动

### 1.1 dev（开发态：reader 热更新 + course 与生产同路径）

```bash
# 推荐：在仓库根目录一条命令拉起全部（reader-api :3001 + reader-web :5173 + shell :4310）
npm run dev

# 只起其中一个
npm run dev -- --only shell           # 只要网关（其余手工起）
npm run dev -- --skip reader-api      # 除 reader 后端外全部
```

`npm run dev`（`scripts/dev-all.mjs`）实际做的事：

| 服务 | 地址 | 命令 | 环境 |
| --- | --- | --- | --- |
| `reader-api` | :3001 | `npm run dev:backend --prefix apps/lingq`（ts-node-dev） | — |
| `reader-web` | :5173 | `npm run dev:frontend --prefix apps/lingq`（Vite，`base: '/reader/'`） | — |
| `shell` | :4310 | `npm run dev:shell --prefix shell`（即 `node server.mjs`） | `LANGROCK_DEV=1` |

日志带 `[reader-api]` / `[reader-web]` / `[shell]` 前缀；任一子进程退出 → 全部停；Ctrl+C → 全部停。

单独起网关（等效于 dev 编排里的 shell 那一项）：

```bash
LANGROCK_DEV=1 npm run dev --prefix shell      # → http://127.0.0.1:4310
```

### 1.2 prod（生产态：单一进程）

```bash
# 在仓库根目录
npm start                # 先构建 reader（后端 tsc + 前端 vite build），再只起 shell 一个进程
npm start -- --skip      # 跳过构建，直接用已有产物起（缺产物会列清单并 exit 1）

# 或直接起网关（产物已就绪时）
npm start --prefix shell # → http://127.0.0.1:4310
```

生产模式由 `scripts/start-all.mjs` 编排：`npm run build` → `npm run start --prefix shell`，
全程只有一个 Node 进程。启动日志会明确 reader 的接入方式：

```
langRock 已启动: http://127.0.0.1:4310
  reader 阅读沉浸  /reader   进程内挂载 dist        # 或：dev 代理（api→…，web→…）
                                          # 或：⚠ reader dist 未构建（请先 npm run build）
  course 互动课程  /course   进程内挂载
  统一 API         /api/v1/* （旧 /api/bridge/* 别名兼容中）
```

> 字幕转课依赖 reader 的后端构建产物。今日复习通过 HTTP 并行读取 reader 和 course，两边的可用性分别由响应中的 `sources` 标明。

### 1.3 Windows 一键

```powershell
.\start.ps1              # 首次自动 npm run setup，再 npm run dev
.\start.ps1 -SkipSetup   # 跳过安装直接起
```

---

## 2. 端点表

### 2.1 跨模块统一能力 `/api/v1/*`（契约路由，本体在 `packages/shared/contract.js`）

> 逐端点规范（错误码表、legacy 映射表）见 [`docs/API.md`](../docs/API.md)，与本表同源。

| 方法 | 路径 | 用途 | 关键参数 | 失败 code |
| --- | --- | --- | --- | --- |
| GET | `/api/v1/meta` | 平台元信息：名称、`apiVersion`、`MODULES`、**契约路由表**、语种清单 | — | — |
| GET | `/api/v1/status` | 双模块健康与能力矩阵（shell/reader/course + reader dist 接入状态） | — | — |
| GET | `/api/v1/dashboard` | 统一仪表盘：reader 登录态与分语种统计/待复习数 + course 连续学习/完成课数/待复习 | Cookie（reader 会话透传） | — |
| GET | `/api/v1/review/today` | 统一今日复习：按 `bySource` 汇总，`complete` 指示是否已取得全部来源 | `courseId`（ja/de/zh，默认 ja） | `UNSUPPORTED_COURSE`、`REVIEW_UNAVAILABLE` |
| POST | `/api/v1/import/youtube` | 将字幕导入当前成员的阅读课程，返回阅读器链接 | 阅读器登录会话；body：`video`（ID 或链接，必填）、`courseId`、`mode`（`srt`\|`text`，默认 `srt`） | `VIDEO_REQUIRED` / `UNSUPPORTED_COURSE` / `LOGIN_REQUIRED`(401) / `NO_TRANSCRIPT`(422) / `IMPORT_FAILED` |
| POST | `/api/v1/tts` | 统一语音合成（course 侧 StepFun，reader 侧 msedge 兜底） | body：`text`（必填）、`lang`（默认 `ja-JP`）、`speed`（默认 1） | `TEXT_REQUIRED` / `TTS_FAILED`(附 `fallback:'browser'`) / `TTS_UPSTREAM`(502) |
| GET | `/api/v1/search` | YouTube 语料搜索（course 字幕语种富化，仅带字幕） | `q`（必填）、`courseId`、`limit`（1–24，默认 12） | `Q_REQUIRED` / `SEARCH_UPSTREAM`(502) |

```bash
# 元信息 / 健康
curl -s http://127.0.0.1:4310/api/v1/meta   | head
curl -s http://127.0.0.1:4310/api/v1/status

# YouTube → reader 课程
curl -s -X POST http://127.0.0.1:4310/api/v1/import/youtube \
  -b reader-cookies.txt \
  -H 'content-type: application/json' \
  -d '{"video":"https://www.youtube.com/watch?v=vfWutJ6CVWk","courseId":"ja","mode":"srt"}'
# → { ok, lesson:{ id, title, language, url:"/reader/lessons/…" },
#     source:{ videoId, title, lang, sentences, cached }, flow:"course-transcript → srt → reader-import" }

# 统一今日复习（reader + course 聚合）
curl -s 'http://127.0.0.1:4310/api/v1/review/today?courseId=ja'

# 统一发音（返回音频字节）
curl -s -X POST http://127.0.0.1:4310/api/v1/tts \
  -H 'content-type: application/json' -d '{"text":"こんにちは","lang":"ja-JP"}' -o out.mp3
```

### 2.2 legacy 别名 `/api/bridge/*`（**下一版移除，勿在新代码里用**）

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/bridge/status` | 308 → `/api/v1/status` |
| GET | `/api/bridge/review-today` | 308 → `/api/v1/review/today?<原 query>` |
| GET | `/api/bridge/search` | 308 → `/api/v1/search?<原 query>` |
| POST | `/api/bridge/tts` | 直接复用 `/api/v1/tts` 同一处理函数 |
| POST | `/api/bridge/youtube-lesson` | 直接复用 `/api/v1/import/youtube` 同一处理函数 |

### 2.3 非版本化与其他

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| GET | `/health` | `{ "status": "ok", "app": "langrock" }`（不版本化，探活用） |
| GET | `/` | 门户 `shell/public/portal.html`（导航 + 仪表盘 + 三个融合功能面板） |
| GET | `/shared/theme.js` | `packages/shared/theme.js` 原文（门户 `<script src="/shared/theme.js">` + `applyTheme()` 注入 `--lr-*` CSS 变量） |
| 任意 | 未匹配路径 | 404 `{ "error": { "code": "NOT_FOUND", "message": "not found", "path": "…" } }` |

### 2.4 模块自有端点（经网关访问，非本包实现）

| 前缀 | 实际后端 | 示例 |
| --- | --- | --- |
| `/reader/api/*` | reader（原 LingQ）Express app | `/reader/api/auth/me`、`/reader/api/lessons`、`/reader/api/stats/japanese`、`/reader/api/review/japanese/count` |
| `/reader/*`（页面） | reader 前端产物（prod：`frontend/dist` + SPA fallback；dev：Vite :5173） | `/reader/lessons/123` |
| `/course/api/*` | course（原 Immerso）Express app | `/course/api/courses`、`/course/api/progress`、`/course/api/review/due`、`/course/api/library/transcript`、`/course/api/tts` |
| `/course/*`（页面） | course 前端（`apps/immerso/public`） | `/course/#/review` |

> reader 的登录态通过 **Cookie 透传**：shell 的 `/api/v1/dashboard` 用 `selfJSON('/reader/api/auth/me', { cookie })`
> 调自己，不持有会话，也不代理登录。

---

## 3. 挂载规则

| 路径 | prod（`LANGROCK_DEV` 未设） | dev（`LANGROCK_DEV=1`） |
| --- | --- | --- |
| `/reader` | `require(apps/lingq/backend/dist/server.js).default`（Express 4 app）进程内挂载；dist 缺失则跳过该挂载并记录错误 | `/reader/api` → 代理 :3001；`/reader` 其余 → 代理 :5173 |
| `/reader` 静态 | `express.static(apps/lingq/frontend/dist, { index:false })` | 由 Vite 自己伺服 |
| `/reader/{*path}` | `GET` 回退 `frontend/dist/index.html`（SPA） | 由 Vite 自己处理 |
| `/course` | 懒加载 `createRequire(...)(apps/lingq/backend/dist/course/app.js).createCourseApp()`，Promise 只建一次，之后进程内挂载。course 服务端已并入 reader 后端 | **与 prod 完全相同**（不单独占端口） |
| `/css` `/js` `/icons` | 静态 ← `apps/immerso/public/{css,js,icons}`（course 的 index.html 用根绝对路径引用，必须在根路径别名） | 同左 |
| `/data` | 静态 ← `apps/immerso/content/`（课程/对话/词库 JSON，只读内容资源） | 同左 |
| `/shared` | 静态 ← `apps/immerso/shared/`（`difficulty.js`，前后端共用代码） | 同左 |
| `/manifest.webmanifest` | 从课程发布清单生成，将启动地址、作用域和快捷方式映射到 `/course/` | 同左 |
| `/sw.js` `/index.html` | `sendFile` ← `apps/immerso/public/`（课程离线导航回退到 `/index.html`） | 同左 |
| `/api/v1` | `express.Router()` 挂 7 条契约路由 | 同左 |
| `/api/bridge` | legacy Router（308 + 复用函数） | 同左 |
| `/` | `express.static(shell/public)` + `/` → `portal.html` | 同左 |

**全局中间件顺序**（`createApp()` 内）：`disable('x-powered-by')` → 安全响应头 → `express.json({limit:'1mb'})`
→ course 挂载与根别名 → reader 挂载 → `/api/v1` → `/api/bridge` → `/health` → `/shared/theme.js`
→ 门户静态 → 404 信封。

安全响应头（所有响应）：`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、`Referrer-Policy: no-referrer`。

---

## 4. dev 代理规则

`shell/lib/proxy.mjs` 提供两个函数，**仅 dev 分支使用**（`if (DEV) … else …`，生产完全不经过）：

```js
app.use('/reader/api', devProxy({ target: READER_API, rewrite: (p) => p.replace(/^\/reader/, '') }));
app.use('/reader',     devProxy({ target: READER_WEB }));
// 监听就绪后：server.on('upgrade', devUpgradeProxy(READER_WEB));   // Vite HMR
```

| 规则 | 说明 |
| --- | --- |
| 前缀剥离 | `/reader/api/*` 代理到 :3001 时**去掉 `/reader` 前缀**（`:4310/reader/api/lessons` → `:3001/api/lessons`）；其余 `/reader/*` **原样**转发到 :5173 |
| 注册顺序 | `/reader/api` 先注册，命中后不再落入后面的 `/reader` 规则 |
| 方法/头/体 | 原样透传，仅把 `host` 改写为上游 |
| WebSocket | `devUpgradeProxy` 手工转发 upgrade（Vite HMR 靠它）；上游出错直接 `socket.destroy()` |
| 失败语义 | 上游不可达 → `502 { "error": { "code": "UPSTREAM_UNREACHABLE", "message": "开发代理目标不可达：<target>（…）" } }`；响应头已发出则断流 |

排障：`:4310/reader` 报 `UPSTREAM_UNREACHABLE` → 检查 `reader-web`(:5173) 是否起来；
`:4310/reader/api/*` 报同样错 → 检查 `reader-api`(:3001)。

---

## 5. 契约自检

```bash
node shell/lib/contract-check.mjs     # 在仓库根目录执行
```

做什么：`createApp()` 监听随机端口（`listen(0)`）+ `setShellBase()` 指向该端口，
然后逐条遍历 `@langrock/shared` 的 `contract.ROUTES`，用表里的 method 实发一次请求。

判定：**404 = 失败**（「改了契约忘了注册」或「注册了没写进契约」都会被抓）；非 404 均算通过
（POST 带 `{}` body 回 400 属预期的参数校验失败，说明路由已注册）。

```text
✓ GET  /api/v1/meta → 200
✓ GET  /api/v1/status → 200
✓ GET  /api/v1/dashboard → 200
✓ GET  /api/v1/review/today → 200
✓ POST /api/v1/import/youtube → 400
✓ POST /api/v1/tts → 400
✓ GET  /api/v1/search → 400

契约自检通过：7 条 /api/v1 路由全部注册
```

失败时 stderr 列出每条 `✗ METHOD path → 原因` 并 `exit 1`。它由 `scripts/test-all.mjs` 作为第三套测试调用，
所以 `npm test` 会一并覆盖（reader vitest + course `node --test` + 本自检）。

**新增 `/api/v1` 路由的顺序**：先在 `packages/shared/contract.js` 的 `ROUTES` 追加 →
再在 `shell/server.mjs` 的 `v1` Router 注册 → 跑本自检确认非 404。跨模块调用一律复用既有三个通道
（`selfJSON()` / `immerso.*` / `lingq*`），不要新造 HTTP 客户端。

---

## 6. 环境变量

| 变量 | 默认 | 作用 |
| --- | --- | --- |
| `LANGROCK_PORT` | `4310` | 网关监听端口（未设时回退读 `BRIDGE_PORT`，兼容旧配置） |
| `LANGROCK_DEV` | 未设（即 prod） | 设为 `1` 进入 dev 模式：`/reader/api` 代理 :3001、其余 `/reader` 代理 :5173，并挂 WebSocket 升级代理；不设则进程内挂载 reader dist |
| `READER_API_URL` | `http://127.0.0.1:3001` | dev 模式下 `/reader/api` 的代理目标（自动剥离 `/reader` 前缀） |
| `READER_WEB_URL` | `http://127.0.0.1:5173` | dev 模式下其余 `/reader/*` 与 WebSocket(HMR) 的代理目标 |
| `IMMERSO_URL` | 未设 | course 客户端基址。**未设 = 自引用** `http://127.0.0.1:<LANGROCK_PORT>/course`（进程内挂载，生产与 dev 通用）；**设了 = 指向独立部署的 course 实例**，此时不加 `/course` 前缀，便于单独开发/调试 course |

```bash
# 例：换端口启动（course 由网关进程内挂载，无需再指外部实例）
LANGROCK_PORT=8080 npm start --prefix shell
```

派生/内部变量（一般不用手动设）：

- `SELF_BASE`：进程内自引用基址，默认按 `LANGROCK_PORT` 推断，**监听确定后由 `setShellBase()` 修正**
  （测试用随机端口时也靠它），同时同步 course 客户端基址。
- `LINGQ_DATA_DIR`：reader 运行期状态目录的整体覆写入口。**未设置时**由
  `backend/src/runtime-paths.ts` 按相对模块位置解析到 `<repo>/var/reader/`，与 cwd 无关；
  Electron 打包版由 `desktop/main.cjs` 显式设为 `userData/data`（打包目录只读）。
  默认值不再是 `process.cwd()/data`——那会让同一份代码在不同启动目录下建出不同的库。

---

## 7. 排障速查

| 现象 | 原因 | 处理 |
| --- | --- | --- |
| 启动日志 `⚠ reader dist 未构建` | `apps/lingq/backend/dist/server.js` 或 `apps/lingq/frontend/dist` 缺失 | `npm run build`（或 `npm start` 不带 `--skip`） |
| `/reader` 白屏但 `/reader/api/*` 正常 | 前端产物缺失或 SPA fallback 没命中 | 重新 `npm run build:frontend --prefix apps/lingq` |
| `/api/v1/import/youtube` 报 `reader 服务不可用（dist 未构建？）` | 同第一行；dev 模式同样需要 reader dist | 先构建 reader 后端 |
| `IMPORT_FAILED` 且 message 含 `course 4xx/502` | course 侧字幕端点失败（无字幕/上游异常） | 换 `video`；看 `/api/v1/status` 的 `course` 段 |
| `/course` 页面能开但样式/图标 404 | course 资产走根绝对路径，根别名静态被改 | 恢复 `/css /js /icons /data /shared /sw.js /index.html` 别名 |
| 契约自检红（某条 404） | 契约与实现脱节 | 按 §5 顺序补注册或补 ROUTES |
| dev 下 HMR 不生效 | WebSocket 升级代理没挂（非 dev 模式本就不挂） | 确认 `LANGROCK_DEV=1` 且从 `scripts/dev-all.mjs` 启动 |

---

## 8. 目录

```text
shell/
├── server.mjs                 # 网关本体：createApp() + 挂载 + /api/v1 + legacy 别名 + 门户
├── lib/
│   ├── contract-check.mjs     # 契约守门测试（遍历 shared.contract.ROUTES 实发请求）
│   ├── immerso-client.mjs     # course 客户端（默认自引用 /course；IMMERSO_URL 可指向独立实例）
│   ├── lingq-bridge.mjs       # reader 桥接：require dist 服务 + LINGQ_DATA_DIR 固定 + 分词器初始化
│   ├── proxy.mjs              # dev 代理 + WebSocket 升级转发（仅 dev）
│   └── srt.mjs                # 字幕句子 → SRT / 纯文本
├── public/portal.html         # 门户页（/shared/theme.js 设计令牌 + /api/v1 三面板）
└── package.json               # langrock-shell：express ^5.1.0 + @langrock/shared（file:）
```

相关：[`docs/ARCHITECTURE.md`](../docs/ARCHITECTURE.md)（架构与数据流）·
[`packages/shared/contract.js`](../packages/shared/contract.js)（契约本体）·
[`scripts/dev-all.mjs`](../scripts/dev-all.mjs)、[`scripts/start-all.mjs`](../scripts/start-all.mjs)（编排）。
