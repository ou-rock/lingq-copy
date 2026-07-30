# Design Document: LingQ Language Learner

## Overview

本系统是一个个人自托管的语言学习平台，核心理念基于 Krashen 的语言习得假说——通过大量可理解性输入（阅读）在语境中自然习得词汇。系统采用前后端分离架构，前端使用 React 构建交互式阅读器，后端使用 Node.js 提供 API 服务和多语言分词能力。

**核心设计决策：**

1. **分词策略分离**：CJK 语言（粤语用 jieba、日语用 MeCab）与欧洲语言（德语、意大利语用空格分词）采用不同分词器，通过统一接口抽象
2. **词汇全局共享**：词汇状态以 `(word_text, language)` 为唯一键，跨所有文章共享状态
3. **固定间隔复习**：采用简化版间隔重复算法（固定间隔 1/3/7/15 天），而非完整的 SM-2 算法，降低复杂度
4. **自托管优先**：SQLite 作为数据库，无需外部依赖，单命令部署

## Architecture

系统采用经典三层架构：

```mermaid
graph TD
    subgraph Frontend ["前端 (React SPA)"]
        Reader["阅读器 Reader"]
        LessonList["课程列表"]
        Review["复习模块"]
        Stats["统计面板"]
    end

    subgraph Backend ["后端 (Node.js / Express)"]
        API["REST API Layer"]
        ImportService["导入服务"]
        TokenizerService["分词服务"]
        VocabService["词汇管理服务"]
        ReviewService["复习调度服务"]
        StatsService["统计服务"]
    end

    subgraph Tokenizers ["分词引擎"]
        JiebaTokenizer["Jieba (粤语)"]
        MeCabTokenizer["MeCab (日语)"]
        SpaceTokenizer["Space Tokenizer (德语/意大利语)"]
    end

    subgraph Storage ["存储层"]
        SQLite["SQLite Database"]
    end

    Frontend --> API
    API --> ImportService
    API --> VocabService
    API --> ReviewService
    API --> StatsService
    ImportService --> TokenizerService
    TokenizerService --> JiebaTokenizer
    TokenizerService --> MeCabTokenizer
    TokenizerService --> SpaceTokenizer
    VocabService --> SQLite
    ReviewService --> SQLite
    ImportService --> SQLite
    StatsService --> SQLite
```

**技术栈选型：**

| 层 | 技术 | 理由 |
|---|---|---|
| 前端 | React + TypeScript | 组件化阅读器，丰富交互 |
| 后端 | Node.js + Express | JavaScript 全栈，丰富的分词生态 |
| 数据库 | SQLite (better-sqlite3) | 自托管零配置，单文件部署 |
| 粤语分词 | nodejieba / jieba-wasm | 成熟的中文分词方案 |
| 日语分词 | MeCab (通过子进程调用) | 业界标准的日语形态素分析 |
| 字幕解析 | 自实现 parser | SRT/ASS 格式简单，自实现可控 |
| EPUB 解析 | epub (npm) | 成熟的 EPUB 解析库 |

## Components and Interfaces

### 1. Import Service（导入服务）

负责接收用户上传的文件或粘贴的文本，解析为标准化文本，然后调用分词服务。

```typescript
interface ImportService {
  importFile(file: Buffer, format: FileFormat, language: TargetLanguage, title?: string): Promise<Lesson>;
  importText(text: string, language: TargetLanguage, title?: string): Promise<Lesson>;
}

type FileFormat = 'srt' | 'ass' | 'epub' | 'txt';
type TargetLanguage = 'cantonese' | 'japanese' | 'german' | 'italian';
```

### 2. Subtitle Parser（字幕解析器）

解析 SRT 和 ASS 格式字幕文件，提取纯文本和时间戳。

```typescript
interface SubtitleEntry {
  index: number;
  startTime: number;  // milliseconds
  endTime: number;    // milliseconds
  text: string;       // 纯文本，已去除格式标记
}

interface SubtitleParser {
  parse(content: string): SubtitleEntry[];
  format(entries: SubtitleEntry[]): string;  // 用于往返测试
}

class SrtParser implements SubtitleParser { ... }
class AssParser implements SubtitleParser { ... }
```

### 3. Tokenizer Service（分词服务）

统一分词接口，根据语言类型分派到对应的分词引擎。

```typescript
interface Token {
  text: string;
  position: number;    // 在原文中的字符位置
  length: number;      // 字符长度
  sentenceIndex: number; // 所属句子索引
}

interface Tokenizer {
  tokenize(text: string): Token[];
}

class TokenizerService {
  getTokenizer(language: TargetLanguage): Tokenizer;
  tokenize(text: string, language: TargetLanguage): Token[];
}
```

### 4. Vocabulary Service（词汇管理服务）

管理词汇状态的 CRUD 操作，确保跨文章同步。

```typescript
interface VocabularyService {
  getWordStatus(word: string, language: TargetLanguage): WordStatus;
  updateWordStatus(word: string, language: TargetLanguage, level: WordLevel): void;
  addDefinition(word: string, language: TargetLanguage, definition: string): void;
  getDefinitions(word: string, language: TargetLanguage): WordDefinition[];
  getWordsForLesson(lessonId: string): WordWithStatus[];
  markAsKnown(word: string, language: TargetLanguage): void;
}

type WordLevel = 1 | 2 | 3 | 4;

interface WordStatus {
  word: string;
  language: TargetLanguage;
  level: WordLevel;
  definitions: WordDefinition[];
  lastReviewed?: Date;
  nextReview?: Date;
}
```

### 5. Review Service（复习调度服务）

管理间隔重复复习逻辑。

```typescript
interface ReviewService {
  getFlashcardQueue(language: TargetLanguage): Flashcard[];
  getQueueSize(language: TargetLanguage): number;
  processReview(word: string, language: TargetLanguage, result: ReviewResult): void;
  getDueCards(language: TargetLanguage): Flashcard[];
}

type ReviewResult = 'remembered' | 'forgotten';

interface Flashcard {
  word: string;
  language: TargetLanguage;
  definition: string;
  contextSentence: string;
  currentLevel: WordLevel;
  consecutiveResult: number; // 连续相同结果计数
}

// 固定间隔映射
const REVIEW_INTERVALS: Record<WordLevel, number> = {
  1: 1,   // 1 天
  2: 3,   // 3 天
  3: 7,   // 7 天
  4: 15,  // 15 天
};
```

### 6. Statistics Service（统计服务）

```typescript
interface StatisticsService {
  getKnownWordsCount(language: TargetLanguage): number;
  getLessonProgress(lessonId: string): LessonProgress;
  getVocabularyDistribution(language: TargetLanguage): VocabDistribution;
}

interface LessonProgress {
  totalWords: number;
  knownWords: number;
  percentage: number;
}

interface VocabDistribution {
  level1: number;  // 新词
  level2: number;  // 学习中
  level3: number;  // 接近掌握
  level4: number;  // 已掌握
}
```

### 7. Reader Component（阅读器前端组件）

```typescript
interface ReaderProps {
  lessonId: string;
}

// Article Area: 展示分词后的文本，每个词可点击
// Card Area: 展示词汇详情面板
// 支持句子视图切换、词组选取
```

## Data Models

### Database Schema (SQLite)

```sql
-- 课程表
CREATE TABLE lessons (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  language TEXT NOT NULL,          -- 'cantonese' | 'japanese' | 'german' | 'italian'
  content TEXT NOT NULL,           -- 原始文本内容
  source_format TEXT NOT NULL,     -- 'srt' | 'ass' | 'epub' | 'txt' | 'paste'
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 分词结果表（存储 tokenization 结果）
CREATE TABLE lesson_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  token_text TEXT NOT NULL,
  position INTEGER NOT NULL,       -- 在原文中的字符位置
  length INTEGER NOT NULL,
  sentence_index INTEGER NOT NULL,
  UNIQUE(lesson_id, position)
);

-- 词汇表（全局词汇库，跨文章共享）
CREATE TABLE words (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,  -- 1=新词, 2=学习中, 3=接近掌握, 4=已掌握
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(text, language)
);

-- 词汇释义表
CREATE TABLE word_definitions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_id INTEGER NOT NULL REFERENCES words(id),
  definition TEXT NOT NULL,
  is_immersion BOOLEAN DEFAULT FALSE,  -- 是否为沉浸式（目标语言）释义
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 上下文例句表
CREATE TABLE word_contexts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_id INTEGER NOT NULL REFERENCES words(id),
  lesson_id TEXT NOT NULL REFERENCES lessons(id) ON DELETE CASCADE,
  sentence TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 复习记录表
CREATE TABLE review_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  word_id INTEGER NOT NULL REFERENCES words(id),
  review_date DATETIME DEFAULT CURRENT_TIMESTAMP,
  result TEXT NOT NULL,              -- 'remembered' | 'forgotten'
  consecutive_same INTEGER DEFAULT 0, -- 连续相同结果次数
  next_review_date DATETIME
);

-- 词组表
CREATE TABLE phrases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  language TEXT NOT NULL,
  level INTEGER NOT NULL DEFAULT 1,
  lesson_id TEXT NOT NULL REFERENCES lessons(id),
  start_position INTEGER NOT NULL,
  end_position INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(text, language)
);

-- 用户设置表
CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 索引
CREATE INDEX idx_words_language ON words(language);
CREATE INDEX idx_words_level ON words(language, level);
CREATE INDEX idx_lesson_tokens_lesson ON lesson_tokens(lesson_id);
CREATE INDEX idx_review_next ON review_records(word_id, next_review_date);
```

### Key Data Flow

```mermaid
sequenceDiagram
    participant User
    participant Frontend
    participant API
    participant ImportSvc as Import Service
    participant TokenizerSvc as Tokenizer Service
    participant VocabSvc as Vocabulary Service
    participant DB as SQLite

    User->>Frontend: 上传文件/粘贴文本
    Frontend->>API: POST /lessons (file + language)
    API->>ImportSvc: importFile(file, format, language)
    ImportSvc->>ImportSvc: 解析文件 (SRT/ASS/EPUB/TXT)
    ImportSvc->>TokenizerSvc: tokenize(text, language)
    TokenizerSvc->>TokenizerSvc: 选择分词器并执行分词
    TokenizerSvc-->>ImportSvc: Token[]
    ImportSvc->>DB: 保存 Lesson + Tokens
    ImportSvc->>VocabSvc: 初始化词汇状态
    VocabSvc->>DB: INSERT OR IGNORE 新词汇（Level 1）
    VocabSvc-->>Frontend: 带状态的分词结果
```



## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: Subtitle parsing round-trip

*For any* valid subtitle structure (SRT or ASS), formatting the structure to string and then parsing it back SHALL produce an equivalent structured result.

**Validates: Requirements 7.5**

### Property 2: New words initialize at Level 1

*For any* word text and target language, when the word is first encountered by the system (not previously in the vocabulary), its Word_Status SHALL be set to Level 1.

**Validates: Requirements 2.2**

### Property 3: Adding a definition promotes Level 1 to Level 2

*For any* word at Level 1, when a definition is added (either selected from suggestions or manually input), the word's level SHALL become Level 2.

**Validates: Requirements 2.3, 3.4**

### Property 4: Direct level setting is idempotent

*For any* word and any target level L in {1, 2, 3, 4}, setting the word's level to L SHALL result in the word's level being exactly L, regardless of the previous level.

**Validates: Requirements 2.4**

### Property 5: Cross-article vocabulary status synchronization

*For any* word that appears in multiple Lessons of the same Target_Language, updating the word's status in any one Lesson SHALL result in that same status being reflected in all other Lessons containing that word.

**Validates: Requirements 2.5, 9.1, 9.2**

### Property 6: Word level color mapping invariant

*For any* word in the system, its display color SHALL always correspond to its current level: Level 1 → blue, Level 2 → yellow, Level 3 → light yellow, Level 4 → no background color.

**Validates: Requirements 2.7**

### Property 7: Review queue membership

*For any* word in the vocabulary, it SHALL appear in the Flashcard_Queue if and only if its Word_Status is Level 2 or Level 3. Words at Level 1 or Level 4 SHALL NOT be in the queue.

**Validates: Requirements 4.1, 4.7**

### Property 8: Review interval calculation

*For any* word at a given level L, the next review date SHALL be calculated as current_date + INTERVALS[L], where INTERVALS = {1: 1 day, 2: 3 days, 3: 7 days, 4: 15 days}.

**Validates: Requirements 4.2**

### Property 9: Review state transitions

*For any* word at level L during review:
- Two consecutive "remembered" results SHALL increase the level by 1 (capped such that level > 4 exits the queue)
- Two consecutive "forgotten" results SHALL decrease the level by 1 (floored at Level 1)
- A mixed sequence ("forgotten" then "remembered" or vice versa) SHALL leave the level unchanged

**Validates: Requirements 4.4, 4.5, 4.6**

### Property 10: Statistics accuracy

*For any* set of words in a Target_Language vocabulary:
- Known_Words_Count SHALL equal the count of words at Level 4
- Vocabulary distribution counts per level SHALL sum to the total number of words
- Lesson progress percentage SHALL equal (unique known words in lesson / total unique words in lesson) × 100

**Validates: Requirements 5.1, 5.2, 5.3, 5.4**

### Property 11: Lesson deletion preserves vocabulary

*For any* Lesson, when it is deleted, all Word records and their Word_Status and Word_Definition data that were learned from that Lesson SHALL remain intact in the vocabulary.

**Validates: Requirements 6.3**

### Property 12: Lesson filtering correctness

*For any* filter by Target_Language, the returned Lesson list SHALL contain only Lessons matching that language, and all matching Lessons SHALL be included.

**Validates: Requirements 6.4**

### Property 13: Style tag stripping

*For any* subtitle text containing ASS style override codes (e.g., `{\b1}`, `{\i0}`, `{\pos(...)}`) or SRT HTML-like tags (e.g., `<b>`, `<i>`, `<font>`), the parsed output SHALL contain only the plain text content with all formatting markup removed.

**Validates: Requirements 7.3**

### Property 14: Space tokenizer round-trip

*For any* text in a space-delimited language (German or Italian), tokenizing the text and then joining the tokens with spaces SHALL produce a string equivalent to the original text (after whitespace normalization).

**Validates: Requirements 8.4, 8.5**

### Property 15: Language isolation

*For any* word text that exists in multiple Target_Languages, the Word_Status for each language SHALL be tracked independently — updating the level in one language SHALL NOT affect the same word's level in another language.

**Validates: Requirements 8.6**

### Property 16: Default title generation

*For any* text import without a user-specified title, the system SHALL use the first 20 characters of the text as the default Lesson title.

**Validates: Requirements 1.7**

### Property 17: Unsupported format rejection

*For any* file with a format not in the set {srt, ass, epub, txt}, the system SHALL reject the import with an error message that lists all supported formats.

**Validates: Requirements 1.5**

### Property 18: Immersion mode vocabulary constraint

*For any* word definition displayed in immersion mode, every word used in the definition text SHALL have a Word_Status of Level 3 or above in the user's vocabulary for that Target_Language.

**Validates: Requirements 10.3**

### Property 19: Immersion mode threshold gate

*For any* Target_Language where the user's count of Level 3+ words is below the configured threshold, attempting to enable immersion mode SHALL be rejected with an indication of the gap (threshold - current count).

**Validates: Requirements 10.6**

### Property 20: Phrase creation from consecutive tokens

*For any* selection of consecutive tokens in the Article_Area, creating a Phrase SHALL produce a vocabulary entry whose text is the concatenation of the selected tokens' text, and it SHALL be managed independently with its own Word_Status.

**Validates: Requirements 3.7**

## Error Handling

### Import Errors

| Error Condition | Response | User Feedback |
|---|---|---|
| Unsupported file format | Reject upload | "不支持的文件格式。支持的格式：.srt, .ass, .epub, .txt" |
| Empty file content | Reject upload | "文件内容为空，无法创建课程" |
| Malformed subtitle file | Reject with details | "字幕文件解析失败：[具体原因]" |
| EPUB parsing failure | Reject with details | "电子书解析失败：[具体原因]" |
| Text too short (< 1 char) | Reject | "请输入至少一个字符的文本内容" |

### Tokenization Errors

| Error Condition | Response | Recovery |
|---|---|---|
| MeCab not installed | Fallback to character-level split | 提示用户安装 MeCab |
| jieba dictionary load failure | Retry with default dict | Log warning, use built-in dictionary |
| Tokenization timeout | Return partial results | Split remaining text by sentence boundaries |

### Review Errors

| Error Condition | Response |
|---|---|
| No words due for review | Show "暂无待复习词汇" message |
| Word deleted during review | Skip card, continue with next |
| Database write failure | Retry with exponential backoff, show error if persistent |

### Immersion Mode Errors

| Error Condition | Response |
|---|---|
| Vocabulary below threshold | Block activation, show gap: "还需学习 N 个词汇才能开启沉浸式模式" |
| Cannot generate immersion definition | Mark as "暂无沉浸式释义", allow fallback to native language |

## Testing Strategy

### Unit Tests

单元测试覆盖以下核心逻辑：

1. **字幕解析器**：SRT 和 ASS 格式的解析正确性、边界情况（空文件、异常格式）
2. **词汇状态管理**：状态转换逻辑、边界检查（Level 不低于 1、不高于 4）
3. **复习状态机**：连续结果判断、等级升降逻辑
4. **统计计算**：已知词数、进度百分比、分布统计
5. **默认标题生成**：截断逻辑、空值处理
6. **颜色映射**：Level 到颜色的映射
7. **间隔计算**：各 Level 对应的复习间隔天数
8. **沉浸模式门槛**：词汇量检查逻辑

### Property-Based Tests

属性测试使用 **fast-check** 库（JavaScript/TypeScript 的属性测试框架），每个属性测试至少执行 100 次迭代。

**配置：**
- 库：fast-check
- 最小迭代次数：100
- 每个测试需包含注释标签引用设计文档属性

**标签格式：** `Feature: lingq-language-learner, Property {number}: {property_text}`

**属性测试清单：**

| # | Property | 生成策略 |
|---|---|---|
| 1 | Subtitle parsing round-trip | 生成随机 SubtitleEntry 数组，序列化后解析 |
| 2 | New words at Level 1 | 生成随机单词字符串 + 语言 |
| 3 | Definition promotes L1→L2 | 生成 Level 1 词汇 + 随机释义字符串 |
| 4 | Direct level setting | 生成随机词汇 + 随机目标 Level (1-4) |
| 5 | Cross-article sync | 生成词汇出现在多个 Lesson 中的场景 |
| 6 | Color mapping | 生成随机 Level (1-4)，验证颜色 |
| 7 | Queue membership | 生成随机 Level 词汇，验证队列包含 |
| 8 | Interval calculation | 生成随机 Level + 日期，验证间隔 |
| 9 | Review state transitions | 生成随机 Level + 随机结果序列 |
| 10 | Statistics accuracy | 生成随机词汇集合，验证计算 |
| 11 | Deletion preserves vocab | 创建 Lesson + 标记词汇 + 删除 Lesson |
| 12 | Filter correctness | 生成多语言 Lesson 集合 + 随机筛选条件 |
| 13 | Style tag stripping | 生成文本 + 注入随机样式标签 |
| 14 | Space tokenizer round-trip | 生成随机空格分隔文本 |
| 15 | Language isolation | 同一词汇在不同语言中独立操作 |
| 16 | Default title | 生成随机长度文本 |
| 17 | Unsupported format | 生成随机非法格式字符串 |
| 18 | Immersion vocab constraint | 生成释义 + 词汇库，验证约束 |
| 19 | Immersion threshold | 生成随机词汇量 + 阈值 |
| 20 | Phrase creation | 生成连续 token 选区 |

### Integration Tests

集成测试覆盖端到端流程：

1. **完整导入流程**：上传文件 → 解析 → 分词 → 存储 → 返回结果
2. **阅读器交互**：打开 Lesson → 点击词汇 → 添加释义 → 验证状态变化
3. **复习流程**：进入复习 → 翻卡 → 标记结果 → 验证等级变化和下次复习时间
4. **跨文章共享**：在文章 A 标记词汇 → 打开文章 B → 验证同一词汇颜色正确
5. **沉浸模式**：设置门槛 → 达标后开启 → 验证释义语言正确
6. **MeCab/jieba 分词集成**：使用真实分词引擎验证日语/粤语文本分词质量
