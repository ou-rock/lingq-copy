# AI 写作辅导 — 需求澄清问题

**功能请求**：可以通过 AI 功能进行写作辅导，养成对应语言的思维。

请在每个问题的 `[Answer]:` 后填写选项字母。如果所有选项都不合适，选最后一项并在 `[Answer]:` 后描述你的想法。填完后告诉我"done"或"填好了"。

**已掌握的上下文**（无需重复告知）：
- 现有 5 个目标语言：粤语、日语、德语、意大利语、韩语
- 现有"已知词"定义：该用户该语种 level >= 3 的词（含 level 5 已忽略词）
- 现有 `llm-client` 支持 DeepSeek 优先 + 火山方舟备用
- 现有沉浸式模式已实现"只用已知词做目标语言解释"，并有词汇量门槛（默认 50）
- 现有认知极简改写将 AI 产物存为**新课程**，不覆盖原始数据

---

## 第一部分：核心产品形态

## Question 1
"养成对应语言的思维"是这个功能的核心诉求。你最希望通过哪种方式达成？

A) **反馈式**：我自己写，AI 指出哪里"像中文思维"并给出目标语言更自然的表达方式

B) **命题式**：AI 出写作题目（结合我读过的课程和已知词），我写，AI 批改

C) **对照式**：我用中文写一句想表达的意思，AI 展示目标语言母语者会怎么表达，并解释思维差异

D) **渐进式**：从填空/仿写/句型替换等小练习起步，逐步过渡到自由写作

E) 以上多种组合（请在 `[Answer]:` 后说明希望包含哪几项、哪个是第一优先）

X) Other (please describe after [Answer]: tag below)

[Answer]: D->C->B 循序渐进，难度递增

## Question 2
AI 的反馈应该用什么语言呈现？

A) **全目标语言**：反馈也用目标语言写，且尽量只用我的已知词（与现有沉浸式模式一致）

B) **全中文**：反馈用中文解释，确保我能准确理解语法和思维差异

C) **混合**：修改后的句子用目标语言，解释思维差异的部分用中文

D) **跟随现有沉浸式开关**：沉浸式模式开启时用 A，关闭时用 C

X) Other (please describe after [Answer]: tag below)

[Answer]: D

## Question 3
"中文思维痕迹"的识别是这个功能最难也最有价值的部分。你希望 AI 重点检查哪些维度？（可多选，在 `[Answer]:` 后列出字母）

A) **直译痕迹**：逐字翻译导致的不自然搭配（如日语中"我的心很痛"式表达）

B) **语序与句子结构**：目标语言母语者习惯的信息排列顺序

C) **语域与敬体**：正式/非正式、敬语层级是否与场景匹配（日语、韩语尤为关键）

D) **搭配与惯用表达**：动词与名词的固定搭配、母语者常用的惯用说法

E) **冠词/格/助词等语法形态**：德语的格与冠词、日韩的助词、意大利语的性数一致

F) 以上全部

X) Other (please describe after [Answer]: tag below)

[Answer]: F

---

## 第二部分：与现有功能的关系

## Question 4
写作练习的题目和素材来源？

A) **完全自由**：我想写什么就写什么，不需要 AI 出题

B) **基于我读过的课程**：从我已导入的课程中取主题/情境生成题目，形成"读—写"闭环

C) **基于我的复习队列**：用我正在复习的词汇作为写作要求（必须用到某些词）

D) B + C 组合：题目来自课程主题，并要求用上正在复习的词

X) Other (please describe after [Answer]: tag below)

[Answer]: D

## Question 5
写作辅导是否应该像沉浸式模式那样设置词汇量门槛？

A) **需要门槛**：词汇量不足时写作只会挫败，达到一定 level 3+ 词数才开放

B) **不需要门槛**：任何阶段都可以写，AI 根据我的实际水平调整难度和期望

C) **软门槛**：不锁定功能，但词汇量低时提示"建议先积累更多词汇"并推荐简单练习

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 6
在应用中的入口位置？

A) **独立页面**：侧栏新增"写作"入口，与课程、词汇、复习并列

B) **阅读器内入口**：在课程阅读页新增"基于本课练写"按钮

C) **两者都要**：独立页面为主，阅读器内提供快捷入口并带入当前课程语境

X) Other (please describe after [Answer]: tag below)

[Answer]: C

---

## 第三部分：数据与学习闭环

## Question 7
写作草稿和 AI 反馈是否需要持久化保存？

A) **完整保存**：草稿 + 每次反馈 + 修改历史都存库，可回顾成长轨迹

B) **只保存最终稿**：保留我的定稿和对应反馈，不留中间版本

C) **不保存**：一次性会话，关闭即消失（实现最简单，隐私最好）

D) **保存但可删除**：默认保存，提供逐条和批量删除

X) Other (please describe after [Answer]: tag below)

[Answer]: D

## Question 8
写作中出现的新表达，是否应该回流到现有的词汇/复习系统？

A) **自动回流**：AI 反馈中提到的地道表达自动加入我的词汇库（level 1 新词）

B) **手动挑选**：反馈中的表达可以点击加入词汇库，由我决定

C) **不回流**：写作与词汇系统保持独立

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 9
是否需要写作维度的统计？

A) **需要**：累计写作字数、常犯思维错误类型分布、进步趋势

B) **只要最小统计**：写过多少篇即可

C) **不需要**：本期不做统计

X) Other (please describe after [Answer]: tag below)

[Answer]: A

---

## 第四部分：技术与运营约束

## Question 10
写作反馈的 LLM 调用是长文本、高 token 消耗操作。现有 AI 端点均无速率限制（已记录为技术债）。本功能如何处理？

A) **本功能内补齐限流**：为写作辅导端点加请求频率/每日次数限制

B) **顺带补齐所有 AI 端点限流**：把 simplify、词组扫描等一并纳入（范围扩大）

C) **暂不处理**：单人本地使用，接受风险，与现有端点保持一致

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 11
单次写作提交的长度上限？（现有 simplify 的输入上限为 6000 字符）

A) **短练习为主**：单次 300 字符以内（1-3 句），追求高频快速反馈

B) **段落级**：单次 1000 字符以内

C) **短文级**：单次 3000 字符以内

D) 由我在设置中配置

X) Other (please describe after [Answer]: tag below)

[Answer]: B

## Question 12
AI 反馈失败（上游超时、供应商全部不可用）时的期望行为？

A) **明确报错**：提示失败原因并允许重试，草稿必须保留不丢

B) **降级为规则检查**：LLM 不可用时退回本地可做的检查（如是否用了未掌握的词、长度提示）

C) **排队重试**：后台自动重试，成功后通知

X) Other (please describe after [Answer]: tag below)

[Answer]: A

## Question 13
本功能是否需要语音能力介入？（现有 TTS 可朗读目标语言）

A) **需要**：修改后的正确句子可以朗读，帮助建立语感

B) **不需要**：本期纯文本

X) Other (please describe after [Answer]: tag below)

[Answer]: A

---

## 第五部分：交付范围

## Question 14
本次交付的范围偏好？

A) **最小可用版**：先做一条主链路（写 → AI 反馈 → 展示），验证效果后再迭代

B) **完整版**：一次性把出题、反馈、修改、保存、统计全部做完

C) **分两期**：本期做核心反馈链路 + 数据模型预留，下期做出题/统计/回流

X) Other (please describe after [Answer]: tag below)

[Answer]: B

---

## 第六部分：AI-DLC 扩展规则

## Question: Security Extensions
是否为本项目强制执行安全扩展规则？

A) Yes — 将所有 SECURITY 规则作为阻塞性约束执行（推荐用于生产级应用）

B) No — 跳过所有 SECURITY 规则（适用于 PoC、原型和实验性项目）

X) Other (please describe after [Answer]: tag below)

[Answer]: Yes

## Question: Property-Based Testing Extension
是否为本项目强制执行属性测试（PBT）规则？

A) Yes — 将所有 PBT 规则作为阻塞性约束执行（推荐用于含业务逻辑、数据转换、序列化或有状态组件的项目）

B) Partial — 仅对纯函数和序列化往返执行 PBT 规则（适用于算法复杂度有限的项目）

C) No — 跳过所有 PBT 规则（适用于简单 CRUD、纯 UI 项目或无显著业务逻辑的薄集成层）

X) Other (please describe after [Answer]: tag below)

[Answer]: Partial
