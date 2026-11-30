# 第二十九轮全面扫描报告（创造性改进：F-03 语调变体透传 🟡→✅）

- 扫描时间：2026-11-20（Round 29，cron 周期监控轮；N = 上一轮 28 + 1）
- 仓库：`/mnt/c/Users/DELL/lingq-rosetta`（course 模块 = `apps/immerso`）
- 策略：功能逐项核对 → 前端页面点检 → 深审 `public/js/speech.js`（426 行，发音流水线，历史未逐行审）→ bug 扫描 → **点检零发现 → 按规则启动创造性改进（F-03）** → 修复（含反向验证）→ 复验 → 收敛判定
- 测试基线：**175 项，175 通过，0 失败，0 取消**（171 基线 + 4 条 F-03 回归）
- 本周期源码改动：`packages/shared/curriculum.js` + `index.d.ts`（TONES）、`apps/immerso/shared/difficulty.js`（门面）、`server/data/store.js` + `server/routes/api.js` + `server/stepfun.js`（默认值/校验/instruction 承载）、`public/js/store.js`、`public/js/speech.js`（穿传 + 缓存键）、`public/js/views/settings.js`（语调选择器）、`views/{lesson,library,review,roleplay,stories,video}.js`（8 处调用点穿传）、3 个测试文件

---

## 一、功能实现扫描

**创造性改进落地 1 项，0 回退**。规模指标不变：26 路由 / 477 活动页 / 34 课 / 16 故事 / 词汇库 86+86 / 9 领域 / 对话 4+4 / 12 视图；功能矩阵 **✅ 29 / 🟡 11 / ❌ 5**（F-03 🟡→✅）。

## 二、前端页面点检（面向用户）

`node apps/immerso/scripts/frontend-audit.mjs` 对活体网关全量复跑：

| 区块 | 结果 |
|---|---|
| A. HTTP 全扫（54 项） | 54/54 符合预期 |
| B1. 门户 jsdom 实跑 | 全过，零控制台错误 |
| B2. course 12 视图渲染 | 12/12 成功（settings 124 节点，含新增语调选择器） |
| B3. 挂载适配器单测 | 4/4 过 |
| C. 用户流（5 步，隔离数据） | 5/5 过 |
| **合计** | **0 项 finding** |

## 三、深审明细（本轮新覆盖）

| 文件 | 结论 |
|---|---|
| `public/js/speech.js`（426 行，首次逐行审） | TTS 双链路降级、播放引用隔离与 8s 兜底、录音 stop() 结果语义（R3-01）、识别 settled 护栏、Levenshtein 评分、字符级纠音回溯与合并、sameText 假名等价——**无缺陷**。审阅中确认一个对 F-03 的关键约束：音频缓存键必须含 tone（否则切语调重播旧音频），已落实到实现与测试 |

## 四、创造性改进：F-03 语调变体透传（🟡→✅）

点检零发现，按既定规则实施 R28 报告预排的下一候补（AGENT-GUIDE §5：F-03，设计文档 audio_variants 的 speed+tone 双维度）。落地：

- **共享内核**：`TONES`（neutral 自然 / polite 亲切）+ `tonePreset()`（非法回落 neutral）+ `toneOptions()`；course 侧经 difficulty.js 门面消费。
- **服务端**：设置默认 `tone: 'neutral'`（既有行为不变）；`/progress/settings` 白名单校验（非法静默忽略）；`stepfun.synthesize()` 接受 tone，经 **instruction** 承载（polite = 「语气礼貌亲切、语速舒缓…」拼接在语言指令后）——StepFun 无独立 tone 字段，instruction 是既定通道。
- **缓存（关键正确性点）**：**内存音频缓存键**（`ttsCacheKey()` 纯函数，导出自 speech.js）与**服务端磁盘缓存键**（sha1 含 tone）双双含 tone——否则切换语调会命中旧音频重播上一语调。这与 Round 2 的 voice 缓存键修复同一类，本轮显式锁定。
- **前端**：设置页「🔊 发音」卡片新增语调切换（自然/亲切，即存即用 + toast）；`speak()`/`speakViaStepFun()` 穿传 tone；**8 处调用点**（lesson autoSpeak、library、review×2、roleplay×4、stories、settings 试听、video）按既有 settings 派生参数模式补 tone；浏览器语音降级时无此参数，如实按自然语调播放（代码注释 + 设置页小字说明）。
- **回归（4 条）**：api 2 条（tone 合法持久化/非法忽略；TTS 上游 instruction 按 tone 分化且磁盘缓存键含 tone——两次 miss）、shared-kernel 1 条（TONES 门面同步）、frontend 1 条（`ttsCacheKey` 语调入键 + 同参数稳定命中 + 音色维度并列）。**反向验证**：从 `ttsCacheKey` 移除 tone → 「不同语调必须各占一个缓存键」立刻红；恢复后全绿。
  - 过程记录：最初用「穿过 speak() 数 /api/tts 调用」的集成断言，反向验证时发现**不承重**——jsdom 的 `play()` 恒失败，缓存命中后按设计回源网络，集成层无法观测缓存键。遂将缓存键构造提为导出纯函数 `ttsCacheKey()` 改为单测（测试自身也经过反向验证）。

## 五、Bug 扫描明细

| 检查项 | 结果 |
|---|---|
| `npm test --prefix apps/immerso` | **175/175 通过**，0 失败 0 取消 |
| 前端页面点检 | **0 项 finding** |
| 契约自检（shell） | 7 路由 + 5 静态路由 + 404 信封 + 无重复写错误，全过 |
| 代码审查 | 深审 speech.js 426 行无缺陷；历史修复在位性复核 ✅ |
| 服务器冒烟 | 4310 活体全 200；服务端日志 0 错误 |
| 新发现 bug | 0 项 |

## 六、上一轮未修复项复核

Round 28 未遗留未修复 bug；历史 24 项编号缺陷本轮全部复核在位。BUG-06 / NB-01 / NB-05 维持已接受/已缓解。

## 七、收敛判定

- 功能矩阵 ✅29/🟡11/❌5（F-03 转正）；本轮产品层面 0 新 bug、点检 0 面向用户错误、历史缺陷全部处置完成。
- 按「零发现轮次启动创造性改进」规则完成 F-03 并全量回归（含反向验证）。

→ **维持最终阶段结论**，交付物刷新（见下）。

## 八、剩余差距（均非回归/非缺陷）

**5 项未实现**（设计文档明确的 Phase 2/3 范围）：F-06 资产质检状态机、F-26 AI Studio、F-37 LLM 内容生成引擎、F-41 日语 Pitch Accent、F-44 德语四格变位。
**11 项部分实现**：F-04 真实图片/visual_tier、F-11 LLM 断句、F-25 音素级评测、F-27 语音实时对话、F-31 Silero VAD、F-33 FSRS、F-36 LLM 语气点评、F-38 RDBMS+R2、F-39 核心表、F-42 敬体标注、F-45 德语发音专项。

下一轮创造性改进候选（AGENT-GUIDE §5 排序）：F-40 已完成、F-03 已完成；下一项为 **F-33 SRS → FSRS**（调度数据结构已是「盒位+到期时间」，注意 ts-fsrs v6 需 Node ≥24，当前 22，可评估旧版或算法层手写收敛）。

## 九、本轮交付物

- `apps/immerso/docs/audit/ROUND_29.md`（本报告）
- `apps/immerso/docs/audit/ACCEPTANCE.md`（v18，✅29/🟡11/❌5，基线 175/175）
- `apps/immerso/docs/audit/设计文档功能验收报告_最终版.zip`（刷新含 ROUND_1～29 全记录）
- 产品功能：F-03 语调变体（设置页「🔊 发音」卡片：自然/亲切）
