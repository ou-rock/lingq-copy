# langRock

**一个仓库，一个入口，一个产品**：reader 阅读沉浸（LingQ 血统）× course 互动课程（Immerso 血统），
经「代码 / 接口 / 功能 / 体验」四层融合后收敛为 **langRock 统一语言沉浸平台**。

- 唯一入口：`http://127.0.0.1:4310`
- 模块挂载：reader `/reader`、course `/course`
- Android 和 iOS 共用 Linux 本地模型的部署步骤见 [Linux AI 网关](./docs/linux-ai-gateway.md)。
- 统一能力：`/api/v1/*`（契约先行，`packages/shared/contract.js` 为唯一事实源）
- 共享内核：`@langrock/shared`（languages / curriculum / srs / contract / theme）
- 批量内容导入和导入管理面板由独立的 `@langrock/importer` 提供。从同级导入器目录运行 `node bin/langrock-import.mjs ui --target ../Langrock`。[导入器使用说明](../langrock-importer/README.md)

> 融合完成态：两个原应用不再是「各自部署、端口并列」的两个产品，而是**同一进程内的两个挂载模块**；
> 开发态的 reader API / reader Web 由 `scripts/dev-all.mjs` 内部拉起并对浏览器透明，
> 对外只暴露 `4310` 一个 origin。

---

## 1. 快速开始

```bash
npm run setup      # 安装 apps/lingq、apps/immerso、shell 三处依赖（含 @langrock/shared 链接），并启用 .githooks
# setup 会执行 git config core.hooksPath .githooks：提交前跑 npm run check 与密钥扫描
npm run dev        # 一条命令拉起统一入口 → http://127.0.0.1:4310
```

浏览器只面向 **http://127.0.0.1:4310**：

| 路径 | 模块 | 说明 |
| --- | --- | --- |
| `/` | langRock 门户 | 单入口：今日总览 / 今日复习 / 语料发现 / 平台状态 |
| `/reader` | reader 阅读沉浸 | 原 LingQ：课程导入、阅读器、词汇与复习、统计、写作教练 |
| `/course` | course 互动课程 | 原 Immerso：看图听音、七种题型、Leitner 复习、视频闭环 |

`npm run dev` 内部由 `scripts/dev-all.mjs` 编排：reader 后端、reader 前端 dev server、
以及统一网关 shell（`LANGROCK_DEV=1`，此时 shell 把 `/reader/api` 代理给 reader 后端、
其余 `/reader/*` 代理给 reader 前端 dev server）。**这些内部端口不对外**，浏览器始终只连 4310。

只起其中一部分：

```bash
npm run dev -- --only shell        # 只要统一网关（reader 侧走 dist 时可用）
npm run dev -- --skip reader-web   # 排除 reader 前端 dev server
```

生产模式（先构建 reader 产物，再单进程承载全部模块）：

```bash
npm run build      # reader 后端 tsc + reader 前端 vite build
npm start          # 单一进程 shell：进程内挂载 reader(dist) + course + /api/v1/*
npm start -- --skip   # 跳过重新构建，直接用已有产物启动
```

Windows 一键启动：双击 `start.bat`（或 PowerShell 运行 `.\start.ps1`）——首次自动安装依赖并拉起统一入口；
已装过依赖时加参数 `skip-setup` / `-SkipSetup` 直接启动。

---

## 2. 目录结构

```text
langRock/                     # 产品名 langRock；当前检出目录仍为 lingq-rosetta/，可随时 git mv 改名
├── package.json              # 仓库脚本：setup / dev / build / start / test（workspaces: packages/shared + shell）
├── start.bat  start.ps1      # Windows 一键启动（统一入口）
├── packages/shared/          # 共享内核 @langrock/shared（三侧唯一事实源，纯 Node CJS、零运行时依赖）
│   ├── languages.js          #   语种注册表：ja 日语 / de 德语 / zh 粤语 ↔ reader target
│   ├── curriculum.js         #   三档难度预设与语速（easy / medium / hard）
│   ├── srs.js                #   Leitner 盒式间隔重复规范
│   ├── contract.js           #   /api/v1 路由表 + 模块挂载点 + 统一错误信封
│   ├── theme.js              #   设计令牌（--lr-* CSS 变量，门户与模块前端共用）
│   └── index.js index.d.ts   #   聚合出口与类型声明
├── shell/                    # 统一网关：整个产品的唯一入口（:4310）
│   ├── server.mjs            #   门户 + 模块挂载 + /api/v1/* + legacy 别名 + /health
│   ├── lib/                  #   immerso-client / lingq-bridge / srt / proxy / contract-check
│   └── public/portal.html    #   单入口门户（今日总览 / 今日复习 / 语料发现 / 平台状态）
├── apps/
│   ├── lingq/                # reader 模块（原 LingQ）
│   │   ├── backend/          #   Express + TypeScript + SQLite（src/ 下 90+ 模块）
│   │   │   └── src/course/   #     course 服务端已并入此处（原 apps/immerso/server）
│   │   ├── frontend/         #   React + TypeScript + Vite（base=/reader/）
│   │   ├── desktop/          #   Electron 外壳与打包冒烟
│   │   ├── content/          #   只读内容资源：样例字幕 samples/
│   │   └── scripts/          #   种子数据与一次性工具脚本
│   └── immerso/              # course 模块（原 Immerso）—— 纯前端
│       ├── public/           #   零构建 SPA（PWA：sw.js、manifest、icons）
│       ├── content/          #   只读内容资源：courses / dialogues / vocab-bank（.json）
│       ├── shared/           #   前后端共用代码模块：difficulty.js
│       └── tests/            #   node --test（纯前端，服务端测试已并入 backend）
├── docs/
│   ├── ARCHITECTURE.md       # langRock 架构：单一进程拓扑 / 共享内核 / 契约机制 / 四层融合 / 数据流
│   ├── API.md                # /api/v1 逐端点规范（与 packages/shared/contract.js 同源）
│   └── AGENT-GUIDE.md        # 代理协作文档与测试基线
├── var/                      # 运行期状态（.gitignore 忽略，不随版本发布）
│   ├── reader/               #   reader：lingq.db（+ -shm / -wal / backups/）
│   └── course/               #   course：progress.json / stepfun.json / tts-cache / library-cache
└── scripts/
    ├── dev-all.mjs           # 开发编排：统一入口一条命令（带前缀日志、Ctrl+C 全停）
    ├── start-all.mjs         # 生产编排：构建产物 → 单一进程启动
    └── test-all.mjs          # 测试编排：reader + course + shell 契约自检依序执行
```

### 目录边界约定：代码 / 内容资源 / 运行期状态 三者分离

| 类别 | 位置 | 特征 | 新增文件放哪 |
| --- | --- | --- | --- |
| 代码逻辑 | `apps/*/{server,frontend,backend,desktop,public,shared,lib,scripts}/`、`packages/shared/`、`shell/` | 随版本发布， review 的对象 | 按模块归入对应目录 |
| 内容资源 | `apps/immerso/content/`、`apps/lingq/content/` | 只读数据（课程 JSON、词库、样例字幕），随版本发布 | 对应模块的 `content/` |
| 运行期状态 | `var/reader/`、`var/course/` | 随使用增长，绝不入库 | 由 `runtime-paths.ts` / `apps/lingq/backend/src/course/paths.ts` 统一出口解析 |

两条硬规则：

1. **运行期状态不准落在源码树里**。reader 走 `backend/src/runtime-paths.ts` 的 `getDataDirectory()`
   （默认 `<repo>/var/reader/`，可用 `LINGQ_DATA_DIR` 覆写；Electron 指向 userData）；
   course 走 `apps/lingq/backend/src/course/paths.ts` 的 `RUNTIME_DIR`（默认 `<repo>/var/course/`，可用 `IMMERSO_DATA_DIR`
   或更细粒度的 `PROGRESS_STORE_PATH` / `STEPFUN_CONFIG_PATH` / `TTS_CACHE_DIR` / `LIBRARY_CACHE_DIR` 覆写）。
   新增状态文件一律经这两个出口，不要在业务代码里再拼 `path.join(__dirname, 'data', ...)`。
2. **HTTP 路径与磁盘路径解耦**。前端与 Service Worker 只认 URL（如 `/data/courses.json`、
   `/shared/difficulty.js`），这些 URL 由服务端映射到 `content/` 与 `shared/`。改磁盘位置不必
   改 URL，因此不会破坏 SW 预缓存清单（`apps/immerso/public/sw.js`）与前端 fetch。

---

## 3. 四层融合说明

融合分四层完成，每层都有明确的「唯一事实源」和守门测试。

### 3.1 代码层：共享内核唯一事实源 + 单 Workspace 编排 + 冗余清理

- **共享内核 `packages/shared`** 是 reader、course、shell 三侧唯一的事实源：
  语种码（`languages`）、三档难度与语速（`curriculum`）、Leitner SRS 规范（`srs`）、
  `/api/v1` 路由表与统一错误信封（`contract`）、设计令牌（`theme`）。
  融合前分散在 reader 类型定义、course 视图常量、旧桥接层映射等**五处且互相不一致**的语种定义，
  现收敛为一份；`zh` 明确指向粤语，不再把无匹配语种静默降级。
- **单 Workspace 编排**：根 `package.json` 声明 `packages/shared` 与 `shell` 两个 workspace，
  `npm run setup / dev / build / start / test` 五条命令覆盖全部生命周期。
- **冗余清理**：能力重叠处只保留一份实现——SRS 调度算法、难度预设、语种注册表、TTS 入口均下沉内核，
  原 `apps/lingq/backend/src/course/lib/srs.ts`、`apps/immerso/shared/difficulty.js` 改为门面 re-export。

### 3.2 接口层：契约先行 + 模块挂载 + legacy 别名兼容

- **契约先行**：`packages/shared/contract.js` 声明 `API_VERSION`、模块挂载点、路由表与统一错误信封
  `{ error: { code, message, ... } }`；shell 注册路由与契约表双向一致，
  `shell/lib/contract-check.mjs` 在测试中校验「契约 ↔ server 注册 ↔ docs/API.md」三方一致。
- **模块挂载**：course 的 Express 应用由 shell 在 `/course` **进程内挂载**（开发态与生产态同一路径）；
  reader 在生产态进程内挂载 `backend/dist` 应用并以静态产物 + SPA fallback 伺服 `/reader`，
  开发态则代理到 reader 的 API 与 dev server。
- **legacy 兼容**：`/api/bridge/*` 一版本内别名到 `/api/v1/*`（`status` / `review-today` / `search` / `tts` / `youtube-lesson`），
  旧调用方无需改动，兼容期后移除。
- `/health` 为网关健康检查，不版本化。

`/api/v1/*` 统一能力一览：

| 方法 | 路径 | 用途 |
| --- | --- | --- |
| GET | `/api/v1/meta` | 平台元信息：名称、API 版本、契约路由表、模块挂载点、语种注册表 |
| GET | `/api/v1/status` | 双模块健康状态与能力矩阵（reader dist 接入状态 / course 挂载状态） |
| GET | `/api/v1/dashboard` | 统一仪表盘：reader 分语种统计与待复习数 + course 进度、连续学习与到期数 |
| GET | `/api/v1/review/today` | 统一今日复习：reader SRS 到期卡 + course Leitner 到期词，按来源标注并给出跳转链接 |
| POST | `/api/v1/import/youtube` | YouTube → reader 课程：course 字幕采集 → 断句清洗 → SRT/纯文本 → reader 建课 |
| POST | `/api/v1/tts` | 统一语音合成（course 侧 StepFun 优先，reader msedge 兜底） |
| GET | `/api/v1/search` | 语料搜索：YouTube 搜索 + 目标语字幕过滤/打标 |

### 3.3 功能层：五项跨模块统一能力

1. **统一今日复习**（`/api/v1/review/today`）：reader 的 SRS 到期闪卡与 course 的 Leitner 到期词
   （含视频攻克词）聚合成一张清单，按 `reader` / `course` / `course-video` 标注来源，逐条给出去向链接。
2. **YouTube → 课程**（`/api/v1/import/youtube`）：course 侧完成字幕采集与断句清洗，
   转换为 reader 原生导入格式后由其分词/振假名/入库管线创建课程，门户直接返回阅读器链接。
3. **统一 TTS**（`/api/v1/tts`）：单一语音入口，course 侧 StepFun 优先，reader msedge 兜底，
   失败时统一错误信封回传 `fallback: browser`。
4. **语料搜索**（`/api/v1/search`）：YouTube 搜索叠加目标语字幕富化，结果直接可用于上面的转课流程。
5. **统一仪表盘**（`/api/v1/dashboard`）：一次请求同时拿到 reader 登录态、分语种统计/待复习数
   与 course 连续学习天数、完成课数、到期复习数；任一模块不可用时其余部分照常返回（降级不阻塞）。

### 3.4 体验层：单入口门户 + 统一导航 + 共享主题令牌

- **单入口门户**：`shell/public/portal.html` 是唯一 landing 页，四个视图（今日总览 / 今日复习 / 语料发现 / 平台状态）
  全部只调用 `/api/v1/*`，不直连任何模块内部端点。
- **统一导航**：门户常驻导航直达 reader 与 course，复习清单按来源给出模块内深链（如 `/reader/review/{lang}`、`/course/#/review`）。
- **共享主题令牌**：`packages/shared/theme.js` 由 shell 以 `/shared/theme.js` 伺服，
  `applyTheme()` 把令牌注入为 `--lr-*` CSS 变量，门户与各模块前端消费同一组值，不再各自维护硬编码色值。

---

## 4. 测试

```bash
npm test                # 三套依序执行：reader vitest → course node --test → shell 契约自检
npm run test:reader     # reader（原 LingQ）vitest：后端 + 前端
npm run test:course     # course（原 Immerso）node --test
node shell/lib/contract-check.mjs   # 单跑 shell 契约自检
```

| 套件 | 运行器 | 规模 |
| --- | --- | --- |
| reader | vitest | 585 条用例（后端 42 个测试文件；前端另有 13 个文件 / 97 条用例） |
| course | `node --test` | 157 条用例（19 个测试文件，实测 157 通过 / 0 失败 / 0 取消） |
| shell | 契约自检 | `contract.ROUTES` 中每条 `/api/v1` 路由都必须真实注册，漏注册即失败 |

`npm test` 任一失败即整体失败；单个应用也可在各自目录用原有方式运行
（`cd apps/lingq && npm test`、`cd apps/immerso && npm test`）。

---

## 5. 数据与密钥

仓库只承载代码逻辑，运行时数据与密钥按原样留在原项目里，需要时自行搬移：

| 内容 | 新项目位置 | 说明 |
| --- | --- | --- |
| SQLite 数据库与 TTS 缓存 | `var/reader/` | 首次启动自动建库；迁移旧库：把 `*.db` 拷到该目录 |
| 后端 API Key | 未复制；参考 `apps/lingq/backend/.env.example` | 密钥不明文进入仓库 |
| StepFun / TranscriptAPI Key | 未复制；启动后在设置页填写，或用 `STEPFUN_API_KEY` / `TRANSCRIPT_API_KEY` 环境变量 | 同上 |
| 学习进度 | `var/course/progress.json` | 未复制；首次保存自动生成，老进度可拷入 |
| 语料库 / TTS 缓存 | `var/course/{library-cache,tts-cache}/` | 未复制；运行时自动重建，纯缓存 |

以上路径均已写入根 `.gitignore`，不会误提交。

---

## 6. 删除记录（融合过程中的退役项）

- **`integration/` 已升级为 `shell/`**：原深度融合层的门户与编排端点整体并入统一网关，
  目录已不存在；`/api/bridge/*` 别名保留一个版本用于兼容旧调用方。
- **旧 `verify:merge`「逐字节不变」SHA-256 校验已随融合退役**：代码层已进入共享内核统一改造阶段，
  「零改动证明」不再是门禁，取而代之的是契约自检与三套测试基线。
- **退役的三进程/多端口对外拓扑**：浏览器不再直连任何模块自身端口；
  开发态 reader API 与 reader Web 仅由 `dev-all.mjs` 内部管理，对外只暴露 `4310`。

---

## 7. 模块原有能力速查

- **reader（原 LingQ）**：多用户隔离与首位管理员引导、旧数据无损认领迁移、课程导入（EPUB/SRT/ASS/网页/RSS）、
  阅读器（振假名 / Jyutping / 罗马音 / 词性高亮）、词汇与生词复习、统计、全网内容发现收件箱、
  AI 写作教练与降级改写、OAuth 登录、手机/iPad 自适应、Electron 打包。
- **course（原 Immerso）**：Rosetta Stone 式「无母语翻译」教学闭环（看图听音 / 四选一 / 跟读评分 /
  句子排序 / 连线 / 听写 / 完形填空 / 情景对话 / 视频预习→回看）、Leitner SRS、生词簿、沉浸故事、
  高频词汇库闪卡、StepFun 语音（TTS/ASR）与跟读字级纠音、VAD 自动判停、多设备进度导出导入、PWA 离线与音频离线包。

各模块自身文档见 [`apps/lingq/README.md`](./apps/lingq/README.md)、[`apps/immerso/README.md`](./apps/immerso/README.md)；
统一网关使用手册见 [`shell/README.md`](./shell/README.md)，平台架构见 [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)、
接口规范见 [`docs/API.md`](./docs/API.md)。
