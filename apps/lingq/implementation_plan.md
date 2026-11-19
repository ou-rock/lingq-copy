# 极简模式 (Minimalist Mode) 实施方案

本方案基于奥卡姆剃刀原则，旨在通过“做减法”消除界面中多余的视觉噪音和色彩冗余，为用户提供一个清晰、专注且无压力的语言学习环境。

## User Review Required

> [!IMPORTANT]
> ~~实施此方案将**移除部分现有功能和视觉元素**~~
> **已决议（2026-07-25）**：极简模式实现为**全局开关**，而非直接替换现有设计。
> 因此下文所有"删除/移除"应理解为**在极简模式下条件隐藏**，标准模式保持原样。
> AI 改写产物**保存为新课程**，不覆盖原课程。
> 实施状态见 `CHANGELOG.md` 2.0.0 条目。

## 方案目标

1. **降低认知负担**：移除重叠的颜色指示和冗余的控制面板。
2. **减少视觉疲劳**：调优高亮颜色，采用更柔和低饱和度的色彩体系。
3. **聚焦核心内容**：合并并简化阅读模式，让用户 100% 专注在内容本身。

## Proposed Changes

---

### 1. 课程列表页降噪 (LessonListPage.tsx)

当前卡片上同时包含语言彩色边条、圆点徽章和环形进度条，色彩过于饱和。我们将移除多余的装饰性颜色。

#### [MODIFY] [LessonListPage.tsx](file:///c:/Users/DELL/lingq项目/frontend/src/pages/LessonListPage.tsx)
- **移除卡片侧边条**：删除 `cardAccent` 相关的 DOM 元素和样式定义，使卡片内容更居中、整洁。
- **精简语言标签 (Badge)**：移除 Badge 组件内附带的颜色圆点（`dot` 属性），仅保留极简的灰色背景文本标签。
- **精简过滤栏 (Tab)**：移除 Tab 选项下方强烈的彩色下划线和颜色圆点，改为更内敛的字体加粗或淡色背景以指示选中状态。

---

### 2. 阅读器视图精简 (ArticleArea.tsx & ReaderPage.tsx)

当前阅读器提供了三种模式，且带有复杂的外观设置。

#### [MODIFY] [ArticleArea.tsx](file:///c:/Users/DELL/lingq项目/frontend/src/components/Reader/ArticleArea.tsx)
- **移除单句模式**：删除所有与 `sentence` 模式相关的状态、逻辑（如 `currentSentence`, `handleNextSentence` 等）以及相关的渲染代码。只保留“标准阅读”和“沉浸模式 (Zen)”。
- **隐藏复杂的面板入口**：将阅读器顶部的“字体设置”、“主题设置”面板入口移除（或合并为一个极简图标），默认提供最佳的阅读体验（白纸/深灰），防止用户陷入“反复调整配置”的陷阱。

#### [MODIFY] [ReaderPage.tsx](file:///c:/Users/DELL/lingq项目/frontend/src/pages/ReaderPage.tsx)
- 配合 `ArticleArea` 移除控制工具栏中的多余按钮，仅保留“返回”、“沉浸模式开关”、“全页朗读”等最核心的操作。

---

### 3. 柔和化色彩系统 (tokens.ts & reader-theme.ts)

“太多颜色会让大脑目不暇接”。我们需要调整系统 Token 中的颜色，特别是词汇等级标记。

#### [MODIFY] [tokens.ts](file:///c:/Users/DELL/lingq项目/frontend/src/styles/tokens.ts)
- 将语言特定的强烈口音色（`langCantonese`, `langJapanese` 等）降低饱和度或替换为统一的中性强调色。

#### [MODIFY] [reader-theme.ts](file:///c:/Users/DELL/lingq项目/frontend/src/styles/reader-theme.ts)
- **调整 LIGHT_PALETTE**：将级别 1（蓝色）、级别 2（黄色）、级别 3（绿色）的背景色透明度提高或采用更素雅的莫兰迪色，使得满篇高亮时不再刺眼。
- **统一 HighlightStyle**：默认且仅使用 `block`（色块）风格，内部逻辑可考虑去掉下划线等杂乱的标记样式选项。

---

### 4. 认知极简功能 (AI Rewrite)

针对难度过高、认知负担大的文章，提供 AI 一键改写功能。利用用户的已知词汇进行降级重写，去除关键生词卡点，提取最核心的意思。

#### [NEW] [rewrite-service.ts](file:///c:/Users/DELL/lingq项目/backend/src/services/rewrite-service.ts)
- **获取上下文 (Context)**：
  - 查询数据库，获取当前用户的“已知词汇”库（`SELECT text FROM words WHERE language = ? AND level >= 3`）。
  - 获取当前待简化的原文 `content`。
- **构建目标语言专属的 AI 提示词 (Native Language Prompts)**：
  大语言模型在处理文体和语感时，使用目标语言直接提示效果最好。提示词的核心策略不再是死板地限制绝对等级（如 A1/N5），而是**相对降级**：简化长难句，并强制优先使用用户自己的“已知词汇”。
  
  以不同语言为例的提示词核心意图如下（实际代码中将完全使用对应的目标语言编写）：
  - **English (英语)**: "Rewrite this text to make it easier to understand. Simplify complex sentence structures. Crucially, replace difficult vocabulary with the following known words whenever possible: [Known Words]. If a concept cannot be expressed using these words, use the most common, everyday vocabulary. Keep the core meaning intact."
  - **Japanese (日语)**: "この文章をより理解しやすく書き換えてください。複雑な文構造を簡略化してください。最も重要なのは、難しい語彙を可能な限り以下の既知の単語に置き換えることです: [Known Words]。これらの単語で表現できない場合は、最も一般的で日常的な語彙を使用してください。主要な意味はそのまま残してください。"
  - **German (德语)**: "Schreiben Sie diesen Text so um, dass er leichter verständlich ist. Vereinfachen Sie komplexe Satzstrukturen. Ersetzen Sie schwierige Vokabeln so oft wie möglich durch die folgenden bekannten Wörter: [Known Words]. Verwenden Sie ansonsten das gebräuchlichste Alltagsvokabular. Behalten Sie die Kernbedeutung bei."
  
  **规范输出 (Output)**：提示词末尾统一附加严厉指令（使用目标语言），要求模型**仅输出纯文本**，禁止回复任何解释、问候语或 Markdown 格式。
- **对接模型**：使用项目现有的 DeepSeek API（在 `dictionary-service.ts` 中已有接入）发送上述 Prompt。
- **自动建课**：接收到干净的纯文本后，直接调用现有的 `importText` 服务，将改写后的内容保存为新课程，标题设为 `原标题 (认知极简版)`。

#### [MODIFY] [lessons.ts](file:///c:/Users/DELL/lingq项目/backend/src/routes/lessons.ts)
- **新增 API 路由**：增加 `POST /api/lessons/:id/simplify` 接口，对接 `rewrite-service.ts`，并返回新生成课程的完整对象（包含新的 ID）。

#### [MODIFY] [client.ts](file:///c:/Users/DELL/lingq项目/frontend/src/api/client.ts)
- 封装 `simplifyLesson(lessonId: string): Promise<LessonSummary>` API 请求。

#### [MODIFY] [ReaderTopBar.tsx](file:///c:/Users/DELL/lingq项目/frontend/src/components/Reader/ReaderTopBar.tsx)
- **新增 UI 入口**：在顶部工具栏中添加一个“✨ 认知极简”按钮。
- **交互逻辑**：点击后按钮变为 Loading 状态（`正在简化...`），请求成功后，通过 React Router 的 `useNavigate` 自动跳转至新生成的极简版课程页面（`/lessons/{newId}`），无缝过渡。

---

## Verification Plan

### Manual Verification
1. 启动前端服务，进入 `/lessons` 页面。
2. 验证卡片列表是否显得更干净，没有多余的彩色侧边条和圆点。
3. 验证语言分类切换是否仍然顺畅，且视觉效果更克制。
4. 点击进入任意课程，验证：
   - 顶栏和侧边不再有过多的设置按钮。
   - 只有“正常”和“沉浸”两种视图模式。
   - 文章内的单词高亮色彩变得柔和、不刺眼。
