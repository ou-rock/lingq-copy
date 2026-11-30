# 课程性能实施验收记录

2026-11-24 在 Windows 本机测试，仓库为 `E:\Langrock`，源代码为 `main` 的工作区构建，基于提交 `9e31d8f`。原指标、原型和测量边界见[实施前基线](course-performance-plan-2026-11-24.md)。文中 p50 和 p95 分别表示中位数和第 95 百分位，时间均为毫秒。

五组本地性能场景均达到方案门槛。发布构建和课程 URL 契约通过。最终根目录 `npm.cmd test` 退出码为 1，唯一失败是基线 538 课也能复现的德语教学内容断言。生产小流量验证尚未开展。[最终全仓测试日志](../tmp/final-integration-20261124-pkiiigm/11-final-root-test.log)

## Reader 素材列表

同一构建下，每档、每项各 30 次，预热一次。在 20、100、500、1,000 门四档中，旧接口与新摘要使用相同合成账号和词池。HTTP 耗时计至响应正文读完。下表的导航、导入弹窗时间为热资源下的双帧测量。

| 门数 | 旧 / 新响应（B） | 旧首卡 p50 / p95 | 新首卡 p50 / p95 | 新摘要 HTTP p50 / p95 | 新导入弹窗 p50 / p95 |
|---:|---:|---:|---:|---:|---:|
| 20 | 16,281 / 3,889 | 110.6 / 181.7 | 93.7 / 107.3 | 5.04 / 13.65 | 30.8 / 36.7 |
| 100 | 81,401 / 4,847 | 269.0 / 349.8 | 119.6 / 172.3 | 3.20 / 9.21 | 27.4 / 35.0 |
| 500 | 407,001 / 4,849 | 874.8 / 1,509.6 | 104.9 / 124.2 | 1.93 / 2.54 | 30.4 / 35.5 |
| 1,000 | 814,001 / 4,849 | 1,321.3 / 1,606.4 | 107.9 / 124.7 | 1.12 / 2.34 | 29.2 / 35.3 |

1,000 门时，首批 24 卡、733 个 DOM 元素，未压缩摘要 4,849 B。首卡 p95 ≤350、弹窗 p95 ≤100、初次挂载 ≤24 卡及摘要 ≤32 KiB 四项均达到门槛。同期旧路径的导入弹窗 p50 / p95 为 272.6 / 323.4。新摘要服务方法 p50 / p95 为 0.26 / 0.55。

逐键输入定位最早导入的一门课，30 次均只发出一次摘要请求，从第一次输入到唯一结果显示 p50 / p95 为 358.3 / 396.2。清空恢复首屏为 212.4 / 229.6。全库进度排序为 51.8 / 60.2，首屏 24 个标题逐项等于旧接口全局排序的前 24 项。19 个测量组各 30 次，失败数为 0。日期和进度排序的查询计划分别命中 `lesson_catalog_date` 和 `lesson_catalog_progress`，两者均无需临时排序。[列表与搜索原始记录](../tmp/reader-list-performance-20261124.json)

另用每次新建的浏览器上下文测量首次访问，仅预置合成账号的登录 Cookie。前两次构建的冷首卡 p95 分别达到 363.9、386.7，均超过 350 的目标。浏览器追踪显示，首次仅导航外壳的布局曾占用 104–125 ms。最终构建将快速返回的第一批卡片和导航合并显示，慢请求超过 120 ms 后仍先展示导航与导入入口。真实已登录列表请求的 SQL 观测由 2,006 降至 10。[第一轮冷访](../tmp/reader-list-cold-20261124.json) · [第二轮冷热对照](../tmp/reader-list-ui-final-20261124.json)

**最终 1,000 门列表冷首卡 p95 为 291.7 ms，热首卡为 93.4 ms，均达标。** 冷、热各 30 次，60 次零失败，各次均为 24 卡、725 个 DOM 元素。冷首卡 p50 为 221.8，热首卡 p50 为 76.7。冷导入弹窗 p50 / p95 为 30.8 / 36.6，热导入弹窗为 30.9 / 32.6。前表保留四个规模档位的同构建对照。[最终构建冷热样本](../tmp/reader-list-release-ui-20261124.json)

## 打开长课、词卡与阅读辅助

在 Chrome 158.0.8127.37 的 1280 × 800 桌面视口中，合成账号有 1,000 门背景课及一门含 4,994 个字符、974 个 token 的德语长课。每门背景课有 120 个 token，语料共用 36 个词，其中 8 个已掌握。每项预热一次，再正式测量 30 次。导航以当前页首个可见且可点的词为准，点击使用浏览器真实输入事件，双帧时间包含之后的两个画面刷新回调。词卡显示使用本地保存的词义数据，外部词典和语音合成不在计时范围内。

| 操作 | p50 | p95 | 成功 / 样本 | 门槛 |
|---|---:|---:|---:|---|
| 导航至首词可见双帧 | 83.5 | 99.0 | 30 / 30 | p95 ≤250 |
| 点击词至词卡可见双帧 | 30.8 | 33.1 | 30 / 30 | p95 ≤100 |
| 切换仿生加粗至本地状态更新 | 2.8 | 4.0 | 30 / 30 | 每次 <100，实测最大 4.1 |
| 切换仿生加粗至双帧 | 33.4 | 34.6 | 30 / 30 | p95 ≤100 |

30 次首屏各挂载 96 个词节点。可点首词的 DOM 时间 p50 / p95 为 75.2 / 91.4，点击至词卡 DOM 为 9.3 / 11.5。[长课浏览器样本](../tmp/reader-actions-performance-20261124.json)

## 后台导入期间读课

Node v24.11.1 在随机端口和临时 SQLite 中运行服务。每阶段预热 3 次，按每秒 10 次发起 100 个读程，并发上限为 12。每个读程顺序取得同一门课的正文、该课去重词的同账号词表、语种复习计数、该课短语。三组成功率均为 100%，失败、超时、因并发上限而丢弃的请求均为 0。

| 词表与负载 | 四请求 p50 | 四请求 p95 | 四请求 p99 | 词表每请求 SQL 观测数 | 成功 / 样本 |
|---|---:|---:|---:|---:|---:|
| 5 词，空闲 | 6.14 | 8.41 | 9.29 | 8 | 100 / 100 |
| 1,505 词，空闲 | 6.55 | 8.52 | 10.12 | 8 | 100 / 100 |
| 1,505 词，同时导入 | 6.56 | 9.80 | 13.91 | 8 | 100 / 100 |

并发阶段达到 p95 ≤350 的目标。三次长导入各拆成 41 门，共 13 个读程与导入重叠。基线并发 p95 为 782.10，使用全语种词表时每请求有 3,016 次 SQL 观测。新读路径的计数包含鉴权、准备和执行。耗时包含四个响应的传输及 JSON 解析。基准退出时已确认子进程终止及临时库清理。后端构建与基准文件联合 SHA-256 为 `a64a945744e3d4a9876da2f9c0233553d115dc3cd8ae26ea8c0a32b22b9f3bc8`。[300 个读课样本及三个阶段汇总](../tmp/reading-service-performance-20261124.json)

初版独立工作线程的三次导入耗时 2,124.61、2,493.79、2,865.74。按格式和语言延迟加载 EPUB 和分词库，按 64 行批量写入 token，并将单课进度的掌握词查询限定到本课关系及同用户词表索引后，最终三次导入耗时 380.06、350.60、405.38。基线三次为 261、600、434。分课、词及可搜索的进度索引在同一个 SQLite 事务中提交，其他连接只看到完整导入。HTTP 日志的导入 SQL 数只覆盖主连接。最终专项回归后端 138/138、前端 29/29，涵盖导入中断回滚、重复提交、用户隔离、五语种词形与短语、标词后的 HTTP 缓存重验证以及读路径回退。[优化前工作线程测量](../tmp/p1-reading-service-final.ndjson)

## Reader 复现与回退

从仓库根目录运行以下 PowerShell 命令。浏览器测试需要本机 Chrome 和 Playwright Core，可以通过 `CHROME_BIN`、`PLAYWRIGHT_CORE` 指定路径。

```powershell
npm.cmd --prefix apps/lingq run build:backend
npm.cmd --prefix apps/lingq run build:frontend
node scripts/benchmark-reading.mjs --report tmp/reading-service-rerun.json
node scripts/benchmark-lesson-list.mjs --sizes 1000 --group reading-actions --report tmp/reader-actions-rerun.json
node scripts/benchmark-lesson-list.mjs --report tmp/reader-list-rerun.json
node scripts/benchmark-lesson-list.mjs --sizes 1000 --group summary-ui --report tmp/reader-ui-rerun.json
```

构建时使用 `VITE_READER_LESSON_WORDS=0` 可让 Reader 默认请求旧的全语种词表。`VITE_READER_LESSON_SUMMARY=0` 可让素材列表与统计页切回旧数组接口。单个浏览器可以用 `localStorage.setItem('reader.lessonWords','0')` 和 `localStorage.setItem('reader.lessonSummary','0')` 分别覆盖。重新打开对应页面生效。值 `1` 强制启用新路径，`localStorage.removeItem(...)` 清除相应键后采用构建默认值。两项开关只控制读取。

## 互动首页、地图与离线包

正式同内容比较固定使用基线的 538 课，目录版本 `433ba195c24eff62a37a043612c55b2729e6fab7fa635fc9124eb324d3132e34`。目录原文 189,915 B，gzip 后 71,795 B，达到 ≤128 KiB 的门槛。去重后离线包有 1,045 个内容对象，解压正文合计 21,174,713 B，目录加分片按现有 gzip 资源计算的传输正文为 18,865,309 B。完整离线包在后台下载；首页关键路径只需要目录与必要进度。发布验证期间工作区持续新增课程。仓库发布目录保留了该 538 课清单及它引用的内容对象，复测命令显式指定哈希，即使默认目录增课也能复用本轮语料。[固定版本目录](../apps/immerso/public/data/catalog/versions/433ba195c24eff62a37a043612c55b2729e6fab7fa635fc9124eb324d3132e34.json) · [发布脚本](../apps/lingq/frontend/scripts/publish-course.mjs)

| Chrome 158 视口 | 冷首页 p50 / p95 | 热首页 p50 / p95 | 离线包安装 p50 / p95 | 按下指针至地图目标可见双帧 p50 / p95 | 成功 / 样本 |
|---|---:|---:|---:|---:|---:|
| 桌面 1440 × 900 | 367.3 / 414.4 | 203.4 / 226.9 | 1,780.11 / 2,067.43 | 62.5 / 78.0 | 30 / 30 |
| 手机视口 390 × 844 | 354.6 / 425.2 | 205.7 / 236.9 | 1,843.06 / 2,311.23 | 63.4 / 79.8 | 30 / 30 |

最终发行动作使用真实输入，由 IntersectionObserver 判断目标单元进入视口，再等双帧。60 个新环境均完整安装并可断网打开此前未访问的课，私有数据未进入共享缓存。每轮实际下载的目录与课程对象响应正文为 18,937,104 B，其中 1,045 个对象为 18,793,514 B，两次目录响应用去 143,590 B。首开地图均挂载 4 行，达到目标单元双帧 p95 ≤150。**从 pointerdown 到双帧完成，最终桌面和手机视口均观察到 0 个达到 50 ms 的主线程长任务。** 键盘进入德语第二单元首课后返回，两个视口的焦点均回到原行，滚动位置分别恢复至 211、186 CSS px。[最终发行构建的 60 个样本](../tmp/course-catalog-release-20261124.json)

较早的交叉观察器测量中，桌面地图切入曾记录到 6 个长任务，依次为 53、65、55、56、52、64 ms，手机视口为 0。早期逐帧读取元素边界的探针分别观察到 18、2 个长任务。保留两种探针对照，便于区分版本改动与主动读取边界所触发的同步布局。最终被测入口资源为 `course-CkLDbi-9.js` 和 `course-4FWGHE-v.css`，入口 HTML 为 4,806 B，SHA-256 是 `02a9b5ddd4b4033397dd5db0689cede68ff81cfc744ce973f3cf9fc4cb8b9d4d`。[早期交叉观察器测量](../tmp/course-catalog-io-20261124.json) · [边界探针对照](../tmp/course-catalog-verified-20261124.json)

同一地图的 Chrome 追踪发现，单元标题的两个文字箭头会匹配 Cambria Math。发行版使用 CSS 边框绘制原方向箭头，并调整地图字体顺序。两次布局诊断从 39、53 ms 降至 14、12 ms。该诊断提供原因线索，是否达到长任务目标采用上表独立 60 轮观测。[原字体追踪](../tmp/course-io-baseline-ab.json.trace.json) · [箭头追踪](../tmp/course-io-triangles-ab.json.trace.json) · [字体顺序追踪](../tmp/course-io-fonts-ab.json.trace.json)

同一批输入若从稍后的 `click` 事件起算，至目标可见双帧的桌面 p50 / p95 为 59.8 / 75.1，手机视口为 60.9 / 76.9。两种时间都来自真实输入，主表从更早的 `pointerdown` 起算。[测量起点实现](../scripts/benchmark-course.mjs)

服务端的 `COURSE_CATALOG_VERSION` 接受一个已发布目录的 64 位 SHA-256。统一网关的 `/course/api/catalog/manifest.json`、`/course/data/catalog/manifest.json`、`/data/catalog/manifest.json` 都读该版本的静态目录。回退时将环境变量设为保留的旧版本哈希并重启对应服务，恢复发布默认版本时取消这个变量。包内的课和图片以内容哈希寻址。Service Worker 校验新包完整性后才切换活动版本，仍打开的旧课按旧哈希读取。

升级冒烟测试从旧 SW 控制的新版首页开始，控制器变更后自动发出 6 个分片请求。中断后离线重启可以打开旧单课，恢复网络后后台安装自动完成，并移除以前缓存的私有音频。私有进度和账号 TTS 走网络。此条迁移链独立于首页耗时分位数。[断网恢复与升级记录](../tmp/course-catalog-passive-upgrade-20261124.json)

真实更新演练从 538 课升至 550 课。让一个新对象返回 HTTP 503 后，旧包继续可读；故障解除后安装自动完成。随后回切 538 课时新增对象请求为 0，缓存中的前一版标记为 550 课。此轮覆盖中途中断、重连、旧清单离线访问及显式版本回切。[完整故障与回滚记录](../tmp/course-catalog-lifecycle-20261124.json)

单个浏览器可执行 `localStorage.setItem('langrock.course.catalog','legacy')` 后刷新，改用旧的全量课程 API。清除这个键并刷新后采用构建默认值。构建配置 `VITE_COURSE_CATALOG=legacy` 可让发布包默认使用旧路径。`localStorage.setItem('langrock.course.keepCaches','1')` 可以在排查期间暂停后续完整版本切换时的旧资源清理，清除该键并重新加载可恢复正常清理流程。

仓库根目录的 `npm.cmd run build` 依次构建 Reader 后端、Reader 网页和互动课程并生成发布资源，路由和字节契约由 `node shell/lib/course-url-check.mjs` 检查。以下命令复测同版本的交叉观察器主测量。将 `intersection` 改为 `rect` 可复测逐帧读取目标边界的对照组。Chrome 可执行文件可由 `CHROME_PATH` 指定。

```powershell
$env:COURSE_CATALOG_VERSION = '433ba195c24eff62a37a043612c55b2729e6fab7fa635fc9124eb324d3132e34'
node scripts/benchmark-course.mjs --samples 30 --viewport both --visible-probe intersection --output tmp/course-performance-rerun.json
Remove-Item Env:COURSE_CATALOG_VERSION
```

## 发布与内容回归

最终发布构建的默认目录为 592 课（9,313 个活动屏，486 节补充课），哈希 `a60274dd7bcb70445894804907c290188a2d48b82e68b0671fa0d502c307cdc4`。该版目录 207,694 B，gzip 77,806 B。对 1,153 个对象逐一访问 API 和静态入口，响应正文完全一致。三个目录入口返回相同版本和 ETag。离线对象压缩后合计 19,239,258 B，加一份目录为 19,317,064 B。此处验证 592 课发布完整性；上方时延与 60 次安装实验使用固定的 538 课样本。[592 课发布目录](../apps/immerso/public/data/catalog/versions/a60274dd7bcb70445894804907c290188a2d48b82e68b0671fa0d502c307cdc4.json) · [默认版本逐对象 HTTP 对照](../tmp/course-592-aliases-20261124.json)

课程 URL 契约检查独立执行退出码为 0。28 个端点、5 个静态别名、404、gzip 与条件请求均通过。`/shared/difficulty.js` 恢复为 1,087 B，入口 HTML 为严格的 4,806 B。538 至 592 课之间每六课一版，共十个目录版本均完成内容校验。契约脚本把同步历史校验移到开始监听之前，避免与本机 HTTP 测量共用事件循环导致空闲连接被重置。[发布门禁脚本](../shell/lib/course-url-check.mjs) · [独立复跑日志](../tmp/final-integration-20261124-pkiiigm/06-course-final.log)

德语教学内容的“严格递进”断言在 `de-u4` 的补充故事 `de-books-68-s1` 仍然失败，判定句为 `Ihr Bruder fragt: „Hast du jetzt Zeit?“`。在保存的 538 课原教材和增长后的实时教材上，独立执行均复现于同一位置。这条教材门禁单独记录，数据分片、离线安装和地图耗时用各自的回归证据判定。[严格递进断言](../apps/lingq/backend/src/course/curriculum.test.ts) · [重建的 538 课教材](../tmp/course-original538-rebuilt-20261124.json)

| 全仓验证 | 最终独立检查 |
|---|---|
| 根目录构建 | `npm.cmd run build` 退出码 0，生成 Reader 后端、网页和互动课程发布树。[构建日志](../tmp/final-integration-20261124-pkiiigm/01-build.log) |
| 后端测试 | 894 / 895，上述德语故事递进用例失败。根 `npm.cmd test` 最后重跑仍退出 1，其余执行阶段通过。[最终全仓输出](../tmp/final-integration-20261124-pkiiigm/11-final-root-test.log) |
| 前端测试 | 36 个文件，353 / 353。扫码登录测试等待延迟加载的登录页渲染后，专项 5 / 5。[最终完整前端](../tmp/final-integration-20261124-pkiiigm/10-frontend-final-localhost.log) · [扫码专项](../tmp/final-integration-20261124-pkiiigm/08-local-scan-final.log) |
| 网关和补充集成 | Shell 契约 7 / 7，补充 Node 测试 3 / 3，日志 13 / 13，开发启动 7 / 7。聚合复习、桌面外观和字幕归属检查各 1 / 1。[最终集成输出](../tmp/final-integration-20261124-pkiiigm/11-final-root-test.log) · [补充测试](../tmp/final-integration-20261124-pkiiigm/05-supplemental.log) |

## 生产验证范围

本次在本机完成，未部署生产版本。可交付的分批手段是构建默认值和指定浏览器的独立覆盖。Reader 的现有 HTTP 日志记录请求 ID、规范化路由、HTTP 状态与时长、SQL 次数及时长；桌面浏览器实验另行记录首卡、点词双帧与下载字节。尚未开展生产小流量对照，未采集按发布版本、设备、课程数分桶的真实用户首屏数据，也没有真实手机芯片、蜂窝网络或生产用户离线安装率的测量。各表的离线安装成功率只反映隔离浏览器配置。[HTTP 遥测实现](../apps/lingq/shared/http-logging.cjs)

## 复测与后续优化

### Reader 已登录账号的到期复习计数

在同一个内存 SQLite 库建立一个账号、一门语种和 500 张到期卡。归档旧计数 SQL、生产服务 `getQueueSize` 和完整卡片列表轮换执行，每项预热 3 次后采样 30 次。耗时包括 SQL 准备、执行及 JSON 序列化。Node v24.11.1，SQLite 3.49.2。[本轮实参与原始样本](../tmp/review-count-production-20261124.json) · [此前的索引原型实验](../tmp/review-query-index-recheck-20261124.json)

| 同库操作 | p50（ms） | p95（ms） |
|---|---:|---:|
| 归档旧计数 | 58.91 | 71.01 |
| 优化后的生产计数 | 0.48 | 0.77 |
| 完整卡片列表 | 59.66 | 75.73 |

非空账号 ID 同时用于筛选到期记录和匹配词条的归属。查询计划以 `idx_review_user` 定位账号、语种、到期范围，再以 `idx_words_unique` 精确查词，生产 SQL 由 SQLite 自行选择索引。500 张完整卡的字段和顺序逐项通过校验，共 73,671 B。额外 7 组计数与列表长度一致，覆盖同词跨用户和语种、旧数据的空归属、重复到期记录、应排除的等级、未来和空日期、找不到对应词条以及匿名调用。[生产计数](../apps/lingq/backend/src/services/review-service.ts) · [回归用例](../apps/lingq/backend/src/services/review-service.test.ts)

在仓库根目录运行以下命令，输出文件名须尚未使用。[基准脚本](../tmp/review-count-production-20261124.cjs)

```powershell
npm.cmd --prefix apps/lingq run build:backend
node tmp/review-count-production-20261124.cjs tmp/review-count-production-rerun.json
```

### 互动课程首次读取进度与首页

对同一个合成登录账号，先读取默认进度，再保存相同进度并重复读取。两种状态均交错请求 `/course/api/progress` 和 `/course/api/review/due`，每个端点各预热 2 次、采样 30 次，计时包含读取和解析 HTTP 正文。两轮使用相同的 640 课目录。进度正文及 50 条复习项在保存前后逐项一致，响应均带 `private, no-store`。[优化前 HTTP 样本](../tmp/course-state-read-recheck-20261124.json) · [优化后 HTTP 样本](../tmp/course-state-read-recheck-optimized-20261124.json)

| 账号进度状态 | 端点 | 优化前 p50 / p95（ms） | 优化后 p50 / p95（ms） |
|---|---|---:|---:|
| 尚未保存 | 进度 | 62.61 / 76.52 | 4.55 / 9.30 |
| 尚未保存 | 到期复习 | 63.54 / 67.31 | 7.15 / 10.23 |
| 已保存 | 进度 | 2.65 / 4.56 | 3.46 / 6.62 |
| 已保存 | 到期复习 | 4.16 / 5.51 | 5.76 / 8.27 |

尚未保存时，旧读路径每次遇到三次 `stat` 缺失和两次设定为 25 ms 的同步等待。新路径首次遇到缺失后，用 `lstat` 检查主文件和备份，确认都缺失就返回默认进度，每次同步等待降为零。写入与备份恢复仍保留重试。已保存账号前后均为一次 `stat`、零等待，这组实测时延略有上升。[存储实现](../apps/lingq/backend/src/course/lib/store.ts)

账号、同步备份和进度专项共 26 项通过。新增用例覆盖空读后外部存档立即可见、只剩备份或主文件损坏时恢复，以及既有存档出现瞬时 `ENOENT` 或 `EBUSY` 后重试成功。[账号回归](../apps/lingq/backend/src/course/course-accounts.test.ts)

真实互动首页复测固定 Chrome 158.0.8127.37、桌面 1440 × 900、同一份入口 HTML 和 640 课目录，使用尚未保存进度的合成账号。每轮取 30 次已装好离线包、使用产品原有请求顺序的热导航；配对的预取实验样本不计入此表。两轮热导航的长任务数 p95 均为 0。[优化前浏览器样本](../tmp/course-home-attribution-20261124.json) · [优化后浏览器样本](../tmp/course-home-attribution-optimized-20261124.json)

| 首页测量 | 每轮样本 | 优化前 p50 / p95（ms） | 优化后 p50 / p95（ms） |
|---|---:|---:|---:|
| 热导航至首页按钮出现后双帧 | 30 | 220.4 / 245.5 | 112.6 / 131.6 |
| 热页调用进度 GET 至正文解析完成 | 30 | 140.1 / 147.5 | 10.8 / 13.1 |
| 热页到期复习 GET，浏览器资源计时 | 30 | 73.2 / 77.9 | 12.3 / 16.1 |
| 新浏览器上下文导航至首页按钮出现后双帧 | 6 | 323.8 / 383.6 | 273.2 / 505.5 |

这 6 次冷导航的 p95 是该轮最大值。冷首页中位数下降，尾部上升，现有样本只支持热首页提速的结论。

从仓库根目录完成上述后端构建后执行以下命令，各输出位置须使用新文件名。两个脚本固定使用目录版本 `9f79497678f2eab613fbf86be1355aec1cf7155e92531d869de5ad4297303cb1`。浏览器脚本使用已发布的互动首页，需要 Chrome 和 Playwright Core。[HTTP 复测脚本](../tmp/course-state-read-recheck-20261124.mjs) · [首页复测脚本](../tmp/course-home-attribution-20261124.mjs)

```powershell
node tmp/course-state-read-recheck-20261124.mjs --after-store-fix --output tmp/course-state-read-rerun.json
node tmp/course-home-attribution-20261124.mjs --after-store-fix --output tmp/course-home-rerun.json
```

### Reader 千门素材列表冷启动稳定性

原验收记录中的单批冷首卡 p95 为 291.7 ms。同条件复查旧构建时，第一批 30 次的 p50 / p95 为 353.2 / 429.4 ms，18 次超过 350 ms；第二批 30 次为 291.7 / 367.0 ms，4 次超线。两批导航均零失败，但 p95 均超过原门槛。[旧构建首批复查](../tmp/reader-recheck-20261124-l2ctfxk/reader-list.json) · [旧构建第二批复查](../tmp/reader-recheck-20261124-l2ctfxk/cold-repeat.json)

另用 8 次独立冷访问定位原因，旧构建 p50 / p95 为 376.2 / 434.0 ms，7 次超线，零失败。一次首卡布局耗时 101.9 ms，包含 80 次字体查找、合计 49.1 ms；该追踪也记录到微软雅黑和系统彩色表情字体的映射。[诊断样本](../tmp/reader-cold-font-baseline-20261124.json) · [Chrome 追踪](../tmp/reader-cold-font-baseline-20261124.json.trace.json)

最终生产构建分三批独立测量，每批重新启动 Chrome 和测试服务。每组预热一次后，各采集 30 次冷导航和 30 次热导航。冷访问每次新建浏览器上下文，只预置登录 Cookie。从导航开始，等首张真实课程标题取得可见高度，再等两帧。三批冷首卡 p95 均低于 350 ms，90 次冷访问中最慢一次为 280.0 ms。每次首屏均为 24 张卡、656 个 DOM 元素。[第一批原始样本](../tmp/reader-cold-release-20261124-1.json) · [第二批原始样本](../tmp/reader-cold-release-20261124-2.json) · [第三批原始样本](../tmp/reader-cold-release-20261124-3.json)

| 批次 | 冷首卡 p50 / p95 / 最大（ms） | 冷访问 >350 ms | 冷失败 / 样本 | 热首卡 p50 / p95（ms） | 冷导入弹窗 p50 / p95（ms） | 热导入弹窗 p50 / p95（ms） |
|---|---:|---:|---:|---:|---:|---:|
| 1 | 201.2 / 250.1 / 264.8 | 0 | 0 / 30 | 76.2 / 112.3 | 30.7 / 35.1 | 30.8 / 32.2 |
| 2 | 210.6 / 277.1 / 280.0 | 0 | 0 / 30 | 85.7 / 133.4 | 30.9 / 38.3 | 29.8 / 33.2 |
| 3 | 177.6 / 218.9 / 223.5 | 0 | 0 / 30 | 74.2 / 117.0 | 30.7 / 35.9 | 30.4 / 32.1 |

最终列表优先采用已安装的 Noto Sans SC，保留系统中文字体回退。相邻两版的诊断追踪中，首卡布局分别为 64.6 和 33.8 ms。启动时预加载同源 `/reader/api/auth/me`；若 80 ms 内返回，可直接挂载对应路由；等待更久时先显示常规加载状态。课程摘要仍在登录身份确认后请求。三批合计测量这些改动与列表样式、图标调整共同生效后的结果。[字体调整前追踪](../tmp/reader-cold-fix-20261124-b/pilot.json.trace.json) · [字体调整后追踪](../tmp/reader-cold-fix-20261124-c/pilot.json.trace.json)

卡片网格统一传递主题变量，卡片采用 CSS 类显示样式。进度环按实际百分比绘制，文字保留四舍五入值。导航和桌面删除操作使用内联矢量图标，沿用可访问名称和原生链接、按钮的键盘焦点。发布包使用原有单入口。鉴权慢时复用启动请求，后续刷新重新查询身份。定向前端回归共 22 项通过，覆盖登录状态切换及等待、扫码、深链、回退分页与卡片信息。[列表组件](../apps/lingq/frontend/src/pages/LessonListPage.tsx) · [启动入口](../apps/lingq/frontend/src/main.tsx)

另用真实 Chrome 核对启动和交互。未登录访问转至登录页，摘要请求数为 0；慢鉴权只发一次身份请求，认证前摘要请求数也为 0。首次连接失败后，第二次鉴权成功，显示 24 张卡。鼠标和键盘均可打开同一课并点击正文词，返回后焦点回到原链接。强制排除 Noto 后，浏览器实际使用 Microsoft YaHei，语种筛选深链、暗色与极简模式通过；启用旧列表开关后只请求旧接口，并显示 1,000 张卡。[浏览器交互原始记录](../tmp/reader-startup-contract-20261124.json)

基准使用 Windows 本机、Chrome 158.0.8127.37、1280 × 800 桌面视口；隔离的本地 Express 服务挂载真实 Reader API 和生产静态文件。入口文件 SHA-256 为 `8af0862869ce39e64cd45f0aca09c8d87681c917daaa2382b3efda937d295229`。缺少 Noto Sans SC 的系统、其他设备和生产网络上的冷首卡时延仍待实测。

从仓库根目录重新构建前后端，再运行三次独立基准。每次运行这段命令会为三个新报告分配不同于既有归档的文件名。[Reader 列表测量实现](../scripts/benchmark-lesson-list.mjs)

```powershell
npm.cmd --prefix apps/lingq run build:backend
npm.cmd --prefix apps/lingq run build:frontend
$runId = [guid]::NewGuid().ToString('N')
foreach ($batch in 1..3) {
  node scripts/benchmark-lesson-list.mjs --sizes 1000 --group summary-ui --samples 30 --report "tmp/reader-cold-rerun-$runId-$batch.json"
  if ($LASTEXITCODE -ne 0) { throw "Reader benchmark batch $batch failed" }
}
node scripts/benchmark-lesson-list.mjs --sizes 1000 --group startup-contract --samples 1 --report "tmp/reader-startup-contract-$runId.json"
```

### 本轮构建与集成回归

Reader 前后端生产构建均通过。本轮根目录 `npm.cmd test` 的先导检查通过 12/13 项，在首个本机 HTTP 回环连接遇到 `EACCES` 后提前退出。其余范围分开执行。前文“发布与内容回归”保留较早构建的验收快照。[本轮根命令最终日志](../tmp/reader-cold-integration-20261124-tkvg13q/14-root-final-default.log)

| 范围 | 本轮结果 |
|---|---|
| 后端受影响范围 | 复习服务 25 项、进度同步 11 项、课程账号 6 项，合计 42/42。[专项日志](../tmp/reader-cold-integration-20261124-tkvg13q/08-affected-backend.log) |
| 后端完整套件 | 使用可写临时目录复跑，751/901 通过。150 项失败中，148 项直接报告本机回环连接 `EACCES`，1 项预期 `ECONNREFUSED` 却得到 `EACCES`，另 1 项是此前已知的德语教材递进断言。[完整后端最终日志](../tmp/reader-cold-integration-20261124-tkvg13q/13-backend-final-default.log) |
| 前端完整套件 | 同一次运行 354/355。余下的 PWA 清单 HTTP GET 用例在允许回环的单独复跑中 1/1 通过。[完整前端日志](../tmp/reader-cold-integration-20261124-tkvg13q/06-frontend-serial-host.log) · [PWA 专项日志](../tmp/reader-cold-integration-20261124-tkvg13q/10-pwa-loopback.log) |
| 独立集成 | 已构建的 SQLite 内存库、Reader 挂载、双登录账号与游客网关三个检查各 1/1。[数据库](../tmp/reader-cold-integration-20261124-tkvg13q/04-node-default.log) · [Reader 挂载](../tmp/reader-cold-integration-20261124-tkvg13q/09-reader-mount.log) · [账号网关](../tmp/reader-cold-integration-20261124-tkvg13q/05-gateway-account.log) |
| 网关及当前发布包 | 网关 7 条路由契约均通过。发布包 URL 自检通过 28 个端点、5 组静态别名，以及目录和分片的 gzip 字节、ETag 304 与 404 正文契约。[网关契约](../tmp/reader-cold-integration-20261124-tkvg13q/12-gateway-contract.log) · [发布包检查](../tmp/reader-cold-integration-20261124-tkvg13q/11-current-release.log) |
