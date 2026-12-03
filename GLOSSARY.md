# langRock Glossary

langRock 是 reader 阅读沉浸与 course 互动课程融合成的单一语言沉浸平台。本文件只定义项目领域语言，不记录实现细节。

## 产品与模块

**langRock**:
统一语言沉浸平台，浏览器只面对一个 origin。
_Avoid_: 融合层、桥接层

**Shell**:
langRock 的统一网关，负责挂载模块、契约路由和跨模块编排。
_Avoid_: bridge、gateway layer

**Reader**:
阅读沉浸模块，对外挂载于 `/reader`。
_Avoid_: LingQ 模块、阅读端

**Course**:
互动课程模块，对外挂载于 `/course`。
_Avoid_: Immerso 模块、课程端

**Lesson**:
一篇可阅读、可结案的内容单元。
_Avoid_: 文章、课文（在指系统对象时）

**Course Pack**:
自包含的字幕与学习计划快照，用于离线导入、导出和重算，不包含 YouTube 观看链接或 API Key。
_Avoid_: 课程压缩包、离线包

## 阅读与结案

**Closure**:
对一篇 **Lesson** 的结案快照，记录阶段、词库快照和阅读轨迹。
_Avoid_: 完课、结算

**Effective Closure**:
本次 **Closure** 是否产生新的有效存档；重复提交不得重复计数。
_Avoid_: 有效完课

**Stage**:
**Lesson** 的 1–3 阅读阶段，表示从读懂大意到能够内化复述的进度。
_Avoid_: 等级、难度

**Focus Blocker**:
在当前阅读任务中显著妨碍理解的关键词。
_Avoid_: 重点词、难点词

**Revisit**:
对已结案 **Lesson** 的再次访问与成长重估。
_Avoid_: 二刷、复查

## 词友与啊哈

**Seed**:
结案时带走的种子词，作为跨篇重逢的陪伴对象。
_Avoid_: 彩蛋词、随身词

**Carried**:
**Seed** 已被结案带走，尚未进入等待重逢状态。
_Avoid_: 已带走

**Awaiting**:
**Seed** 正在等待跨篇重逢。
_Avoid_: 待机

**Reunion**:
**Seed** 在另一篇 **Lesson** 中再次出现。
_Avoid_: 复现、重逢事件

**Consolidating**:
**Seed** 重逢时被查询，进入巩固期。
_Avoid_: 冷却、观察中

**Captured**:
**Seed** 完成无摩擦秒懂并被收服。
_Avoid_: 已掌握、已收集

**Retired**:
**Seed** 在重逢窗口内未再次出现，静默退出种子池。
_Avoid_: 过期、删除

**Ripe**:
**Seed** 当前满足跨篇重逢的时间与状态条件。
_Avoid_: 成熟、可触发

**Aha**:
**Seed** 跨篇重逢时的无摩擦秒懂事件。
_Avoid_: 顿悟、秒懂事件

**Lineage**:
词友的结识篇、重逢篇与收服记录。
_Avoid_: 血缘、历史链

## 工程与运行

**Contract**:
`/api/v1/*` 的可执行路由契约，是模块间接口的唯一事实源。
_Avoid_: 接口文档

**Artifact**:
持久保存需求、上下文、任务、测试边界或审查结果的文件，例如 spec、ticket、ADR、review、retro。
_Avoid_: 产物、文档

**Spec**:
描述多会话工作的持久需求 artifact，包含问题、方案、用户故事、实现决策、测试决策和范围边界。
_Avoid_: PRD（对外可称 PRD，Agent 工作流统一用 Spec）

**Ticket**:
可由一个 fresh session 完成的纵向工作单元，包含验收标准、demo path、测试 seam 和阻塞关系。
_Avoid_: 任务清单项

**Seam**:
观察或替换模块行为而不修改调用方的公共边界。
_Avoid_: 边界、接口

**Deep Module**:
用小接口隐藏大量实现的模块，调用方获得高杠杆，维护者获得高局部性。
_Avoid_: 大文件、服务

**Retro**:
一次工作完成后的环境回顾，产出导航、自动化检查、规范和工具方面的改进。
_Avoid_: 复盘报告
