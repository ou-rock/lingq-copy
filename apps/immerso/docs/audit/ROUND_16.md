# 第十六轮全面扫描报告（收敛确认轮 · 连续第十三轮功能零变化）

- 扫描时间：2026-11-20（Round 16，cron 周期监控轮；N = 上一轮 15 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → 代码审查（上一周期并行会话的音频链路改动）→ bug 扫描（npm test / 服务器冒烟 + 边界探测）→ 修复 → 复验 → 收敛判定
- 测试基线：**153 项，153 通过，0 失败，0 取消**（与 Round 15 一致）
- 运行冒烟：10 个端点全 200
- 本周期并行会话源码改动：`public/js/speech.js`、`public/js/views/lesson.js`、`tests/frontend.test.js`、`tests/library.test.js`（即 Round 15 的 BUG-R15-01/02 修复与其回归测试）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标脚本实测：

| 指标 | 实测 | Round 15 记录 |
|---|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 | 26 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） | 477 |
| 课程 | 34 课（日/德各 17） | 34 |
| 沉浸故事 | 16 篇（ja 8 + de 8） | 16 |
| 词汇库 | ja 86 + de 86 词，9 个知识域 | 86+86 |
| 情景对话 | ja 4 + de 4 段 | 4+4 |
| 前端视图 | 11 个；测试文件 19 套 | 11 / 19 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5** | 相同 |

45 项功能状态与 Round 8 以来完全一致。

## 二、本轮代码审查对象：上一周期并行会话的音频链路改动

| 改动 | 审查结论 |
|---|---|
| `speech.js` `finish()` 只清理自己的引用（BUG-R15-01） | ✅ 逻辑正确：`if (currentAudio === audio) currentAudio = null` 保证旧播放迟到的 settle 不会清掉新播放的引用，`stopSpeaking()` 恢复有效。与 Round 3 的 8 秒兜底 `audio.pause()` 叠加后无冲突（兜底先 pause 再 finish，finish 只在新播放未启动时清引用） |
| `lesson.js` 过期分支不再 `stopSpeaking()`（BUG-R15-02） | ✅ 推理正确：音频通道由"后开始的播放"在 `playBlobUrl` 开头接管，过期分支再停一次可能掐掉新屏幕的发音；切屏停播仍由 `renderScreen()` 开头的那一次负责（正确的停止时机） |
| `tests/frontend.test.js` 自给自足的音频桩 | ✅ 自带 fetch/Audio/createObjectURL/play 桩并在 finally 还原，消除了此前的用例间隔离问题 |
| **本轮顺手清理** | `speech.js` 的 BUG-R15-01 注释被并行会话重复粘贴了两遍（4 行同样的说明），本轮去重为 2 行——纯注释，无行为变化，复跑 153/153 绿 |

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **153/153 通过**，0 失败 0 取消 |
| 代码审查 | 见 §二；另复核历史修复在位性：`record()` 的 stop resolve 形状、8 秒兜底 pause、`currentAudio` 引用隔离、speakToken 过期早退、`.bak` 恢复 + 读取重试、`clampLimit`、三处 courseId 校验、`userKnownWords` 解码保护、VAD 失败路径 close |
| 服务器冒烟 | `/` `/api/courses` `/api/courses/:id/vocab` `/api/review/due?limit=4` `/api/speech/status` `/api/library/channel?input=@EasyGerman` `/api/library/info` `/api/export.jsonl` `/manifest.webmanifest` `/sw.js` 全部 200 |
| 边界探测（只读） | `transcript?courseId=fr` 404、`plan?courseId=fr` 404、`review/due?limit=-3`→50、`?limit=4`→4 |
| 新发现 bug | **0** |

> 备注：3210 端口的服务进程起于 01:50，服务端代码自 01:45 起未变，故冒烟结果反映当前代码；Round 15 的两项修复在前端（speech.js / lesson.js），由测试套件覆盖，不依赖服务端重启。

## 四、上一轮未修复项复核

Round 15 未遗留未修复 bug；历史项本轮复核：

| 项 | 状态 | 本轮复核 |
|---|---|---|
| BUG-R15-01（旧播放迟到 settle 清掉新引用） | ✅ 已修复 | 代码在位（第 50 行）；`frontend.test.js` 回归绿 |
| BUG-R15-02（过期分支误停新音频） | ✅ 已修复 | 代码在位（第 275 行纯早退） |
| BUG-R14-01（断句链句） | ✅ 已修复 | 复测通过 |
| BUG-R13-01（VAD AudioContext 泄漏） | ✅ 已修复 | `vad.js` 失败路径 `ctx.close()` 在位 |
| BUG-R12-01（`%` 词条 URIError） | ✅ 已修复 | `analyze.js` 解码保护在位 |
| BUG-R10-01 / R9-01 / R8-01 / R3-01 / R3-02 | ✅ 已修复 | 均在位 |
| NB-01 / NB-04 / NB-05、BUG-06 | ✅/📋 | 维持 |

## 五、收敛判定

- Round 4–15 连续十二轮 0 新功能、0 功能回退；**Round 16 同样 0 新功能、0 新 bug**（连续第十三轮功能零变化）。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 六、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

## 七、本轮交付物

- `docs/audit/ROUND_16.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v9，逐功能验收报告）
- `docs/audit/设计文档功能验收报告_ROUND1-16_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～16 全记录 + 设计文档附录）
