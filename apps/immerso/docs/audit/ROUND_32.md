# 第三十二轮全面扫描报告（深审发现并修复 F-03 遗漏点：speakerButton 语调穿传）

- 扫描时间：2026-11-20（Round 32，cron 周期监控轮；N = 上一轮 31 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检 → 深审 `public/js/components.js`（共享 UI 组件，历史未逐行审）→ bug 扫描 → 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**177 项，177 通过，0 失败，0 取消**（176 基线 + 1 条遗漏点回归）
- 本周期源码改动：`public/js/components.js`（speakerButton 补 tone 穿传）、`tests/frontend.test.js`（回归）

---

## 一、功能实现扫描

**0 新功能、0 功能回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 29 / 🟡 11 / ❌ 5**（与 Round 31 一致）。

## 二、前端页面点检（面向用户）

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑 | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功 |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据） | 5/5 过 |
| **合计** | **0 项 finding** |

## 三、本轮新发现 Bug 与修复

### BUG-FA-32-01（P2 · 功能一致性 · 已修复）speakerButton 遗漏 tone 穿传——F-03 的遗漏调用点

- **现象**：`public/js/components.js` 的共享组件 `speakerButton` 调 `speak(text, { lang, speed, voiceURI, voice })`——**未传 tone**。用户在设置页选了「亲切」语调后，经该组件播放的发音仍是默认「自然」语调。
- **影响面**：3 个调用点——语料库（library.js 词汇发音按钮）、生词簿（phrasebook.js）、故事（stories.js）。Round 29 的 F-03 穿传了 8 处直接调用点，但这个**共享组件**被遗漏（直接调用点都有 tone，走组件的三个视图没有）——设置项行为不一致。
- **根因**：F-03 实施时按「直接调用点」清单穿传，未覆盖经 `speakerButton` 的间接路径；组件签名 `(text, lang, options)` 与直接调用形状不同，grep 式清点容易漏。
- **修复**：组件内 `speak()` 调用补 `tone: settings?.tone ?? 'neutral'`（与 voice/speed 同源，注释标明勿遗漏）。
- **回归测试**：新增「speakerButton 播放请求带上语调设置」——渲染组件、点击、断言 `/api/tts` 请求体 `tone: 'polite'`。**反向验证**：移除组件内的 tone → 该测试立刻红（`播放请求必须带上设置里的语调`）；恢复后通过。
- **过程记录**：回归测试首版因调用方参数个数写错（组件是三参数 `(text, lang, options)`，测试传了两参数）而误红——修正调用后双向验证通过。此类「测试自身 bug」在同一轮内被反向验证机制捕获，未流入报告结论。

## 四、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `public/js/components.js`（107 行，首次逐行审） | el/clear/toast/sceneNode/goalRing/loadingBox/dots 均无缺陷；发现 BUG-FA-32-01（已修复） |

## 五、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **177/177 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding** |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| 代码审查 | 深审 components.js 107 行，发现 1 项已修复；历史修复在位性复核 ✅ |
| 服务器冒烟 | 4310 活体全 200；服务端日志 0 错误 |
| 新发现 bug | 1 项（BUG-FA-32-01 P2，已修复 + 回归 + 反向验证） |

## 六、上一轮未修复项复核

Round 31 未遗留未修复 bug；历史 24 项编号缺陷 + FA 系列本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 七、收敛判定

- 功能面连续第二十七轮零变化；本轮 1 项新发现（F-03 遗漏点）已修复并配可失败回归。
- 按「零发现轮次才启动创造性改进」规则：本轮有点检/深审发现并已修复，**不触发**创造性改进流程。F-33（FSRS）维持专项轮次候补（R31 已完成打包可行性验证）。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 八、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**11 项部分实现**：F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS（待专项轮次）、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-42 敬体标注、F-45 德语发音专项（转写等价已支持；无专项语音反馈）。

## 九、本轮交付物

- `apps/immerso/docs/audit/ROUND_32.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（历轮记录补入 Round 32，基线 177/177）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～32 全记录）
