> **已废弃：** course 独立监听端口 3210 已删除，shell 是唯一入口；下文历史审计中出现的 3210 仅作当时记录，不要再启动独立 course 服务。

# 给协作 Agent 的工程指南

> 适用对象：正在改造 `rosetta-clone`（沉浸语 Immerso）与 `lingq-rosetta/apps/immerso` 的各协作 Agent。
> 依据：本项目 21 轮周期审计（16 项缺陷修复）、一次双项目合并（390+ 文件逐字节校验）的一线经验。
> 最后更新：2026-11-20（Round 21 时点：测试基线 **157/157 全绿**，功能矩阵 ✅27 / 🟡13 / ❌5，连续十余轮功能零变化）

---

## 0. TL;DR —— 十条纪律

1. **改前必读**：任何文件编辑前重新读取确认内容（并行会话可能在几分钟前刚改过）。
2. **小步可验**：一次改动只做一件事，改完立刻跑 `npm test`（基线 157，必须全绿）。
3. **修复必须配回归 + 反向验证**：新测试要先在旧代码上红、再在修复后绿；只写"能过的测试"等于没写。
4. **不要覆盖别人的轮次报告**：`ROUND_N.md` 归执行该轮的 Agent；要更正历史结论就新增"校正"小节，别重写全文（已发生过互相覆盖、丢实测数据）。
5. **不要重启别人的服务进程**：3210 上是并行会话起的服务；确需重启先确认，并在报告里注明"修复需重启生效"。
6. **写操作探测必须前后比对**：对运行中服务做 POST/PUT 探测，先记 `progress.json` 的 md5，探完复核未变（Round 10 曾污染真实进度并事后清理）。
7. **测试隔离四件套**：`STEPFUN_CONFIG_PATH` / `LIBRARY_CACHE_DIR` / `PROGRESS_STORE_PATH` / `TTS_CACHE_DIR` 全部重定向到 `mkdtempSync` 临时目录，绝不碰真实数据。
8. **桩要自给自足 + `finally` 还原**：不要依赖前一个用例留下的全局桩（Round 15 因此出现过假失败）。
9. **不要为凑数改状态**：把 🟡 标成 ✅ 而行为没变，是审计失真；状态以逐项清点为准。
10. **rosetta-clone 的任何源码改动，最终都要同步进 `lingq-rosetta/apps/immerso`**（字节一致），同步规则见 §7。

---

## 1. 并行协作规则（实证教训）

本仓库长期有 2 个 Agent 同时作业。以下都是真实发生过的事故与对策：

| 事故 | 对策 |
|---|---|
| 我方写的 `ROUND_6.md` / `ROUND_8.md` 被并行会话重写成短版，实测数据（端点清单、规模指标、修复在位性）丢失 | 轮次报告**只追加不重写**；确需更正，新增"§X 校正"小节并保留原文 |
| 同一文件被双方先后修改（`speech.js`：Round 3 我方改 `record()`/兜底，Round 15 对方改 `finish()` 引用清理） | 改动区域尽量错开；**改完必须通读整段**，确认两份修复叠加后仍自洽（这次是自洽的，但留下了重复粘贴两遍的注释，下一轮才发现） |
| 共享测试文件（`tests/api.test.js` / `frontend.test.js` / `library.test.js`）被多方编辑，出现过"中间态导致 2 失败、重跑即绿" | 新增测试**优先新建文件**（本项目已有 `recording.test.js` / `progress-validation.test.js` / `known-words.test.js` 四个独立文件可抄范式）；必须改共享文件时，改完立刻单文件 + 全套各跑一次 |
| 并行会话随建随删 `tests/zz-*.test.js` 临时脚本，导致合并校验反复报差异 | 这类临时脚本在合并校验里已显式排除（见 §7）；审计时看到 `zz-*` 失败先看文件是否还存在 |
| 修复写了但线上仍是旧行为（Round 8 记录了"3210 旧进程仍返回 200"） | 报告里明确写"需重启生效"；下次轮次复核时确认进程启动时间晚于代码 mtime |

**建议认领**（减少踩踏）：
- Agent A：功能/生产管线（`content/` 课程数据、`scripts/` Python 生成器、`apps/lingq/backend/src/course/library/` 分析引擎）
- Agent B：健壮性/体验/测试（`public/js/`、`apps/lingq/backend/src/course/routes/api.ts` 入口校验、`tests/`）
- 审计轮次与 ZIP 打包：由当轮执行者负责，交付物统一放 `docs/audit/`

---

## 2. 架构地图与高危模块

```
rosetta-clone/               # 纯前端模块：服务端已并入 apps/lingq/backend/src/course/
├── content/                # 只读内容资源（与代码分离，随版本发布）
├── shared/                 # 前后端共用的代码模块（difficulty.js）
├── public/                 # 零构建 ES Modules SPA
│   ├── js/app.js           # 哈希路由 + 离线提示
│   ├── js/api.js           # fetch 封装 + BASE 前缀适配（/course）
│   ├── js/store.js         # 端侧状态
│   ├── js/speech.js        # TTS/ASR/评分
│   ├── js/vad.js           # 端侧人声检测
│   ├── js/components.js    # DOM 帮助函数
│   └── js/views/           # 11 个视图
└── tests/                  # node --test，纯前端（服务端测试已并入 backend）
```

**高危模块与改动守则**：

| 模块 | 为什么危险 | 守则 |
|---|---|---|
| `public/js/speech.js` | 播放引用竞态高发区：`currentAudio` / `speakToken` / `audioCache` 三者生命周期交错；blob URL 60s 回收必须与 Map 删除同步；8 秒兜底定时器 | 任何"停止/清理"逻辑遵循两条范式：**只清理自己的引用**（`if (currentAudio === audio)`）、**令牌过期只早退不停止**（停播时机只在 `renderScreen()` 开头与 `playBlobUrl()` 开头） |
| `apps/lingq/backend/src/course/lib/store.ts` | 唯一状态文件 `progress.json`；`cache` + `cacheMtimeMs` + `.bak` + 3 次重试四套机制互相牵制；`persist()` 的顺序（tmp → 备份 → rename → 记录 mtime）不能调换 | 改读取/写入逻辑前先读 `tests/sync.test.js` 与 `tests/config-path.test.js`；外部修改自动重载、删文件不清内存都是**有意行为**，不要"顺手修掉" |
| `apps/lingq/backend/src/course/library/analyze.ts` | `tokenize()`/`keysOf()` 的口径**必须同时**用于"已掌握词"和"视频字幕"，否则理解度计算失真；review 条目 id 是 `${lang}:${词}` 且**不做编码** | 不要单独改一侧的分词规则；任何对 id 后缀的解码都要 try/catch（`%` 会抛 URIError，见 BUG-R12-01） |
| `apps/lingq/backend/src/course/routes/api.ts` | 入口校验分散在多处；`import` 入口必须保持宽松（数据恢复通道），`lesson`/`transcript`/`plan` 必须严格 | 新增加分页/数值参数统一走 `clampLimit()`；课程存在性校验统一 `findCourse()` + 404 + `code` |
| `public/js/views/lesson.js` | ~800 行播放器，七题型分发 + 自动发音 + VAD + 引擎 Chip | 切屏停播只在 `renderScreen()` 开头做一次；`autoSpeak` 回调里只做令牌校验 |
| `public/js/vad.js` | `AudioContext` 与麦克风轨道都要显式释放 | 任何 `await` 失败路径都要 `ctx.close()` |

---

## 3. 十六轮沉淀的缺陷模式（按出现频次排序）

| # | 模式 | 真实案例 | 修复范式 |
|---|---|---|---|
| 1 | **生命周期/引用竞态** | R13-01（VAD AudioContext 泄漏）、R15-01（旧播放迟到 settle 清掉新引用 → `stopSpeaking()` 失效、切页面后声音不停）、R15-02（过期分支误停新屏幕发音）、R3-02（8s 兜底孤儿音频与浏览器语音重叠） | 只清理自己的引用 + 令牌过期只早退 + 失败路径显式释放 |
| 2 | **返回值契约与调用方不一致** | R3-01（`record().stop()` 返回 `undefined`，三个调用方解构即 TypeError，整条降级录音链路失效）、R10-01（`transcript` 不校验 courseId，与 `plan` 契约不一致） | 改返回值前先 `grep` 全部调用方；相邻接口的契约要拉平 |
| 3 | **入口校验缺失** | R8-01（成绩写入不校验课程 → 进度堆积死条目）、R9-01（`limit=-3` 被 clamp 成 1）、R10-01、R3-01（plan courseId） | 集中校验助手 + 404/400 + 机器可读 `code` + 回归测试覆盖"合法值不受影响" |
| 4 | **编解码假设** | R12-01（`decodeURIComponent('50%')` 抛 URIError，且调用点在 try/catch 之外 → `/api/library/plan` 500，视频闭环入口失效） | 任何 `decodeURIComponent` 都 try/catch；id 生成端不做编码时，消费端就别假设编码 |
| 5 | **兜底/错误路径资源泄漏** | R13-01、R3-02、BUG-02（`audioCache` Map 无限增长） | 兜底定时器、blob URL、Map 条目、AudioContext 四类资源成对管理 |
| 6 | **测试环境噪音 vs 产品缺陷** | BUG-01（jsdom 未实现 `HTMLMediaElement.play/pause`，8 个 smoke 测试假失败） | 先判断是产品缺陷还是测试环境缺失；后者用桩解决，不要改产品代码迁就测试 |

> 经验规律：**每一轮新发现的缺陷，几乎都能归进上面 6 类**。改完代码后对着这张表自查一遍，比多写十个用例更管用。

---

## 4. 验证纪律

- **基线**：`npm test` 当前 **157/157**。任何改动前后各跑一次全套；只跑单文件不算验证。
- **反向验证**：修复后临时把代码改回旧写法，确认新测试变红，再改回来。Round 15 的 R15-01 就这样做过（`pauses=[]`）。
- **隔离四件套**（抄 `tests/api.test.js` 头部）：
  ```js
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'immerso-xxx-'));
  process.env.PROGRESS_STORE_PATH = path.join(tmpDir, 'progress.json');
  process.env.STEPFUN_CONFIG_PATH = path.join(tmpDir, 'stepfun.json');
  process.env.LIBRARY_CACHE_DIR = path.join(tmpDir, 'library-cache');
  process.env.TTS_CACHE_DIR = path.join(tmpDir, 'tts-cache');
  ```
- **桩写法**：自带 fetch / Audio / createObjectURL / MediaRecorder / AudioContext 桩，`finally` 里还原；不要复用上一个用例的全局状态。
- **慢测试**：全量 TTS 收集类用例用**有界样本**（6 条）驱动计数/进度语义，不要串行打完全部 ~240 条（NB-01 的教训，当前全套 ~80s）。
- **运行时验证**：服务在 3210 时，用 curl 复测关键路径（`/api/library/plan?video=…&courseId=ja` 应返回 coverageBefore/keyWords/sentences；假 courseId 三类入口应 404；`limit=-3` 应回退默认 50）。
- **冒烟清单**（10 项）：`/`、`/api/courses`、`/api/courses/:id/vocab`、`/api/review/due?limit=N`、`/api/speech/status`、`/api/library/channel?input=@EasyGerman`、`/api/library/info?video=…`、`/api/export.jsonl`、`/manifest.webmanifest`、`/sw.js`。

---

## 5. 剩余差距与路线图

**未实现 5 项**（设计文档明确的 Phase 2/3，不建议现在做重活）：

| 项 | 内容 | 建议 |
|---|---|---|
| F-41 | 日语 Pitch Accent 标注 | 需外部词典数据，成本高；先记录 |
| F-44 | 德语四格变位教学 | 需新增教学内容生产，属内容工程 |
| F-06 | 资产质检状态机（draft→reviewing→approved→archived） | 当前"数据文件即终态"是 MVP 有意选择；要做得先想清楚谁来看板 |
| F-26 / F-37 | AI Studio / LLM 内容生成 | 需接入 LLM 编排 + JSON Schema 校验；`lingq项目` 侧已有 DeepSeek 客户端可参考（但不要为此把两个应用耦合） |

**部分实现 13 项中，性价比最高的三项**（按投入产出排序）：

1. **F-33 SRS → FSRS**：调度数据结构已是"盒位 + 到期时间"，替换 `apps/lingq/backend/src/course/lib/srs.ts` 的算法层即可；注意 `ts-fsrs` v6 需 Node ≥24（当前 22），可选旧版或等运行时升级。
2. **F-40 日语书写三档开关**：furigana 渲染已具备，只缺设置页的三档选择器（纯假名 / 汉字+振假名 / 标准），改动局限在 `views/settings.js` + `lesson.js` 的 hints 判定。
3. **F-03 语调（tone）维度透传**：StepFun 侧能力已具备，把 `speed` 之外的 `tone` 参数从设置页一路带到 `/api/tts`（参照分语种音色 `ttsVoices` 的现成链路，那是 Round 2 做的样板）。

**明确不建议**：
- 把 🟡 改 ✅ 而行为不变（审计失真）；
- 为了"统一架构"把 immerso 的零构建 SPA 重写成 React（会破坏 PWA/离线/测试基线，且与 LingQ 前端重复）；
- 动 `content/courses.json` 的递进结构（`tests/curriculum.test.js` 是硬门禁：新词必须先 intro 再被使用）；
- 在没有回归测试的情况下重构 `analyze.js` 的分词口径（理解度计算的正确性全靠两侧一致）。

---

## 6. langRock 融合仓（`lingq-rosetta`）的同步规则

> Round 26 起改写：两个项目已融合为 **langRock**（reader × course 单进程单入口，`:4310`）。
> 旧的「字节级快照 + `npm run verify:merge`」模式已随融合作废（校验脚本已删除）。
> **当前事实：course 模块的权威副本就是 `lingq-rosetta/apps/immerso` 本身**，
> `rosetta-clone` 是融合前的历史快照（只读参考，不要再往里同步）。

- **修复同步方向**：在 `rosetta-clone` 发现的修复，定稿后同步进 `lingq-rosetta/apps/immerso`
  （Round 25 的 BUG-R25-01 即按此执行：`apps/lingq/backend/src/course/transcriptapi.ts` + 回归测试两处同步）。
- **融合态特有检查**（改 course 前端/网关后必跑）：
  1. `node apps/immerso/scripts/frontend-audit.mjs`——前端页面点检（HTTP 全扫 / 门户 jsdom 实跑 /
     course 12 视图渲染 / 挂载适配器单测 / 用户流），要求 0 项 finding；
  2. `npm run dev` 起栈后冒烟 `/`、`/reader/`、`/course/`、`/api/v1/status`；
  3. 挂载适配器（`public/index.html` 内联垫片）任何改动都要过 B3 单测（前缀改写/锚点/SW 作用域/根路径兼容）。
- **共享内核**：`packages/shared`（语种/难度/SRS/契约/主题）被三侧消费；纯 JS 侧用相对导入，
  reader 的 TS 侧按包名 `@langrock/shared` 解析（`npm run setup` 会跑 `scripts/link-shared.mjs` 自愈建链）。
- **运行时数据与密钥绝不带入**：`var/course/*.json`、`*.bak`、`tts-cache/`、`library-cache/`、`stepfun.json`（含 Key）。
- `tests/zz-*.test.js` 是并行会话的临时脚本，正式提交前清理。

---

## 7. 交付物口径（写报告时对齐这些数字）

- **功能矩阵**：**✅ 27 / 🟡 13 / ❌ 5**（合计 45）。早期轮次报告里有 26/13/6 与 26/12/7 两种旧口径，**以逐项清点结果为准**（ROUND_8 §五 有校正记录）。
- **测试基线**：157/157（19 个测试文件）。报告里写"上轮 N、本轮 M、新增 K 项及用途"。
- **规模指标**（复测脚本写法见 ROUND_13，注意故事数要单独循环统计，别写在 lesson 循环里）：26 路由 / 477 活动页 / 34 课 / 16 篇故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 11 视图。
- **缺陷台账**：十六轮共 16 项，13 项已修复、3 项已接受/已缓解（BUG-06 FSRS、NB-01 测试耗时、NB-05 duration 降级）。新增缺陷编号沿用 `BUG-R{N}-{K}`，并在当轮修复 + 回归 + 复验。
- **ZIP 交付**：放 `docs/audit/设计文档功能验收报告_ROUND1-<N>_<日期>.zip`，内含 README（交付说明 + 缺陷汇总）、逐功能验收报告、各轮扫描报告、设计文档附录；CRC 用 `zipfile.testzip()` 验过再写进报告。

---

## 8. 一页 checklist（每次改动前后对照）

**改动前**
- [ ] 重新读取目标文件全文（不只目标行）
- [ ] `grep` 该符号的全部调用方/引用
- [ ] 确认改动区域与其他 Agent 近 30 分钟的编辑不冲突

**改动中**
- [ ] 一次只做一件事；注释写"为什么"而不是"做了什么"
- [ ] 新数值/参数走 `clampLimit()`；课程存在性走 `findCourse()` + 404 + code
- [ ] 任何清理逻辑遵循"只清理自己的引用"；失败路径显式释放资源
- [ ] 任何 `decodeURIComponent` 加 try/catch

**改动后**
- [ ] `npm test` 全套绿（基线 157，只增不减）
- [ ] 新测试做过反向验证（旧代码上会红）
- [ ] 服务在跑则 curl 复测关键路径；写操作探测做过前后 md5 比对
- [ ] 更新 `docs/audit/ROUND_N.md`（追加，不重写别人的轮次）
- [ ] 同步进 `lingq-rosetta/apps/immerso` 并跑 `npm run verify:merge`（exit 0）
- [ ] 报告里写清：测试基线、新发现、修复结果、剩余差距、交付物路径
