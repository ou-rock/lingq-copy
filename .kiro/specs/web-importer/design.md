# Design Document: Web Importer

## Overview

Web Importer 为语言学习应用新增从网页 URL 导入课程内容的能力。系统接受用户输入的 URL，通过后端抓取网页 HTML，使用 Mozilla Readability 算法提取正文文本，自动获取标题，最终复用现有的 `createLesson` 流程完成分词和持久化。

**设计目标：**
- 最小侵入性：复用现有 import-service 中的 `createLesson` 函数
- 关注点分离：网页抓取与正文提取逻辑封装在独立 service 中
- 健壮的错误处理：覆盖网络异常、非 HTML 内容、空内容、超大响应等场景

## Architecture

```mermaid
flowchart TB
    subgraph Frontend
        IM[ImportModal - URL tab]
        AC[api/client.ts - importFromUrl]
    end

    subgraph Backend
        R[POST /api/lessons/import-url]
        WIS[web-importer-service.ts]
        IS[import-service.ts - createLesson]
        DB[(SQLite DB)]
    end

    IM -->|url, language, title?| AC
    AC -->|POST JSON| R
    R --> WIS
    WIS -->|fetch HTML| Internet((Internet))
    WIS -->|extracted text + title| IS
    IS -->|tokenize + save| DB
```

请求流程：
1. 用户在 ImportModal 的 "网页导入" tab 输入 URL
2. 前端调用 `importFromUrl(url, language, title?)` 发送 JSON POST
3. 后端 route 调用 `web-importer-service.importFromUrl()`
4. Service 抓取网页 → 验证 Content-Type → 检查大小 → 提取正文 → 解析标题
5. 将提取的文本和标题传给 `import-service.createLesson()` 完成分词和存储

## Components and Interfaces

### 1. `web-importer-service.ts` (新建)

```typescript
// backend/src/services/web-importer-service.ts

export interface FetchResult {
  html: string;
  title?: string;
  contentType: string;
}

export interface ExtractResult {
  text: string;
  title: string;
}

/**
 * 抓取网页内容，返回 HTML 字符串。
 * 处理：超时(15s)、非 2xx 状态码、Content-Type 验证、大小限制(5MB)、字符编码。
 */
export async function fetchWebpage(url: string): Promise<FetchResult>;

/**
 * 使用 Readability + JSDOM 从 HTML 提取正文文本和标题。
 * 处理：无正文内容、空白内容、文本长度截断(500,000 字符)。
 */
export function extractContent(html: string): ExtractResult;

/**
 * 完整导入流程：抓取 → 提取 → 创建课程。
 */
export async function importFromUrl(
  url: string,
  language: TargetLanguage,
  title?: string
): Promise<Lesson>;
```

### 2. API Route (新增端点)

```typescript
// 添加到 backend/src/routes/lessons.ts

/**
 * POST /api/lessons/import-url
 * Body: { url: string, language: TargetLanguage, title?: string }
 * Response: Lesson (201) 或 error (400/500)
 */
router.post('/import-url', async (req, res) => { ... });
```

### 3. Frontend API Client (新增函数)

```typescript
// frontend/src/api/client.ts

export function importFromUrl(
  url: string,
  language: string,
  title?: string
): Promise<LessonSummary>;
```

### 4. ImportModal (修改)

新增第三个 mode: `'url'`，包含：
- URL 输入框
- 语言选择器（复用现有 LANGUAGES）
- 可选标题输入框（placeholder: "留空将自动从网页提取标题"）
- 提交时显示 "正在抓取网页..." loading 文案

### 5. Dependencies (新增)

| Package | 用途 |
|---------|------|
| `@mozilla/readability` | HTML 正文提取算法 |
| `jsdom` | 服务端 DOM 解析，供 Readability 使用 |
| `iconv-lite` | 非 UTF-8 字符编码解码 |

## Data Models

无新数据模型。网页导入最终生成的 Lesson 与现有文件/文本导入完全一致，复用 `lessons`、`lesson_tokens`、`words` 表。

**API 请求体：**

```typescript
interface ImportUrlRequest {
  url: string;         // 必填，以 http:// 或 https:// 开头
  language: TargetLanguage;  // 必填
  title?: string;      // 可选，覆盖自动提取的标题
}
```

**API 响应体：** 与现有 `POST /api/lessons` 返回的 `Lesson` 结构一致。

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system—essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

### Property 1: URL validation accepts only http/https

*For any* string, the URL validation function SHALL accept it if and only if it starts with "http://" or "https://".

**Validates: Requirements 2.1**

### Property 2: Non-2xx status codes produce error with status code

*For any* HTTP response with a status code outside the 2xx range (100-199, 300-599), the `fetchWebpage` function SHALL throw an error whose message contains the numeric status code.

**Validates: Requirements 3.4**

### Property 3: Content extraction produces non-empty text from valid HTML articles

*For any* HTML document containing an `<article>` element (or equivalent Readability-identifiable structure) with visible text content, the `extractContent` function SHALL return a non-empty text string that is a substring of the original text content, with paragraph boundaries preserved as newline characters.

**Validates: Requirements 4.1, 4.3**

### Property 4: Content-Type validation rejects non-HTML responses

*For any* Content-Type header string that does not contain the substring "text/html", the `fetchWebpage` function SHALL throw an error indicating the content type is not supported.

**Validates: Requirements 7.1**

### Property 5: Title resolution follows priority order

*For any* HTML document, the resolved title SHALL follow this priority: (1) user-provided title if present, (2) Readability extracted title if available, (3) og:title meta tag if present, (4) HTML `<title>` tag if present, (5) first 20 characters of extracted text as fallback.

**Validates: Requirements 5.1, 5.2, 5.3**

### Property 6: Response size limit enforcement

*For any* HTTP response whose body length exceeds 5 MB (5,242,880 bytes), the `fetchWebpage` function SHALL throw an error before attempting to parse the content.

**Validates: Requirements 10.1, 10.2**

### Property 7: Text truncation at character limit

*For any* extracted text content, the output text length SHALL be at most 500,000 characters. If the original exceeds this limit, the output SHALL equal the first 500,000 characters of the original.

**Validates: Requirements 10.3, 10.4**

### Property 8: Charset detection from Content-Type header

*For any* Content-Type header containing a `charset=X` parameter, the detected encoding SHALL equal X (case-insensitive).

**Validates: Requirements 8.1**

## Error Handling

| 场景 | 错误消息 | HTTP Status |
|------|----------|-------------|
| URL 为空 | "请输入网页地址" | 前端验证 |
| URL 格式错误（非 http/https） | "请输入有效的网页地址（以 http:// 或 https:// 开头）" | 前端验证 |
| 请求超时 (15s) | "网页请求超时，请检查网址是否可访问" | 400 |
| 网络错误 | "无法连接到该网页，请检查网址是否正确" | 400 |
| 非 2xx 状态码 | "网页请求失败（状态码：{code}）" | 400 |
| 非 HTML Content-Type | "该网址返回的不是网页内容（类型：{type}），仅支持导入 HTML 网页" | 400 |
| 响应超过 5MB | "网页内容过大（超过 5 MB），无法导入" | 400 |
| 无法提取正文 | "无法从该网页提取正文内容，该网页可能不包含文章" | 400 |
| 提取内容为空 | "提取的网页内容为空" | 400 |
| 内部错误 | "导入失败: {message}" | 500 |

**错误处理策略：**
- 前端在提交前验证 URL 非空和格式，阻止无效请求到达后端
- 后端依次检查：Content-Type → 响应大小 → Readability 提取 → 文本非空
- 所有用户可见错误使用中文消息，便于非技术用户理解
- 后端错误统一通过 `{ error: string }` JSON 响应体返回

## Testing Strategy

### 单元测试 (vitest)

**web-importer-service.test.ts** — 核心逻辑测试：
- URL 验证逻辑
- `extractContent`: 正文提取、标题解析、空内容处理、文本截断
- 编码检测逻辑
- Content-Type 验证
- 使用 mock 替代实际 HTTP 请求

**Frontend 测试:**
- ImportModal URL mode 渲染测试（tab 切换、输入框存在性）
- 前端 URL 格式验证
- Loading 状态和 error 状态展示

### 属性测试 (fast-check + vitest)

项目已安装 `fast-check`，适合对以下纯函数逻辑编写属性测试：

| Property | 测试目标 | 最小迭代 |
|----------|----------|----------|
| Property 1 | `validateUrl` — 仅 http/https 通过 | 100 |
| Property 2 | `fetchWebpage` mock — 非 2xx 错误包含状态码 | 100 |
| Property 3 | `extractContent` — 有效 HTML 产生非空文本 | 100 |
| Property 4 | Content-Type 验证 — 非 text/html 被拒 | 100 |
| Property 5 | 标题优先级解析 | 100 |
| Property 6 | 响应大小限制 | 100 |
| Property 7 | 文本截断 | 100 |
| Property 8 | charset 检测 | 100 |

**配置：**
- 每个属性测试最少 100 次迭代
- 每个测试注释引用设计文档中的 property 编号
- Tag 格式: `Feature: web-importer, Property {N}: {description}`

### 集成测试

- `POST /api/lessons/import-url` 端到端（使用 mock HTTP）
- 验证与现有 `createLesson` 的集成（课程创建、token 存储、词汇初始化）
