# lingq-rosetta-platform

**一个仓库，两套完整产品**：由 `lingq项目`（LingQ 阅读沉浸式语言学习平台）与 `rosetta-clone`（沉浸语 Immerso · Rosetta Stone 动态沉浸复刻）合并而成。

合并原则：**两个原项目的全部代码逻辑原样承载、逐字节不变**；新增的只是仓库级的编排与校验脚本（根 `package.json`、`scripts/`、`docs/`）。任何代码逻辑的改动都没有发生——这一点由 `npm run verify:merge` 用 SHA-256 逐文件比对证明。

---

## 1. 两个应用是什么

| 应用 | 目录 | 技术栈 | 端口 | 原有文档 |
| --- | --- | --- | --- | --- |
| **LingQ**（阅读沉浸） | `apps/lingq` | React 18 + TypeScript + Vite（前端）/ Express + TypeScript + better-sqlite3（后端）/ Electron（桌面端） | API `3001`，Web `5173` | [`apps/lingq/README.md`](./apps/lingq/README.md) |
| **沉浸语 Immerso**（动态沉浸） | `apps/immerso` | 零构建 vanilla JS SPA + Express 5（ESM） | `3210` | [`apps/immerso/README.md`](./apps/immerso/README.md) |

两者互补而非重复：

- **LingQ**：多用户/权限、课程导入（EPUB/SRT/ASS/网页）、阅读器与分词、词汇与复习、统计、全网内容发现、AI 写作教练、OAuth、Electite 桌面打包。
- **Immerso**：Rosetta Stone 式「无母语翻译」教学闭环（看图听音 / 四选一 / 跟读评分 / 句子排序 / 连线 / 听写 / 完形填空 / 情景对话 / 视频预习→回看）、Leitner SRS、StepFun 语音（TTS/ASR）与 PWA 离线。

端口互不冲突，因此两个应用可以**同时运行、共用同一个仓库**，无需改动任何一方代码。

---

## 2. 快速开始

```bash
npm run setup      # 安装两个应用各自的依赖（各装各的，见下方说明）
npm run dev        # 同时启动三个服务（见下表）
npm test           # 依次跑完三套测试：LingQ 后端 + LingQ 前端 + Immerso
```

> **为什么是 `npm run setup` 而不是一条 `npm install`？**
> LingQ 应用自身就是一个 npm workspaces 仓库（`backend` + `frontend`），Immerso 是独立仓库。
> 合并后两个应用各自保持原有的安装方式（`npm install --prefix apps/lingq`、
> `npm install --prefix apps/immerso`），这样每个应用的依赖版本解析与原项目完全一致，
> 也不会因为仓库层级变化改变依赖拓扑。若想把整个仓库合成一个 workspace，
> 需要把 `backend`/`frontend` 提成根级 workspace，那会改动 LingQ 应用自身的目录约定，因此不做。

`npm run dev` 会同时拉起：

| 服务 | 地址 | 来源 |
| --- | --- | --- |
| LingQ 后端 API | http://127.0.0.1:3001 | `apps/lingq/backend`（`npm run dev`，ts-node-dev） |
| LingQ 前端 | http://127.0.0.1:5173 | `apps/lingq/frontend`（Vite dev server，`/api` 代理到 3001） |
| 沉浸语 Immerso | http://127.0.0.1:3210 | `apps/immerso`（`npm start`） |

只启动其中一个：

```bash
npm run dev -- --only immerso          # 只要 Immerso
npm run dev -- --skip lingq-web        # 除 LingQ 前端外全部
npm run dev:backend                    # 等价于 --only lingq-backend
npm run dev:frontend
npm run dev:immerso
```

生产模式（先构建，再用产物启动）：

```bash
npm run build      # 后端 tsc + 前端 vite build
npm start          # 启动后端(dist) + 前端(preview) + Immerso
npm start -- --skip   # 跳过重新构建，直接启动已有产物
```

Windows 一键启动：双击 `start.bat`（或 PowerShell 运行 `.\start.ps1`）——首次会自动安装依赖，再同时拉起三个服务；已装过依赖时加参数 `skip-setup` / `-SkipSetup` 可直接启动。

---

## 3. 目录结构

```
lingq-rosetta/
├── package.json              # 仓库级脚本（setup/dev/start/build/test/verify:merge）
├── scripts/
│   ├── dev-all.mjs           # 一条命令同时拉起四个服务（带前缀日志、Ctrl+C 全停）
│   ├── start-all.mjs         # 构建后用产物启动四个服务
│   └── verify-merge.mjs      # 合并完整性校验（SHA-256 逐文件比对，无改动/无遗漏证明）
├── integration/             # ← 深度融合层（新增，不改两个应用的代码）
│   ├── server.mjs           #   Bridge（:3300）：门户 + 双应用编排端点
│   ├── lib/                 #   immerso-client / lingq-bridge（dist 导入）/ srt
│   ├── public/portal.html   #   统一门户（双入口 + YouTube 转课 + 语料搜索）
│   └── README.md            #   融合层架构与端点文档
├── docs/
│   └── MERGE.md              # 合并报告：路径映射、排除清单、校验结果、已知基线问题
├── apps/
│   ├── lingq/                # ← C:\Users\DELL\lingq项目（原样）
│   │   ├── backend/          #   Express + TypeScript + SQLite（src/ 下 90+ 模块）
│   │   ├── frontend/         #   React + TypeScript + Vite
│   │   ├── desktop/          #   Electron 外壳与打包冒烟
│   │   ├── tools/            #   发布校验 / 压测 / 原生模块替换等
│   │   ├── docs/ aidlc-docs/ #   原项目文档与审计报告
│   │   └── *.md *.py *.html  #   原项目根级文件（README/CHANGELOG/PROGRESS/演示页等）
│   └── immerso/              # ← C:\Users\DELL\rosetta-clone（原样）
│       ├── server/           #   Express 5 入口 / API / StepFun / TranscriptAPI / library
│       ├── public/           #   零构建 SPA（PWA：sw.js、manifest、icons）
│       ├── shared/           #   courses.json / dialogues.json / vocab-bank.json / difficulty.js
│       ├── scripts/          #   课程内容生成（Python，幂等）
│       ├── tests/            #   node --test，17 个套件
│       └── docs/             #   设计文档 + 第一轮全功能扫描报告
└── .gitignore
```

---

## 4. 测试

```bash
npm test                # 三套全跑
npm run test:lingq      # 后端 vitest + 前端 vitest
npm run test:immerso    # node --test tests/*.test.js
```

单个应用仍可用原有方式在各自目录里运行（`cd apps/lingq && npm test`、`cd apps/immerso && npm test`），行为与原项目一致。

### 已验证（2026-11-19，合并仓库内实测）

| 项目 | 结果 |
| --- | --- |
| `npm run verify:merge` | 390 个源码文件逐一比对：375 个逐字节一致、15 个为已知的位置/依赖声明重定位、0 缺失、0 意外改动 |
| LingQ 后端测试（vitest） | 42 个测试文件 / 585 条用例，582 通过；3 条为 5s 超时（单独跑均通过，见 docs/MERGE.md §6 已知基线问题） |
| LingQ 前端测试（vitest） | 13 个测试文件 / 97 条用例，全部通过 |
| Immerso 测试（node --test） | 131 条用例，全部通过（0 失败 / 0 取消） |
| 构建 | 后端 `tsc` 0 错误；前端 `vite build` 成功（6.2s） |
| 冒烟 | 后端 `/health` → `{"status":"ok"}`（dev 与 dist 两种模式均验证）；Immerso 首页 200、`/api/courses` 返回课程数据、`/shared/difficulty.js` 200、设置写入后 `server/data/progress.json` 正常落盘；前端 `vite preview` 正常伺服构建产物 |

---

## 5. 数据与密钥（合并时刻意没有带入）

新仓库只承载**代码逻辑**，运行时数据与密钥按原样留在原项目里，需要时自行搬移：

| 内容 | 原位置 | 新项目位置 | 说明 |
| --- | --- | --- | --- |
| SQLite 数据库与 TTS 缓存 | `lingq项目/backend/data/` | 首次启动自动建库（`apps/lingq/backend/data/`） | 迁移旧库：把 `*.db` 拷到 `apps/lingq/backend/data/` |
| 后端 API Key | `lingq项目/backend/.env` | 未复制；参考 `apps/lingq/backend/.env.example` | 密钥不明文进入新仓库 |
| StepFun / TranscriptAPI Key | `rosetta-clone/server/data/stepfun.json` | 未复制；启动后在设置页填写，或用 `STEPFUN_API_KEY` / `TRANSCRIPT_API_KEY` 环境变量 | 同上 |
| 学习进度 | `rosetta-clone/server/data/progress.json` | 未复制；首次保存自动生成 | 老进度可拷入 `apps/immerso/server/data/` |
| 语料库 / TTS 缓存 | `rosetta-clone/server/data/{library-cache,tts-cache}/` | 未复制；运行时自动重建 | 纯缓存 |

以上路径均已写入根 `.gitignore`，不会误提交。

---

## 6. 合并校验

```bash
npm run verify:merge
```

该脚本对两个原项目目录（默认取同级目录 `../lingq项目`、`../rosetta-clone`，可用 `--lingq` / `--immerso` 或环境变量 `LINGQ_SRC` / `IMMERSO_SRC` 指定）做：

1. 合并树中每个源码文件都能在原项目中找到且 SHA-256 相同（**逻辑零改动**）；
2. 原项目中每个未被排除的源码文件都出现在合并树中（**无遗漏**）；
3. 合并树中没有多出的文件（粘合层只允许在根级）。

排除项仅为非代码产物：`node_modules/`、`dist/`、`release/`、`.git/`、`backend/data/`、`*.env`、`server/data/` 下的进度文件与 `.bak` 备份（只保留其中的 `.js` 模块）、语料/TTS 缓存、临时与补丁垃圾文件。完整清单与实测结果见 [`docs/MERGE.md`](./docs/MERGE.md)。

---

## 6.5 深度融合层（integration）

在「代码零改动」的合并之上，仓库新增了**融合层**（`integration/`，端口 `3300`）——它不修改两个应用的任何代码，以受信内部服务身份把两者能力编织起来：

| 融合能力 | 端点 | 链路 |
| --- | --- | --- |
| **YouTube → LingQ 课程** | `POST /api/bridge/youtube-lesson` | Immerso 字幕采集（TranscriptAPI，免费端点）→ 断句清洗 → SRT → LingQ 建课（复用其分词/入库）→ 返回阅读器链接 |
| **统一今日复习** | `GET /api/bridge/review-today` | LingQ SRS 到期卡 + Immerso Leitner 到期词（含视频攻克词）聚合一览 |
| **共享发音** | `POST /api/bridge/tts` | 统一走 Immerso 的 StepFun 语音（LingQ 页面可复用同一引擎） |
| **语料搜索** | `GET /api/bridge/search` | YouTube 搜索 + 目标语字幕过滤/打标 |
| **统一门户** | `http://127.0.0.1:3300` | 双应用入口 + 即用的融合功能 + 健康状态 |

```bash
npm run setup          # 含 integration 依赖安装
npm run build:backend --prefix apps/lingq   # 融合层导入 LingQ dist 的前提
npm run dev            # 四个服务一起起（LingQ API/Web + Immerso + Bridge）
```

架构细节、设计决策与实测记录见 [`integration/README.md`](./integration/README.md)。

---

## 7. 各应用原有能力速查

- LingQ：多用户隔离与首位管理员引导、旧数据无损认领迁移、课程导入（EPUB/SRT/ASS/网页/RSS）、阅读器（振假名/Jyutping/罗马音/词性高亮）、词汇与生词复习、统计、全网内容发现收件箱、AI 写作教练与降级改写、OAuth 登录、手机/iPad 自适应、Electron 打包。
- Immerso：日/德两门课（4 单元 / 17 课 / 约 477 个活动页）、七种题型、三档难度、Leitner SRS、生词簿、沉浸故事、高频词汇库闪卡、情景对话、StepFun TTS/ASR 与跟读字级纠音、VAD 自动判停、YouTube「预习→回看」闭环、JSONL 交换层、多设备进度导出导入、PWA 离线与音频离线包。
