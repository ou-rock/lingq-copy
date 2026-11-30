# 第二十五轮全面扫描报告（修复 1 项低危 Provider 层缺陷）

- 扫描时间：2026-11-20（Round 25，cron 周期监控轮；N = 上一轮 24 + 1）
- 策略：独立复测 → 功能逐项核对 → **深审此前未逐行审过的 `server/transcriptapi.js`（TranscriptAPI 接入层）与 `server/library/analyze.js`（语料分析引擎）** → bug 扫描（npm test / 服务器冒烟）→ 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**158 项，158 通过，0 失败，0 取消**（157 基线 + 本轮 1 条回归断言）
- 运行冒烟：3210 在线服务端点全 200（本轮修复不影响线上契约，未重启服务）
- 本周期 `rosetta-clone` 源码改动：`server/transcriptapi.js`（BUG-R25-01 修复）与 `tests/transcriptapi.test.js`（回归断言）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 11 视图；功能矩阵 **✅ 27 / 🟡 13 / ❌ 5**（与 Round 8 以来一致，连续第二十二轮功能面零变化）。

本轮深审对象：

- `server/transcriptapi.js`（F-08 真实语料采集 / F-09 频道追踪的 provider 层）：搜索/字幕/元数据/频道四类端点、磁盘缓存分层 TTL、断网与 Key 缺失的错误码映射、字幕结构防御性归一化。
- `server/library/analyze.js`（F-11 理解度缺口分析 + 断句清洗的确定性部分）：JA/DE 分词与功能词表、单条 cue 内多句拆分（含德语缩写保护）、时间窗按字符比例分配、已掌握词汇总、覆盖率计算。
- 顺带复核 `public/js/audio-pack.js`（F-29 音频离线包）与 `public/js/vad.js`（F-31 VAD）：无新缺陷，BUG-R13-01（AudioContext 泄漏）修复在位。

## 二、本轮新发现 Bug 与修复

### BUG-R25-01（低 · 已修复）`normalizeTranscript` 把绝对结束时间 `end` 当时长兜底

- **现象**：`server/transcriptapi.js` 的字幕归一化里 `duration = Number(item.duration ?? item.dur ?? item.end)`——当上游返回 `{text, start, end}` 形状（部分字幕源以**绝对结束时间戳**给出 end）时，end 被原样当作 duration。
- **根因**：防御性归一化的兜底链把三种不同量纲的字段（duration=时长 / dur=时长 / end=绝对时间）混为一路。真实契约（2026-11 实测）是 `{text, start, duration}`，所以 `end` 分支从未被触发，属潜伏缺陷。
- **影响**：一旦上游改版或换源返回 `{start, end}`，下游 `analyze.js` 的 `end = start + duration` 会膨胀成 `start + end`——字幕时间轴整体错位，YouTube 精准切片（F-09/F-11 的 clip 定位）全部漂移。无用户可见回归（当前 API 不返回该形状）。
- **复现**：`normalizeTranscript({transcript:[{text:'Guten Tag', start:2, end:4.5}]})` → 旧实现 duration=4.5（应为 2.5）。
- **修复**：`end` 仅在「是有限数、start 也是有限数、且 end > start」时换算为 `duration = end - start`；脏数据（end ≤ start）保持 null，由下游按「无时长」处理。`duration`/`dur` 优先的口径不变。
- **测试改造**：`tests/transcriptapi.test.js` 新增回归用例——覆盖 `{start,end}` 换算、混合形状不受影响、`end ≤ start` 脏数据保持 null 三种场景。
- **反向验证**：临时改回旧写法，新用例立刻变红（`duration 应为 end - start`）；恢复修复后 12/12 绿。

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **158/158 通过**，0 失败 0 取消（157 基线 + 1 回归） |
| 代码审查 | 逐行深审 `transcriptapi.js`（299 行）与 `analyze.js`（391 行）：发现 1 项已修复（R25-01） |
| 代码审查（历史修复在位性） | ✅ R24-01 内容寻址 GET 音频键（`__audioCacheKey` 钩子在位）、R24-02 外壳清单去重（29 条 / 0 重复 / vocab、video 各 1 次）、R12-01 `%` 解码保护、R13-01 VAD `ctx.close()`、R8-01 lesson 校验、`clampLimit`、courseId 校验、VAD close 均在位 |
| 服务器冒烟（3210 在线服务直接用） | `/` `/sw.js` `/manifest.webmanifest` `/api/courses` `/api/courses/ja` `/api/speech/status` `/api/progress` `/api/library/search` 全 200；`/api/speech/status` 能力矩阵正常（TTS ja/zh/en、ASR zh/en，日语德语评分走浏览器识别） |
| 新发现 bug | 1 项（BUG-R25-01 低危，已修复 + 回归 + 反向验证） |

## 四、本轮观察项（不构成缺陷，需产品决策，未擅改）

1. **`analyze.js` 的 `coveredByKnownPhrase` 子串包含匹配偏宽**：任意已知短语中包含的任意短串（含单汉字键）都判「已掌握」。语义上有产品依据（多词短语覆盖其中单词，如「こんにちは」），且现有测试口径宽松（coverageBefore 只断言 0–100、全已知时 100）；但严格说会**放大覆盖率**。收紧属产品决策（影响全部用户的覆盖率数值），留待产品侧确认，本报告不擅改。
2. **`audio-pack.js` 的 `synthesizeAll` 对 501（语言不支持）不计 ok 也不计 failed**：这是有意设计且有测试锁定（`ok + failed < total` 即表达「跳过」）；德语音频包下载会显示 0 成功 0 失败。展示口径可优化（如增加 skipped 计数），非缺陷。

## 五、上一轮未修复项复核

Round 24 未遗留未修复 bug；历史项（R3-01/02、R8-01、R9-01、R10-01、R12-01、R13-01、R14-01、R15-01/02、R18～R24）本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 六、收敛判定

- Round 4–24 连续二十一轮 0 新功能、0 功能回退；**Round 25 同样 0 新功能、0 功能回退**（连续第二十二轮功能面零变化）。
- 本轮新发现 1 项低危 provider 层缺陷，**已修复 + 回归断言 + 反向验证**；测试基线 157 → 158 不降反升。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 七、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环完整可用且全链路实测。真机 SW 行为需浏览器最终确认（测试环境只能复刻 API 约束）。

## 八、本轮交付物

- `docs/audit/ROUND_25.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v14，逐功能验收报告，基线刷新为 158/158）
- `docs/audit/设计文档功能验收报告_最终版.zip`（权威单一入口，刷新含 ROUND_1～25 全记录 + 逐功能验收报告 + 设计文档附录）
