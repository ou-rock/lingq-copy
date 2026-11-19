# API Documentation

## API Boundary
所有 `/api/auth` 以外的真实应用 API 都必须经过会话认证。服务端还对 POST、PUT、PATCH、DELETE 执行同源检查；路由从 `req.user.id` 获取当前用户。单独路由单测可能使用兼容中间件，但生产服务器以 `requireSession` 为最终边界。

## REST API Groups

| Group | Example Paths | Purpose |
| --- | --- | --- |
| Auth | `/api/auth/*` | 首位管理员初始化、登录、当前会话、用户管理 |
| Lessons | `/api/lessons`, `/api/lessons/:id` | 导入、读取、删除、列出课程 |
| Course AI | `POST /api/lessons/:id/simplify` | 用当前用户的已知词改写课程，保留原课程 |
| Reading aids | `GET /api/lessons/:id/reading-aids` | 返回 token 级辅助元数据 |
| Vocabulary | `/api/vocabulary/*`, `/api/words/*`, `/api/dictionary/*` | 词汇状态、释义、词典信息和词组 |
| Review | `/api/review/*` | 获取和处理复习卡 |
| Statistics | `/api/stats/*` | 词汇分布和课程进度 |
| Settings | `/api/settings/*` | 每用户、每语种的学习设置 |
| TTS | `/api/tts/*` | 生成和读取本地缓存音频 |
| Discovery | `/api/discovery/*` | 内容发现来源与任务 |

## Existing AI API Example

### POST `/api/lessons/:id/simplify`
- **Purpose**：将当前用户拥有的一门课程转成认知极简版。
- **Authentication**：必须登录；无会话时真实服务器返回 401。
- **Ownership**：`id` 不属于当前用户或不存在时返回 404。
- **Response**：首次创建返回 201，已存在极简版时返回 200；包括课程摘要、已知词计数、截断标记、复用标记、输出比例和可选 LLM 用量。
- **Errors**：不存在 404；不能重复简化或课程为空 400；上游 AI 失败 502。

## Internal Service Interfaces

| Module | Relevant Functions | Contract |
| --- | --- | --- |
| `llm-client` | `chat(options)` | 调用已配置 LLM 供应商；返回文本、模型、用量、耗时；所有供应商失败时抛出错误。 |
| `rewrite-service` | `getKnownWords(language, limit, userId)` | 仅返回该用户该语种 Level 3+ 的词，按较长词优先。 |
| `rewrite-service` | `simplifyLesson(lessonId, userId)` | 验证课程归属，提示改写，创建或复用新课程。 |
| `immersion-service` | `generateImmersionDefinition(word, language, userId)` | 以已知词约束生成目标语言释义；无法满足时返回 null。 |
| `phrase-scanner-service` | `scanPhrasesForArticle(tokens, language)` | 调用 LLM 并将结构化短语/专名结果映射回原 token。 |
| `lesson-service` | `getLessonWithTokens(id, userId)` | 返回仅属于该用户的课程和 token，找不到时返回 null。 |

## Data Models

### Current Core Entities
- **User / Session**：账号身份与认证状态。
- **Lesson / LessonToken**：学习材料与按位置、句子索引存储的 token。
- **Word / WordDefinition / WordContext**：用户、目标语言作用域内的词汇等级、释义和例句。
- **ReviewRecord**：词汇复习的下次到期和连续作答信息。
- **Phrase**：与课程连续 token 范围关联的词组。
- **Setting**：用户的键值偏好，包括沉浸模式。

### Proposed Writing Coach API Boundary (not yet implemented)
在需求确认前，不将它视为已承诺设计。预计需要独立的受保护写作 API，接收目标语言、草稿和可选课程语境；由服务读取当前用户的已知词，返回经过运行时校验的目标语言辅导结构。是否保存草稿和反馈版本仍是待确认的产品决策。