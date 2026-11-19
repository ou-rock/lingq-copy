# 第十二轮全面扫描报告（修复 1 项健壮性缺陷 · 收敛确认轮）

- 扫描时间：2026-11-20（Round 12，cron 周期监控轮；N = 上一轮 11 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → bug 扫描（npm test / 代码审查 / 服务器冒烟 + 边界探测）→ 修复 → 复验 → 收敛判定
- 测试基线：**150 项，150 通过，0 失败，0 取消**（上轮 146；本轮新增 4 项健壮性回归）
- 运行冒烟：10 个端点全 200；`/api/library/plan` 真实链路正常（coverageBefore 1%、关键生词 30、字幕句 12，与历史实测一致）
- 本周期并行会话源码改动：**0**（其自上一轮后未再提交）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标脚本实测：

| 指标 | 实测 | Round 11 记录 |
|---|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 | 26 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） | 477 |
| 课程 | 34 课（日/德各 17） | 34 |
| 沉浸故事 | 16 篇（各 8） | 16 |
| 词汇库 | ja 86 + de 86 词，9 个知识域 | 86+86 |
| 情景对话 | ja 4 + de 4 段 | 4+4 |
| 前端视图 | 11 个；测试文件 **19 套**（本轮 +1） | 11 / 18 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5** | 相同 |

45 项功能状态与 Round 8 以来完全一致。

## 二、本轮新发现 Bug 与修复

### BUG-R12-01（中 · 已修复）`userKnownWords()` 对含 `%` 的复习词条抛 URIError，`/api/library/plan` 直接 500

- **根因**：`server/library/analyze.js` 的 `userKnownWords()` 对 review 条目 id 的后缀直接 `decodeURIComponent(text)`；而 id 由 `wordId(lang, key)` 生成（`` `${lang}:${key}` ``，**不做编码**）。字幕里出现 "50%" 一类词时，`POST /api/progress/video-session` 会把 `ja:50%` 原样写进 `progress.review`，此后 `decodeURIComponent('50%')` 抛 `URIError: URI malformed`。
- **传播路径**：`userKnownWords()` 在 `/api/library/plan` 路由里位于 try/catch **之外**（第 512 行），异常直达 Express 错误中间件 → **500**。而 plan 正是「预习→回看」闭环的入口（理解度缺口计算 + 四步微课都从它开始），也就是说：**用户一旦攻克过含 % 的生词，整个视频学习闭环入口失效**，且不手工编辑 progress.json 无法自愈。
- **复现**（修复前）：`userKnownWords({review: {'ja:50%': {box: 3}}}, courses)` → `URIError: URI malformed`；`ja:100%けいさん`、`de:100%` 同样抛错。
- **影响面**：非崩溃型数据缺陷，但属功能性阻断；课程词表本身不含 `%`，所以只在"从真实字幕学词"的用户路径上触发。
- **修复**：解码加保护——`try { decodeURIComponent } catch { 原样使用后缀 }`（匹配键本来就是小写原串，标点由 `normalizeText`/`tokenize` 统一处理，语义不变）。
- **回归测试**：新增 `tests/known-words.test.js`（4 项）：含孤立 `%` 不再抛错且归一化键仍计入、**合法编码后缀仍被解码**（既有行为不回退）、盒位 <2 仍不计入（既有筛选不回退）、混合正常词与含 `%` 词条不抛错。修复前 2 项红，修复后 4/4 绿。
- **运行时验证**：`/api/library/plan?video=dQw4w9WgXcQ&courseId=ja` → 200（coverageBefore 1%、keyWords 30、sentences 12），与历史实测一致，无回归。

### 上一轮未修复项复核

Round 11 未遗留未修复 bug；历史项本轮复核：

| 项 | 状态 | 本轮复核 |
|---|---|---|
| BUG-R11-01 | —（Round 11 无新 bug） | — |
| BUG-R10-01 transcript courseId 校验 | ✅ 已修复 | 代码在位；`?courseId=fr` → 404 |
| BUG-R9-01 分页 limit 净化 | ✅ 已修复 | `clampLimit` 三处在位；`?limit=-3` → 50 |
| BUG-R8-01 lesson 入参校验 | ✅ 已修复 | 代码在位 |
| BUG-R3-01/02、NB-01/04/05、BUG-06 | ✅/📋 | 维持 |

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **150/150 通过**，0 失败 0 取消 |
| 代码审查（本周期并行会话 0 改动） | 无新代码；本轮自查改动仅 `analyze.js` 一处 + 新增测试 |
| 代码审查（历史修复在位性） | ✅ `record()` 形状、`playBlobUrl` 兜底停音、`.bak` 恢复 + 读取重试、`clampLimit`、lesson/transcript/plan 的 courseId 校验、`CHANNEL_REQUIRED` 提示 |
| 服务器冒烟 | 10 端点全 200；`plan` 真实链路正常（见上） |
| 边界探测（只读） | `transcript?courseId=fr` 404、`plan?courseId=fr` 404、`review/due?limit=-3`→50、`?limit=3`→3、TTS 空文本 400、search/channel 缺参 400 |
| 新发现 bug | 1 项（BUG-R12-01，已修复） |

## 四、收敛判定

- Round 4–11 连续八轮 0 新功能、0 功能回退；**Round 12 同样 0 新功能、0 功能回退**（连续第九轮功能零变化）。
- 本轮新发现 1 项中危健壮性缺陷（BUG-R12-01），**已修复 + 4 项回归测试 + 运行时验证**。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**：缺陷都在当轮修复并配回归；功能面已连续九轮零变化。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 五、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

## 六、本轮交付物

- `docs/audit/ROUND_12.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v7，逐功能验收报告）
- `docs/audit/设计文档功能验收报告_ROUND1-12_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～12 全记录 + 设计文档附录）
