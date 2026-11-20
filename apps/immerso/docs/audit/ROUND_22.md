# 第二十二轮全面扫描报告（收敛确认轮 · 连续第十九轮功能零变化）

- 扫描时间：2026-11-20（Round 22，cron 周期监控轮；N = 上一轮 21 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → 代码审查（历史修复在位性）→ bug 扫描（npm test / 服务器冒烟 + 边界探测 + 写探测前后比对）→ 收敛判定
- 测试基线：**157 项，157 通过，0 失败，0 取消**（与 Round 21 一致）
- 运行冒烟：11 个端点全 200；真实链路（channel resolve → info → plan → transcript）正常
- 本周期并行会话源码改动：**0**（其自 Round 21 的 08:19 后未再提交；本轮周期内唯一的仓库变更是协作指南 `docs/AGENT-GUIDE.md` 落盘，见 §五）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标脚本实测：

| 指标 | 实测 | Round 21 记录 |
|---|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 | 26 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） | 477 |
| 课程 | 34 课（日/德各 17） | 34 |
| 沉浸故事 | 16 篇（ja 8 + de 8） | 16 |
| 词汇库 | ja 86 + de 86 词，9 个知识域 | 86+86 |
| 情景对话 | ja 4 + de 4 段 | 4+4 |
| 前端视图 | 11 个；测试文件 19 套 | 11 / 19 |
| 代码规模 | 19,580 行（server + public + shared + tests） | — |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5** | 相同 |

45 项功能状态与 Round 8 以来完全一致。

## 二、代码审查：历史修复在位性（逐项运行时/静态复核）

| 修复项 | 在位性 |
|---|---|
| BUG-R3-01（`record()` 的 stop resolve 形状） | ✅ `stop: () => new Promise` 在位 |
| BUG-R3-02（8 秒兜底先 pause） | ✅ `audio.pause()` 在位 |
| BUG-R15-01（只清理自己的播放引用） | ✅ `if (currentAudio === audio) currentAudio = null` 在位 |
| BUG-R15-02（过期分支只早退） | ✅ `if (this.speakToken !== token) return;` 在位 |
| BUG-R8-01（lesson 入参校验） | ✅ `LESSON_NOT_FOUND` 在位 |
| BUG-R9-01（分页 limit 净化） | ✅ `clampLimit(` 4 处在位 |
| BUG-R10-01（transcript courseId 校验） | ✅ 「课程不存在」2 处（plan + transcript）在位 |
| BUG-R12-01（`%` 词条解码保护） | ✅ `decodeURIComponent(text)` try/catch 在位 |
| BUG-R13-01（VAD 失败路径释放） | ✅ `ctx.close()` 2 处（失败路径 + stop）在位 |
| BUG-02（audioCache 与 blob 回收同步） | ✅ `audioCache.get(cacheKey) === url` 在位 |

**未发现回归、未发现新的代码缺陷。**

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **157/157 通过**，0 失败 0 取消 |
| 代码审查 | 见 §二；本周期无新代码可审 |
| 服务器冒烟 | `/` `/api/courses` `/api/courses/:id` `/api/courses/:id/vocab` `/api/review/due?limit=5` `/api/speech/status` `/api/library/channel?input=@EasyGerman` `/api/library/info` `/api/export.jsonl` `/manifest.webmanifest` `/sw.js` 全部 200 |
| 真实链路 | `plan?video=dQw4w9WgXcQ&courseId=ja` → 200（coverageBefore 1%、关键生词 30、字幕句 12，与历史实测一致） |
| 边界探测（只读） | `transcript?courseId=fr` 404、`plan?courseId=fr` 404、`review/due?limit=-3`→50、`?limit=4`→4、`?limit=9999`→200（上限生效）、`?limit=abc`→50、search/channel/channel-latest 缺参 400 |
| 写探测（前后比对） | `POST /api/progress/lesson`（假课程 zz）→ 404 + `LESSON_NOT_FOUND`，**progress.json 的 md5 前后一致，确认未写入** |
| 新发现 bug | **0** |

## 四、上一轮未修复项复核

Round 21 未遗留未修复 bug；本轮对全部历史项完成在位性复核（见 §二）与运行时抽查（见 §三）：R3-01/02、R8-01、R9-01、R10-01、R12-01、R13-01、R14-01、R15-01/02、R18～R21 各项均维持已修复状态；BUG-06（FSRS）、NB-01（测试耗时）、NB-05（duration 降级）维持已接受/已缓解。

## 五、本轮周期内的仓库变更：协作指南落盘 + 融合层出现

本周期（08:19–08:50）`rosetta-clone` 唯一的文件变更是新增 `docs/AGENT-GUIDE.md`（15.6 KB）——应项目所有者要求，基于前 21 轮审计与双项目合并经验写给并行改造 Agent 的工程指南，内容含：十条协作纪律、四类真实并行编辑事故与对策、6 个高危模块改动守则、十六轮沉淀的 6 类缺陷模式与修复范式、验证纪律（157 基线/反向验证/隔离四件套）、剩余差距路线图、合并仓库同步规则、交付物口径与一页 checklist。

该指南同时放入合并仓库 `lingq-rosetta/docs/AGENT-GUIDE.md`（并同步至 `apps/immerso/docs/` 以保持字节一致）。**落地仅数分钟，尚未观察到行为变化**，下一轮起可观察两项指标：① 轮次报告是否仍出现互相覆盖；② 共享测试文件是否仍出现中间态假失败。

### 附：合并仓库 `lingq-rosetta` 本轮出现融合层（integration/）

并行改造的两个 Agent 在本周期内新建了 `lingq-rosetta/integration/`（LingQ × Immerso 融合层）：`server.mjs`（Express 5，端口 **3300**）、`lib/lingq-bridge.mjs`（调 LingQ 后端建课）、`lib/immerso-client.mjs`、`lib/srt.mjs`、`public/portal.html`，并把 `bridge` 服务注册进了合并仓库的 `scripts/dev-all.mjs`（一处增量改动，语法校验通过）。**本轮实测**：`/api/bridge/status` 返回 `bridge.ok / immerso.ok / lingq.ok` 三侧健康，`portal.html` 200，3001（LingQ API）/ 3210（Immerso）/ 3300（bridge）三端口并存——融合层已可用。

由此产生的副作用及处置：融合层以 `cwd=apps/lingq` 启动 LingQ 后端，会在 `apps/lingq/data/` 落下运行时 SQLite 库（原项目无此路径），导致合并校验报"多出文件"。已在 `scripts/verify-merge.mjs` 中显式排除该路径（附理由）并写入 `.gitignore`——排除项在校验输出中打印，不是静默丢弃。

## 六、收敛判定

- Round 4–21 连续十八轮 0 新功能、0 功能回退；**Round 22 同样 0 新功能、0 新 bug**（连续第十九轮功能零变化）。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 七、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句（确定性拆分已增强，LLM 标点补全未做）、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

按 `docs/AGENT-GUIDE.md` §5 的优先级建议，后续若要继续缩小差距，性价比最高的三项是 **F-33（SRS→FSRS，只换算法层）**、**F-40（日语书写三档开关，渲染已具备）**、**F-03（tone 维度透传，可照抄分语种音色链路）**。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

## 八、本轮交付物

- `docs/audit/ROUND_22.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v13，逐功能验收报告）
- `docs/audit/设计文档功能验收报告_最终版.zip`（权威单一入口，刷新含 ROUND_1～22 全记录 + 逐功能验收报告 + 设计文档附录）
