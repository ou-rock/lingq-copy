# langRock API v1 规范

> 本文件是 langRock 平台 HTTP API 的完整规范，与 `packages/shared/contract.js`（契约路由表）**逐条一致**。
> 契约以 `packages/shared/contract.js` 为唯一事实源；本文件若与其冲突，以契约为准并修订本文件。

## 1. 概述

langRock 是「阅读沉浸（reader，原 LingQ）× 互动课程（course，原 Immerso）」的统一学习平台，由 shell 网关（`shell/server.mjs`）作为**唯一入口**。

- **单一 origin**：默认 `http://127.0.0.1:4310`（`LANGROCK_PORT` / `BRIDGE_PORT` 可覆盖）。所有 API、前端、静态资产都从这一个 origin 伺服，模块不得自监听端口。网关启动后以 `setShellBase()` 固定自引用基址（测试用随机端口时自动更新）。
- **契约先行**：`packages/shared/contract.js` 的 `ROUTES` 表列出全部 `/api/v1` 路由；网关启动/测试时由 `shell/lib/contract-check.mjs` 逐条自检（契约里有而服务没注册即失败），杜绝契约与实现脱节。
- **错误信封**：所有错误响应统一为
  ```json
  { "error": { "code": "UNSUPPORTED_COURSE", "message": "不支持的 courseId：en", "supported": ["ja", "de", "zh"] } }
  ```
  HTTP 状态码与错误一一对应；`extra` 字段（如 `supported`、`fallback`、`path`）按端点追加。
- **通用约定**：
  - 响应 `Content-Type: application/json`（除 `/api/v1/tts` 返回音频流）。
  - 请求体上限 1MB；安全响应头 `X-Content-Type-Options: nosniff`、`X-Frame-Options: SAMEORIGIN`、`Referrer-Policy: no-referrer`。
  - 语种码（course 侧）只有三个：`ja` / `de` / `zh`（粤语），见 `packages/shared/languages.js`。

### 语种注册表（共享内核唯一事实源）

| course code | 语言 | speechLang | reader target |
|-------------|------|------------|---------------|
| `ja` | 日语 | `ja-JP` | `japanese` |
| `de` | 德语 | `de-DE` | `german` |
| `zh` | 粤语 | `zh-HK` | `cantonese` |

注意：旧桥接层曾把 `en` 静默映射成 `german`，现版本**不再容忍**——无匹配时显式返回 `UNSUPPORTED_COURSE`。reader 侧还支持 `italian`、`korean`（`TARGET_LANGUAGES`），但 course 侧无对应课程码。

## 2. 命名空间总览

| 命名空间 | 提供者 | 说明 |
|----------|--------|------|
| `/health` | shell | 网关健康检查，不版本化 |
| `/reader/*` | reader 模块 | 原 LingQ：`/reader/api/*`（其 API 加前缀）+ 前端产物 + SPA fallback |
| `/course/*` | course 模块 | 原 Immerso：`/course/api/*`（其 API 加前缀）+ 前端产物 |
| `/api/v1/*` | shell | 跨模块统一能力（本文档 §3 逐条文档） |
| `/api/bridge/*` | shell | 旧桥接路径，**兼容期别名**到 `/api/v1/*`，一版本内移除（见 §5） |
| `/` | shell | langRock 门户页（`portal.html`）+ `/shared/theme.js` 主题令牌 |

契约路由表（`contract.ROUTES`，shell 侧全部 7 条）：

| Method | Path | 用途 |
|--------|------|------|
| GET | `/api/v1/meta` | 平台元信息：名称、版本、契约路由表、模块挂载点 |
| GET | `/api/v1/status` | 双模块健康状态与能力矩阵 |
| GET | `/api/v1/dashboard` | 统一学习仪表盘：reader 统计 + course 进度 + 连续学习 |
| GET | `/api/v1/review/today` | 统一今日复习：reader SRS 到期卡 + course Leitner 到期词 |
| POST | `/api/v1/import/youtube` | YouTube 字幕 → 断句清洗 → reader 课程（返回阅读器链接） |
| POST | `/api/v1/tts` | 统一语音合成（course 侧 StepFun 优先） |
| GET | `/api/v1/search` | YouTube 语料搜索（course 侧字幕语种富化） |

## 3. 逐端点文档

以下 `$BASE` 均指网关 origin，例如 `http://127.0.0.1:4310`。

### 3.1 GET /health

网关健康检查（不版本化）。不探测子模块，只回答「网关活着」。

```bash
curl -s $BASE/health
```

响应 `200`：
```json
{ "status": "ok", "app": "langrock" }
```

错误码：无（网关不可达时表现为连接失败，而非 HTTP 错误）。

---

### 3.2 GET /api/v1/meta

平台元信息：名称、tagline、API 版本、模块挂载点、契约路由表、语种注册表。前端与外部集成方用它做能力发现，无需硬编码路由。

```bash
curl -s $BASE/api/v1/meta
```

响应 `200`：
```json
{
  "name": "langRock",
  "tagline": "阅读沉浸 × 互动课程，一个入口",
  "apiVersion": "v1",
  "modules": {
    "reader": { "mount": "/reader", "name": "阅读沉浸", "origin": "LingQ" },
    "course": { "mount": "/course", "name": "互动课程", "origin": "Immerso" },
    "shell":  { "mount": "/",       "name": "langRock 门户", "origin": "langRock" }
  },
  "routes": [
    { "method": "GET", "path": "/api/v1/meta", "module": "shell", "purpose": "平台元信息：名称、版本、契约路由表、模块挂载点" }
  ],
  "languages": [
    { "code": "ja", "label": "日语", "english": "Japanese", "speechLang": "ja-JP", "target": "japanese" },
    { "code": "de", "label": "德语", "english": "German",   "speechLang": "de-DE", "target": "german" },
    { "code": "zh", "label": "粤语", "english": "Cantonese","speechLang": "zh-HK", "target": "cantonese" }
  ],
  "links": { "reader": "/reader", "course": "/course" }
}
```

错误码：无（除 §4 通用 `NOT_FOUND`）。

---

### 3.3 GET /api/v1/status

双模块健康状态与能力矩阵：shell 自身、reader（含 dist 构建态与 lingq dist 加载态）、course（自引用探活）。

```bash
curl -s $BASE/api/v1/status
```

响应 `200`（示例为 prod 模式、reader dist 已构建）：
```json
{
  "shell": { "ok": true, "port": 4310, "mode": "prod" },
  "reader": {
    "ok": true,
    "mount": "/reader",
    "detail": { "status": "ok" },
    "dist": { "available": true, "error": null },
    "lingqDist": { "available": true, "error": null }
  },
  "course": { "ok": true, "mount": "/course" },
  "links": { "reader": "/reader", "course": "/course" }
}
```

字段说明：

| 字段 | 含义 |
|------|------|
| `shell.mode` | `prod`（进程内挂载）/ `dev`（代理到 reader-api :3001 / reader-web :5173） |
| `reader.ok` | prod：`/reader/health` 返回 `status:"ok"`；dev：reader-api `/health` 可达 |
| `reader.dist.available` | reader 后端构建产物（`backend/dist/server.js`）是否加载成功 |
| `reader.lingqDist.available` | reader 导入/复习 dist 服务是否可导入（未构建时为 `false`，`error` 给出原因） |
| `course.ok` | course 侧 `/api/courses` 探活结果 |

注意：任一子模块不可用时**仍返回 200**——本端点是「状态报告」而非健康探针；判活请读字段。

错误码：无业务错误码（除 §4 通用 `NOT_FOUND`）。

---

### 3.4 GET /api/v1/dashboard

统一学习仪表盘：reader 统计（按语种的词汇分布/待复习数）+ course 进度（连续学习天数、完成课程数、到期复习数）。

**会话**：reader 侧数据需要登录态——调用时透传浏览器 Cookie（网关原样转发到 `/reader/api/auth/me`）。未登录或 reader 不可用时 reader 部分降级为 `{ loggedIn: false }`，不影响 course 部分。

```bash
curl -s -b cookies.txt $BASE/api/v1/dashboard
```

响应 `200`：
```json
{
  "date": "2026-11-20",
  "reader": {
    "loggedIn": true,
    "user": { "id": 1, "username": "demo" },
    "stats": {
      "ja": { "distribution": [], "knownWordsCount": 128 },
      "de": { "distribution": [], "knownWordsCount": 42 }
    },
    "dueCount": {
      "ja": { "count": 7 },
      "de": { "count": 3 }
    }
  },
  "course": {
    "ok": true,
    "streak": 12,
    "lessonsCompleted": 9,
    "dueCount": 5
  }
}
```

字段说明：

| 字段 | 含义 |
|------|------|
| `date` | 服务端当天（`YYYY-MM-DD`，ISO 取日期部分） |
| `reader.loggedIn` | 是否携带有效的 reader 会话 |
| `reader.stats[code]` | reader `/api/stats/:target` 原文（`distribution` + `knownWordsCount`），`code` 为 ja/de/zh |
| `reader.dueCount[code]` | reader `/api/review/:target/count` 原文（`{ count }`） |
| `course.streak` | 连续学习天数；无记录为 `null` |
| `course.lessonsCompleted` | 已完成课程数（progress.lessons 条目数） |
| `course.dueCount` | course Leitner 到期词条数 |
| `course.ok` | `false` 时附带 `error`（course 不可用） |

错误码：无业务错误码；reader 不可用是**降级**而非错误。

---

### 3.5 GET /api/v1/review/today

网关并行读取当前会话的 reader SRS 到期闪卡及 course 到期词，将两者合并为一个列表。

**查询参数**：

| 参数 | 默认 | 说明 |
|------|------|------|
| `courseId` | `ja` | 语种码，必须是 `ja`/`de`/`zh` |

```bash
curl -s "$BASE/api/v1/review/today?courseId=ja"
```

响应 `200`：
```json
{
  "date": "2026-11-20",
  "courseId": "ja",
  "total": 3,
  "complete": true,
  "sources": { "reader": "ok", "course": "ok" },
  "bySource": { "reader": 1, "course": 1, "course-video": 1 },
  "items": [
    {
      "source": "reader",
      "id": "食べる",
      "text": "食べる",
      "lang": "ja",
      "url": "/reader/review/japanese"
    },
    {
      "source": "course",
      "id": "ja-u1-l1-w3",
      "text": "いただきます",
      "scene": "🍣",
      "lang": "ja",
      "url": "/course/#/review"
    },
    {
      "source": "course-video",
      "id": "video:xyz",
      "text": "頑張って",
      "scene": "🎬",
      "lang": "ja",
      "url": "/course/#/review"
    }
  ]
}
```

字段说明：

| 字段 | 含义 |
|------|------|
| `source` | `reader`（reader SRS 卡）/ `course`（课程词汇）/ `course-video`（视频闭环攻克词） |
| `url` | 前端跳转链接（相对路径，同 origin 直接可用） |
| `scene` | 仅 course 侧词条有（场景 emoji，视频词默认 `🎬`） |
| `bySource` | 按来源计数 |
| `sources` | 两个上游各自返回 `ok` 或 `unavailable`。成功但无到期项仍为 `ok`。 |
| `complete` | 两个上游都成功时为 `true`。部分失败返回 HTTP 200，`total` 只统计可用结果；全部失败返回 HTTP 503、`REVIEW_UNAVAILABLE`。 |

错误码：

| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `UNSUPPORTED_COURSE` | `courseId` 不是 ja/de/zh；响应附 `supported` 数组 |

course 侧不可用时不阻塞——只是列表里没有 course 词条。

---

### 3.6 POST /api/v1/import/youtube

YouTube 字幕 → 断句清洗 → reader 课程的一站式导入，返回阅读器链接。管线：`course-transcript → srt → reader-import`（course 侧取字幕，reader 侧分词/振假名/入库，两边的实现都原样复用，不重写）。

需要有效的阅读器登录会话。新课归当前成员，在该成员的课程列表中可见。浏览器自动发送会话 Cookie。

**请求体**（JSON）：

| 字段 | 必填 | 默认 | 说明 |
|------|------|------|------|
| `video` | 是 | — | YouTube 视频 ID 或链接（`watch?v=` / `youtu.be/` / `shorts/` 等均可解析） |
| `courseId` | 否 | `ja` | 语种码，必须是 `ja`/`de`/`zh` |
| `mode` | 否 | `srt` | `srt`（带时间轴字幕课）/ `text`（纯文本） |

```bash
curl -s -X POST $BASE/api/v1/import/youtube \
  -b reader-cookies.txt \
  -H 'content-type: application/json' \
  -d '{ "video": "https://www.youtube.com/watch?v=dQw4w9WgXcQ", "courseId": "ja", "mode": "srt" }'
```

响应 `200`：
```json
{
  "ok": true,
  "lesson": {
    "id": 42,
    "title": "视频标题（字幕课）",
    "language": "japanese",
    "url": "/reader/lessons/42"
  },
  "source": {
    "videoId": "dQw4w9WgXcQ",
    "title": "视频标题",
    "lang": "ja",
    "sentences": 128,
    "cached": true
  },
  "flow": "course-transcript → srt → reader-import"
}
```

字段说明：

| 字段 | 含义 |
|------|------|
| `lesson.url` | 阅读器链接（相对路径，同 origin 直接打开） |
| `lesson.language` | reader 侧语种（`japanese`/`german`/`cantonese`），由共享内核映射 |
| `source.sentences` | 断句清洗后的句条数 |
| `source.cached` | 字幕是否命中 course 侧磁盘缓存 |
| `source.lang` | 字幕实际语种 |

错误码：

| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `VIDEO_REQUIRED` | 缺少 `video` |
| 400 | `UNSUPPORTED_COURSE` | `courseId` 不是 ja/de/zh；附 `supported` |
| 401 | `LOGIN_REQUIRED` | 阅读器会话无效或尚未登录 |
| 422 | `NO_TRANSCRIPT` | 该视频没有可用字幕 |
| 502 | `IMPORT_FAILED` | course 上游 4xx/5xx（`course 502`/`course 4xx`）；message 为上游错误原文 |
| 500 | `IMPORT_FAILED` | reader 导入失败（如 dist 未构建、语种无映射） |

---

### 3.7 POST /api/v1/tts

统一语音合成入口。上游为 course 侧 `/api/tts`（StepFun 阶跃星辰，带磁盘缓存）；不支持的目标语由上游返回 501 与 `fallback: "browser"`，客户端应降级到浏览器语音。

**请求体**（JSON）：

| 字段 | 必填 | 默认 | 说明 |
|------|------|------|------|
| `text` | 是 | — | 待合成文本 |
| `lang` | 否 | `ja-JP` | BCP-47 语种（`ja-JP` / `de-DE` / `zh-HK` 等） |
| `speed` | 否 | `1` | 语速 |

```bash
curl -s -X POST $BASE/api/v1/tts \
  -H 'content-type: application/json' \
  -d '{ "text": "こんにちは", "lang": "ja-JP", "speed": 1 }' \
  --output hello.mp3
```

响应 `200`：`Content-Type: audio/mpeg` 的二进制音频流（透传上游，可能带 `X-TTS-Cache: hit|miss`）。

错误码：

| HTTP | code | 触发条件 | 响应附带 |
|------|------|----------|----------|
| 400 | `TEXT_REQUIRED` | 缺少 `text` | — |
| 501 | `TTS_FAILED` | 上游不支持该语种（StepFun tts unsupported） | `fallback: "browser"`（降级提示） |
| 502 | `TTS_FAILED` | 上游合成失败 | `fallback: "browser"` |
| 502 | `TTS_UPSTREAM` | 上游连接失败/超时（30s） | — |

`TTS_FAILED` 的 HTTP 状态码与上游一致（透传），`message` 为上游错误原文。

---

### 3.8 GET /api/v1/search

YouTube 语料搜索：上游为 course 侧 `/api/library/search`，用免费 info 接口给结果补充真实字幕语种（`captionLangs` / `hasTargetCaptions`），有目标语字幕的排前，用于「搜出来就能上课」的语料发现。

**查询参数**：

| 参数 | 必填 | 默认 | 说明 |
|------|------|------|------|
| `q` | 是 | — | 搜索关键词 |
| `courseId` | 否 | `ja` | 语种码（决定字幕富化与排序的目标语） |
| `limit` | 否 | `12` | 结果数，钳制在 1–24 |

```bash
curl -s "$BASE/api/v1/search?q=japanese%20podcast&courseId=ja&limit=5"
```

响应 `200`（course 侧原文透传）：
```json
{
  "videos": [
    {
      "videoId": "abcdefghijk",
      "title": "日本語ポッドキャスト #12",
      "channelTitle": "某频道",
      "thumbnail": "https://img.youtube.com/vi/abcdefghijk/mqdefault.jpg",
      "url": "https://www.youtube.com/watch?v=abcdefghijk",
      "captionLangs": ["ja", "en"],
      "hasTargetCaptions": true,
      "targetCaptionsAsrOnly": false,
      "duration": "12:34"
    }
  ],
  "total": 1,
  "withTarget": 1,
  "filtered": false
}
```

字段说明：

| 字段 | 含义 |
|------|------|
| `hasTargetCaptions` | 是否有目标语（`courseId` 对应）字幕；`null` 表示未能探到 |
| `targetCaptionsAsrOnly` | 目标语字幕是否仅 ASR 生成 |
| `withTarget` | 有目标语字幕的结果数 |
| `filtered` | 是否只保留有目标语字幕的（course 侧 `captionsOnly`，shell 侧默认不过滤） |

错误码：

| HTTP | code | 触发条件 |
|------|------|----------|
| 400 | `Q_REQUIRED` | 缺少 `q` |
| 502 | `SEARCH_UPSTREAM` | 上游连接失败/超时（20s）或上游异常 |

## 4. 模块挂载说明

reader 与 course 以路由模块挂入网关，**各自保留原有 API，只是加了前缀**；它们不在本文档重复展开——原有文档仍然有效：

| 挂载点 | 原名 | API 前缀 | 原有文档 |
|--------|------|----------|----------|
| `/reader` | LingQ | `/reader/api/*`（例：`/reader/api/auth/me`、`/reader/api/stats/:language`、`/reader/api/review/:language/count`） | `apps/lingq/docs/` |
| `/course` | Immerso | `/course/api/*`（例：`/course/api/courses`、`/course/api/library/transcript`、`/course/api/library/search`、`/course/api/tts`、`/course/api/review/due`、`/course/api/progress`） | `apps/immerso/docs/` |

要点：

- **reader**（prod）：进程内挂载 `apps/lingq/backend/dist/server.js`，前端产物 `frontend/dist` 静态伺服 + SPA fallback；dev 模式下 `/reader/api` 代理到 reader-api(:3001)、其余代理到 reader-web(:5173)。reader API 有登录态（多用户体系），`/api/v1/*` 中涉及 reader 的端点通过 Cookie 透传或服务身份直读 dist（见 `shell/lib/lingq-bridge.mjs`）。
- **course**：进程内挂载其 Express 应用；其前端资产用根绝对路径（`/css` `/js` `/icons` `/data` `/shared`），网关在根路径做别名静态伺服，Service Worker 的 `/index.html` 回退同样适配。
- 两个模块的 API 错误格式沿用其原有格式（不一定是统一信封）；**统一信封只适用于 `/health` 与 `/api/v1/*`**。

## 5. 统一错误码表

信封格式：`{ "error": { "code", "message", ...extra } }`。

| HTTP | code | 出现端点 | 含义 / 处理建议 |
|------|------|----------|-----------------|
| 400 | `VIDEO_REQUIRED` | `POST /api/v1/import/youtube` | 缺少 `video` 参数 |
| 400 | `TEXT_REQUIRED` | `POST /api/v1/tts` | 缺少 `text` 参数 |
| 400 | `Q_REQUIRED` | `GET /api/v1/search` | 缺少 `q` 参数 |
| 400 | `UNSUPPORTED_COURSE` | `GET /api/v1/review/today`、`POST /api/v1/import/youtube` | `courseId` 不是 ja/de/zh；响应附 `supported: ["ja","de","zh"]` |
| 401 | `LOGIN_REQUIRED` | `POST /api/v1/import/youtube` | 请先登录阅读器，再提交导入 |
| 404 | `NOT_FOUND` | 网关全局 | 路径不存在；响应附 `path` |
| 422 | `NO_TRANSCRIPT` | `POST /api/v1/import/youtube` | 视频无可用字幕，更换视频 |
| 500 | `IMPORT_FAILED` | `POST /api/v1/import/youtube` | reader 导入失败（dist 未构建等） |
| 501 | `TTS_FAILED` | `POST /api/v1/tts` | 上游不支持该语种 TTS；按 `fallback:"browser"` 降级 |
| 502 | `IMPORT_FAILED` | `POST /api/v1/import/youtube` | course 上游 4xx/5xx，message 为上游原文 |
| 502 | `TTS_FAILED` | `POST /api/v1/tts` | 上游合成失败；按 `fallback` 降级 |
| 502 | `TTS_UPSTREAM` | `POST /api/v1/tts` | 上游连接失败/超时（30s） |
| 502 | `SEARCH_UPSTREAM` | `GET /api/v1/search` | 上游连接失败/超时（20s）或上游异常 |

说明：`TTS_FAILED` 透传上游状态码（501/502），其余状态码由网关按上表固定返回。

## 6. legacy 别名映射表（`/api/bridge/*`，兼容期后移除）

旧桥接路径在一版本内别名到 `/api/v1/*`：GET 类走 `308` 永久重写（保留查询串），POST 类由同一处理函数直接应答（重定向会丢请求体）。

| 旧路径 | 新路径 | 方式 |
|--------|--------|------|
| `GET /api/bridge/status` | `GET /api/v1/status` | 308 重定向 |
| `GET /api/bridge/review-today` | `GET /api/v1/review/today` | 308 重定向（查询串原样保留） |
| `GET /api/bridge/search` | `GET /api/v1/search` | 308 重定向（查询串原样保留） |
| `POST /api/bridge/tts` | `POST /api/v1/tts` | 同函数直接处理（无重定向） |
| `POST /api/bridge/youtube-lesson` | `POST /api/v1/import/youtube` | 同函数直接处理（无重定向） |

迁移建议：新集成一律使用 `/api/v1/*`；`308` 客户端会自动跟随，但显式改写可避免一次额外往返。别名移除时间以版本发布说明为准。
