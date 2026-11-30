# 第三十三轮全面扫描报告（创造性改进专项：F-33 SRS Leitner → FSRS 🟡→✅）

- 扫描时间：2026-11-20（Round 33，cron 周期监控轮；N = 上一轮 32 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检 → 深审 `server/library/export.js` + `public/js/views/dashboard.js`（均无缺陷）→ **点检零发现 → 按规则启动创造性改进专项轮：F-33** → 实现（含反向验证）→ 复验 → 收敛判定
- 测试基线：**182 项，182 通过，0 失败，0 取消**（177 基线 + 5 条 FSRS 回归）
- 本周期源码改动：`packages/shared/srs.js`（FSRS 引擎 + Leitner 惰性迁移）、`packages/shared/package.json` + `packages/shared/node_modules`（ts-fsrs@5.4.2——内核首个运行时依赖）、`packages/shared/index.d.ts`（FsrsCard 类型）、`apps/immerso/server/data/srs.js`（门面）、`server/data/merge.js` + `server/library/analyze.js`（masteryOf 口径）、4 个测试文件

---

## 一、功能实现扫描

**创造性改进落地 1 项（F-33 🟡→✅），0 回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 30 / 🟡 10 / ❌ 5**。

## 二、前端页面点检（面向用户）

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑 | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功 |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据，含复习提交） | 5/5 过 |
| **合计** | **0 项 finding**（点检在 FSRS 上线后的栈上复跑通过） |

## 三、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `server/library/export.js`（86 行，首次逐行审） | JSONL 导出去重口径/分类/slug 合理——**无缺陷** |
| `public/js/views/dashboard.js`（134 行，首次逐行审） | 续学逻辑/目标环/统计/快捷入口——**无缺陷** |

## 四、创造性改进：F-33 SRS Leitner → FSRS（🟡→✅）

点检与深审零发现，按既定规则实施预排的 F-33 专项轮（AGENT-GUIDE §5 的 #1 ROI 项；R31 已完成打包可行性验证：ts-fsrs@5.4.2 dual CJS、零传递依赖、Node≥20）。

**实现**：

1. **引擎**：`packages/shared/srs.js` 接入 ts-fsrs（FSRS 默认参数）。评分口径：课程跟读是二元评分——`correct → Rating.Good`，`incorrect → Rating.Again`。`packages/shared` 由此有了首个运行时依赖（其余仍为零依赖纯逻辑），已在 package.json 与架构文档口径中注明。
2. **存量惰性迁移**（无批处理、无停机）：旧条目 `{box, due, seen, lapsed}` 首次复习时播种为 FSRS 卡——stability = 盒位间隔（带 0.5 天地板）、reps/lapses 继承、difficulty = clamp(3+lapses, 1, 10)、state 粗映射；`last_review` 近似为 `due - 盒位间隔`（逾期条目因此获得更低的初始可提取性，重排间隔相应缩短——FSRS 对逾期卡的正确处理）。`due` 口径不变（epoch ms）。
3. **`learning_steps` 随卡持久化**（实施中实测发现的暗坑）：不持久化它，每轮复习都从学习第一步重来、**卡永远毕不了业**（停留 learning 态、间隔恒为分钟级）——修复后实测调度曲线 **2 天 → 11 天 → 46 天 → 163 天 → 498 天**，教科书式 FSRS 稀疏间隔。
4. **熟练度口径统一**：`masteryOf()`（稳定度天数；FSRS 取 stability，存量 Leitner 取盒位间隔）。三个历史阈值全部换算：knownWords 掌握线 1 天（原盒位≥2）、摘要熟练线 7 天（原盒位≥4）、merge 的「更先进」判定——**新旧形态混合比较有确定口径**（有专项测试锁定）。
5. **消费方**：`merge.js`（isMoreAdvanced + summarize）、`analyze.js`（userKnownWords）、`api.js` 复习/视频会话路由（经 grade() 透明换核，调用形状不变）。

**行为变化（如实记录）**：攻克词/新词首次复习从「立即到期」（Leitner 盒 1 = 0 天）变为「约 10 分钟后的学习步」——FSRS 的标准首步，对用户的影响是首次复习稍延后，长期保留率更优。相关测试断言已按新语义更新（视频会话用例）。

**回归（5 条新测 + 3 条重写，全部反向验证）**：
- `srs.test.js` 重写为 8 条：FSRS 排程、学习态→毕业曲线、答错滑落、存量迁移播种、双形态到期、masteryOf 口径、词汇提取；
- `api.test.js` 复习流程测试重写（学习态→毕业→答错滑落）；
- `library.test.js` 视频会话测试更新（FSRS 卡形态 + 学习步内不立即到期）；
- `sync.test.js` 新增混合形态合并测试（FSRS 卡 vs 存量 Leitner 的确定胜出）；
- **反向验证（两次外科手术式回退）**：① 去掉 learning_steps 持久化 → 毕业测试立刻红；② 播种 difficulty 回 0 → 迁移测试立刻红（FSRS 合法域校验）。恢复后全绿。

**活体验证**：经网关 `POST /course/api/progress/review` 返回 FSRS 卡（stability 2.31 / state 1 / learning_steps 1）；点检 harness 在 FSRS 栈上 0 发现。

## 五、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **182/182 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding** |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| 代码审查 | 深审 export.js/dashboard.js 无缺陷；FSRS 迁移全链路（含引擎源码级校验规则核对） |
| 服务器冒烟 | 4310 活体全 200；复习提交返回 FSRS 卡 |
| 新发现 bug | 0 项（FSRS 实施中自查抓到并修复 2 个播种缺陷：difficulty 合法域、learning_steps 持久化） |

## 六、上一轮未修复项复核

Round 32 未遗留未修复 bug；历史 24 项编号缺陷 + FA 系列本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 七、收敛判定

- 功能矩阵 **✅30/🟡10/❌5**（F-33 转正）；本轮 0 新 bug、点检 0 面向用户错误、历史缺陷全部处置完成。
- 按「零发现轮次启动创造性改进」规则完成 F-33 专项并全量回归（含反向验证）。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 八、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**10 项部分实现**：F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-42 敬体标注、F-45 德语发音专项（转写等价已支持；无专项语音反馈）。

下一轮创造性改进候选：F-42 敬体标注（内容层）或 F-27/F-36 的 LLM provider 接入（需先定 course 侧 LLM 客户端形态）。

## 九、本轮交付物

- `apps/immerso/docs/audit/ROUND_33.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（v19，✅30/🟡10/❌5，基线 182/182）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～33 全记录）
