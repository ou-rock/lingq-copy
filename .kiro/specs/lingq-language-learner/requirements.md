# Requirements Document

## Introduction

本系统是一个个人自托管的语言学习网站，灵感来源于 LingQ 平台。核心理念基于克拉申的语言习得假说——通过大量可理解性输入（阅读）在上下文中自然习得词汇，而非脱离语境的机械记忆。用户可以导入多种格式的学习素材（字幕文件、电子书、纯文本等），系统将内容按语义分词，并通过颜色编码系统追踪每个词汇的学习进度。用户在阅读中标记生词、添加释义、调整掌握等级，同时利用简单直观的间隔重复机制巩固记忆。词汇状态跨文章共享，使用户能在不同上下文中反复接触和复习同一词汇。

## Glossary

- **System（系统）**: 个人语言学习网站应用
- **Reader（阅读器）**: 显示学习素材内容并进行分词高亮展示的核心视图组件，分为文章区和卡片区
- **Article_Area（文章区）**: Reader 左侧用于阅读的主区域，展示分词后的文本
- **Card_Area（卡片区）**: Reader 右侧用于显示单词详情和制作单词卡片的面板
- **Lesson（课程）**: 用户导入的一个学习单元，例如一集电视剧的字幕、一篇文章
- **Word（词汇）**: 经过分词处理后的最小语义单位，可以是单个词也可以是词组
- **Phrase（词组）**: 用户通过选取连续多个词创建的搭配或短语单位
- **Word_Status（词汇状态）**: 标识词汇学习进度的状态值，分为四级
- **Word_Definition（词汇释义）**: 与 Word 关联的翻译或解释，可从系统建议中选择或手动添加
- **Tokenizer（分词器）**: 将原始文本按语义切分为独立词汇的处理模块
- **CJK_Tokenizer（亚洲语言分词器）**: 针对无空格分隔的亚洲语言（粤语、日语）进行语义分词的专用模块
- **Space_Tokenizer（欧洲语言分词器）**: 针对以空格分隔单词的欧洲语言（德语、意大利语）进行分词的模块
- **Target_Language（目标语言）**: 用户正在学习的语言，首批支持粤语、日语、德语、意大利语
- **Subtitle_File（字幕文件）**: 包含时间轴和文本内容的外部文件（如 .srt、.ass 格式）
- **Flashcard（抽认卡）**: 用于复习的卡片，正面为单词拼写和阅读原文，背面为释义和掌握进度
- **Flashcard_Queue（复习队列）**: 待复习词汇的集合，基于间隔重复算法排列
- **Color_Code（颜色编码）**: 通过背景色直观表示词汇学习状态的视觉系统
- **Context_Sentence（上下文例句）**: Word 被标记时所在的原文句子，保存在卡片中用于复习时提供语境
- **Known_Words_Count（已知词数）**: 用户已掌握（Level 4）的词汇总数，作为核心学习进度指标

## Requirements

### Requirement 1: 多格式素材导入

**User Story:** 作为语言学习者，我希望能通过多种方式导入学习素材，以便灵活使用各种来源的内容进行阅读学习。

#### Acceptance Criteria

1. WHEN 用户上传一个字幕文件（.srt 或 .ass 格式）并指定 Target_Language，THE System SHALL 解析该文件并创建一个新的 Lesson
2. WHEN 用户上传一个电子书文件（.txt、.epub 格式），THE System SHALL 解析该文件内容并创建一个新的 Lesson
3. WHEN 用户通过复制粘贴方式输入文本并指定 Target_Language，THE System SHALL 将该文本创建为一个新的 Lesson
4. WHEN 一个 Lesson 被成功创建，THE System SHALL 提取文本内容并调用对应的 Tokenizer 进行分词处理
5. IF 上传的文件格式不受支持，THEN THE System SHALL 显示明确的错误提示，列出支持的文件格式
6. IF 上传的文件内容为空或解析失败，THEN THE System SHALL 显示具体的失败原因
7. THE System SHALL 为每个 Lesson 允许用户设置标题，若未设置则使用文件名或文本前20字作为默认标题

### Requirement 2: 词汇状态管理与颜色编码

**User Story:** 作为语言学习者，我希望系统通过颜色直观追踪每个词汇的学习进度，以便在阅读中清楚了解自己的掌握情况。

#### Acceptance Criteria

1. THE System SHALL 为每个 Word 维护一个 Word_Status，包含以下四种状态：新词（Level 1，蓝色背景）、学习中（Level 2，黄色背景）、接近掌握（Level 3，淡黄色背景）、已掌握（Level 4，无背景色）
2. WHEN 一个 Word 首次出现在系统中，THE System SHALL 将该 Word 的 Word_Status 设置为新词（Level 1）
3. WHEN 用户在 Reader 中点击一个新词（Level 1）并添加释义，THE System SHALL 将该 Word 的 Word_Status 更新为学习中（Level 2），同时背景色从蓝色变为黄色
4. WHEN 用户在 Card_Area 或复习中手动点击掌握等级（1、2、3、4），THE System SHALL 直接将该 Word 的 Word_Status 设置为对应等级
5. WHEN 一个 Word 的 Word_Status 被更新，THE System SHALL 在所有包含该 Word 的 Lesson 中同步更新显示颜色
6. WHEN 用户选择将一个蓝色新词标记为"已认识"（Known），THE System SHALL 直接将该 Word 的 Word_Status 设置为已掌握（Level 4），无需经过中间状态
7. THE Article_Area SHALL 使用蓝色背景高亮 Level 1 词汇、黄色背景高亮 Level 2 词汇、淡黄色背景高亮 Level 3 词汇、无背景色显示 Level 4 词汇
8. WHEN 一个 Word 的 Word_Status 发生变化，THE Reader SHALL 立即（无需刷新页面）更新该 Word 的背景颜色

### Requirement 3: 阅读器——文章区与卡片区

**User Story:** 作为语言学习者，我希望在一个清晰的阅读界面中浏览学习素材，点击词汇即可查看释义和管理状态，以便在阅读中自然习得词汇。

#### Acceptance Criteria

1. THE Reader SHALL 将界面分为左侧 Article_Area 和右侧 Card_Area 两个区域
2. THE Article_Area SHALL 将 Lesson 中的文本内容以分词后的形式展示，每个 Word 可独立点击
3. WHEN 用户点击 Article_Area 中的一个 Word，THE Card_Area SHALL 显示该 Word 的详情面板，包含：词汇拼写、常见释义列表（供选择）、自定义释义输入框、当前掌握等级（1-4 可点击切换）、上下文例句
4. WHEN 用户从常见释义列表中选择一个释义或手动输入释义，THE System SHALL 将该释义保存为该 Word 的 Word_Definition，并将 Word_Status 从 Level 1 提升为 Level 2
5. THE Reader SHALL 在顶部显示当前 Lesson 的标题和学习进度条（已知词汇占比）
6. THE Reader SHALL 提供句子视图（Sentence View）切换功能，以单句为单位浏览并支持前后导航；句子导航控件（前一句/后一句）SHALL 在所有视图模式下始终可用
7. WHEN 用户在 Article_Area 中选取连续的多个 Word，THE System SHALL 允许将它们组合为一个 Phrase，作为独立的词汇单位进行状态管理

### Requirement 4: 间隔重复复习

**User Story:** 作为语言学习者，我希望通过简单直观的间隔重复机制复习正在学习的词汇，以便在不同时间点巩固记忆。

#### Acceptance Criteria

1. THE System SHALL 将 Word_Status 为 Level 2 和 Level 3 的 Word 加入 Flashcard_Queue
2. THE System SHALL 使用以下固定间隔安排复习：Level 1 对应 1 天、Level 2 对应 3 天、Level 3 对应 7 天、Level 4 对应 15 天
3. WHEN 用户进入复习模式，THE System SHALL 展示 Flashcard，正面包含：单词拼写、所在原文上下文句子（Context_Sentence）；背面包含：Word_Definition、当前掌握等级
4. WHEN 用户在复习中对一个 Word 连续两次点击"忘记了"（❌），THE System SHALL 将该 Word 的掌握等级 -1，IF 该 Word 的掌握等级已为最低（Level 1），THEN THE System SHALL 保持其等级不变（不低于 Level 1）
5. WHEN 用户在复习中对一个 Word 先点击"忘记了"再点击"记住了"，THE System SHALL 保持该 Word 的掌握等级不变
6. WHEN 用户在复习中对一个 Word 连续两次点击"记住了"（✅），THE System SHALL 将该 Word 的掌握等级 +1
7. WHEN 一个 Word 的掌握等级超过 4，THE System SHALL 不再主动安排复习
8. THE Reader SHALL 在界面中显示当前待复习的 Word 数量（Flashcard_Queue 大小）
9. THE System SHALL 支持多种复习卡片样式：单词→释义、释义→单词、原文挖空填词

### Requirement 5: 学习进度与统计

**User Story:** 作为语言学习者，我希望了解自己的总体词汇量和各课程的学习进展，以便评估学习效果并保持动力。

#### Acceptance Criteria

1. THE System SHALL 持续追踪并在界面显著位置显示 Known_Words_Count（已掌握词汇总数）
2. THE System SHALL 为每个 Lesson 计算并显示已知词汇占总词汇的百分比作为进度指标
3. THE System SHALL 统计用户词汇库中各 Word_Status 级别的词汇数量并以可视化方式呈现
4. WHEN 一个 Word 的 Word_Status 发生变化，THE System SHALL 实时更新相关的进度统计数据

### Requirement 6: 课程管理

**User Story:** 作为语言学习者，我希望能管理我导入的所有课程，以便组织学习内容。

#### Acceptance Criteria

1. THE System SHALL 提供课程列表页面，显示所有已导入的 Lesson
2. THE System SHALL 为每个 Lesson 显示标题、Target_Language、导入日期、新词数量和学习进度
3. WHEN 用户选择删除一个 Lesson，THE System SHALL 删除该 Lesson 的内容但保留已学习的 Word 状态数据和 Word_Definition
4. THE System SHALL 支持按 Target_Language 筛选以及按导入日期或学习进度排序 Lesson 列表

### Requirement 7: 字幕文件解析

**User Story:** 作为语言学习者，我希望系统能正确解析不同格式的字幕文件，以便我可以使用各种来源的学习素材。

#### Acceptance Criteria

1. THE System SHALL 解析 .srt 格式字幕文件，提取文本内容和对应的时间戳信息
2. THE System SHALL 解析 .ass 格式字幕文件，提取文本内容和对应的时间戳信息
3. WHEN 字幕文件包含样式标签或格式标记，THE System SHALL 去除标记并仅保留纯文本内容
4. THE System SHALL 将解析后的文本输出为可被 Tokenizer 处理的标准化文本格式
5. FOR ALL 合法的字幕文件，解析后再格式化输出再解析 SHALL 产生等价的结构化数据（往返一致性）

### Requirement 8: 多语言分词支持

**User Story:** 作为学习多种语言的学习者，我希望系统针对不同语系采用合适的分词策略，以便准确切分各种语言的词汇。

#### Acceptance Criteria

1. THE System SHALL 首批支持四种 Target_Language：粤语、日语、德语、意大利语
2. WHEN Target_Language 为日语时，THE CJK_Tokenizer SHALL 利用形态素分析（如 MeCab 或类似引擎）将文本切分为具有语义的词汇单位
3. WHEN Target_Language 为粤语时，THE CJK_Tokenizer SHALL 利用中文分词引擎（如 jieba 或类似引擎）将文本切分为具有语义的词汇单位
4. WHEN Target_Language 为德语时，THE Space_Tokenizer SHALL 按空格分隔单词，并正确处理德语复合词的识别
5. WHEN Target_Language 为意大利语时，THE Space_Tokenizer SHALL 按空格分隔单词，并正确处理缩写词和省略形式
6. THE System SHALL 为每种 Target_Language 维护独立的词汇库，同一词汇在不同语言中独立追踪状态

### Requirement 9: 词汇跨文章共享

**User Story:** 作为语言学习者，我希望词汇状态在所有文章中共享，以便在不同上下文中自然复习已标记的词汇。

#### Acceptance Criteria

1. WHEN 用户在任意 Lesson 中更新一个 Word 的 Word_Status，THE System SHALL 在该 Target_Language 下所有 Lesson 中同步该 Word 的状态和颜色
2. WHEN 用户导入新 Lesson，THE System SHALL 自动识别文中已存在于词汇库的 Word，并使用其当前 Word_Status 对应的颜色显示
3. THE System SHALL 使在新 Lesson 中遇到之前标记的黄色词汇时，用户能直接在阅读中测试自己并调整掌握进度，实现"在不同上下文中复习"的核心学习体验


### Requirement 10: 沉浸式模式

**User Story:** 作为语言学习者，我希望在词汇量达到一定程度后，能进入沉浸式模式，用目标语言本身来理解新词，以便完全脱离母语、像母语者一样思考。

#### Acceptance Criteria

1. THE System SHALL 提供沉浸式模式（Immersion Mode）开关，用户可在设置中为每种 Target_Language 独立启用或关闭
2. WHEN 沉浸式模式启用，THE Card_Area 中所有 Word_Definition SHALL 仅使用 Target_Language 编写，不得出现母语翻译
3. WHEN 沉浸式模式启用，THE System SHALL 仅使用用户已掌握的词汇（Word_Status 为 Level 3 及以上）来组织释义文本，确保用户能理解释义内容
4. IF 系统无法仅使用 Level 3 以上词汇生成有意义的释义，THEN THE System SHALL 标记该词为"暂无沉浸式释义"并允许用户回退到母语释义查看
5. THE System SHALL 允许用户为每种 Target_Language 设置进入沉浸式模式的最低词汇量门槛（已掌握词数，即 Level 3 及以上词汇的数量）
6. WHEN 用户尝试启用沉浸式模式但当前 Target_Language 的 Level 3 以上词汇数量未达到设定门槛，THE System SHALL 提示用户当前词汇量不足并显示距门槛的差距
7. WHEN 沉浸式模式启用且用户进入复习模式，THE Flashcard 的释义面也 SHALL 仅显示目标语言释义
8. THE System SHALL 在沉浸式模式下的复习卡片中提供"查看母语释义"的折叠按钮，用户主动点击后可临时查看母语翻译作为最后手段
