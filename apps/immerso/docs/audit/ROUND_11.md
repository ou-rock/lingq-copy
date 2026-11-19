# 第十一轮全面扫描报告（收敛确认轮 · 连续第八轮功能零变化）

- 扫描时间：2026-11-20（Round 11，cron 周期监控轮；N = 上一轮 10 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → bug 扫描（npm test / 代码审查 / 服务器冒烟 + 边界探测）→ 修复 → 复验 → 收敛判定
- 测试基线：**146 项，146 通过，0 失败，0 取消**（与 Round 10 一致）
- 运行冒烟：10 个端点全 200；真实 TranscriptAPI 链路（channel resolve → latest → info）正常
- 本周期并行会话源码改动：**0**（仅其在 01:52 刷新审计 ZIP）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标脚本实测：

| 指标 | 实测 | Round 10 记录 |
|---|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 | 26 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） | 477 |
| 课程 | 34 课（日/德各 17） | 34 |
| 沉浸故事 | 16 篇（各 8） | 16 |
| 词汇库 | ja 86 + de 86 词，9 个知识域 | 86+86 |
| 情景对话 | ja 4 + de 4 段 | 4+4 |
| 前端视图 | 11 个；测试文件 18 套 | 11 / 18 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5** | 相同 |

45 项功能状态与 Round 8 以来完全一致；F-08 频道采集本轮再次实测可用。

## 二、本轮代码审查对象：上一周期并行会话的两处改动

本周期无新源码改动，审查对象是 Round 9/10 周期内并行会话的提交（`server/routes/api.js` + `tests/api.test.js`）：

| 改动 | 审查结论 |
|---|---|
| `clampLimit()` 分页上限净化（BUG-R9-01） | ✅ 实现正确：非数字/非正数回退默认值（`limit=-3` 不再被 clamp 成 1，而是回退 50/12），合法值仍 clamp 到上限；`review/due`、`library/search`、`channel/latest` 三处统一使用。**运行时实测** `?limit=-3` → 50 条、`?limit=3` → 3 条 |
| `transcript` 入口 courseId 校验（BUG-R10-01） | ✅ 与 `plan` 契约一致：传了 courseId 就必须是真实课程。**运行时实测** `transcript?courseId=fr` → 404、`plan?courseId=fr` → 404、不传 courseId → 200（既有行为保留） |

顺带核查其余数值入口的净化完备性：`score` clamp 0–100、`dailyGoal`/`speechRate` isFinite+>0、`clampCoverage` 0–100、`srs.js` 盒位 clamp、`stepfun.js` speed clamp 0.5–2、前端 `u.rate` clamp 0.5–2 + 设置页 `min/max` 双重校验——**各层均有防护，未发现新的越界入口**。

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **146/146 通过**，0 失败 0 取消（78.5s） |
| 代码审查 | 见 §二；历史修复全部在位 |
| 服务器冒烟 | `/` `/api/courses` `/api/courses/:id/vocab` `/api/review/due?limit=3` `/api/speech/status` `/api/library/channel?input=@EasyGerman` `/api/library/info` `/api/export.jsonl` `/manifest.webmanifest` `/sw.js` 全部 200 |
| 边界探测（只读） | `transcript?courseId=fr` 404、`plan?courseId=fr` 404、`review/due?limit=-3`→50、`?limit=3`→3、TTS 空文本 400、search 缺 q 400、channel 缺 input 400 |
| 写操作探测 | `POST /api/progress/lesson`（假课程 fr）→ 404 + `LESSON_NOT_FOUND`，**探测前后 progress.json 的 md5 一致，确认未写入**（沿用 Round 10 的教训：写探测必须做前后比对） |
| 新发现 bug | **0** |

## 四、上一轮未修复项复核

Round 10 未遗留未修复 bug；本轮对全部历史项做在线复核：

| 项 | 状态 | 本轮在线复核 |
|---|---|---|
| BUG-R10-01 transcript courseId 校验 | ✅ 已修复 | `?courseId=fr` → 404（3210 进程起于 01:49，含修复） |
| BUG-R9-01 分页 limit 净化 | ✅ 已修复 | `?limit=-3` → 50（修复前为 1） |
| BUG-R8-01 lesson 入参校验 | ✅ 已修复 | 假课程 404 且文件未变（哈希比对） |
| BUG-R3-01 record() 形状 / BUG-R3-02 兜底停音 | ✅ 已修复 | 代码在位 |
| NB-04 CHANNEL_REQUIRED 提示 | ✅ 已修复 | 缺参提示文案在线正确 |
| NB-05 channel/latest 无 duration | 📋 已接受降级 | 维持 |
| NB-01 测试耗时 | 📋 已缓解 | 全套件 78.5s 无文件级超时 |
| BUG-06 Leitner vs FSRS | 📋 已接受为 MVP 决策 | 维持 |

## 五、收敛判定

- Round 4–10 连续七轮 0 新功能、0 功能回退；**Round 11 同样 0 新功能、0 新 bug**（连续第八轮功能零变化）。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置完成）**持续满足**。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 六、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

## 七、本轮交付物

- `docs/audit/ROUND_11.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v7，逐功能验收报告）
- `docs/audit/设计文档功能验收报告_ROUND1-11_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～11 全记录 + 设计文档附录）
