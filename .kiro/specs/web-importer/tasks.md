# Tasks

## Task 1: Install backend dependencies

- [ ] 1.1 Install `@mozilla/readability`, `jsdom`, and `iconv-lite` as production dependencies in `backend/`
- [ ] 1.2 Install `@types/jsdom` as a dev dependency in `backend/`
- [ ] 1.3 Verify TypeScript compilation succeeds after adding dependencies

## Task 2: Create web-importer-service.ts

- [ ] 2.1 Create `backend/src/services/web-importer-service.ts` with the following exported functions:
  - `validateUrl(url: string): void` — throws if URL doesn't start with http:// or https://
  - `detectCharset(contentType: string, html?: string): string` — detects charset from Content-Type header, then meta tag, defaults to UTF-8
  - `validateContentType(contentType: string): void` — throws if not text/html
  - `fetchWebpage(url: string): Promise<{html: string, contentType: string}>` — fetches URL with 15s timeout, browser User-Agent, 5MB size check
  - `extractContent(html: string): {text: string, title: string}` — uses JSDOM + Readability to extract article text and title, truncates at 500k chars
  - `resolveTitle(readabilityTitle: string | null, html: string, extractedText: string, userTitle?: string): string` — implements title priority logic
  - `importFromUrl(url: string, language: TargetLanguage, title?: string): Promise<Lesson>` — orchestrates fetch → extract → createLesson
- [ ] 2.2 Implement `fetchWebpage`:
  - Use Node.js native `fetch` (available in Node 18+) or `node-fetch`
  - Set `AbortController` with 15s timeout
  - Set User-Agent to a Chrome-like string
  - Check Content-Type for text/html
  - Check Content-Length or accumulate body with 5MB limit
  - Handle timeout errors with specific message
  - Handle network errors with specific message
  - Handle non-2xx with status code in message
  - Decode body using detected charset (iconv-lite for non-UTF-8)
- [ ] 2.3 Implement `extractContent`:
  - Parse HTML with `new JSDOM(html)`
  - Run `new Readability(doc).parse()`
  - If Readability returns null, throw "无法从该网页提取正文内容"
  - Convert `article.textContent` to plain text preserving paragraph breaks
  - If text is empty/whitespace-only, throw "提取的网页内容为空"
  - Truncate to 500,000 characters if needed
  - Return `{ text, title: article.title }`
- [ ] 2.4 Implement `resolveTitle`:
  - If userTitle provided and non-empty, use it
  - Else if readabilityTitle non-empty, use it
  - Else extract og:title from HTML via regex or JSDOM
  - Else extract `<title>` tag content
  - Else use first 20 chars of extracted text
- [ ] 2.5 Implement `importFromUrl`:
  - Call `validateUrl(url)`
  - Call `fetchWebpage(url)`
  - Call `extractContent(html)`
  - Call `resolveTitle(...)` to determine final title
  - Call existing `createLesson(text, language, resolvedTitle)` from import-service (note: make createLesson exported)

## Task 3: Export createLesson from import-service

- [ ] 3.1 In `backend/src/services/import-service.ts`, add `export` to the `createLesson` function so it can be used by web-importer-service

## Task 4: Add API route for URL import

- [ ] 4.1 In `backend/src/routes/lessons.ts`, add a new route:
  ```
  POST /api/lessons/import-url
  Body: { url: string, language: string, title?: string }
  ```
- [ ] 4.2 Implement the route handler:
  - Validate `url` and `language` are present in body (return 400 if missing)
  - Call `importFromUrl(url, language, title)`
  - Return 201 with Lesson on success
  - Catch errors and return 400 with `{ error: message }` for known errors, 500 for unexpected

## Task 5: Add frontend API function

- [ ] 5.1 In `frontend/src/api/client.ts`, add `importFromUrl` function:
  ```typescript
  export function importFromUrl(url: string, language: string, title?: string): Promise<LessonSummary> {
    return request<LessonSummary>('/lessons/import-url', {
      method: 'POST',
      body: JSON.stringify({ url, language, title: title || undefined }),
    });
  }
  ```

## Task 6: Update ImportModal with URL tab

- [ ] 6.1 Add `'url'` to the mode state type: `useState<'file' | 'text' | 'url'>('file')`
- [ ] 6.2 Add third tab button "网页导入" in the mode toggle section
- [ ] 6.3 Add `url` state variable: `const [url, setUrl] = useState('')`
- [ ] 6.4 Render URL input section when `mode === 'url'`:
  - Text input for URL with placeholder "请输入网页地址 (https://...)"
  - Language selector (reuse existing)
  - Title input with placeholder "留空将自动从网页提取标题"
- [ ] 6.5 Implement URL-specific submit logic in `handleSubmit`:
  - Validate URL is not empty → show "请输入网页地址"
  - Validate URL starts with http:// or https:// → show "请输入有效的网页地址（以 http:// 或 https:// 开头）"
  - Call `importFromUrl(url, language, title)` from client
  - Show loading text "正在抓取网页..." during request
  - On success: call `onSuccess()` to close modal and refresh
  - On error: display error message, keep modal open for retry
- [ ] 6.6 Disable submit button while loading (already existing pattern, extend to URL mode)

## Task 7: Write unit tests for web-importer-service

- [ ] 7.1 Create `backend/src/services/web-importer-service.test.ts`
- [ ] 7.2 Write unit tests for `validateUrl`:
  - Accepts http:// and https:// URLs
  - Rejects ftp://, empty string, plain text
- [ ] 7.3 Write unit tests for `extractContent`:
  - Extracts text from simple article HTML
  - Returns title from Readability
  - Throws on empty/no-content HTML
  - Truncates text over 500,000 characters
- [ ] 7.4 Write unit tests for `resolveTitle`:
  - User title takes priority
  - Falls back through Readability → og:title → title tag → first 20 chars
- [ ] 7.5 Write unit tests for `detectCharset`:
  - Parses charset from Content-Type header
  - Falls back to meta tag
  - Defaults to UTF-8
- [ ] 7.6 Write unit tests for `fetchWebpage` (with mocked fetch):
  - Success case
  - Timeout → specific error message
  - Network error → specific error message
  - Non-2xx → error with status code
  - Non-HTML Content-Type → rejection
  - >5MB response → rejection

## Task 8: Write property-based tests
<!-- PBT -->

- [ ] 8.1 Write property test for URL validation: *For any* string, validateUrl accepts iff starts with http:// or https://
- [ ] 8.2 Write property test for Content-Type validation: *For any* Content-Type string, validation passes iff it contains "text/html"
- [ ] 8.3 Write property test for title resolution priority: *For any* combination of title sources, priority order is respected
- [ ] 8.4 Write property test for text truncation: *For any* text, output length <= 500,000 and equals input prefix
- [ ] 8.5 Write property test for charset detection: *For any* Content-Type with charset=X, detected encoding equals X

## Task 9: Integration test for import-url route

- [ ] 9.1 Create `backend/src/services/web-importer-integration.test.ts`
- [ ] 9.2 Write integration test: POST /api/lessons/import-url with mocked HTTP → lesson created
- [ ] 9.3 Write integration test: POST with invalid URL → 400 error
- [ ] 9.4 Write integration test: POST with non-HTML response → 400 error

## Task 10: Verify end-to-end

- [ ] 10.1 Run `npm run test` in backend to verify all tests pass
- [ ] 10.2 Run TypeScript compilation (`npx tsc --noEmit`) to verify no type errors
- [ ] 10.3 Manual smoke test: start dev server, open ImportModal, test URL import flow
