# 第二十八轮全面扫描报告（创造性改进：F-40 日语书写三档开关 🟡→✅）

- 扫描时间：2026-11-20（Round 28，cron 周期监控轮；N = 上一轮 27 + 1；中途因 Windows 环境排障中断后续跑）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检 → 深审 `server/data/store.js` + `public/js/store.js` → bug 扫描 → **点检零发现 → 按新规启动创造性改进（F-40）** → 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**171 项，171 通过，0 失败，0 取消**（164 基线 + 7 条 F-40 回归）
- 本周期源码改动：`packages/shared/curriculum.js` + `index.d.ts`（KANA_MODES）、`apps/immerso/shared/difficulty.js`（门面）、`server/data/store.js` + `server/routes/api.js`（默认值+校验）、`public/js/store.js`、`public/js/views/settings.js`（三档选择器）、`public/js/views/lesson.js`（三档消费）、4 个测试文件；另有点检工具加固与跨 OS 依赖防护（见第三节）

---

## 一、功能实现扫描

**创造性改进落地 1 项，0 回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 28 / 🟡 12 / ❌ 5**（F-40 🟡→✅，AGENT-GUIDE §5 ROI 最高项）。

## 二、前端页面点检（面向用户）

`node apps/immerso/scripts/frontend-audit.mjs` 对活体网关全量复跑：

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑 | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功（settings 118 节点，含新增书写显示卡） |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据） | 5/5 过 |
| **合计** | **0 项 finding** |

## 三、环境事件与工具加固（非产品缺陷，记为 ENV）

点检初期 `/reader/*` 批量 502，深挖后发现**跨 OS node_modules 冲突实证**：用户 Windows 侧 `npm run setup` 后，`@rollup` 只剩 Windows 原生包（`rollup-win32-*`），WSL 侧 vite 起不来（`rollup/dist/native.js` MODULE_NOT_FOUND）；同时 `.bin` 有 56 个 `.cmd` 而 `better_sqlite3.node` 仍是 Linux ELF——「科学怪人」状态两边半坏。另发现 `backend/node_modules/uuid@10` 残留嵌套目录 shadow 了 hoisted v14。

处置与**系统性加固**（这些是本次事件真正的产出）：
1. `scripts/check-native.mjs`（新增）：启动前校验 `.bin` 启动器、`better_sqlite3.node` 魔数、`@rollup` 平台包、共享内核链接——错配即 fail-fast 并给出可操作提示；已接入 `dev-all.mjs` 启动头部。
2. `scripts/dev-all.mjs`（新增端口预检）：4310/5173/3001 被占用时提前告知占用者与处理方式（共享工作树 + 镜像网络下的高频冲突）。
3. `shell/server.mjs`：EADDRINUSE 现在带自解释提示（哪边查占用、怎么杀）。
4. `start.bat` / `start.ps1`：以 `.bin\vite.cmd` 存在性判断「本机已装」，不再被别的 OS 装的树蒙混。
5. reader 侧依赖升级（响应用户的过期依赖询问）：`backend/package.json` uuid ^10→^14（删 `@types/uuid`，v9+ 自带类型）、`apps/lingq/package.json` 增 scoped override `ts-node-dev → rimraf ^4`（不碰 electron 打包链）。auth 测试 6/6 验证通过；清理残留嵌套 uuid 后解析到 v14。
6. WSL 侧重装恢复 Linux 原生模块（点检恢复 0 发现）。**注意：Windows 侧需再次 `npm run setup`（共享工作树 + 跨 OS 的固有税，已在工具中固化提示）。**

## 四、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `server/data/store.js`（147 行，首次逐行审） | mtime 缓存重载、原子写 + .bak、ENOENT 重试、备份恢复幂等、streak 逻辑——**无缺陷** |
| `public/js/store.js`（76 行，首次逐行审） | 状态合并与设置 patch 语义正确——**无缺陷** |

## 五、创造性改进：F-40 日语书写三档开关（🟡→✅）

点检零发现，按既定规则启动 AGENT-GUIDE §5 中 ROI 最高的 F-40（原批注「改动局限在 settings.js + lesson.js 的 hints 判定」）。实际落地：

- **共享内核**：`packages/shared/curriculum.js` 新增 `KANA_MODES`（standard 标准 / furigana 振假名常显 / kana-only 纯假名）+ `kanaModePreset()`（非法回落标准）+ `kanaModeOptions()`；类型声明同步。course 侧经 `shared/difficulty.js` 门面消费（单一事实源模式不变）。
- **服务端**：`defaultProgress().settings.kanaMode = 'standard'`；`/progress/settings` 白名单校验（非法值静默忽略，与 difficulty 同口径，不写脏值）。
- **设置页**：新增「🈁 书写显示」卡片，三档按钮（沿用难度梯度的 mini-btn 模式），点击即存即用 + toast 反馈。
- **lesson player**：`lingNode` 按档渲染——纯假名档全文假名（无 ruby）、振假名档常显（不受 hints 影响）、标准档维持既有行为；`hintNode` 纯假名档不再重复显示读音；choice prompt 与 match cell 经 `textOf()` 同一接入。
- **语义边界**：只改**显示**；跟读/听写的输入评判仍用原文（`sameText` 已兼容假名写法）——测试中显式锁定该边界。
- **回归（7 条，全部反向验证过）**：player 4 条（标准档 hints 关无 ruby / 振假名档常显 / 纯假名档零汉字无 ruby / 非法档位回落）、api 1 条（合法持久化 + 非法忽略 + 读回）、shared-kernel 1 条（KANA_MODES 门面同步）、frontend 1 条（设置页卡片 + 三按钮 + 高亮切换）。**反向验证**：把 lesson.js 消费改回旧逻辑 → player 第 5/6 条立刻红；恢复后 7/7。

## 六、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **171/171 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding** |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| reader 后端（环境恢复后抽查） | auth/uuid 相关 6/6；全套 583/585（2 条为已知基线满载抖动，单独跑 9/9） |
| 代码审查 | 深审 2 个 store.js（约 220 行）无缺陷；历史修复在位性复核 ✅ |
| 服务器冒烟 | 4310 活体全 200；服务端日志 0 错误 |
| 新发现 bug | 0 项（产品层面）；1 起环境事件（跨 OS node_modules，已固化防护工具） |

## 七、上一轮未修复项复核

Round 27 未遗留未修复 bug；历史 24 项编号缺陷本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 八、收敛判定

- 功能矩阵 ✅28/🟡12/❌5（F-40 转正）；本轮产品层面 0 新 bug、点检 0 面向用户错误、历史缺陷全部处置完成。
- 按「零发现轮次启动创造性改进」规则完成 F-40 并全量回归。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 九、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**12 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-42 敬体标注、F-45 德语发音专项。

下一轮创造性改进候选（AGENT-GUIDE §5 排序）：F-03 语调 tone 参数透传（设置页→/api/tts，参照 ttsVoices 现成链路）。

## 十、本轮交付物

- `apps/immerso/docs/audit/ROUND_28.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（v17，✅28/🟡12/❌5，基线 171/171）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～28 全记录）
- 产品功能：F-40 日语书写三档开关（设置页「🈁 书写显示」）
- 工具：`scripts/check-native.mjs`（跨 OS 依赖防护）、dev-all 端口预检、shell EADDRINUSE 提示、start 脚本平台判据
