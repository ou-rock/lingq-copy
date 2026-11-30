# 第三十四轮全面扫描报告（F-33 完善：复习三档评分直通 FSRS Hard 档）

- 扫描时间：2026-11-20（Round 34，cron 周期监控轮；N = 上一轮 33 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检 → 深审 `public/js/views/review.js`（间隔复习视图，历史未逐行审）→ bug 扫描 → 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**185 项，185 通过，0 失败，0 取消**（182 基线 + 3 条三档评分回归）
- 本周期源码改动：`packages/shared/srs.js`（grade 接受评分档）、`server/routes/api.js`（rating 透传 + 白名单 400）、`public/js/api.js` + `public/js/views/review.js`（三档接线）、3 个测试文件

---

## 一、功能实现扫描

**0 新功能、0 功能回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 30 / 🟡 10 / ❌ 5**（F-33 的完善，不改变其 ✅ 状态）。

## 二、前端页面点检（面向用户）

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑 | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功 |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据，含复习提交） | 5/5 过 |
| **合计** | **0 项 finding**（FSRS 栈上复跑通过） |

## 三、本轮新发现 Bug 与修复

### BUG-FA-34-01（P2 · 功能完成度 · 已修复）复习 UI 三档评分被压成二元——「有点模糊」未映射 FSRS Hard

- **现象**：`views/review.js` 的评分按钮是三档（😖 忘记了 / 🤔 有点模糊 / 😃 记住了），但前两档都传 `ok: false` → 服务端一律按 Again 调度。Round 33 上线 FSRS 后，**「有点模糊」正应对应 FSRS 的 Hard 档**（间隔介于 Good 与 Again 之间），却被和「忘记了」同等处理——模糊记忆被浪费（排程过紧），UI 呈现的三档是假的三档。
- **根因**：F-33 迁移时评分口径定义为「二元 → Good/Again」（当时 UI 也只有二元语义）；UI 的三档按钮是既有设计，迁移时未把中档接出来。
- **修复**（端到端三档直通）：
  1. `packages/shared/srs.js`：`grade()` 接受 boolean（旧调用方向兼容）或 `'good' | 'hard' | 'again'`；非法值回落 Again（不炸）；
  2. `server/routes/api.js`：`/progress/review` 透传 `rating`，白名单校验（非法显式值 **400**，不静默）；不传时按旧 `correct` 归一；
  3. `public/js/api.js` + `views/review.js`：三档按钮各带 rating（记住了→good / 有点模糊→**hard** / 忘记了→again）。
- **回归（3 条，全部反向验证）**：① srs 单测——三档间隔严格 Again < Hard < Good + boolean 兼容；② API 测试——非法 rating 400、三词条首评稳定度 good > hard > again、旧形状（只传 correct）兼容；③ 视图测试——点「有点模糊」→ 请求体 `rating:'hard'`。**反向验证**：把中档按钮改回二元 → 视图测试立刻红（`「有点模糊」必须映射为 FSRS Hard`）；恢复后全绿。

## 四、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `public/js/views/review.js`（111 行，首次逐行审） | 翻牌/计数/XP/完成态逻辑无缺陷；speak 调用已带 tone（R29）；发现 BUG-FA-34-01（已修复） |

## 五、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **185/185 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding** |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| 代码审查 | 深审 review.js 111 行，发现 1 项已修复；历史修复在位性复核 ✅ |
| 服务器冒烟 | 4310 活体全 200 |
| 新发现 bug | 1 项（BUG-FA-34-01 P2，已修复 + 回归 + 反向验证） |

## 六、上一轮未修复项复核

Round 33 未遗留未修复 bug；历史 24 项编号缺陷 + FA 系列本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 七、收敛判定

- 功能面连续第二十九轮零变化；本轮 1 项新发现（F-33 完善）已修复并配可失败回归。
- 按「零发现轮次才启动创造性改进」规则：本轮有深审发现并已修复，**不触发**创造性改进流程。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 八、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**10 项部分实现**：F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-42 敬体标注、F-45 德语发音专项（转写等价已支持；无专项语音反馈）。

下一轮创造性改进候选：F-42 敬体标注（内容层）或 F-27/F-36 的 course 侧 LLM provider 接入。

## 九、本轮交付物

- `apps/immerso/docs/audit/ROUND_34.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（历轮记录补入 Round 34，基线 185/185）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～34 全记录）
