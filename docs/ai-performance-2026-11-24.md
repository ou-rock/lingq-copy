# AI 请求性能测量

2026-11-24 在 Windows 本机使用合成学习数据和本地供应商替身测量。p50 为中位数，p95 为第 95 百分位，时间均为毫秒。真实供应商的排队、推理、计费和公网往返未纳入测量。

## Reader 浏览器操作

在同一次读课内返回已翻译的句子，可直接复用已取得的译文或进行中的请求。离开课程及切换账号后重新查译。沉浸模式在用户展开母语释义时才请求词典，普通模式仍在点词时请求。[句子翻译](../apps/lingq/frontend/src/components/Reader/ArticleArea.tsx) · [词卡](../apps/lingq/frontend/src/components/Reader/CardArea.tsx)

Chrome 158.0.8127.37 实际点击界面，经本机 Express 和 SQLite 读取德语合成账号的课程。模拟供应商固定等待 160 ms。计时从点击持续到目标结果进入 DOM 并经过两帧。每版每项预热一次，再测 30 次。表中上游调用是每次动作触发的模型 POST 数，应用 HTTP 请求数相同。

| 操作 | 上游调用旧 → 新 | 旧 p50 / p95 | 新 p50 / p95 |
|---|---:|---:|---:|
| 首次翻译句子 | 1 → 1 | 197.1 / 220.1 | 196.3 / 220.1 |
| 翻过其他句再返回，重新点翻译 | 1 → 0 | 195.4 / 214.9 | 31.3 / 32.7 |
| 沉浸模式点词，保持母语释义收起 | 2 → 1 | 207.2 / 209.2 | 207.2 / 223.6 |
| 点开另一张有已存释义的沉浸词卡 | 2 → 1 | 216.6 / 224.4 | 215.4 / 230.6 |
| 该词卡目标语就绪后，展开母语词典 | 0 → 1 | 31.4 / 33.4 | 209.6 / 233.0 |
| 普通模式点词 | 1 → 1 | 212.9 / 224.5 | 216.0 / 231.8 |

该组六项操作共调用模型 210 → 150 次。首次翻译 p95 没有变化，普通词卡未测出加速。沉浸模式收起词典时，每轮少一次母语查询。主动展开则要等待一次供应商响应。每版 180 个正式动作均成功，外部出站数为零。另有四项浏览器检查通过，覆盖翻句时共享在途请求、失败后重试、没有已存母语释义时展开、再次展开已加载的词典。[浏览器旧版数据](../tmp/reader-ai-ui-baseline-20261124.json) · [浏览器新版数据](../tmp/reader-ai-ui-release-20261124.json)

复跑需要项目 Node 依赖、已构建的 Reader 后端、`playwright-core`、Chrome 和本机回环 HTTP 端口权限。非默认 Chrome 安装可用 `CHROME_BIN` 指定可执行文件。在仓库根目录使用留存的前端构建，输出文件须为新路径。

```powershell
node scripts/benchmark-reader-ai.mjs --frontend tmp/reader-ai-20261124-before-build --variant baseline --samples 30 --report tmp/reader-ai-baseline-rerun.json
node scripts/benchmark-reader-ai.mjs --frontend tmp/reader-ai-20261124-release-build --variant optimized --samples 30 --report tmp/reader-ai-optimized-rerun.json
```

## Reader 词典

打开词卡调用 `GET /api/dictionary/:language/:word`。原实现在所有外部来源返回后才把结果写入缓存，同一词条在冷缓存阶段收到 20 个请求时会发起 20 次 AI 翻译。现在同一进程内，相同语言和词条共享正在执行的查询。日语词条的 AI 与 Jisho 仍并行，成功结果沿用五分钟缓存，含错误的结果沿用三十秒缓存，显式重试可以刷新失败结果。Jisho 和共享 LLM 客户端的原有超时覆盖到读取响应正文结束。[路由](../apps/lingq/backend/src/routes/vocabulary.ts) · [词典服务](../apps/lingq/backend/src/services/dictionary-service.ts) · [共享 LLM 客户端](../apps/lingq/backend/src/services/llm-client.ts)

以真实 `lookupWord` 为入口，在进程内拦截供应商的 fetch。每个模拟响应设置 8 ms 定时器，实际唤醒时间受系统调度影响。每种场景预热一轮、正式测 30 轮。并发场景每轮发起 20 次查询，记录整批完成时间。表内调用数是 30 轮合计，AI 和 Jisho 分别计数。

| 场景 | AI 旧 → 新 | Jisho 旧 → 新 | 旧 p50 / p95 | 新 p50 / p95 |
|---|---:|---:|---:|---:|
| 单次冷查 | 30 → 30 | 30 → 30 | 13.49 / 27.07 | 15.47 / 16.37 |
| 20 次同词冷查 | 600 → 30 | 600 → 30 | 17.43 / 25.20 | 15.60 / 16.09 |
| 20 个不同词冷查 | 600 → 600 | 600 → 600 | 15.64 / 25.79 | 17.03 / 18.20 |
| 20 次热缓存命中 | 0 → 0 | 0 → 0 | 0.04 / 0.14 | 0.03 / 0.05 |
| 20 次同词显式重试 | 600 → 30 | 600 → 30 | 17.81 / 37.17 | 15.15 / 16.09 |

每版 2,430 次计时查询均成功，AI、Jisho 的词条释义与链接来源均符合预期。重试场景每轮先注入一次 Jisho 503，确认缓存中含有错误，再恢复供应商并启动计时。同词冷查询的调用数下降 95%。单次冷查的 p50 上升、p95 下降，无法据此判定单次请求提速。[旧版逐轮数据](../tmp/ai-performance-20261124/dictionary-quiet-before.json) · [新版逐轮数据](../tmp/ai-performance-20261124/dictionary-final-after.json)

另用同一个进程加载两版词典代码，两版各自拥有独立缓存，按轮次交替先后，固定其余依赖。旧版文件哈希与修改前样本相同。每个条件每版测 30 批 × 20 次，共 4,800 次查询，失败和错配均为零。四槽条件让 AI 和 Jisho 共用四个模拟并发位置，用于观察重复请求造成的排队，真实供应商并发额度未知。[交替 A/B 逐轮数据](../tmp/ai-performance-20261124/dictionary-final-ab.json) · [旧版词典源码](../tmp/ai-performance-20261124/dictionary-service-before.ts)

| 模拟并发条件 | 每批输入 | AI 旧 → 新 | Jisho 旧 → 新 | 旧 p50 / p95 | 新 p50 / p95 |
|---|---|---:|---:|---:|---:|
| 不限制 | 同一个词 | 600 → 30 | 600 → 30 | 18.50 / 41.10 | 15.23 / 27.49 |
| 不限制 | 20 个不同词 | 600 → 600 | 600 → 600 | 18.22 / 39.03 | 16.64 / 62.68 |
| 共用四槽 | 同一个词 | 600 → 30 | 600 → 30 | 155.99 / 210.04 | 15.12 / 30.56 |
| 共用四槽 | 20 个不同词 | 600 → 600 | 600 → 600 | 154.80 / 218.88 | 156.44 / 217.79 |

20 个不同词仍需分别请求供应商。无限并发对照中该场景 p95 从 39.03 升至 62.68 ms，四槽对照中的 p95 接近。独立词条没有观察到一致的延迟改善。

### 复现 Reader 词典测量

在 `apps/lingq/backend` 下运行以下命令。输出文件须为新路径。交替对照读取首次测量记录中的哈希，并验证两版词典源码。

```powershell
node -r ts-node/register/transpile-only scripts/bench-dictionary.ts ../../../tmp/ai-performance-20261124/dictionary-rerun.json
node -r ts-node/register/transpile-only scripts/bench-dictionary-ab.cjs ../../../tmp/ai-performance-20261124 ../../../tmp/ai-performance-20261124/dictionary-ab-rerun.json dictionary-final-after.json
```

## 课程影片学习计划

影片详情与练习都请求 `GET /course/api/library/plan`。现并行读取相互独立的影片信息和字幕。同一已验证账号发起两个相同的在途 AI 请求时，后端共享一次调用；账号、请求内容或供应商配置不同则分别执行。各请求继续读取自己的学习进度与词库。[计划路由](../apps/lingq/backend/src/course/routes/api.ts) · [字幕查询](../apps/lingq/backend/src/course/transcriptapi.ts) · [模型请求](../apps/lingq/backend/src/course/typesafe.ts)

使用 Supertest 走 Express 计划端点，测到 HTTP 响应解析完成。输入为三句合成德语，模拟影片信息、字幕、词级 AI、篇章 AI 的等待分别为 45、45、100、45 ms。首次计划每轮使用冷缓存。详情转练习场景先取得字幕并开始词级 AI，再启动第二个计划请求，计到第二份响应可用。30 对样本中各有 15 对先测旧版、15 对先测新版。

| 场景 | 词级 AI 旧 → 新 | 篇章 AI 旧 → 新 | 旧 p50 / p95 | 新 p50 / p95 |
|---|---:|---:|---:|---:|
| 首次冷计划 | 30 → 30 | 30 → 30 | 286.70 / 327.00 | 228.47 / 251.05 |
| 详情与练习请求重叠 | 60 → 30 | 60 → 30 | 171.37 / 246.63 | 171.93 / 229.96 |

两种场景每版均调用影片信息和字幕各 30 次。冷计划 30/30 对更快，逐对改善中位数为 56.61 ms。重叠场景省去 60 次重复模型调用，练习响应 14/30 对更快，逐对差值中位数为慢 0.16 ms。该场景的 p95 有所下降，典型等待时间没有改善。各版正式样本均成功。另有课程测试比对完整冷计划 JSON，覆盖账号隔离、字幕失败和失败后重试。计时使用合成身份解析，不包含浏览器绘制或真实登录延迟。[课程交替 A/B 数据](../tmp/ai-performance-20261124/course-paired-release.json) · [课程测试与夹具](../apps/lingq/backend/src/course/video-plan-performance.test.ts)

在 `apps/lingq/backend` 下使用已构建的后端、留存的原版文件和本地 Vitest 复跑。测量工具会校验旧版三个文件的哈希，并在本次输出中记录旧版与新版构建文件哈希。

```powershell
$env:COURSE_PLAN_BASELINE_DIR = (Resolve-Path ../../../tmp/ai-performance-20261124/course-original).Path
$env:COURSE_PLAN_PERF_OUTPUT = Join-Path (Resolve-Path ../../../tmp/ai-performance-20261124).Path 'course-paired-rerun.json'
..\node_modules\.bin\vitest.cmd run src/course/video-plan-performance.test.ts
```

## 构建与回归

Reader 前后端标准生产构建均通过。完整前端 37 个文件共 361 项测试通过。后端针对本轮影响的 14 个文件运行 180 项，全部通过，其中课程 108 项，词典与共享模型 31 项。覆盖共享请求的异常清理、失败缓存与显式重试、只返回响应头后正文卡住、不同账号或语言隔离，以及厂商正文、网络错误中包含私有标记时的公开错误响应。[后端构建](../tmp/reader-ai-integration-20261124-qh6ggny/08-final-backend-build.log) · [前端构建](../tmp/reader-ai-integration-20261124-qh6ggny/09-final-frontend-build.log) · [后端回归](../tmp/reader-ai-integration-20261124-qh6ggny/10-final-backend-ai.log) · [完整前端回归](../tmp/reader-ai-integration-20261124-qh6ggny/11-final-frontend-all.log)
