---
name: lingq-full-functional-audit
description: "Audits a locally hosted LingQ-style language learning app (React frontend plus Express backend) by cross-checking rendered UI against backend API responses, then emits a printable HTML and PDF report with per-check steps, expected results and defect findings. Use when the user mentions LingQ, lingq project, language learner app, or asks to audit, check, inspect, smoke test, regression test, health check, verify, or QA the app or its features. Covers lesson list, import paths, reader tokenisation, word cards, dictionary lookup, reading aids such as furigana, jyutping, romanization, morpheme and part-of-speech highlighting, spaced repetition review queue, vocabulary, statistics, immersion threshold settings, minimalist mode, AI phrase scanning, AI rewrite, and text to speech voices. Also applies when a feature shows zero or empty despite real data, when frontend and backend may disagree on a field name or unit, when asking which features fail silently with no error, or when requesting an audit report as PDF."
---

# LingQ 语言学习器 — 全功能点检

> 本地运行的 LingQ 学习应用 → 逐项点检结果 + 可打印的点检报告（HTML / PDF）

## Language

All process output to user (progress updates, process notifications) follows the user's language.

## Objective

对本地运行的 LingQ 语言学习应用做一次完整功能点检：把页面实际渲染值与后端接口返回值逐项交叉比对，识别「页面不报错但功能实际失效」的缺陷，并产出带点检步骤、期望结果、实际结果与缺陷根因的报告。

## Prerequisites

- 本机已安装 Python 3，用于运行 `scripts/` 与 `tools/` 下的脚本。
- 生成 PDF 需要本机有 Chromium 内核浏览器可执行文件（Edge 或 Chrome），用于无头打印。
- 点检必须使用可销毁的隔离数据目录和一次性测试账号；不得对 `backend/data/`、用户既有浏览器会话或真实账号写入测试数据。

## Pre-execution Checks

### 1. Tool Readiness

If browser-act has been confirmed available in the current session → skip this step.

Invoke `browser-act` via Skill tool to load usage. If installation or configuration issues arise, collect the command's full error/timeout evidence, then repair or report the tool issue. Do not label the application as untestable merely because the browser tool is unavailable; continue all deterministic API, build, desktop, and service-level checks that do not require a browser.

本文档所有命令模板为省略会话参数的简写。实际执行时，`--session <会话名>` 必须紧跟在 `browser-act` 之后、子命令之前：

```
browser-act --session {会话名} eval "$(python scripts/check-servers.py)"
browser-act --session {会话名} navigate {url}
browser-act --session {会话名} wait stable
```

会话已存在则直接复用会话名，不要重复 `browser open`，也不要关闭他人会话。

### 2. Mandatory Isolated Test Environment and Normal Authentication

Browser functional testing must create and operate its own isolated application instance; do not wait for the user to pre-start services and do not use production-like local data.

1. Create a unique temporary directory outside `backend/data/`, for example `C:/Dell/lingq-audit-{timestamp}`.
2. Start the backend with `LINGQ_DATA_DIR` set to that directory, `BIND_HOST=127.0.0.1`, and a free non-default port such as `3002`. Verify `GET /health` returns `200` before proceeding.
3. Start a temporary Vite instance on a different free port such as `5174`, with `/api` proxied only to the isolated backend port. Never point the test frontend at an unknown process already listening on `3001`.
4. Create a dedicated BrowserAct session for the audit. Browser creation and login are authorized by the audit request; use no existing user session.
5. Navigate to `/login`. On a clean isolated database, use the UI's **创建首位管理员** form to create a random one-time administrator (username prefixed `audit_`, password generated only for this run). This is normal product behavior, not a permission bypass.
6. Confirm navigation to `/lessons` and that the browser has the normal HttpOnly session cookie. Test protected API/UI flows only after this login.
7. Where the application supports member accounts, create one through the administrator UI/API, log in in a second isolated session, and verify both authentication and authorization boundaries: unauthenticated user-data requests return `401`, members cannot reach administrator operations (`403`), and user-scoped data does not cross accounts.
8. Seed or import representative lessons through the authenticated application workflow. API setup is permitted only when it uses the authenticated test session; do not forge tokens, mutate the database directly, or bypass authorization to make UI assertions pass.
9. At completion, stop only processes and BrowserAct sessions created by this audit, then delete the isolated data directory and any temporary proxy configuration. Preserve logs and report artifacts only.

### 3. Service and Data Readiness

After normal login, run `eval "$(python scripts/check-servers.py)"` in the dedicated audit browser session.

- `backendReachable` is `false` → record an isolated-environment startup failure with service logs; do not attribute it to user permissions or the application feature under test.
- `lessonCount` is `0` → import or seed representative lessons through the logged-in isolated test account, then continue.
- Both normal → continue the functional audit.

### Windows Shell Compatibility

- The audit runner may execute shell commands through a POSIX-compatible layer even on Windows. Do not use PowerShell-only `$env:` syntax or assume `cmd.exe /c` will preserve chained commands.
- Prefer a small Node launcher with `spawn(..., { shell: true, env })`, or a tested script file, to start persistent services and inject environment variables. Verify the actual listener and response before declaring either service ready.
- If an existing port is occupied, do not kill an unknown process. Select another free port and configure both isolated backend and temporary frontend proxy consistently.
- BrowserAct network commands use a local command daemon. On the first command after daemon recovery or resource installation, allow at least 30 seconds and do not forcibly terminate the CLI merely because it produces no output during the first 8–10 seconds. Its normal command timeout is longer than that. If it still fails after 30 seconds, inspect the BrowserAct daemon logs for endpoint recovery, startup tasks, and resource-download events before classifying the browser layer as blocked.

## Capability Components

> This Skill's operational boundary = what the user can manually do in their browser. It only reads data already displayed to the user on the page, never bypassing authentication or access controls. Its role is equivalent to copy-pasting on the user's behalf — the data is already on screen, automation merely saves time. JS code is encapsulated in Python files under the `scripts/` directory, invoked via `eval "$(python scripts/xxx.py {params})"`. `$(...)` is bash syntax; it is recommended to use the bash tool for execution.

Below are all atomic capabilities discovered and verified during the exploration phase, listed by command template with parameters. Simply invoke them as needed — no need to read `scripts/*.py` source code or re-verify. Only inspect scripts when execution fails for troubleshooting. Combine freely as needed during execution.

所有检查脚本都在浏览器内通过同源 `fetch('/api/...')` 读取接口，同时读取当前页面渲染结果，因此一次调用即可比对「接口值 vs 页面显示值」。每个脚本返回的 `verdict` 字段以 `PASS` / `FAIL` / `INCONCLUSIVE` 开头，可直接作为点检结论。

### API: 服务与数据基线核对

`eval "$(python scripts/check-servers.py)"`

无参数。

Output example:
```json
{
  "frontendOrigin": "http://localhost:5173",  // 当前前端源
  "currentPath": "/lessons",           // 当前页面路径
  "backendReachable": true,            // 后端 /api/lessons 是否可达
  "lessonCount": 10,                   // 课程总数
  "languages": ["cantonese", "german"],  // 已有课程涉及的语种
  "message": null                      // 异常说明，正常时为 null
}
```

### API: 点检对象解析（先跑这个，拿到后续所有入参）

一次调用解析出后续组件需要的全部入参：每个语种的代表课程 id、该语种适用的辅助类型、以及可用于词汇复核的已有释义词。避免手工从课程列表里挑选。

`eval "$(python scripts/list-audit-targets.py)"`

无参数。代表课程按词数最多者选取（词数越多，对分词与辅助的检验越充分）。

Output example:
```json
{
  "lessonCount": 10,                   // 课程总数
  "representativeLessons": [
    {
      "language": "cantonese",         // 语种
      "lessonId": "dec59b0c-f1a9-4687-8e64-0037bc9739d2",  // 该语种代表课程 id
      "title": "粤语日常对话",          // 课程标题
      "totalWords": 51,                // 词数
      "applicableAids": "levelColor,jyutping"  // 可直接传给阅读辅助组件的 --aids
    }
  ],
  "wordsWithDefinitions": [
    {
      "language": "japanese",          // 语种
      "word": "会議",                   // 可直接传给词汇复核组件的词
      "level": 2,                      // 当前等级
      "definitionCount": 9             // 该语种已有释义的词数
    }
  ],
  "verdict": "PASS: audit targets resolved"  // 结论
}
```

### API: 课程进度单位契约核对

同时读取列表接口与统计接口的进度值，判断两者单位是否一致，并抓取页面上实际渲染的百分比。

`eval "$(python scripts/check-progress-contract.py)"`

无参数。在课程列表页 `/lessons` 或统计页 `/stats` 执行可同时取得页面渲染值。

Output example:
```json
{
  "probeLessonId": "ff411283-3477-4c2e-a800-919e18505915",  // 被抽样课程
  "probeLessonTitle": "逃げるは恥だが役に立つ #01",  // 课程标题
  "knownWords": 39,                    // 已掌握词数
  "totalWords": 49,                    // 总词数
  "listEndpointProgress": 0.7959,      // 列表接口返回的进度原始值
  "listEndpointUnit": "fraction(0-1)",  // 推断出的单位
  "statsEndpointProgress": 79.59,      // 统计接口返回的进度原始值
  "statsEndpointUnit": "percent(0-100)",  // 推断出的单位
  "unitsAgree": false,                 // 两接口单位是否一致
  "scaleRatio": 100,                   // 两值倍数关系，100 说明差两个数量级
  "renderedPercentsOnPage": [0, 1, 1],  // 页面卡片实际显示的百分比
  "verdict": "FAIL: ..."               // 结论
}
```

### API: 复习队列排期核对

比对「应进入复习的词数」与「实际到期卡片数」，识别复习排期从未运行的情况。

`eval "$(python scripts/check-review-queue.py --languages japanese,cantonese,german,italian,korean)"`

Parameters:
- --languages: 逗号分隔的目标语种，默认 `japanese,cantonese,german,italian,korean`

Output example:
```json
{
  "perLanguage": [
    {
      "language": "japanese",      // 语种
      "dueCount": 0,               // 接口报告的到期卡片数
      "cardCount": 0,              // 实际返回的卡片条数
      "reviewableWords": 5         // 等级 2-3 的词数，即应被排期的总量
    }
  ],
  "totalReviewableWords": 59,      // 全部语种应排期词数
  "totalDueCards": 0,              // 全部语种到期卡片数
  "verdict": "FAIL: ..."           // 有可复习词却无任何到期卡片即判失败
}
```

### API: 阅读辅助命中率核对

对指定课程计算各类阅读辅助的命中数，识别「开关可开但零输出」的静默失效。

`eval "$(python scripts/check-reading-aids.py '{lesson_id}' --aids levelColor,furigana,posHighlight,jyutping,romanization,morpheme,bionic)"`

Parameters:
- {lesson_id}: 课程 id
- --aids: 逗号分隔的辅助类型，默认包含全部七种

按语种选择有意义的辅助类型：日语用 `furigana,posHighlight`，粤语用 `jyutping`，韩语用 `romanization`，德语与意大利语用 `morpheme,bionic`。可直接取「API: 点检对象解析」返回的 `applicableAids`。

判定口径：以 `zeroHitAids` 与 `verdict` 为准。`rubyElementsRenderedOnPage` 是页面当前实际渲染的注音元素数，仅在沉浸模式且已开启注音开关时才大于 0，在文章视图下为 0 属正常，脚本不将其计入判定，不要据此判缺陷。`tokensBelowLevel4` 为 0 时说明该课已全部掌握、无可标注对象，此时零命中同样不构成缺陷。

区分「静态词表未覆盖」与「功能失效」：`morpheme` 与 `jyutping` 都依赖后端静态查表，零命中可能只是本课词汇不在表内。判定方法是对比同条件下的其他辅助——若 `bionic`（同样限德语与意大利语、同样受 opacity 门槛约束）有命中而 `morpheme` 为 0，则门槛与数据都不是原因，指向词表覆盖不足。要进一步确认，可比对课文 token 与词表的交集是否为空。

Output example:
```json
{
  "lessonId": "dec59b0c-f1a9-4687-8e64-0037bc9739d2",  // 课程 id
  "lessonTitle": "粤语日常对话",       // 课程标题
  "language": "cantonese",           // 课程语种
  "tokenCount": 68,                  // 课程 token 总数
  "tokensBelowLevel4": 22,           // 未掌握 token 数，即可被标注的对象
  "hitsPerAid": { "levelColor": 57, "jyutping": 0 },  // 各辅助命中数
  "rubyElementsRenderedOnPage": 0,   // 页面实际渲染的注音元素数
  "zeroHitAids": ["jyutping"],       // 有可标注对象却零命中的辅助
  "verdict": "FAIL: ..."             // 结论
}
```

### API: 沉浸模式门槛字段核对

独立统计等级 3+ 词数，并检查后端返回的字段名是否为前端所读取的字段名。

`eval "$(python scripts/check-settings-fields.py --languages japanese,cantonese,german,italian,korean)"`

Parameters:
- --languages: 逗号分隔的目标语种，默认五语种

在设置页 `/settings` 执行可同时取得页面渲染值。

Output example:
```json
{
  "perLanguage": [
    {
      "language": "cantonese",           // 语种
      "responseKeys": ["enabled", "threshold", "currentCount"],  // 接口返回的字段名
      "enabled": false,                  // 沉浸模式是否已开启
      "threshold": 50,                   // 开启门槛
      "countUnderBackendKey": 37,        // 后端字段下的计数
      "countUnderFrontendKey": null,     // 前端所读字段下的计数，null 即读不到
      "actualLevel3PlusWords": 37        // 独立统计的真实等级 3+ 词数
    }
  ],
  "renderedOnPage": [],                  // 设置页实际显示的门槛进度
  "fieldNameMismatch": true,             // 字段名是否错位
  "verdict": "FAIL: ..."                 // 结论
}
```

### API: 统计内部一致性核对

校验词汇分布各等级之和是否等于其总数，以及「已掌握词汇」是否等于等级 4 桶。

`eval "$(python scripts/check-stats-consistency.py '{language}')"`

Parameters:
- {language}: 目标语种

Output example:
```json
{
  "language": "cantonese",           // 语种
  "knownWordsCount": 37,             // 接口报告的已掌握词数
  "distribution": { "level1": 35, "level2": 1, "level3": 0, "level4": 37, "total": 73 },  // 等级分布
  "sumOfLevels": 73,                 // 各等级实际求和
  "countedFromVocabulary": { "level4": 37 },  // 由词汇接口独立统计的分布
  "readFromStatsPage": false,        // 是否在统计页执行，决定能否读到渲染值
  "renderedSnippets": null,          // 统计页渲染文本，非统计页时为 null
  "problems": [],                    // 发现的不一致项
  "verdict": "PASS: ..."             // 结论
}
```

### API: 词组存储去重核对

`eval "$(python scripts/check-phrase-duplicates.py '{lesson_id}')"`

Parameters:
- {lesson_id}: 课程 id

Output example:
```json
{
  "lessonId": "ff411283-3477-4c2e-a800-919e18505915",  // 课程 id
  "storedPhraseCount": 5,            // 已存词组行数
  "distinctPhraseCount": 4,          // 按「文本+位置」去重后的数量
  "duplicates": [{ "phrase": "禁じ手@37-38", "rowCount": 2 }],  // 重复项
  "verdict": "FAIL: ..."             // 结论
}
```

### DOM: 阅读器渲染核对

以句子行为锚点统计正文 token，并核对视图控件是否齐全。需先导航到某课程阅读页。

`eval "$(python scripts/check-reader-render.py)"`

无参数。

极简模式会按设计隐藏部分控件，脚本读取 `minimalist-mode` 本地存储值后据此调整判定，不会把有意隐藏误判为缺陷。

Output example:
```json
{
  "url": "/lessons/dec59b0c-f1a9-4687-8e64-0037bc9739d2",  // 当前路径
  "sentenceRowCount": 7,             // 句子行数
  "tokenCount": 68,                  // 正文 token 数，应与接口 token 数一致
  "sampleTokens": ["今日", "天气"],   // 抽样 token，用于确认切分正确
  "viewControlsPresent": { "文章": true, "沉浸": true },  // 视图控件是否存在
  "buttonTitles": ["朗读", "跟读"],  // 工具栏按钮
  "minimalistMode": false,           // 极简模式开关状态
  "pagination": { "current": 1, "total": 1 },  // 分页状态
  "newWordsShown": 11,               // 页面显示的新词数
  "problems": [],                    // 发现的问题
  "verdict": "PASS: ..."             // 结论
}
```

### DOM: 语音合成覆盖核对

`eval "$(python scripts/check-tts-voices.py)"`

无参数。语音列表异步加载，脚本内已等待 `voiceschanged` 事件，避免误判为缺失。

Output example:
```json
{
  "totalVoices": 25,                 // 本机可用语音总数
  "perLanguage": [
    {
      "language": "cantonese",       // 语种
      "langCode": "zh-HK",           // 应用请求的语言标签
      "exactMatches": 1,             // 精确匹配的语音数
      "prefixMatches": 6,            // 同语言前缀匹配数
      "voiceName": "Google 粤語（香港）"  // 命中的语音名，无命中时为 null
    }
  ],
  "missingLanguages": [],            // 无任何可用语音的语种
  "verdict": "PASS: ..."             // 结论
}
```

### API: 文本导入回归

创建一门一次性课程验证导入与分词链路，标题带 `AUDIT-TEMP` 前缀便于清理。

`eval "$(python scripts/probe-import-text.py '{sample_text}' --language korean --title AUDIT-TEMP-text-import)"`

Parameters:
- {sample_text}: 用于导入的样本文本，需与 `--language` 语种一致
- --language: 目标语种，默认 `korean`
- --title: 课程标题，默认 `AUDIT-TEMP-text-import`，务必保留 `AUDIT-TEMP` 前缀以便清理

Output example:
```json
{
  "createdLessonId": "2e998920-2637-4799-a34c-710eeb5387a0",  // 新建课程 id
  "title": "AUDIT-TEMP-text-import",  // 课程标题
  "language": "korean",              // 语种
  "tokenCount": 11,                  // 分词得到的 token 数，为 0 即导入失败
  "titleRoundTrippedIntact": true,   // 标题是否原样回传，用于验证编码
  "verdict": "PASS: ..."             // 结论
}
```

### API: 清理点检产生的临时课程

`eval "$(python scripts/cleanup-audit-lessons.py --prefix AUDIT-TEMP --include-simplified true)"`

Parameters:
- --prefix: 临时课程标题前缀，默认 `AUDIT-TEMP`
- --include-simplified: 是否同时删除 AI 改写产生的「（认知极简版）」课程，默认 `true`

Output example:
```json
{
  "matched": 1,                      // 匹配到的临时课程数
  "deleted": ["AUDIT-TEMP-text-import"],  // 已删除的课程标题
  "failed": [],                      // 删除失败项
  "verdict": "PASS: ..."             // 结论
}
```

### AI Workflow: 词卡与词典交互走查

词卡涉及点击具体词、读取弹出面板、应用释义，元素索引每次会话动态分配，需实时获取，无法脚本固化：

1. `navigate {前端源}/lessons/{lesson_id}` → 页面加载完成，标题为课程名
2. `wait stable`
3. `state` 定位正文中的一个词（选未掌握的词，颜色区别于正文）→ `click <index>`
4. `state` 读取右侧词卡面板，确认包含：读音、词性、词典来源分组、等级滑块、上下文句、朗读按钮
5. `state` 定位「使用此释义」按钮 → `click <index>`
6. 复核落库：`eval "$(python scripts/check-vocabulary-entry.py '{word}' --language {language})"`

Output example:
```json
{
  "word": "会議",                     // 被点检的词
  "found": true,                     // 是否已入库
  "level": 2,                        // 当前等级，应由 1 升至 2
  "definitions": ["Meeting"],        // 已保存释义
  "reading": "かいぎ",                // 读音
  "partOfSpeech": "名詞",             // 词性
  "verdict": "PASS: ..."             // 结论
}
```

### AI Workflow: 视图模式与外观面板走查

视图切换与面板开关依赖视觉确认，交由 Agent 操作：

1. 阅读页 `state` 定位「句子」按钮 → `click <index>` → `eval` 读取页面文本，确认出现「第 N / M 句」与逐句朗读、翻译入口
2. `state` 定位「🌐 翻译」按钮 → `click <index>` → 等待数秒 → 读取页面文本，确认译文出现在原句下方
3. `state` 定位「沉浸」按钮 → `click <index>` → 确认进入沉浸视图，出现辅助开关区
4. 逐个切换辅助开关（`role=switch`）→ 每次切换后调用「阅读辅助命中率核对」组件，并用 `eval` 统计 `ruby` 元素数变化
5. `state` 定位「Aa」外观设置 → `click <index>` → 确认包含背景主题、字号、行距、字体、高亮样式（浅色与深色分设）与预览区
6. `screenshot` 留存视觉证据

### AI Workflow: AI 词组扫描与认知极简改写走查

两项都是耗时的模型调用，需视觉确认结果，且改写会新建课程：

1. 阅读页 `state` 定位「AI 扫描整篇文章词组」按钮（title 含「扫描」）→ `click <index>`
2. 等待 20–30 秒（长文更久）→ `eval` 读取页面文本，确认出现候选词组与释义，以及专有名词分组
3. `state` 定位任一词组的接受按钮 → `click <index>` → 调用「词组存储去重核对」组件确认落库且无重复
4. 认知极简改写：`state` 定位「认知极简」按钮 → `click <index>` → 等待模型返回 → 确认跳转到新课程，标题以「（认知极简版）」结尾，且原课程仍在列表中
5. 走查结束后调用清理组件移除改写产生的课程

判定依据：词组扫描返回的词组数应大于 0 且释义非空；改写必须新建课程而非覆盖原课程。

### Composite: 一轮完整点检（后端契约 + 前端渲染 + 报告）

跨页面执行，按顺序采集全部结果后生成报告：

1. `navigate {前端源}/lessons` → `wait stable` → `eval "$(python scripts/check-servers.py)"`
2. `eval "$(python scripts/list-audit-targets.py)"` → 记下 `representativeLessons` 与 `wordsWithDefinitions`，后续步骤的 lesson_id、aids、word 全部取自这里
3. `eval "$(python scripts/check-progress-contract.py)"`
4. `eval "$(python scripts/check-review-queue.py)"`
5. 对第 2 步返回的每个代表课程：
   a. `navigate {前端源}/lessons/{lessonId}` → `wait stable`
   b. `eval "$(python scripts/check-reader-render.py)"`
   c. `eval "$(python scripts/check-reading-aids.py '{lessonId}' --aids {该条的 applicableAids})"`
   d. `eval "$(python scripts/check-phrase-duplicates.py '{lessonId}')"`
   e. `eval "$(python scripts/check-vocabulary-entry.py '{该语种的 word}' --language {language})"`
6. `navigate {前端源}/stats` → `wait stable` → 对每个语种 `eval "$(python scripts/check-stats-consistency.py '{language}')"`
7. `navigate {前端源}/settings` → `wait stable` → `eval "$(python scripts/check-settings-fields.py)"`（在设置页执行才能同时采集页面渲染值）
8. `eval "$(python scripts/check-tts-voices.py)"`
9. 导入回归：`eval "$(python scripts/probe-import-text.py '{sample_text}' --language {language})"`
10. 交互走查：执行上述三个 AI Workflow 组件
11. 清理：`eval "$(python scripts/cleanup-audit-lessons.py)"`，随后再跑一次确认 `matched` 为 0
12. 汇总为 findings JSON 并生成报告（见「报告生成」）

## 报告生成

报告渲染器是本地文件工具，不是浏览器 JS 封装，因此放在 `tools/` 而非 `scripts/`。

输出位置约定：中间产物（findings JSON、逐项结果）放 `tmp/`；最终报告（HTML 与 PDF）默认输出到 `tmp/`，若用户指定了交付目录则输出到该目录。用户未指定时不要自行写入项目文档目录。

### 步骤 1：写 findings JSON

把采集结果整理为如下结构，存为 `tmp/findings.json`：

```json
{
  "title": "LingQ 语言学习器 — 全功能点检报告",
  "subtitle": "Functional Audit Report",
  "meta": { "点检方式": "browser-act 浏览器自动化 + 后端 API 交叉核对", "被测环境": "前端 5173 / 后端 3001" },
  "summary": ["结论段落一", "结论段落二"],
  "note": "需要强调的提醒，无则省略",
  "checks": [
    {
      "id": 1,
      "module": "课程管理",
      "feature": "课程列表加载",
      "steps": "访问 /lessons，读取 DOM",
      "expected": "课程按导入时间倒序渲染",
      "result": "PASS",
      "actual": "一致"
    }
  ],
  "findings": [
    {
      "id": "F-01",
      "severity": "P1",
      "title": "缺陷标题",
      "steps": "复现步骤",
      "expected": "期望结果",
      "actual": "实际结果，附具体数值",
      "root_cause": "根因，定位到文件与行号",
      "fix": "修复方向"
    }
  ],
  "limitations": ["方法局限说明"],
  "footer": "报告页脚"
}
```

字段取值：`result` 为 `PASS` / `FAIL` / `PARTIAL` / `ENV` / `INCONCLUSIVE`；`severity` 为 `P1` / `P2` / `P3` / `ENV`。`checks` 按 `module` 自动分组成表。

### 缺陷工单规则（强制）

点检发现问题后，**只记录证据并提出工单，不直接修复业务代码**。测试代理不得为了让用例通过而修改生产实现、放宽断言、跳过步骤或删除失败数据。

- 第一条缺陷工单编号固定为 `SWIM-001`；后续依次使用 `SWIM-002`、`SWIM-003`。
- 编号必须在本轮点检中保持唯一；执行前检查项目既有工单/报告，若已存在编号则从最大编号加一继续。
- 每条工单必须至少包含：编号、标题、优先级/严重度、发现时间、测试环境、账号/权限角色（不得写密码或 session token）、前置条件、详细复现步骤、期望结果、实际结果、影响范围、证据位置、初步根因/涉及文件、修复建议、验收标准、是否可稳定复现。
- 工单中的账号只能使用脱敏角色名，例如“隔离环境管理员”“隔离环境成员”；不得写入密码、Cookie、Bearer token、完整课程正文或其他敏感数据。
- 只有明确验证为缺陷的问题进入 `findings` 和工单；服务未启动、BrowserAct 不可用、网络不可达等环境问题记录为 `ENV`，不得伪装成产品缺陷。
- 工单建议输出到 `tmp/work-orders/SWIM-001.md` 等中间目录；最终报告的 `findings[].id` 必须与工单编号一致，并在 `actual` 或 `evidence` 中互相引用。
- 缺陷确认后停止对该缺陷的修复性操作，继续其他独立用例前先保留原始证据。修复必须由后续明确的开发任务完成，修复后再执行回归点检。

工单模板：

```markdown
# SWIM-001 — [缺陷标题]

- **严重度**: P1 / P2 / P3
- **发现时间**: [ISO 8601]
- **测试环境**: [隔离环境地址、版本、浏览器]
- **测试角色**: [脱敏角色名]
- **前置条件**: [数据和状态]
- **复现步骤**:
  1. [步骤]
  2. [步骤]
- **期望结果**: [期望]
- **实际结果**: [实际，附状态码/页面证据]
- **影响范围**: [用户/功能/数据影响]
- **证据**: [结果 JSON、截图、网络记录或日志路径]
- **初步根因**: [定位到文件/接口；未经确认写“待定位”]
- **修复建议**: [方向，不直接实施]
- **验收标准**: [可验证条件]
- **稳定复现**: 是 / 否 / 待确认
- **状态**: 新建
```

### 步骤 2：渲染 HTML

`python tools/render-report.py tmp/findings.json --out {输出目录}/audit-report.html`

### 步骤 3：转 PDF

用本机 Chromium 内核浏览器无头打印。Windows 下 Edge 通常位于 `C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe`：

写成单行，不要用反斜杠续行——部分 shell 包装会在续行处断句，导致 `--print-to-pdf=...` 被当成独立命令并报 `syntax error near unexpected token`：

```
"{浏览器可执行文件路径}" --headless --disable-gpu --no-pdf-header-footer --print-to-pdf="{输出目录}/audit-report.pdf" "file:///{audit-report.html 的绝对路径}"
```

无头打印会输出若干与打印无关的 ERROR 日志行（任务管理器、同步服务等），只要出现 `bytes written to file` 即为成功。命令回显的路径在非 ASCII 目录下可能显示为乱码，属回显编码问题，实际文件名正常，用文件列表确认即可。

### Shell 兼容注意

- 路径含非 ASCII 字符（如 `lingq项目`）或空格时，始终用双引号包裹整个路径
- 串联命令统一用 `;` 或 `&&`；不要用裸 `&`（在 bash 中意为后台执行，且紧跟其他记号时会触发语法错误）
- `eval "$(python scripts/xxx.py)"` 中的 `$(...)` 是 bash 语法，需用 bash 工具执行；若 shell 不支持命令替换，改为先落盘再读取：`python scripts/xxx.py > tmp/x.js` 然后 `eval "$(cat tmp/x.js)"`
- 单条命令内不要嵌套两层 `$(python ...)`，外层 shell 会重复求值导致相对路径解析错误

## Enum Parameters

[API] language — 取值来自「服务与数据基线核对」组件返回的 `languages` 字段，即当前已有课程涉及的语种。应用支持的完整集合：`japanese`、`cantonese`、`german`、`italian`、`korean`

[API] lesson_id — 取值来自 `GET /api/lessons` 返回的 `id` 字段，可直接复用「服务与数据基线核对」组件的调用结果

[API] aids — 阅读辅助类型固定为七种：`levelColor`（通用）、`furigana` 与 `posHighlight`（日语）、`jyutping`（粤语）、`romanization`（韩语）、`morpheme` 与 `bionic`（德语、意大利语）。取值方法见上文组件「API: 点检对象解析」返回的 `representativeLessons[].applicableAids`，可直接传入

[API] word — 词汇复核组件的入参，须是已保存释义的词；取值方法见上文组件「API: 点检对象解析」返回的 `wordsWithDefinitions[].word`。不要凭空构造词，未入库的词会直接判 FAIL

级联依赖：language → lesson_id → aids（先确定语种，再取该语种的代表课程与适用辅助）。跨语种请求辅助必然零命中，属预期行为而非缺陷，例如对日语课程请求 `jyutping`。language → word 同理，词与语种必须匹配

## Success Criteria

`每个执行的检查组件均返回可解析 JSON 且 verdict 非空；判为 FAIL 的项目在报告 findings 中均有对应条目；报告 HTML 生成成功且 PDF 页数 >= 1；点检产生的临时课程清理后 cleanup 组件返回 matched = 0`

## Known Limitations

- 仅适用于本地开发环境，检查脚本通过前端同源 `/api` 代理访问后端；若前端未配置该代理则全部接口检查失效
- 阅读器 token 的定位依赖句子行的内联 flex 布局特征，正文元素无 class 或 data 属性可用；若阅读器改版调整布局结构，`check-reader-render.py` 的锚点需同步更新
- `morpheme` 与 `jyutping` 辅助的后端实现为静态查表（词素表约 30 词，粤拼表仅收繁体字形），覆盖率低，零命中在多数课程上是常态；本组件只报告命中数，是否判为缺陷需按上文「区分静态词表未覆盖与功能失效」的方法定性
- ASS 与 EPUB 导入需要真实样本文件，本组件仅覆盖文本导入；这两种格式建议以项目自带单元测试判定
- 网页导入依赖目标站点可达性，网络受限时会报连接失败，需换用可达站点复核后才能判定代码链路是否正常，不可直接判为缺陷
- 语音合成仅核对语音是否存在与语言标签是否匹配，不验证朗读与跟读高亮的实际同步精度
- AI 词组扫描与认知极简改写会真实调用模型，耗时数十秒且消耗额度；改写会新建课程，务必执行清理组件
- 词汇等级与释义类检查会真实写入数据库，等级变更不会自动回滚，点检后词汇状态与点检前存在差异
- 未覆盖多浏览器兼容性与无障碍（键盘导航、屏幕阅读器）专项

## Execution Efficiency

- **Batch orchestration**: 在同一会话内串行执行命令模板，不要在同一浏览器内并行（易引发状态竞争与请求乱序）。同一页面上的多个检查连续执行，不要反复导航
- **Test before batch execution**: 多语种批量点检前，先用 1 个语种跑通完整链路确认脚本可用，再展开全量
- **Reduce redundant pre-operations**: 按页面分组执行——列表页做完进度与基线检查，再进阅读页做渲染与辅助检查，最后统一进统计页与设置页，避免在页面间来回跳转
- **Error resumption**: 逐项保存检查结果到 `tmp/`，中断后从断点续跑，不必整轮重来
- **Page-scoped rendering values**: 涉及页面渲染值的检查（进度、门槛、统计）必须在对应页面执行，否则渲染字段返回空值或 null；脚本已加页面守卫，但接口部分仍会正常返回，注意区分

## Experience Notes

Path: `{working-directory}/browser-act-skill-forge-memories/lingq-audit-lingq-full-functional-audit.memory.md`

working directory 固定取被测项目的根目录（即包含 `frontend/` 与 `backend/` 的那一层），不要用脚本所在目录，否则每次执行会读写到不同位置而丢失记忆。

**Before execution**: If the file exists, read it first — it records unexpected situations encountered during past executions (e.g., a strategy has become ineffective); adjust strategy order accordingly.

**After execution**: If an unexpected situation is encountered (strategy became ineffective, page redesigned, anti-scraping upgraded, better path discovered), append a line:
`{YYYY-MM-DD}: {what happened} → {conclusion}`

Normal execution does not write to the file. Do not record what keywords were used or how many results were returned — those are task outputs, not experience.
