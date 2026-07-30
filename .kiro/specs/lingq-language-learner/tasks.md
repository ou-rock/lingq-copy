# Implementation Plan: LingQ Language Learner

## Overview

本实现计划将设计文档拆解为增量式编码任务，从项目结构和核心接口出发，逐步构建分词引擎、词汇管理、复习系统和前端阅读器。每个任务构建在前一个任务之上，确保无悬挂代码。技术栈：React + TypeScript 前端，Node.js + Express 后端，SQLite (better-sqlite3) 数据库，fast-check 属性测试。

## Tasks

- [x] 1. Set up project structure, database schema, and core interfaces
  - [x] 1.1 Initialize monorepo structure with backend and frontend packages
    - Create `backend/` (Node.js + Express + TypeScript) and `frontend/` (React + TypeScript) directories
    - Set up `package.json`, `tsconfig.json` for both packages
    - Install dependencies: express, better-sqlite3, nodejieba, fast-check, vitest
    - _Requirements: N/A (infrastructure)_

  - [x] 1.2 Define core TypeScript interfaces and types
    - Create `backend/src/types/index.ts` with all shared types: `FileFormat`, `TargetLanguage`, `WordLevel`, `Token`, `SubtitleEntry`, `WordStatus`, `Flashcard`, `ReviewResult`, `LessonProgress`, `VocabDistribution`
    - Define `REVIEW_INTERVALS` constant mapping
    - Define color mapping constant: `LEVEL_COLORS`
    - _Requirements: 2.1, 4.2_

  - [x] 1.3 Create SQLite database initialization and schema
    - Create `backend/src/db/schema.sql` with all tables: `lessons`, `lesson_tokens`, `words`, `word_definitions`, `word_contexts`, `review_records`, `phrases`, `settings`
    - Create `backend/src/db/database.ts` that initializes better-sqlite3 and runs schema migration
    - Include all indexes defined in design
    - _Requirements: N/A (infrastructure)_

- [x] 2. Implement subtitle parsers (SRT and ASS)
  - [x] 2.1 Implement SRT parser
    - Create `backend/src/parsers/srt-parser.ts` implementing `SubtitleParser` interface
    - Parse index, timestamps (HH:MM:SS,mmm format), and text content
    - Strip HTML-like tags (`<b>`, `<i>`, `<font>`) from text
    - Implement `format()` method for round-trip serialization
    - _Requirements: 7.1, 7.3, 7.4_

  - [x] 2.2 Implement ASS parser
    - Create `backend/src/parsers/ass-parser.ts` implementing `SubtitleParser` interface
    - Parse `[Events]` section `Dialogue` lines, extracting Start/End times and Text field
    - Strip ASS style override codes (`{\b1}`, `{\i0}`, `{\pos(...)}`, etc.) from text
    - Implement `format()` method for round-trip serialization
    - _Requirements: 7.2, 7.3, 7.4_

  - [ ]* 2.3 Write property test for subtitle parsing round-trip (Property 1)
    - **Property 1: Subtitle parsing round-trip**
    - Generate random `SubtitleEntry[]` arrays, serialize via `format()`, parse back, verify equivalence
    - **Validates: Requirements 7.5**

  - [ ]* 2.4 Write property test for style tag stripping (Property 13)
    - **Property 13: Style tag stripping**
    - Generate text with injected random ASS/SRT style tags, verify parsed output is plain text only
    - **Validates: Requirements 7.3**

- [x] 3. Implement tokenizer service
  - [x] 3.1 Implement Space Tokenizer for German and Italian
    - Create `backend/src/tokenizers/space-tokenizer.ts` implementing `Tokenizer` interface
    - Split text by whitespace, track position and sentence boundaries (period, question mark, exclamation)
    - Handle punctuation attachment correctly
    - _Requirements: 8.4, 8.5_

  - [x] 3.2 Implement CJK Tokenizer for Cantonese (nodejieba)
    - Create `backend/src/tokenizers/jieba-tokenizer.ts` implementing `Tokenizer` interface
    - Use nodejieba for Chinese word segmentation
    - Track character positions and sentence boundaries
    - _Requirements: 8.3_

  - [x] 3.3 Implement CJK Tokenizer for Japanese (MeCab)
    - Create `backend/src/tokenizers/mecab-tokenizer.ts` implementing `Tokenizer` interface
    - Invoke MeCab via child process, parse output into Token array
    - Handle MeCab not installed gracefully (fallback to character-level split)
    - _Requirements: 8.2_

  - [x] 3.4 Implement TokenizerService dispatcher
    - Create `backend/src/tokenizers/tokenizer-service.ts`
    - Route to correct tokenizer based on `TargetLanguage`
    - Implement unified `tokenize(text, language)` method
    - _Requirements: 8.1_

  - [ ]* 3.5 Write property test for space tokenizer round-trip (Property 14)
    - **Property 14: Space tokenizer round-trip**
    - Generate random space-delimited text, tokenize and rejoin, verify equivalence after whitespace normalization
    - **Validates: Requirements 8.4, 8.5**

- [x] 4. Checkpoint - Ensure parsers and tokenizers pass all tests
  - Ensure all tests pass, ask the user if questions arise.

- [x] 5. Implement vocabulary service
  - [x] 5.1 Implement core vocabulary CRUD operations
    - Create `backend/src/services/vocabulary-service.ts`
    - Implement `getWordStatus`, `updateWordStatus`, `addDefinition`, `getDefinitions`, `getWordsForLesson`, `markAsKnown`
    - Use `(text, language)` as unique key for cross-article sharing
    - New words initialize at Level 1; adding definition promotes Level 1 → Level 2
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 9.1, 9.2_

  - [x] 5.2 Implement phrase creation and management
    - Add `createPhrase(lessonId, startPosition, endPosition, language)` method
    - Concatenate selected token texts to form phrase text
    - Store phrase with independent Word_Status
    - _Requirements: 3.7_

  - [ ]* 5.3 Write property tests for vocabulary service
    - **Property 2: New words initialize at Level 1**
    - **Property 3: Adding a definition promotes Level 1 to Level 2**
    - **Property 4: Direct level setting is idempotent**
    - **Property 5: Cross-article vocabulary status synchronization**
    - **Validates: Requirements 2.2, 2.3, 2.4, 2.5, 9.1, 9.2**

  - [ ]* 5.4 Write property tests for language isolation and phrase creation
    - **Property 15: Language isolation**
    - **Property 20: Phrase creation from consecutive tokens**
    - **Validates: Requirements 8.6, 3.7**

- [x] 6. Implement import service
  - [x] 6.1 Implement file import orchestration
    - Create `backend/src/services/import-service.ts`
    - Implement `importFile(file, format, language, title?)` and `importText(text, language, title?)`
    - Orchestrate: parse file → tokenize → save lesson + tokens → initialize word statuses
    - Generate default title (first 20 chars) if not provided
    - Validate supported formats, reject unsupported with error listing valid formats
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

  - [x] 6.2 Implement EPUB parser
    - Create `backend/src/parsers/epub-parser.ts`
    - Use `epub` npm package to extract text content from EPUB files
    - Return plain text for tokenization
    - _Requirements: 1.2_

  - [ ]* 6.3 Write property tests for import service
    - **Property 16: Default title generation**
    - **Property 17: Unsupported format rejection**
    - **Validates: Requirements 1.7, 1.5**

- [x] 7. Implement review service
  - [x] 7.1 Implement review scheduling and flashcard queue
    - Create `backend/src/services/review-service.ts`
    - Implement `getFlashcardQueue`, `getDueCards`, `getQueueSize`
    - Only include Level 2 and Level 3 words in queue
    - Calculate next review date using fixed intervals: {1: 1d, 2: 3d, 3: 7d, 4: 15d}
    - _Requirements: 4.1, 4.2, 4.7, 4.8_

  - [x] 7.2 Implement review result processing
    - Implement `processReview(word, language, result)` method
    - Track consecutive same results; 2× remembered → level +1, 2× forgotten → level -1 (floor at 1)
    - Mixed results → level unchanged
    - _Requirements: 4.4, 4.5, 4.6_

  - [ ]* 7.3 Write property tests for review service
    - **Property 7: Review queue membership**
    - **Property 8: Review interval calculation**
    - **Property 9: Review state transitions**
    - **Validates: Requirements 4.1, 4.2, 4.4, 4.5, 4.6, 4.7**

- [x] 8. Implement statistics service and lesson management
  - [x] 8.1 Implement statistics service
    - Create `backend/src/services/statistics-service.ts`
    - Implement `getKnownWordsCount`, `getLessonProgress`, `getVocabularyDistribution`
    - Known words = count of Level 4 words; distribution sums to total
    - _Requirements: 5.1, 5.2, 5.3, 5.4_

  - [x] 8.2 Implement lesson management service
    - Create `backend/src/services/lesson-service.ts`
    - Implement list, delete, filter by language, sort by date/progress
    - Deletion removes lesson content but preserves word status and definitions
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

  - [ ]* 8.3 Write property tests for statistics and lesson management
    - **Property 10: Statistics accuracy**
    - **Property 11: Lesson deletion preserves vocabulary**
    - **Property 12: Lesson filtering correctness**
    - **Validates: Requirements 5.1, 5.2, 5.3, 5.4, 6.3, 6.4**

- [x] 9. Checkpoint - Ensure all backend services pass tests
  - Ensure all tests pass, ask the user if questions arise.

- [x] 10. Implement immersion mode service
  - [x] 10.1 Implement immersion mode logic
    - Create `backend/src/services/immersion-service.ts`
    - Implement threshold check (Level 3+ word count vs configured minimum)
    - Implement immersion definition generation constraint (only use Level 3+ words)
    - Mark words as "暂无沉浸式释义" when constraint cannot be satisfied
    - Store per-language immersion settings in `settings` table
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 10.6_

  - [ ]* 10.2 Write property tests for immersion mode
    - **Property 18: Immersion mode vocabulary constraint**
    - **Property 19: Immersion mode threshold gate**
    - **Validates: Requirements 10.3, 10.6**

- [x] 11. Implement REST API layer
  - [x] 11.1 Create Express server and lesson API routes
    - Create `backend/src/server.ts` with Express app setup
    - Create `backend/src/routes/lessons.ts`: POST /lessons (import), GET /lessons, GET /lessons/:id, DELETE /lessons/:id
    - Handle file upload via multer middleware
    - Implement language filter and sort query params
    - _Requirements: 1.1, 1.2, 1.3, 6.1, 6.2, 6.3, 6.4_

  - [x] 11.2 Create vocabulary and review API routes
    - Create `backend/src/routes/vocabulary.ts`: GET /words/:language, PUT /words/:word/status, POST /words/:word/definition, POST /phrases
    - Create `backend/src/routes/review.ts`: GET /review/:language, POST /review/:word/result, GET /review/:language/count
    - _Requirements: 2.3, 2.4, 2.6, 3.4, 3.7, 4.3, 4.4, 4.5, 4.6_

  - [x] 11.3 Create statistics and settings API routes
    - Create `backend/src/routes/statistics.ts`: GET /stats/:language, GET /stats/lessons/:lessonId
    - Create `backend/src/routes/settings.ts`: GET /settings, PUT /settings/immersion/:language
    - _Requirements: 5.1, 5.2, 5.3, 10.1, 10.5_

- [x] 12. Implement React frontend - Reader component
  - [x] 12.1 Set up React app and routing structure
    - Initialize React app with TypeScript in `frontend/`
    - Set up React Router with routes: /lessons (list), /lessons/:id (reader), /review/:language, /stats
    - Create shared API client module for backend communication
    - _Requirements: N/A (infrastructure)_

  - [x] 12.2 Implement Article Area component
    - Create `frontend/src/components/Reader/ArticleArea.tsx`
    - Render tokenized text with each word as clickable span
    - Apply color-coded backgrounds based on Word_Status: Level 1 → blue, Level 2 → yellow, Level 3 → light yellow, Level 4 → none
    - Support text selection for phrase creation (consecutive tokens)
    - Implement sentence view toggle with prev/next navigation
    - _Requirements: 2.7, 3.1, 3.2, 3.6, 3.7_

  - [x] 12.3 Implement Card Area component
    - Create `frontend/src/components/Reader/CardArea.tsx`
    - Display word spelling, suggested definitions list, custom definition input, level selector (1-4 clickable), context sentence
    - Selecting/adding definition updates word status via API
    - "已认识" (Known) button sets word directly to Level 4
    - _Requirements: 2.3, 2.6, 3.1, 3.3, 3.4_

  - [x] 12.4 Implement Reader page with real-time status updates
    - Create `frontend/src/pages/ReaderPage.tsx` combining ArticleArea + CardArea
    - Display lesson title and progress bar (known words percentage) at top
    - Display flashcard queue size indicator
    - Implement real-time color update when word status changes (no page refresh)
    - _Requirements: 2.8, 3.1, 3.5, 4.8_

  - [ ]* 12.5 Write property test for color mapping (Property 6)
    - **Property 6: Word level color mapping invariant**
    - Generate random WordLevel (1-4), verify correct color output
    - **Validates: Requirements 2.7**

- [x] 13. Implement frontend - Lesson management and import
  - [x] 13.1 Implement lesson list page
    - Create `frontend/src/pages/LessonListPage.tsx`
    - Display all lessons with title, language, import date, new word count, progress
    - Implement language filter dropdown and sort controls (date/progress)
    - Implement delete lesson with confirmation dialog
    - _Requirements: 6.1, 6.2, 6.3, 6.4_

  - [x] 13.2 Implement lesson import page/modal
    - Create `frontend/src/components/ImportModal.tsx`
    - File upload (drag & drop + file picker) for .srt, .ass, .epub, .txt
    - Text paste area with language selector
    - Title input (optional, show placeholder with default logic)
    - Display error messages for unsupported formats or empty content
    - _Requirements: 1.1, 1.2, 1.3, 1.5, 1.6, 1.7_

- [x] 14. Implement frontend - Review and statistics
  - [x] 14.1 Implement flashcard review page
    - Create `frontend/src/pages/ReviewPage.tsx`
    - Flashcard display: front (word + context sentence), back (definition + current level)
    - "记住了" (✅) and "忘记了" (❌) buttons
    - Support multiple card styles: word→definition, definition→word, cloze (fill in blank)
    - Show "暂无待复习词汇" when queue is empty
    - _Requirements: 4.3, 4.4, 4.5, 4.6, 4.9_

  - [x] 14.2 Implement statistics dashboard
    - Create `frontend/src/pages/StatsPage.tsx`
    - Display Known_Words_Count prominently
    - Vocabulary distribution visualization (bar chart or similar) by level
    - Per-lesson progress list
    - _Requirements: 5.1, 5.2, 5.3_

  - [x] 14.3 Implement immersion mode settings
    - Create `frontend/src/components/Settings/ImmersionSettings.tsx`
    - Per-language toggle for immersion mode
    - Threshold configuration input
    - Show gap message when vocabulary below threshold
    - "查看母语释义" collapsible button on review cards when immersion active
    - _Requirements: 10.1, 10.2, 10.5, 10.6, 10.7, 10.8_

- [x] 15. Final checkpoint - Full integration verification
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples and edge cases
- TypeScript is used throughout (both frontend and backend) as specified in the design document
- fast-check is the property-based testing library as specified in the design

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["2.1", "2.2", "3.1", "3.2", "3.3"] },
    { "id": 3, "tasks": ["2.3", "2.4", "3.4", "3.5"] },
    { "id": 4, "tasks": ["5.1", "5.2", "6.2"] },
    { "id": 5, "tasks": ["5.3", "5.4", "6.1"] },
    { "id": 6, "tasks": ["6.3", "7.1"] },
    { "id": 7, "tasks": ["7.2", "8.1", "8.2"] },
    { "id": 8, "tasks": ["7.3", "8.3", "10.1"] },
    { "id": 9, "tasks": ["10.2", "11.1"] },
    { "id": 10, "tasks": ["11.2", "11.3"] },
    { "id": 11, "tasks": ["12.1"] },
    { "id": 12, "tasks": ["12.2", "12.3", "13.1", "13.2"] },
    { "id": 13, "tasks": ["12.4", "12.5", "14.1", "14.2", "14.3"] }
  ]
}
```
