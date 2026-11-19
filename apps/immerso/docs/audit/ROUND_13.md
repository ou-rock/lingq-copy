# 第十三轮全面扫描报告（修复 1 项资源泄漏 · 收敛确认轮）

- 扫描时间：2026-11-20（Round 13，cron 周期监控轮；N = 上一轮 12 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → bug 扫描（npm test / 代码审查 / 服务器冒烟 + 边界探测）→ 修复 → 复验 → 收敛判定
- 测试基线：**151 项，151 通过，0 失败，0 取消**（上轮 150；本轮新增 1 项 VAD 资源释放回归）
- 运行冒烟：10 个端点全 200；`/api/library/plan` 真实链路正常（coverageBefore 1%、关键生词 30、字幕句 12）
- 本周期并行会话源码改动：**0**（其自 Round 10 后未再提交源码）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标脚本实测（每语种故事数单独复算，避免上轮一次性脚本的重复计数误差）：

| 指标 | 实测 | Round 12 记录 |
|---|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 | 26 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） | 477 |
| 课程 | 34 课（日/德各 17） | 34 |
| 沉浸故事 | **16 篇（ja 8 + de 8）** | 16 |
| 词汇库 | ja 86 + de 86 词，9 个知识域 | 86+86 |
| 情景对话 | ja 4 + de 4 段 | 4+4 |
| 前端视图 | 11 个；测试文件 19 套 | 11 / 19 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5** | 相同 |

45 项功能状态与 Round 8 以来完全一致。

## 二、本轮代码审查对象（此前未深审过的模块）

| 模块 | 审查结论 |
|---|---|
| `server/data/merge.js`（多设备进度合并，数据关键路径） | ✅ 规则正确且与文档一致：课程取更高分、生词簿按 id 去重、复习取盒位更高（同盒取到期更早）、视频会话按 (videoId, courseId) 合并且只在对方已完成时覆盖、XP/streak/dailyGoal 取最大值不叠加。`validateProgressSnapshot` 兼容导出包装层并逐项校验结构。**未发现缺陷** |
| `server/routes/api.js` 的 `/api/progress/import` | ✅ 与 README 的差异已澄清：合并后**只保留本机 `voiceURI` 与 `ttsVoices`**（因机器而异），学习偏好（难度/辅助标识/语速）随文件同步——代码注释写明了理由，属有意设计而非缺陷 |
| `server/library/export.js`（JSONL 交换层） | ✅ 同文本跨课程去重、item_type/slug/ling_meta 映射合理；`cefr_level` 固定 'A1' 是已知简化（课程本身 A1→A2，见 F-38/F-39 的部分实现说明） |
| `public/js/vad.js` | ❌ **发现 BUG-R13-01（见下）** |

## 三、本轮新发现 Bug 与修复

### BUG-R13-01（低 · 已修复）`createVad()` 在麦克风不可用时泄漏已创建的 AudioContext

- **现象**：`createVad()` 先 `new AudioContext()` 再 `await getUserMedia()`。用户拒绝授权 / 设备被占用时 Promise reject，**已经建好的 AudioContext 没有任何 `close()`**——浏览器里它会占住音频设备引用，反复授权失败会累积泄漏（每次拒绝泄露一个 context）。
- **影响**：资源泄漏，不丢数据、不崩溃；跟读页的 VAD 启动路径（`startRecording()` 成功后才建 VAD）命中面较窄，但权限被拒后用户重试即复现。
- **修复**：`getUserMedia` 失败时先 `ctx.close()` 再原样抛出错（错误信息不变，调用方的降级逻辑不受影响）。
- **回归测试**：`tests/vad.test.js` 新增 1 项——假 `AudioContext` 记录 `close()` 调用 + `getUserMedia` 抛 `PermissionDeniedError`，断言「原样抛出」且「失败路径必须关闭 AudioContext（修复前为 0）」。修复前该断言红，修复后 4/4 绿（含原有 3 项判停/释放测试）。

### 上一轮未修复项复核

Round 12 未遗留未修复 bug；历史项本轮复核：

| 项 | 状态 | 本轮复核 |
|---|---|---|
| BUG-R12-01（`%` 词条 URIError → plan 500） | ✅ 已修复 | `analyze.js` 解码保护在位；`known-words.test.js` 4 项绿 |
| BUG-R10-01 / R9-01 / R8-01 / R3-01 / R3-02 | ✅ 已修复 | 代码均在位 |
| NB-01 / NB-04 / NB-05、BUG-06 | ✅/📋 | 维持 |

## 四、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **151/151 通过**，0 失败 0 取消 |
| 代码审查 | 见 §二（4 个模块，1 项缺陷已修复） |
| 代码审查（历史修复在位性） | ✅ `record()` 形状、`playBlobUrl` 兜底停音、`.bak` 恢复 + 读取重试、`clampLimit`、lesson/transcript/plan 的 courseId 校验、`userKnownWords` 解码保护、`CHANNEL_REQUIRED` 提示 |
| 服务器冒烟 | 10 端点全 200；`plan` 真实链路正常 |
| 边界探测（只读） | `transcript?courseId=fr` 404、`plan?courseId=fr` 404、`review/due?limit=-3`→50、`?limit=4`→4、TTS 空文本 400、search/channel 缺参 400 |
| 新发现 bug | 1 项（BUG-R13-01，已修复） |

## 五、收敛判定

- Round 4–12 连续九轮 0 新功能、0 功能回退；**Round 13 同样 0 新功能、0 功能回退**（连续第十轮功能零变化）。
- 本轮新发现 1 项低危资源泄漏（BUG-R13-01），**已修复 + 回归测试 + 复验**。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**：缺陷都在当轮修复并配回归；功能面已连续十轮零变化。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 六、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

## 七、本轮交付物

- `docs/audit/ROUND_13.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v7，逐功能验收报告）
- `docs/audit/设计文档功能验收报告_ROUND1-13_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～13 全记录 + 设计文档附录）
