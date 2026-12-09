# langRock 架构文档

> **产品**：langRock —— 阅读沉浸（reader，LingQ 血统）× 互动课程（course，Immerso 血统），一个入口。
> **当前形态**：单一 origin、生产单一进程、共享内核 `@langrock/shared`、契约先行。
> **代码基线**：`shell/server.mjs`、`packages/shared/*.js`、`scripts/*.mjs`、根 `package.json`（本文所有结论以这些文件为准）。
> **上位文档**：[`shell/README.md`](../shell/README.md)（网关操作手册）· [`docs/AGENT-GUIDE.md`](./AGENT-GUIDE.md)（协作纪律）。

---

## 0. 一句话架构

浏览器只面对 **一个 origin `http://127.0.0.1:4310`**；shell（`shell/server.mjs`，Express 5）是唯一网关，
**进程内挂载** reader 的构建产物（`/reader`）与 course 的 Express 应用（`/course`），
并把跨模块能力收敛在 `/api/v1/*`；跨两侧重复的语种、SRS、难度、主题、API 契约全部下沉到
`packages/shared`（`@langrock/shared`）这唯一事实源。

```
浏览器 ──► http://127.0.0.1:4310（唯一 origin）
             │
             ├── /            门户 portal.html（shell/public）
             ├── /reader/*    reader 模块：进程内 require backend/dist/server.js（Express 4 app）
             │                + frontend/dist 静态伺服 + SPA fallback
             ├── /course/*    course 模块：进程内 require backend/dist/course/app.js（Express 4 app）
             │                + 其根绝对路径资产（/css /js /icons /data /shared）在根路径别名伺服
             ├── /api/v1/*    跨模块统一能力（shell 实现，契约见 packages/shared/contract.js）
             ├── /api/bridge/*  legacy 别名 → /api/v1/*（一版本内移除）
             ├── /health      网关健康检查（不版本化）
             └── /shared/theme.js  共享内核主题令牌（浏览器 <script> 直载）
```

---

## 1. 单一进程拓扑

### 1.1 生产拓扑（prod，默认）

`npm start` → `scripts/start-all.mjs` → 先 `npm run build`（reader 后端 tsc + 前端 vite build）→
只起**一个**进程 `npm start --prefix shell`（即 `node shell/server.mjs`）。

```
                    ┌──────────────────────────────────────────────────────┐
                    │  shell 进程  :4310   Express 5（shell/server.mjs）    │
                    │                                                      │
                    │  安全头 + express.json(1mb) + 统一错误信封              │
                    │                                                      │
                    │  ┌───────────────┐  ┌───────────────┐  ┌───────────┐ │
                    │  │ /reader       │  │ /course       │  │ /api/v1   │ │
                    │  │ require dist  │  │ import app    │  │ 7 条契约  │ │
                    │  │ (Express 4)   │  │ (Express 5)   │  │ 路由      │ │
                    │  └──────┬────────┘  └──────┬────────┘  └─────┬─────┘ │
                    └─────────┼──────────────────┼─────────────────┼───────┘
                              │                  │                 │
              apps/lingq/backend/dist/server.js │      进程内自引用 fetch
              （SQLite：var/reader）        │      （selfJSON / immerso-client）
                                    apps/immerso/{server,public,shared,content}
                                    （运行期状态 → var/course/）
```

关键事实（`shell/server.mjs`）：

| 关注点 | 实现 | 位置 |
| --- | --- | --- |
| reader 挂载 | `createRequire(...)(READER_DIST_SERVER).default` 拿到的 Express 4 app，`app.use('/reader', (req,res,next)=>readerApp(req,res,next))`；加载失败只记录 `readerError`，不阻断进程启动 | server.mjs:103-123 |
| reader 静态 | `express.static(apps/lingq/frontend/dist, { index:false })` + `GET /reader/{*path}` 回退 `index.html`（SPA） | server.mjs:124-128 |
| course 挂载 | 懒加载 `createRequire(...)(dist/course/app.js).createCourseApp()`，Promise 只建一次；挂 `/course`。course 服务端已并入 reader 后端（src/course/），对外 URL 与无鉴权语义不变 | server.mjs:85-121 |
| course 资产 | 其 `index.html` 用根绝对路径引用，故在**根路径**别名伺服：`/css /js /icons`（← `apps/immerso/public/*`）、`/data`（← `apps/immerso/content/`，只读内容资源）、`/shared`（← `apps/immerso/shared/`，前后端共用代码）、`/manifest.webmanifest`、`/sw.js`、`/index.html` | server.mjs:87-99 |
| 进程内自调用 | `selfJSON()` 以 `SELF_BASE`（默认 `http://127.0.0.1:<PORT>`，监听确定后由 `setShellBase` 修正，测试随机端口也走这条）fetch 自己；15s 超时 | server.mjs:44-48, 133-141 |
| 安全 | `disable('x-powered-by')`、`X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、`Referrer-Policy: no-referrer` | server.mjs:56-62 |
| 404 | 统一 JSON 信封 `{ error: { code:'NOT_FOUND', ... } }` | server.mjs:394-396 |
| 测试探针 | `app.set('langrock.readerApp')` / `app.set('langrock.courseLoaded')` 暴露给契约自检测试 | server.mjs:399-400 |

> 三个 Express 实例同进程共存（shell 5.3 / reader dist 4.21 / course 5.3）不是问题：Express app 本身就是
> `(req,res,next)=>void` 函数，嵌套挂载不需要同一版本。但**版本分叉是既有事实**，见 §6 已知边界 B-3。

### 1.2 dev 拓扑（`LANGROCK_DEV=1`）

`npm run dev` → `scripts/dev-all.mjs` 起三个子进程（带 `[name]` 前缀日志，任一退出即全停，Ctrl+C 全停）：

| 服务 | 地址 | 命令 | 说明 |
| --- | --- | --- | --- |
| `reader-api` | :3001 | `npm run dev:backend --prefix apps/lingq` | ts-node-dev，仅 dev 需要 |
| `reader-web` | :5173 | `npm run dev:frontend --prefix apps/lingq` | Vite dev server，`base: '/reader/'` |
| `shell` | :4310 | `npm run dev:shell --prefix shell`（env `LANGROCK_DEV=1`） | 唯一入口 |

**course 在 dev 下与生产同一路径进程内挂载，不单独占端口**（这是 dev 与旧 `integration` 时代最大的区别）。

```
浏览器 :4310 ──► shell(LANGROCK_DEV=1)
                   ├── /course/*、根别名资产  → 进程内 import course app（与 prod 同路径）
                   ├── /reader/api/*        → devProxy → http://127.0.0.1:3001，rewrite 去掉 /reader 前缀
                   ├── /reader/*（其余）     → devProxy → http://127.0.0.1:5173（Vite）
                   └── WebSocket upgrade     → devUpgradeProxy → :5173（Vite HMR）
```

dev 代理规则（`shell/lib/proxy.mjs`）：

- `devProxy({ target, rewrite })`：裸 `http.request` 转发，保留方法/头/体，`host` 改写为上游；
  上游不可达时回 `502 { error: { code:'UPSTREAM_UNREACHABLE' } }`（已发送响应头则直接断流）。
- `devUpgradeProxy(target)`：把 `server.on('upgrade')` 手工转成上游 upgrade，双向 pipe —— Vite HMR 靠它活。
- 生产模式**完全不经过**这两个函数（server.mjs:115-129 的 `if (DEV) ... else ...` 分支）。

### 1.3 挂载规则总表

| 路径 | prod | dev | 归属 |
| --- | --- | --- | --- |
| `/` | `shell/public/portal.html` | 同左 | shell |
| `/reader/*` | 进程内 reader dist app + `frontend/dist` 静态 + SPA fallback | `/reader/api` → :3001；其余 → :5173 | reader |
| `/course/*` | 进程内 course app（懒加载） | 同左 | course |
| `/css /js /icons` | 静态 ← `apps/immerso/public/{css,js,icons}` | 同左 | course 资产 |
| `/data` | 静态 ← `apps/immerso/content/`（课程/对话/词库 JSON，只读内容资源） | 同左 | course 资产 |
| `/shared` | 静态 ← `apps/immerso/shared/`（`difficulty.js`，前后端共用代码） | 同左 | course 资产 |
| `/manifest.webmanifest` | 网关将独立课程清单的启动地址、作用域和快捷方式映射到 `/course/` | 同左 | course PWA |
| `/sw.js`、`/index.html` | `sendFile` ← `apps/immerso/public/` | 同左 | course PWA |
| `/api/v1/*` | shell 实现的 7 条契约路由 | 同左 | shell |
| `/api/bridge/*` | legacy 别名（308/同函数） | 同左 | shell（将移除） |
| `/health` | `{status:'ok', app:'langrock'}` | 同左 | shell |
| `/shared/theme.js` | `sendFile` ← `packages/shared/theme.js` | 同左 | shared |

---

## 2. 共享内核设计（`packages/shared`）

`@langrock/shared`：**纯 Node CJS、零运行时依赖、零构建**，由 `index.js` 聚合出口；
`index.d.ts` 手写类型声明（reader 的 TS 侧无需构建 shared 即可引用）。
npm workspaces 只含 `packages/shared` 与 `shell`；两个 app 各自用 `file:` 依赖指向它
（`apps/lingq/package.json`、`shell/package.json`）。

### 2.1 五个模块：职责与消费方

| 模块 | 职责（唯一事实源） | 关键导出 | 消费方 |
| --- | --- | --- | --- |
| `languages.js` | 统一语种注册表。`code`（course 侧 ja/de/zh）× `target`（reader 侧 japanese/german/cantonese）双向映射；取代融合前分散 5 处且互相不一致的定义（reader `TargetLanguage` 联合、旧桥 `LANG_MAP`、immerso 视图的 `SPEECH_LANG`/`LANG_LABEL`/`LANG_OPTIONS`、shell 的 `LANG_LABEL`、`courses.json` 的 courseId） | `LANGUAGES`、`TARGET_LANGUAGES`、`COURSE_TO_TARGET`、`TARGET_TO_COURSE`、`toTargetLanguage`、`toCourseCode`、`findLang`、`langLabel`、`speechLang`、`isCourseCode`、`isTargetLanguage` | `shell/server.mjs`（dashboard 三语种循环、review/today、import 校验）、`shell/lib/lingq-bridge.mjs`（`toLingqLang`）、`apps/lingq/backend/src/types/index.ts`（re-export 门面）、`shell/public/portal.html`（经 `/api/v1/meta` 下发） |
| `srs.js` | 统一 SRS 规范：Leitner 5 盒 `BOX_INTERVALS_DAYS = [0,1,3,7,21]`，`grade/isDue/dueAt/intervalForBox`。**算法全平台只此一份** | 上述 5 个函数 + 常量 | `apps/lingq/backend/src/course/lib/srs.ts`（ESM 门面 re-export，算法已上提）、course 复习队列（经 `/api/review/due`）、`/api/v1/review/today` 聚合语义 |
| `contract.js` | 统一 API 契约本体：`API_VERSION='v1'`、`MODULES`（三模块挂载点）、`ROUTES`（7 条 `/api/v1` 路由表）、统一错误信封 `errorEnvelope` | `API_VERSION`、`MODULES`、`ROUTES`、`contractRoutes`、`routeKey`、`errorEnvelope` | `shell/server.mjs`（`/api/v1/meta` 直接吐 `contractRoutes()`）、`shell/lib/contract-check.mjs`（守门测试逐条断言已注册） |
| `curriculum.js` | 统一课程难度规范：easy/medium/hard 三档（speed 0.75/1.0/1.2 + hints 开关 + 文案），`SPEED_OPTIONS` | `DIFFICULTIES`、`SPEED_OPTIONS`、`difficultyPreset`、`difficultyOptions` | `apps/immerso/shared/difficulty.js`（ESM 门面 re-export，定义已上提）、reader/shell 消费同一份预设 |
| `theme.js` | 统一设计令牌：基础色板取自 reader `tokens.ts`（产品主色不变），叠加 course 深色沉浸皮肤 `theme.courseDark`；`applyTheme()` 把令牌注入 `:root` 为 `--lr-color-*` / `--lr-course-*` / `--lr-radius-*` CSS 变量 | `theme`、`applyTheme`（浏览器下同时挂 `window.langRockTheme`） | `shell/public/portal.html`（`<script src="/shared/theme.js">` + `applyTheme()`）；各模块前端约定读同一组 `--lr-*` 变量，不再各自硬编码色值 |

> `index.js` 只做聚合（`{ languages, srs, contract, curriculum, theme, applyTheme }`），无自身逻辑。
> `theme.js` 是唯一**同时**被 node `require` 与浏览器 `<script>` 加载的模块（因此带 `window.langRockTheme` 守卫）。

### 2.2 「门面 re-export」模式（不动两个 app 的既有 import 路径）

共享内核上提后，两个 app **不需要改 import 路径**：原文件改为门面，只 re-export。

- `apps/lingq/backend/src/course/lib/srs.ts`：re-export `shared.srs.*`，自身只保留课程内容域的 `extractVocab`。
- `apps/immerso/shared/difficulty.js`：re-export `shared.curriculum.*`。
- `apps/lingq/backend/src/types/index.ts`：`TargetLanguage = (typeof TARGET_LANGUAGES)[number]` 并 re-export
  `toTargetLanguage/toCourseCode/isTargetLanguage`；`apps/lingq/frontend/src/api/writing.ts` 只引类型。

这条模式是「能力重叠只保留一份实现」的落地手段：**算法/常量搬家，调用方零改动**。

### 2.3 内核约束（写新模块前必须遵守）

1. **零运行时依赖**：不得 import express / better-sqlite3 / React —— 保证 shell、reader 后端、course、浏览器五方都能加载。
2. **CJS + 手写 d.ts**：新增导出必须同步 `index.d.ts`，否则 reader 的 TS 侧拿不到类型。
3. **不得自监听端口**：模块只是被挂载的路由模块（`contract.js` 注释即此约束）。
4. **浏览器可载文件**必须同时兼容 `require` 与 `<script>`（参考 `theme.js` 的 `window` 守卫）。

---

## 3. API 契约机制

### 3.1 契约本体：`packages/shared/contract.js`

命名空间（单一 origin、唯一网关、模块不得自监听端口）：

```text
/health           网关健康检查（不版本化）
/reader/*         reader 模块（原 LingQ：其 /reader/api/* + 前端产物）
/course/*         course 模块（原 Immerso：其 /course/api/* + 前端产物）
/api/v1/*         跨模块统一能力（shell 提供）
/api/bridge/*     legacy 桥接路径，一版本内别名到 /api/v1/*，随后移除
```

`ROUTES` 是路由表的唯一本体（`shell/server.mjs` 只是它的一个消费者）：

| 方法 | 路径 | module | 用途 |
| --- | --- | --- | --- |
| GET | `/api/v1/meta` | shell | 平台元信息：名称、版本、契约路由表、模块挂载点、语种清单 |
| GET | `/api/v1/status` | shell | 双模块健康状态与能力矩阵 |
| GET | `/api/v1/dashboard` | shell | 统一学习仪表盘：reader 统计 + course 进度 + 连续学习 |
| GET | `/api/v1/review/today` | shell | 统一今日复习：reader SRS 到期卡 + course Leitner 到期词 |
| POST | `/api/v1/import/youtube` | shell | YouTube 字幕 → 断句清洗 → reader 课程（返回阅读器链接） |
| POST | `/api/v1/tts` | shell | 统一语音合成（course 侧 StepFun 优先，reader msedge 兜底） |
| GET | `/api/v1/search` | shell | YouTube 语料搜索（course 侧字幕语种富化） |

`/api/v1/meta` 的实现就是 `contract.contractRoutes()` + `contract.MODULES` + `languages.LANGUAGES` 的原样下发
（server.mjs:168-178）——**契约不是文档，是运行时可取的数据**。

### 3.2 统一错误信封

所有 `/api/v1/*` 与网关 404 一律返回：

```json
{ "error": { "code": "…", "message": "…", "…": "额外上下文" } }
```

已出现的 `code`（实现即文档）：

| code | 触发点 | HTTP |
| --- | --- | --- |
| `VIDEO_REQUIRED` / `TEXT_REQUIRED` / `Q_REQUIRED` | import/youtube、tts、search 缺少必填参数 | 400 |
| `UNSUPPORTED_COURSE` | `courseId` 不在 `LANGUAGES`（附 `supported` 列表） | 400 |
| `NO_TRANSCRIPT` | 视频无可用字幕 | 422 |
| `IMPORT_FAILED` | 建课链路异常（含 course 4xx/502 时映射 502） | 500/502 |
| `TTS_FAILED`（附 `fallback:'browser'`）/ `TTS_UPSTREAM` | 上游 TTS 失败 / 不可达 | 上游状态 / 502 |
| `SEARCH_UPSTREAM` | course 搜索不可达 | 502 |
| `UPSTREAM_UNREACHABLE` | dev 代理目标不可达 | 502 |
| `NOT_FOUND` | 网关级未匹配 | 404 |

逐端点的状态码/错误码总表与 legacy 映射表见 [`docs/API.md`](./API.md)（与 `contract.js` 逐条一致）。

### 3.3 守门测试：`shell/lib/contract-check.mjs`

「契约先行」不是口号，是一条会失败的测试：

1. `createApp()` + `app.listen(0)`（随机端口），`setShellBase()` 指向该端口（进程内自引用必须指向真实监听端口）；
2. 逐条遍历 `shared.contract.ROUTES`，用**表里的 method** 发请求（POST 带 `{}` body，10s 超时）；
3. **只要出现 404 就记为失败**（「改了 shared 契约但忘了在 server 注册」或反之），非 404（含 400 参数校验失败）算通过；
4. 有失败 → stderr 列清单 + `exit 1`；全过 → 打印 `契约自检通过：N 条 /api/v1 路由全部注册`。

它由 `scripts/test-all.mjs` 作为第三套测试调用（前两套是 reader vitest、course `node --test`），
因此 `npm test` 一处跑三套，任一失败整体失败。当前基线：**7 条路由全部注册**（`meta/status/dashboard` 200，
`import/youtube`/`tts`/`search` 因空 body 回 400，属预期已注册）。

### 3.4 新增一条 `/api/v1` 路由的正确顺序

1. `packages/shared/contract.js` 的 `ROUTES` 追加一条（method/path/module/purpose 写清楚）；
2. `packages/shared/index.d.ts` 无需改（类型已覆盖 `ContractRoute`）；
3. `shell/server.mjs` 注册实现（挂在 `express.Router()` `v1` 上，`app.use('/api/v1', v1)`）；
4. 如属跨模块，一律走 `selfJSON()` / `immerso.*` / `lingq*` 三个既有通道，不要新造 HTTP 客户端；
5. 跑 `node shell/lib/contract-check.mjs`，确认新路由非 404；漏注册会红，这是设计意图。

---

## 4. 四层融合落地明细

融合不是「把两个应用揉成一个」，而是**四层各自收敛、层间只走契约**。下表是每层的落地位置与验收状态。

| 层 | 收敛目标 | 落地位置 | 验收状态 |
| --- | --- | --- | --- |
| L1 统一入口层 | 三个端口/三个 origin → 一个端口/一个 origin；模块不得自监听 | `shell/server.mjs`、`scripts/{dev-all,start-all}.mjs`、`start.ps1`/`start.bat` | ✅ 已完成（prod 单进程；dev 仅 reader 双开发进程 + HMR 代理） |
| L2 共享内核层 | 语种/SRS/难度/主题/契约五类重复定义各留一份 | `packages/shared/{languages,srs,contract,curriculum,theme}.js` + 三处门面 re-export | ✅ 五模块在位；⚠ reader 前端仍有 3 处本地 `LANGUAGES` 常量未收敛（见 §6 B-1） |
| L3 契约层 | 跨模块能力集中到 `/api/v1/*`，路由表可执行、可守门 | `packages/shared/contract.js` + `shell/server.mjs` 的 `v1` Router + `shell/lib/contract-check.mjs` | ✅ 7 条路由 + 守门测试接入 `npm test` |
| L4 跨模块编排层 | 三条真正的跨模块数据流（建课 / 复习 / 发音） | `shell/server.mjs` 的 `v1ImportYoutube`/`v1ReviewToday`/`v1Tts` + `shell/lib/{lingq-bridge,immerso-client,srt}.mjs` | ✅ 三条链路均已实现并降级容错 |

### L1 统一入口层

- **旧形态**：reader :3001/:5173、course :3210（独立监听已废弃，现仅由 shell 挂载 `/course`）、融合层 :3300 四端口，浏览器跨 origin。
- **现形态**：`/reader`、`/course`、`/` 三挂载点都在 :4310 一个 origin 下；
  `scripts/dev-all.mjs` 只保留 reader 的两个**开发**进程（HMR 所需），course 已与生产同路径进程内挂载。
- **遗留**：`/api/bridge/*` 五个 legacy 端点仍可用（§7 M-3 移除计划）。

### L2 共享内核层

见 §2。要点是**三个 app 的 import 路径都没被破坏**（门面模式），
所以「唯一事实源」不依赖大规模改调用方，只依赖新代码不再自建第二份定义。

### L3 契约层

见 §3。契约层解决的正是旧桥接时代最痛的「BASE_URL 隐式双边耦合」：
路由表在 shared，实现和消费（`/api/v1/meta`、守门测试）都从同一份数据出发。

### L4 跨模块编排层（三条链路的落点）

| 链路 | 入口 | course 侧能力 | reader 侧能力 | 编排代码 |
| --- | --- | --- | --- | --- |
| YouTube → 课程 | `POST /api/v1/import/youtube` | `/api/library/transcript`（免费端点 + 磁盘缓存） | `import-service.importText`（分词/振假名/入库） | `v1ImportYoutube` + `shell/lib/srt.mjs` + `shell/lib/lingq-bridge.mjs` |
| 统一复习聚合 | `GET /api/v1/review/today` | `/api/review/due`（Leitner，含课程词 + 视频攻克词） | `review-service.getDueCards`（reader SRS） | `v1ReviewToday` + `lingqDueCards()` |
| 统一发音 | `POST /api/v1/tts` | `/api/tts`（StepFun） | reader 侧 msedge 兜底（客户端降级链） | `v1Tts` + `courseUrl()` |

> 两条旁路 orchestration：`v1Dashboard`（reader 登录态统计 + course 进度/连续学习）与 `v1Search`
> （course 字幕语料搜索）不在上表，但同属 L4。

---

## 5. 数据流

### 5.1 YouTube → 课程（最长的一条链路，七步）

```
POST /api/v1/import/youtube  { video, courseId='ja', mode='srt' }
  │
  ├─(1) 入参校验：video 必填（400 VIDEO_REQUIRED）；courseId 走 languages.isCourseCode（400 UNSUPPORTED_COURSE）
  │        使用请求携带的会话向 reader auth/me 确认成员身份；未登录时返回 401 LOGIN_REQUIRED
  │
  ├─(2) course 取字幕：immerso.transcript(video, courseId)
  │        → courseUrl('/api/library/transcript?video=…&courseId=…')
  │        → 免费端点 + 断句清洗 + 服务端磁盘缓存（transcript.cached）
  │        空句子数组 → 422 NO_TRANSCRIPT
  │
  ├─(3) 格式转换（shell/lib/srt.mjs）：
  │        mode='srt'  → toSrt(sentences)   [{text,start,duration}] → 毫秒级时间戳 SRT
  │        mode='text' → toPlainText(sentences) 逐行纯文本
  │
  ├─(4) reader 建课（shell/lib/lingq-bridge.mjs → createLingqLesson）：
  │        · 首次调用触发 ensureLingqReady() → tokenizerService.initializeTokenizers()（Kuromoji 字典，幂等，数百 ms）
  │        · importService.importText(text, language, title, userId) —— 直接复用 reader 的分词/振假名/入库
  │        · 语种经 languages.toTargetLanguage(courseId) 映射；userId 取自已验证的成员会话
  │
  └─(5) 返回：
           { ok, lesson:{ id, title, language, url:'/reader/lessons/<id>' },
             source:{ videoId, title, lang, sentences, cached },
             flow:'course-transcript → srt → reader-import' }
     任何一步异常 → 500 IMPORT_FAILED（course 侧 4xx/502 映射为 502）
```

**两个必须记住的实现细节**（都已在代码注释中，踩过坑）：

1. reader 的数据目录由 `backend/src/runtime-paths.ts` 统一解析：未设置 `LINGQ_DATA_DIR` 时按
   **相对模块位置**落到 `<repo>/var/reader/`，与 cwd 无关。历史上这里被迫在 `require` dist 之前
   强制注入 `LINGQ_DATA_DIR`，因为旧默认值是 `process.cwd()/data`——shell 的 cwd 是 `shell/`，
   会把 SQLite 建到 `shell/data/`，与 reader 自己的库分裂（建出的课在 reader 端看不见）。
   Electron 打包版仍由 `desktop/main.cjs` 显式指向 `userData/data`。
2. 分词器初始化必须走模块级 `initializeTokenizers()` —— `import-service` 内部用的是同一模块单例，
   自行 `new` 的实例无法替它完成初始化。

### 5.2 统一复习聚合（reader SRS + course Leitner → 一个队列）

```
GET /api/v1/review/today?courseId=ja&userId=…
  │
  ├─ reader 侧：lingqDueCards(courseId, userId)
  │     review-service.getDueCards(language, userId)  ← reader 自己的 SRS 参数体系（§6 B-2）
  │     每条 → { source:'reader', id, text, lang, url:'/reader/review/<target>' }
  │     dist 未构建/异常 → 静默返回 []（不阻塞 course 侧）
  │
  ├─ course 侧：immerso.dueReviews(courseId) → GET /course/api/review/due?courseId=…
  │     Leitner 调度（shared/srs.js），来源含课程词汇与视频攻克词
  │     每条 → { source: item.source==='video' ? 'course-video' : 'course',
  │              id, text, scene, lang, url:'/course/#/review' }
  │     course 不可用 → try/catch 静默跳过
  │
  └─ 汇总：{ date, courseId, total, bySource:{reader,course,course-video}, items[] }
```

`bySource` 是聚合结果的自描述字段：调用方不需要知道两侧算法，按 `source` 分流跳转即可
（reader 回 `/reader/review/*`，course 回 `/course/#/review`）。

### 5.3 TTS 统一（一个端点，两级来源）

```
POST /api/v1/tts  { text, lang='ja-JP', speed=1 }
  │
  ├─ 必填校验：text（400 TEXT_REQUIRED）
  ├─ 上游：courseUrl('/api/tts') POST，30s 超时（course 侧 StepFun，共享发音引擎）
  │      ├─ 上游 ok  → 原样透传 content-type + 音频 Buffer
  │      └─ 上游 !ok → 上游状态码 + { error:{ code:'TTS_FAILED', fallback:'browser' } }（客户端降级到浏览器语音）
  └─ 上游不可达 → 502 TTS_UPSTREAM
```

`lang` 默认 `ja-JP`，取值口径来自 `shared/languages.js` 的 `speechLang`（ja-JP/de-DE/zh-HK）；
reader 侧另有 msedge 兜底链路，由 reader 客户端自行降级，shell 只负责把 course 侧引擎暴露成统一端点。

### 5.4 仪表盘聚合（`GET /api/v1/dashboard`，会话透传的范例）

```
cookie ─► selfJSON('/reader/api/auth/me')           有 user → 对 ja/de/zh 三语种并发
                                                       selfJSON('/reader/api/stats/<target>')
                                                       selfJSON('/reader/api/review/<target>/count')
         immerso.progress()   → streak / lessonsCompleted（/course/api/progress）
         immerso.dueReviews() → dueCount（/course/api/review/due）
  → { date, reader:{ loggedIn, user, stats{}, dueCount{} }, course:{ ok, streak, lessonsCompleted, dueCount } }
```

要点：**reader 的登录态用 Cookie 透传**（`selfJSON` 的 `cookie` 选项），shell 不持有会话；
reader 或 course 任一侧不可用 → 该侧降级为 `{ loggedIn:false }` / `{ ok:false }`，另一侧照常返回。

---

## 6. 已知边界（今天就这样，别当缺陷修）

| # | 边界 | 现状与影响 | 处理原则 |
| --- | --- | --- | --- |
| B-1 | reader 前端仍有 3 处本地 `LANGUAGES` 常量（`ImportModal.tsx`、`LessonListPage.tsx`、`SettingsPage.tsx`） | 语种清单在共享内核有一份、reader 前端有三份；改语种要改四处 | 类型与后端已收敛（`types/index.ts` 走 shared）；前端常量替换列为 §7 M-1，**不要**顺手改（有回归面） |
| B-2 | SRS 双算法并存：reader 用 `REVIEW_INTERVALS[level]`（level 1-5 → 1/3/7/15 天，`next_review_date` 字段），course 用 Leitner 5 盒（shared/srs.js） | `/api/v1/review/today` 已能聚合，但两侧调度口径不同，同一词的到期时间不一致 | 见 §7 M-2 收敛方案；**迁移期不得**单向改写任一侧数据 |
| B-3 | 三套 Express 同进程：shell 5.3 / reader dist 4.21 / course 5.3 | 嵌套挂载可用（app 即函数），但 reader 路由的异步错误处理仍是 Express 4 语义 | 锁版本，不主动升级 reader；升级前先评估其 42 个测试文件 |
| B-4 | reader dist 是**构建产物**，跨模块链路依赖它 | dev 下 `import/youtube` 与 `review/today` 的 reader 侧仍要求 `npm run build:backend --prefix apps/lingq`；未构建时 `lingqAvailable()=false`，`/api/v1/status` 如实呈现 `lingqDist.error` | 降级而非报错；文档与 `/api/v1/status` 是唯一真相 |
| B-5 | course 前端资产在**根路径**别名伺服（`/css /js /icons /data /shared /sw.js /index.html`） | 根命名空间被 course 占用，shell 新增根级静态资源有撞名风险 | 新根级资源必须加前缀；撞名优先改新资源 |
| B-6 | course 的 Service Worker 断网回退到 `/index.html`（其 `SHELL_ASSETS` 的键） | shell 必须显式伺服 `/index.html`，删这行会打断 course 离线 | 视为 course 契约的一部分 |
| B-7 | 三套测试体系并存：reader vitest（后端 42 文件/585 用例 + 前端 13 文件/97 用例）、course `node --test`（19 文件/131 用例）、shell 契约自检（7 路由） | `npm test` 串行跑三套，时间较长；失败定位要看前缀 | 统一 runner 是 §7 M-4，未做前保持三套各自命令可用 |
| B-8 | `selfJSON` 是**进程内自引用 HTTP**（本机 fetch 自己） | 多一跳本地回环；好处是 Cookie/头语义与外部调用完全一致，reader 登录态零特殊处理 | 保留；不要在 shell 内直接 require reader 的路由层（会绕过其中间件栈） |
| B-9 | dev 代理是裸 `http.request` 实现（非 http-proxy 库） | 不支持代理层特性（重试/限流/HTTPS 上游） | 仅 dev 用途，生产不走；不要给它加功能 |
| B-10 | 测试基线中的 3 条 reader 后端用例在满负载并行下会触 5s 超时（单独跑均通过） | WSL 挂载 Windows 盘的 IO/负载问题，非回归 | 已知接受，不复核为缺陷 |

---

## 7. 后续迁移项（按依赖排序）

### M-1 前端语种常量收敛到共享内核（对应 B-1）

- **动作**：`ImportModal.tsx` / `LessonListPage.tsx` / `SettingsPage.tsx` 三处本地 `LANGUAGES` 改为从 `@langrock/shared` 导入
  （前端可直接 import CJS；或经 `/shared/languages.js` 浏览器直载，参照 `theme.js` 的 `window` 守卫写法）。
- **判据**：全仓 `grep -rn "const LANGUAGES" apps/lingq/frontend/src` 为 0；reader 前端测试 97 用例不降。
- **顺序**：在 M-4 之前（避免同一批文件被两次大改）。

### M-2 reader SRS 与 course Leitner 双算法收敛（对应 B-2）

- **目标**：调度算法只留 `packages/shared/srs.js` 一份。
- **路径**：reader 的 `REVIEW_INTERVALS[level]` → `next_review_date` 口径，与 Leitner `box + due` 结构不同构；
  需要 (a) 定迁移规则（level→box 的映射、到期时间重算）、(b) 一次性迁移脚本 + 迁移前自动备份、
  (c) `/api/v1/review/today` 聚合语义不变（`bySource` 字段保留，仅调度一致）。
- **风险控制**：迁移规则需产品侧确认（错迁会导致复习队列失真）；迁移期双算法并存，**禁止**单向回写。
- **前置**：reader 侧 review-service 全量回归可跑（B-3 锁版本）。

### M-3 legacy 别名下版移除（`/api/bridge/*`）

- **现状**：5 个别名 —— `GET /status`、`GET /review-today`、`GET /search` 为 308 跳 `/api/v1/*`；
  `POST /tts`、`POST /youtube-lesson` 直接复用 `v1Tts` / `v1ImportYoutube` 同一函数。
- **移除动作**：删 server.mjs 的 `legacy` Router 与 `app.use('/api/bridge', legacy)`；
  清理调用方。**门户 `shell/public/portal.html` 已全量走 `/api/v1/*`（无需改）**，
  真正要清的是外部脚本、历史文档与旧书签里的 `/api/bridge/*` 地址。
- **判据**：`grep -rn "api/bridge"` 全仓（含文档）为 0；契约自检仍 7/7。
- **时机**：一个发布周期后（旧文档/旧脚本都切换到 `/api/v1` 之后）。

### M-4 Electron 桌面 `base=/reader`

- **现状**：`apps/lingq/frontend/vite.config.ts` 已 `base: '/reader/'`（web 挂载正确）；
  桌面入口 `apps/lingq/desktop/main.cjs` 仍 `win.loadURL(backendUrl)`，即桌面端仍按 `/` 根路径加载前端。
- **动作**：桌面端改为经统一网关加载（`http://127.0.0.1:<port>/reader/`），或让桌面 bootstrap 认 `/reader` base；
  同时确认桌面壳拉起的是同一 server 入口，环境变量契约（`LINGQ_*` 前缀）与 langRock 前缀对齐。
- **判据**：真实 Electron 冒烟通过（加载 `/reader/` 后路由/资产/API 全通）；打包白名单无 `apps/*` 遗漏。
- **依赖**：先于 M-3 完成更稳（桌面壳是 legacy 路径的潜在调用方）。

### M-5 测试体系统一（对应 B-7）

- **方向**：reader vitest 多 project + course `node --test` 迁入同一 runner；shell 契约自检保持独立可跑
  （`node shell/lib/contract-check.mjs` 的命令契约不变）。
- **判据**：`npm test` 一条命令覆盖三套且用例总数不减（585+97+131+7 基线）。

---

## 8. 文档地图

| 文档 | 内容 |
| --- | --- |
| 本文 `docs/ARCHITECTURE.md` | 架构：拓扑、共享内核、契约、四层融合、数据流、边界与迁移项 |
| [`shell/README.md`](../shell/README.md) | 统一网关操作手册：启动、端点表、挂载/代理规则、契约自检、环境变量 |
| [`docs/AGENT-GUIDE.md`](./AGENT-GUIDE.md) | 协作纪律与高危模块（原 immerso 审计沉淀） |
| `packages/shared/*.js` 头部注释 | 每个共享模块的「取代了哪些重复定义」说明（最细的口径记录） |
| `shell/server.mjs` 头部注释 | 挂载拓扑与命名空间的一句话总览 |
| [`docs/API.md`](./API.md) | `/api/v1` 逐端点规范（错误码表、legacy 映射表），与 `contract.js` 逐条一致 |
