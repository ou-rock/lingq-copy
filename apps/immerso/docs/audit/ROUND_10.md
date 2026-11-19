# 第十轮全面扫描报告（收敛监控轮 · 修复 1 项 API 契约不一致）

- 扫描时间：2026-11-20（Round 10，cron 周期监控轮；N = 上一轮 9 + 1）
- 策略：独立复测（不引用上轮结论）→ 功能逐项核对 → bug 扫描（npm test / 代码审查 / 服务器冒烟 + 边界探测）→ 修复 → 复验 → 收敛判定
- 测试基线：**146 项，146 通过，0 失败**（上轮 145；本轮新增 1 项 transcript 入参校验回归）
- 运行冒烟：14 个端点全 200；真实 TranscriptAPI 链路（channel resolve → latest → info → transcript）正常

---

## 一、功能实现扫描（独立实测）

**本周期 0 新功能、0 功能回退**。规模指标与 Round 9 完全一致：

| 指标 | 实测 |
|---|---|
| API 路由 | 26 个 `api.get/post` 处理器 |
| 活动页 | 477（intro 205 / choice 106 / dictation 34 / speak 34 / match 34 / build 32 / cloze 32） |
| 课程 | 34 课（日/德各 17） |
| 沉浸故事 | 16 篇（各 8） |
| 词汇库 | ja 86 + de 86 词，9 个知识域 |
| 情景对话 | ja 4 + de 4 段 |
| 前端视图 | 11 个；测试文件 18 套 |
| 功能矩阵 | **✅ 27 / 🟡 13 / ❌ 5**（与 Round 8/9 权威口径一致） |

本周期并行会话源码改动：`server/routes/api.js` 与其测试（00:45–01:16，内容为 Round 8/9 修复的收尾重存，无新行为——路由数、测试用例数与上轮一致）；另有 `server/data/library-cache/` 大量 info/channel 缓存写入（真实 API 探测残留，属正常运行产物）。

---

## 二、本轮新发现 Bug 与修复

### BUG-R10-01（低 · 已修复）`/api/library/transcript` 不校验 courseId，与 `/api/library/plan` 行为不一致

- **现象**：`plan?courseId=fr` 自 Round 3（R3-01）起返回 404，但 `transcript?courseId=fr` **静默忽略非法 courseId**，按默认语种提取字幕并返回 200——用户会拿到错误语种的素材，且两个相邻接口契约不一致。
- **影响**：仅限手工构造的查询串（前端 `fetchTranscript(video, savedCourse)` 只传 ja/de），无崩溃、无数据问题；但属 R3-01 的同类遗漏。
- **修复**：`transcript` 入口增加与 `plan` 相同的课程存在性校验——传了 courseId 就必须是真实课程，否则 404 + `课程不存在: <id>`；不传 courseId 时保持既有默认语种行为。
- **回归测试**：`tests/api.test.js` 新增 1 项（假 courseId → 404 且文案匹配；不传 courseId → 200 既有行为不回退）。
- **运行时验证**（3210 新进程）：`transcript?courseId=fr` → **404**；无 courseId → 200；`plan?courseId=fr` → 404，三者一致。

### 上一轮未修复项复核

| 项 | 本轮复核 |
|---|---|
| BUG-R9-01（分页 limit 净化） | 代码在位（`clampLimit` 4 处）；运行时实测 `limit=-3` → 50（修复前为 1） |
| BUG-R8-01（lesson 入参校验） | 代码在位；3210 本轮为新起进程，实测假课程 404 生效（上轮记录的「旧进程仍 200」已随重启消除） |
| BUG-R3-01/02、NB-01/04/05、BUG-06 | 均维持已修复/已接受状态，无回归 |
| Round 9 数据清理 | `progress.json` 为本轮起点状态（2 lessons / 1 review / xp 251），无新污染 |

### 附：本轮探测造成的进度数据污染与清理（如实记录）

本轮边界探测中，一次 `POST /api/progress/review`（畸形 item `fr:x`、correct:true）在真实 `progress.json` 中留下 1 条垃圾复习条目并使 XP +2。已清理：删除 `fr:x`、XP 恢复为 251。与 Round 9 同源教训：对运行中服务做**写操作**探测前，应确认该进程包含最新修复，且优先使用临时数据目录（测试用例均如此做，手工 curl 探测不在其列）。

---

## 三、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test` | **146/146 通过**，0 失败 0 取消 |
| 代码审查（本周期并行会话改动） | api.js 与其测试；无新行为、无新路由（见 §一） |
| 代码审查（历史修复在位性） | ✅ `clampLimit` 三处统一；lesson 校验；`recoverFromBackup` + 读取重试；`playBlobUrl` 兜底定时器；`record()` 形状 |
| 服务器冒烟 | 14 端点全 200；进度写入后 `.bak` 正常生成 |
| 边界探测 | score 150→100 / -5→0 / "abc"→0；假课程 404；假 courseId（plan/transcript/video-session）全 404；空文本 TTS 400；**transcript 假 courseId 本轮修复** |
| 环境 | `/mnt/c` 挂载本轮再次出现瞬时 ENOENT（`stat` 失败而 `grep` 正常，秒级恢复）；R3-06 的读取重试 + R3-05 的 `.bak` 兜底覆盖此场景，数据无损 |

---

## 四、收敛判定与最终阶段

- Round 4–9 连续六轮 0 新功能、0 功能回退；**Round 10 同样 0 新功能、0 功能回退**。
- 本轮新发现 1 项低危 API 契约不一致（BUG-R10-01），**已修复 + 回归测试 + 运行时验证**。
- 终止条件（无新功能差距、无未修复新 bug、历史 bug 全部处置）**持续满足**：产品功能面已连续七轮零变化；每个被发现的缺陷都在当轮修复并配回归测试。

→ **维持最终阶段结论**，交付物刷新（见下）。

---

## 五、剩余差距（交付时如实说明，均非回归/非缺陷）

生成式 AI（F-26 AI Studio / F-37 LLM 内容生成 / F-36 的 LLM 语气点评）、生产管线（F-06 资产状态机、F-03 语调变体、F-04 真实图片与 visual_tier）、算法（F-33 FSRS）、语种深度（F-41 Pitch Accent、F-44 德语四格、F-42 敬体显式标注）——共 **5 项未实现 + 13 项部分实现**，均为设计文档自身列为 Phase 2/3 的范围或 MVP 有意简化（README「与设计文档的对应关系」有逐条说明）。

核心教学闭环（无翻译课程 → 跟读字符级纠音 → SRS → 生词簿/故事/词汇库 → 真实语料与频道追踪 → 四步预习微课 → 二刷三档验收 → 攻克词反哺 SRS 飞轮）**完整可用且全链路实测**。

---

## 六、本轮交付物

- `docs/audit/ROUND_10.md`（本报告）
- `docs/audit/ACCEPTANCE.md`（v7，逐功能验收报告，基线更新为 146 项）
- `docs/audit/设计文档功能验收报告_ROUND1-10_2026-11-20.zip`（README + 逐功能验收报告 + ROUND_1～10 全记录 + 设计文档附录）
