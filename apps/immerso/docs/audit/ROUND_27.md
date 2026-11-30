# 第二十七轮全面扫描报告（修复 2 项：语音上游无超时 + 导出品牌残留）

- 扫描时间：2026-11-20（Round 27，cron 周期监控轮；N = 上一轮 26 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检（复跑）→ 深审 `server/stepfun.js` / `server/config.js` / `server/data/merge.js`（历史未逐行审过）→ bug 扫描 → 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**164 项，164 通过，0 失败，0 取消**（163 基线 + 本轮 1 条超时回归）
- 本周期源码改动：`server/stepfun.js`（BUG-FA-27-01）、`server/data/merge.js` + `server/routes/api.js` + `public/js/views/settings.js` + 4 处测试断言（BUG-FA-27-02）、`tests/api.test.js`（新增回归）

---

## 一、功能实现扫描

**0 新功能、0 功能回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 27 / 🟡 13 / ❌ 5**（连续第二十四轮功能面零变化）。

## 二、前端页面点检（复跑，面向用户）

`node apps/immerso/scripts/frontend-audit.mjs` 对活体网关（:4310，course 挂载 /course、reader 代理）全量复跑：

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑（四视图 + 交互 + 主题令牌） | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功 |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据） | 5/5 过 |
| **合计** | **0 项 finding**（4 条 jsdom `HTMLMediaElement.play()` 环境噪音已甄别为非缺陷） |

Round 26 两项修复（BUG-FA-01 主题双模式导出 / BUG-FA-02 sendFile 续路）复测在位；服务端日志 0 错误。

## 三、本轮新发现 Bug 与修复

### BUG-FA-27-01（P2 · 可用性 · 已修复）StepFun 合成/识别无超时，上游挂起会无限挂住 /api/tts 与 /api/asr

- **现象**：`server/stepfun.js` 的 `synthesize()` 与 `transcribe()` 两次 `fetch` 均未设 `signal`——StepFun 侧挂起（网络黑洞/网关 5xx 不返回）时，`/api/tts`、`/api/asr` 路由无限期等待，连接与进程资源被占住。
- **根因**：同仓 `transcriptapi.js` 有 10s 超时先例（BUG-05 修复），旧桥接层 TTS 有 30s 超时，唯独语音 provider 层在融合迁移时丢了超时装配。
- **影响**：跟读评分、发音播放在 StepFun 异常时前端一直转圈；服务端连接堆积。非数据错误，属可用性缺陷。
- **修复**：`synthesize`/`transcribe` 均加 `AbortSignal.timeout(timeoutMs())`；超时值默认 30s（与旧桥接口径一致），可用 `STEPFUN_TIMEOUT_MS` 运行期调整（测试注入用）。超时后路由既有 catch 降级 502 + `fallback: 'browser'`（客户端降级链不变）。
- **回归测试**：`tests/api.test.js` 新增用例——mock 挂起上游（尊重 abort + 3s 安全自拒），`STEPFUN_TIMEOUT_MS=150`，断言：① provider 请求携带 AbortSignal；② 路由秒级降级 502 且 `fallback=browser`；③ 总耗时 < 5s。**反向验证**：移除 signal → 该用例立刻红（`provider 请求必须携带 AbortSignal`）；恢复后 16/16 绿。

### BUG-FA-27-02（P3 · 品牌一致性 · 已修复）导出快照与下载文件名仍是融合前的 immerso 旧品牌

- **现象**：`buildExportSnapshot()` 的 `app` 字段为 `'immerso-rosetta-clone'`；进度导出/JSONL 导出的 Content-Disposition 与设置页下载名均为 `immerso-*.json`。融合后产品唯一名称是 langRock，用户导出的文件却带着旧品牌。
- **影响**：用户可见的导出物品牌不统一（违背「所有接口与文档以 langRock 为前提」）；无功能损害。
- **修复**：`app: 'langrock'`；四个文件名统一为 `langrock-progress.json` / `langrock-text-items.jsonl`（服务端响应头 + 设置页下载属性 + 前端测试断言 + sync 测试断言同步更新，共 8 处）。
- **回归测试**：`tests/sync.test.js`（app 字段）、`tests/frontend.test.js`（下载名）既有断言同步收窄到新品牌——旧值回归即红。

## 四、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `server/stepfun.js`（105 行，首次逐行审） | 能力矩阵与降级语义正确；发现 BUG-FA-27-01（已修复）；输入截断 1000 字、语速 clamp、错误详情截断均在位 |
| `server/config.js`（密钥管理，首次逐行审） | 0600 权限、环境变量优先、`publicStatus` 掩码不回吐完整 Key——无缺陷 |
| `server/data/merge.js`（133 行，首次逐行审） | 多设备合并语义审验：`defaultProgress()` 全部字段（version/lessons/phrases/review/videoSessions/stats/settings）合并无丢失；成绩取高分、复习取更先进盒位、XP/streak 取 max 防虚高、短语按 id 去重——**无缺陷**；仅发现品牌字段问题（BUG-FA-27-02，已修复） |

## 五、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **164/164 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding**（见第二节） |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| 代码审查 | 深审 3 个文件（约 340 行）；历史修复在位性复核 ✅（R25/R26/FA-01/FA-02 均在位） |
| 服务器冒烟 | 4310 活体全 200；服务端日志 0 错误 |
| 新发现 bug | 2 项（BUG-FA-27-01 P2 / BUG-FA-27-02 P3，均当轮修复 + 回归 + 反向验证） |

## 六、上一轮未修复项复核

Round 26 未遗留未修复 bug；历史 22 项编号缺陷本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 七、收敛判定

- 连续第二十四轮功能面零变化；本轮 2 项新发现均已当轮修复并配可失败回归（FA-27-01 反向验证通过）。
- 终止条件持续满足：无新功能差距、无未修复 bug、前端页面点检零面向用户错误、历史 bug 全部处置完成。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 八、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**13 项部分实现**：F-03 语调变体、F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-40 三档书写开关、F-42 敬体标注、F-45 德语发音专项。

reader 交互级点检仍需 playwright（环境未装，HTTP 级点检已全覆盖）。

## 九、本轮交付物

- `apps/immerso/docs/audit/ROUND_27.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（v16，基线刷新 164/164）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～27 全记录）
