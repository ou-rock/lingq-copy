# Component Methods — AI 写作辅导

**范围**：方法签名与高层用途。详细业务规则（如具体维度判定算法、提示词内容）留待各单元 Functional Design 与 Code Generation。类型为高层意图表达，非最终 TypeScript 定义。

---

## WritingRecordService

```typescript
createRecord(userId: string, mode: ExerciseMode, language: TargetLanguage, draft: string, promptContext?: PromptContext): WritingRecord
// 创建一条练习记录，保存草稿与出题语境。

attachFeedback(recordId: string, userId: string, feedback: FeedbackResult): WritingRecord
// 将反馈引擎的结果附加到已有记录。

getRecord(recordId: string, userId: string): WritingRecord | null
// 按归属校验查询单条记录（防 IDOR，NFR-01 SECURITY-08）。

listRecords(userId: string, language: TargetLanguage, filter?: RecordFilter): WritingRecord[]
// 分页/过滤查询用户自己的记录列表。

deleteRecord(recordId: string, userId: string): boolean
// 逐条删除，校验归属。

deleteRecords(recordIds: string[], userId: string): { deleted: number }
// 批量删除，仅删除属于该用户的记录。
```

---

## ExercisePromptService

```typescript
generateProgressivePrompt(language: TargetLanguage, userId: string, level: WritingLevel): ProgressivePrompt
// 生成填空/仿写/句型替换题之一，题型选择依据 level。

generateContrastivePrompt(language: TargetLanguage, userId: string): ContrastivePrompt
// 提供对照式的中文输入引导（对照式题目结构简单，主要是输入区提示，非 LLM 生成）。

generateProposedPrompt(language: TargetLanguage, userId: string, level: WritingLevel): ProposedPrompt
// 结合用户已读课程主题与复习队列词汇生成命题式题目，调用 LLM。
```

---

## ExerciseGradingService

```typescript
gradeProgressiveAnswer(prompt: ProgressivePrompt, answer: string, userId: string): GradingResult
// 判定填空/仿写/句型替换题的正误，附带调用 WritingFeedbackService 的结果。

gradeContrastiveSubmission(intent: string, language: TargetLanguage, userId: string): GradingResult
// 接收中文意图，调用 WritingFeedbackService 获取目标语言表达与差异说明。

gradeProposedSubmission(prompt: ProposedPrompt, freeText: string, userId: string): GradingResult
// 对命题式自由写作进行全文批改，附带检查是否使用了题目要求的复习词汇。
```

---

## WritingFeedbackService

```typescript
analyze(input: FeedbackAnalysisInput): Promise<FeedbackResult>
// 核心分析方法。input 含：原文、目标语言、沉浸式开关状态、水平指标。
// 返回按五维度（DIM-LITERAL/ORDER/REGISTER/COLLOCATION/MORPHOLOGY）组织的反馈条目列表，
// 每条含问题片段定位、建议、差异说明、语言（依 FR-03 策略确定）。

resolveFeedbackLanguagePolicy(immersionOn: boolean, dimension: FeedbackDimension): FeedbackLanguagePolicy
// 依据 FR-03.1/03.2/03.4 确定某条反馈应使用的呈现语言，供 analyze() 内部调用。
```

---

## WritingLevelService

```typescript
getWritingLevel(userId: string, language: TargetLanguage): WritingLevel
// 返回 { knownWordCount: number, lessonCount: number }，
// 复用现有 words 表 level>=3 查询与 lessons 表计数，不新增数据源。
```

---

## WritingCollectionService

```typescript
addCollectionItem(userId: string, sourceRecordId: string, language: TargetLanguage, expression: string, dimension: FeedbackDimension): CollectionItem
// 手动收藏，支持单词与多词短语（FR-08.1、FR-08.3）。

listCollectionItems(userId: string, language: TargetLanguage): CollectionItem[]

deleteCollectionItem(itemId: string, userId: string): boolean
```

---

## WritingStatisticsService

```typescript
getWordCountStats(userId: string, language: TargetLanguage): WordCountStats
// 依据 WritingRecordService 现存记录实时计算，不读取独立聚合表（FR-07.4、FR-09.5）。

getDimensionDistribution(userId: string, language: TargetLanguage): DimensionDistribution
// 按五维度统计反馈条目数量，来源为现存记录的 feedback 字段。

getProgressTrend(userId: string, language: TargetLanguage, window: TimeWindow): ProgressTrendPoint[]
```

---

## RateLimitService

```typescript
checkSlidingWindow(userId: string, endpointKey: EndpointKey): RateLimitCheckResult
// 进程内滑动窗口检查（如每分钟 N 次），无需持久化。

checkDailyQuota(userId: string, endpointKey: EndpointKey): RateLimitCheckResult
// 每日总量检查，读写持久化配额计数表，跨进程重启保持。

recordUsage(userId: string, endpointKey: EndpointKey): void
// 请求成功后记录一次用量，供两种检查依据。

// EndpointKey 的合法值覆盖全部 4 个受限端点：
// 'writing-feedback' | 'lesson-simplify' | 'phrase-scan' | 'immersion-definition'
```

---

## rateLimiter（中间件）

```typescript
rateLimiter(endpointKey: EndpointKey): (req: Request, res: Response, next: NextFunction) => void
// 中间件工厂。调用 RateLimitService.checkSlidingWindow 与 checkDailyQuota，
// 超限时返回 429 与 Retry-After 语义的提示，否则调用 next() 并在响应成功后记录用量。
```

---

## 前端：writingStore

```typescript
getSnapshot(): WritingSessionState
// 返回 { mode, draft, promptContext, feedback, loading, error }

subscribe(callback: () => void): () => void
// useSyncExternalStore 订阅接口，模式与 minimalist-mode.ts 一致。

setMode(mode: ExerciseMode): void
setDraft(draft: string): void
setPromptContext(context: PromptContext | null): void
// 供阅读器快捷入口调用，预置课程语境。

submitForFeedback(): Promise<void>
// 触发 API 调用，更新 loading/feedback/error 状态；失败时不清空 draft（FR-11.2）。
```

---

## 前端：writingApi（api/client.ts 扩展）

```typescript
fetchProgressivePrompt(language: TargetLanguage): Promise<ProgressivePrompt>
fetchContrastivePrompt(language: TargetLanguage): Promise<ContrastivePrompt>
fetchProposedPrompt(language: TargetLanguage, context?: PromptContext): Promise<ProposedPrompt>
submitExercise(payload: ExerciseSubmission): Promise<GradingResult>
listWritingRecords(language: TargetLanguage): Promise<WritingRecord[]>
deleteWritingRecord(recordId: string): Promise<void>
addToCollection(item: CollectionItemInput): Promise<CollectionItem>
listCollection(language: TargetLanguage): Promise<CollectionItem[]>
getWritingStats(language: TargetLanguage): Promise<WritingStats>
```
