# 第十五轮全面扫描报告（修复 2 项音频链路缺陷 · 收敛监控轮）

- 扫描时间：2026-11-20（Round 15，cron 周期监控轮；N = 上一轮 14 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → 深审此前未逐行审过的核心模块 → bug 扫描（npm test / 代码审查 / 服务器冒烟）→ 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**153 项，153 通过，0 失败，0 取消**（上轮 152；本轮新增 1 项音频引用隔离回归）
- 运行冒烟：11 个端点全 200；真实链路（channel resolve → plan → transcript）正常
- 本周期并行会话源码改动：**0**（其自 Round 10 后未再提交源码）

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标与 Round 14 完全一致：

| 指标 | 实测 |
|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） |
| 课程 | 34 课（日/德各 17） |
| 沉浸故事 | 16 篇（ja 8 + de 8） |
| 词汇库 | ja 86 + de 86 词，9 个知识域 |
| 情景对话 | ja 4 + de 4 段 |
| 前端视图 | 11 个；测试文件 19 套 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5**（与 Round 8 以来权威口径一致） |

---

## 二、本轮代码审查对象（此前未逐行审过的核心模块）

| 模块 | 审查结论 |
|---|---|
| `public/js/views/lesson.js`（课程播放器，~800 行，学习体验的心脏） | ❌ **发现 BUG-R15-02（见下）**；其余（难度梯度、LingTextRenderer 振假名/性别、倍速条、Escape 退出、焦点管理、七题型分发、结算）复核正确 |
| `public/js/speech.js` 的 `playBlobUrl` / `stopSpeaking` | ❌ **发现 BUG-R15-01（见下）** |
| `server/library/analyze.js` 的 `analyzeVideo` / `coveredByKnownPhrase` / `userKnownWords` | ✅ 取值规则 `min(30, max(15, n))`、覆盖率前后算法、三源汇总（达标课程 + 生词簿 + 进盒复习词）均正确 |

---

## 三、本轮新发现 Bug 与修复（2 项，均在音频链路）

### BUG-R15-01（中 · 已修复）旧播放迟到的 settle 会清掉新播放的引用，导致 `stopSpeaking()` 失效

- **现象**：`playBlobUrl` 的 `finish()` 无条件 `currentAudio = null`。当旧播放（A）被新播放（B）顶掉后，A 的 Promise 因「被 pause 不触发 onended/onerror」而**悬挂**，直到 8 秒兜底才 settle——此时它把 `currentAudio`（已指向 B）**置空**。此后任何 `stopSpeaking()`（切页面、路由切换）都变成 no-op，**B 的发音在用户离开页面后继续播放**。
- **影响**：音频在导航后不停（设计与实现都承诺「离开页面即停」）；跟读/课程播放场景均可复现。
- **修复**：`finish()` 只在 `currentAudio === audio` 时才清理引用。
- **回归测试**：`tests/frontend.test.js` 新增 1 项——自给自足的 fetch/媒体桩，构造「A 悬挂 → B 播放 → A 迟到 settle → stopSpeaking()」，断言 B 必须被暂停。**反向验证**：临时把修复改回旧写法，该断言红（`pauses=[]`）；改回修复后绿。
- **顺带修**：该用例首次运行失败暴露了**测试隔离问题**（前一个用例恢复了被其覆盖前的 fetch，导致桩丢失）——本轮把该用例改为自给自足（自带 fetch/Audio/createObjectURL/play 桩并在 finally 还原），后续用例不受影响。

### BUG-R15-02（低 · 已修复）播放器切屏后的过期分支会 `stopSpeaking()`，可能掐掉新屏幕的发音

- **现象**：`autoSpeak` 的 BUG-03 过期分支写作 `if (this.speakToken !== token) { stopSpeaking(); return; }`。但音频通道本就由「后开始的播放」接管（`playBlobUrl` 开头即 `stopSpeaking()`），此处再停一次，停掉的可能是**新屏幕正在播放的音频**。
- **影响**：快速连续翻页时，新屏幕的发音有被提前掐掉的概率（与 R15-01 叠加时窗口更大）。
- **修复**：过期分支只做「不更新引擎 Chip / 不重复告警」的早退，不再调用 `stopSpeaking()`；`renderScreen()` 开头的切屏停播保持不变（那才是正确的停止时机）。
- **回归**：`player.test.js` 全题型走查、`pronunciation.test.js`、`views-smoke.test.js` 均绿（153/153）。

### 上一轮未修复项复核

Round 14 未遗留未修复 bug；历史项本轮复核：

| 项 | 状态 | 本轮复核 |
|---|---|---|
| BUG-R14-01（断句链句） | ✅ 已修复 | 真实 API 复测 278 句自然轮次；回归测试绿 |
| BUG-R13-01（VAD AudioContext 泄漏） | ✅ 已修复 | `vad.js` 失败路径 `ctx.close()` 在位 |
| BUG-R12-01（`%` 词条 URIError） | ✅ 已修复 | `analyze.js` 解码保护在位 |
| BUG-R10-01 / R9-01 / R8-01 / R3-01 / R3-02 | ✅ 已修复 | 本轮冒烟复测 transcript/plan 的 courseId 校验均 404 |
| NB-01 / NB-04 / NB-05、BUG-06 | ✅/📋 | 维持 |

---

## 四、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **153/153 通过**，0 失败 0 取消 |
| 代码审查 | 深审 `lesson.js` 与 `speech.js` 音频链路，发现 2 项缺陷已修复（1 项经反向验证） |
| 代码审查（历史修复在位性） | ✅ `record()` 形状、`.bak` + 读取重试、`clampLimit`、三处 courseId 校验、`userKnownWords` 解码保护、VAD 资源释放、断句收句规则 |
| 服务器冒烟 | 11 端点全 200；进度数据完好（review 1 条 / xp 251 / `.bak` 在） |
| 边界探测（只读） | `limit=-3`→50、`courseId=fr` 三类入口均 404 |
| 新发现 bug | 2 项（BUG-R15-01 中 / R15-02 低，均已修复） |

---

## 五、收敛判定与最终阶段

- Round 4–14 连续十一轮 0 新功能、0 功能回退；**Round 15 同样 0 新功能、0 功能回退**（连续第十二轮功能零变化）。
- 本轮新发现 2 项音频链路缺陷（1 中 1 低），**均已修复 + 回归测试 +（R15-01）反向验证**。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置）**持续满足**：所有缺陷均在当轮修复并配回归；功能面连续十二轮零变化。

→ **维持最终阶段结论**，交付物刷新（见下）。

---

## 六、剩余差距（交付时如实说明，均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

---

## 七、本轮交付物

- `docs/audit/ROUND_15.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v9，逐功能验收报告，基线更新为 153 项）
- `docs/audit/设计文档功能验收报告_ROUND1-15_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～15 全记录 + 设计文档附录）
