# 第二十六轮全面扫描报告（langRock 融合仓首轮 · 新增前端页面点检，修复 2 项融合回归缺陷）

- 扫描时间：2026-11-20（Round 26；**cron 改指 langRock 仓后的首轮**，N = 上一轮 25 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块权威副本即 `apps/immerso`；`rosetta-clone` 为融合前历史快照）
- 策略：功能逐项核对 → **前端页面错误点检（面向用户，本轮新增重点项）** → bug 扫描（npm test / 代码审查 / 服务冒烟）→ 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**163 项，163 通过，0 失败，0 取消**（158 基线 + 本轮 5 条共享内核回归）
- 本周期源码改动：`packages/shared/theme.js`（BUG-FA-01）、`shell/server.mjs`（BUG-FA-02 + 404 护栏）、`shell/lib/contract-check.mjs`（静态路由回归）、新增 `tests/shared-kernel.test.js`、新增 `scripts/frontend-audit.mjs`（点检工具）、`docs/AGENT-GUIDE.md` §6 改写

---

## 一、功能实现扫描

**0 新功能、0 功能回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 27 / 🟡 13 / ❌ 5**（连续第二十三轮功能面零变化）。

本轮为 langRock 融合后首轮，功能核对增加**融合态接线**一项：course 挂载于网关 `/course` 后，14 条 hash 路由、12 个视图、双静态挂载（`/data`、`/shared`）、PWA 三件套（manifest/sw/icons）、SW 断网回退目标（`/index.html`）全部实测在位（见第三节点检明细）。

## 二、前端页面错误点检（本轮重点，面向用户）

环境无 playwright/puppeteer，按既定降级路径实施 **jsdom + 活体 HTTP 双轨点检**，工具落盘为 `apps/immerso/scripts/frontend-audit.mjs`（后续轮次复用）。启动态：`npm run dev`（shell :4310 挂载 course 于 /course、reader 代理到 :3001/:5173）。

### 点检明细

| 区块 | 覆盖 | 结果 |
|---|---|---|
| A. HTTP 全扫 | 门户 / reader 8 路由 / course 27 资产与 9 API / v1 统一 API 4 端点，共 **54 项** | **54/54 符合预期**（状态码 + MIME + 关键接线） |
| B1. 门户 jsdom 实跑 | 门户首页真实执行（剥外链后）：共享主题令牌注入、四视图切换（今日总览/今日复习/语料发现/平台状态）、今日复习刷新交互、YouTube 转课表单 | **全过，零控制台错误**（修复 BUG-FA-01 后 `--lr-color-primary=#5B5BD6` 正常注入） |
| B2. course 12 视图渲染 | dashboard / course map / lesson player / review / phrasebook / library / stories / story reader / roleplay / vocab bank / settings / video learn，接活体 API 渲染 | **12/12 渲染成功**（5–132 DOM 节点，无白屏） |
| B3. 挂载适配器单测 | 内联垫片：`fetch('/api/*')`、`fetch('/data/*')` 前缀改写、幂等性、外链不动、导出锚点改写、根路径独立部署不改写 | **4/4 过** |
| C. 用户流（隔离数据） | 课程完成写入 → 复习提交（Leitner 进盒）→ 生词簿新增 → 设置写读一致 → 非法 lesson 护栏（404 而非 500） | **5/5 过**（进程内临时实例，`PROGRESS_STORE_PATH` 指向临时文件，不碰在线数据） |

**环境噪音已甄别（非缺陷）**：jsdom 未实现 `HTMLMediaElement.play()`，lesson/video 视图渲染时各报 1 次共 4 条——jsdom 限制，真机不出现。

**reader 交互点检的如实边界**：reader 是 ES module 的 React SPA，jsdom 不执行 module script，无法在其内实跑交互；本轮 reader 做 HTTP 级点检（8 路由 + `/reader/api/auth/*` 全 200、SPA 深链 200、dev 代理链路通）。**交互级点检需安装 playwright**——已列入后续轮次建议（见第六节）。

## 三、本轮新发现 Bug 与修复

### BUG-FA-01（P1 · 面向用户 · 已修复）共享内核 theme.js 以 CJS 导出被浏览器直载，门户设计令牌静默失效

- **现象**：门户 `<script src="/shared/theme.js">` 加载即抛 `ReferenceError: exports is not defined`（jsdom 复现；真实浏览器同样）——脚本在挂 `window.langRockTheme` **之前**就死了。
- **影响（面向用户）**：① 门户全部 `--lr-*` 设计令牌（主色/圆角/course 深色皮肤）**从未生效**，门户视觉降级；② 每次打开门户控制台一条报错。这是 langRock 体验层融合引入的回归（L4 交付时未在真实加载路径上验证）。
- **根因**：`packages/shared/theme.js` 是 CommonJS 文件（`exports.X = X`），却被当作浏览器脚本直载——双角色文件缺双模式导出。
- **复现**：`frontend-audit.mjs` B1 断言 `window.langRockTheme` 存在且 `--lr-color-primary` 已注入——修复前红。
- **修复**：改为双模式导出——`typeof module !== 'undefined' && module.exports` 时挂 CJS；`typeof window !== 'undefined'` 时挂浏览器全局。两侧互不干扰。
- **回归测试**：新增 `tests/shared-kernel.test.js` 5 条（浏览器沙箱直载不抛错、node require 可用、applyTheme 写 `--lr-*` 变量、门面同步 ×2）。**反向验证**：改回旧写法 → 「浏览器环境加载 theme.js 不应抛错」立刻红；恢复后 5/5 绿。

### BUG-FA-02（P2 · 服务端 · 已修复）shell 五处 `res.sendFile(path, next)` 成功回调也调 next()，ERR_HTTP_HEADERS_SENT 刷屏并污染连接

- **现象**：`/manifest.webmanifest`、`/sw.js`、`/index.html`、`/shared/theme.js`、门户 `/` 五条静态路由，sendFile 成功后回调 `next()` 继续向下走到 404 handler，对已发出的响应再 `res.status(404).json()` → 抛 `ERR_HTTP_HEADERS_SENT`（点检期间服务端日志实测重复出现）。
- **影响**：① 服务端错误日志刷屏；② keep-alive 连接被错误处理路径污染——点检中实测到 `/course/` 请求在连接复用上失败（`UND_ERR_SOCKET: other side closed`），属同一根因的连带症状。
- **根因**：`res.sendFile(p, fn)` 的 fn 在**成功时也会以 err=null 被调用**；把 `next` 直接当回调等于「发送成功也继续路由」。
- **修复**：① 五处回调改为 `(err) => { if (err) next(err); }`（仅出错时续路）；② 404 handler 增加 `headersSent` 防御护栏（双保险）。
- **回归测试**：`shell/lib/contract-check.mjs` 新增静态路由健康段——5 条静态路由 200 + **捕获 stderr 断言无 `ERR_HTTP_HEADERS_SENT`** + keep-alive 复用后续请求 200 + 404 信封正确 + 服务端零 clientError。**反向验证**：回退 sendFile 修复与护栏 → 自检立刻失败并打印该错误（exit 1）；恢复后通过。修复后服务端日志错误扫描为 **0 处**。

## 四、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **163/163 通过**（158 + 5 新增），0 失败 0 取消 |
| 契约自检（shell） | 7 条 v1 路由 + 5 条静态路由 + 404 信封 + 无重复写错误，全过 |
| 前端页面点检 | **0 项 finding**（54 HTTP + 门户实跑 + 12 视图 + 适配器单测 + 5 步用户流） |
| 代码审查 | 本轮新增/改动的融合态代码全部实跑验证：挂载适配器（index.html 垫片）、sendFile 族、theme 双模式、dev 代理前缀（上轮修复复测在位） |
| 代码审查（历史修复在位性） | ✅ R25-01（end→duration 换算）、R24-01/02（SW 音频键与清单去重）、R12-01、R13-01、R8-01 等均在位 |
| 服务器冒烟 | 4310 活体：门户 / reader / course / v1 全 200；服务端日志 0 错误 |
| 新发现 bug | 2 项（BUG-FA-01 P1 / BUG-FA-02 P2，均当轮修复 + 回归 + 反向验证） |

## 五、上一轮未修复项复核

Round 25 未遗留未修复 bug；历史 20 项编号缺陷本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 六、收敛判定与后续建议

- 连续第二十三轮功能面零变化；本轮 2 项新发现**均为 langRock 融合引入的回归**（非 course 模块既有缺陷），已全部当轮修复并配可失败的反向验证。
- 终止条件持续满足：无新功能差距、无未修复 bug、**前端页面点检零面向用户错误**、历史 bug 全部处置完成。

→ **维持最终阶段结论**，交付物刷新（见下）。

**后续建议（非缺陷）**：
1. 安装 playwright（`npm i -D playwright && npx playwright install chromium`）后，把 reader React SPA 的交互级点检（登录→导入→阅读→复习全流程）纳入 harness——这是当前唯一的环境边界；
2. 门主题/设计令牌若再新增消费方，沿用 `theme.js` 双模式导出约定（新增浏览器直载的共享文件必须过 `shared-kernel.test.js` 第一条）。

## 七、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变基。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环完整可用且全链路实测（含融合态挂载）。

## 八、本轮交付物

- `apps/immerso/docs/audit/ROUND_26.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（v15，逐功能验收报告，基线刷新 163/163）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（权威单一入口，刷新含 ROUND_1～26 全记录 + 逐功能验收报告 + 设计文档附录）
- 新增工具：`apps/immerso/scripts/frontend-audit.mjs`（前端页面点检，后续轮次复用）
