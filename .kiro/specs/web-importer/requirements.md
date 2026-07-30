# Requirements Document

## Introduction

Web Importer 功能为语言学习应用新增网页导入能力。用户可以输入任意网页 URL，系统抓取网页内容，使用 Readability 算法提取正文文本（去除导航、广告、侧边栏等噪音），自动获取标题，然后将提取的文本作为课程内容导入，复用现有的分词（tokenize）和保存流程。此功能类似 LingQ Web Importer，适用于新闻网站、博客、维基百科等多数网页。

## Glossary

- **Web_Importer**: 网页导入子系统，负责从 URL 抓取网页并提取正文内容
- **Import_Service**: 现有的导入服务，负责文本分词、课程创建和数据库存储
- **Readability_Extractor**: 使用 Mozilla Readability 算法的正文提取组件，将 HTML 转为纯文本
- **Import_Modal**: 前端导入弹窗组件，提供文件上传、文本粘贴和 URL 导入三种模式
- **Lesson**: 一个学习单元（课程），包含标题、语言、文本内容和 token 列表
- **Target_Language**: 目标学习语言，支持 cantonese、japanese、german、italian、korean 五种

## Requirements

### Requirement 1: URL 输入界面

**User Story:** As a 语言学习者, I want 在导入弹窗中通过 URL 导入网页内容, so that 我可以快速将感兴趣的网页文章作为学习材料。

#### Acceptance Criteria

1. THE Import_Modal SHALL provide a third tab labeled "网页导入" alongside the existing "文件上传" and "粘贴文本" tabs
2. WHEN the "网页导入" tab is selected, THE Import_Modal SHALL display a text input field for entering a URL
3. WHEN the "网页导入" tab is selected, THE Import_Modal SHALL display a language selector pre-populated with the five supported Target_Language options
4. WHEN the "网页导入" tab is selected, THE Import_Modal SHALL display an optional title input field with placeholder text indicating that the title will be auto-extracted from the webpage if left empty

### Requirement 2: URL 验证

**User Story:** As a 语言学习者, I want 在提交前得到 URL 格式验证反馈, so that 我不会因为输入错误的 URL 而浪费时间等待。

#### Acceptance Criteria

1. WHEN a URL is submitted, THE Web_Importer SHALL validate that the URL begins with "http://" or "https://"
2. IF the URL does not begin with "http://" or "https://", THEN THE Import_Modal SHALL display an error message "请输入有效的网页地址（以 http:// 或 https:// 开头）"
3. WHEN the URL input field is empty and the user clicks the submit button, THE Import_Modal SHALL display an error message "请输入网页地址"

### Requirement 3: 网页抓取

**User Story:** As a 语言学习者, I want 系统能可靠地抓取网页内容, so that 我可以导入大多数新闻网站和博客的文章。

#### Acceptance Criteria

1. WHEN a valid URL is submitted, THE Web_Importer SHALL send an HTTP GET request to fetch the webpage content
2. THE Web_Importer SHALL set a request timeout of 15 seconds for the HTTP GET request
3. THE Web_Importer SHALL set a User-Agent header that identifies itself as a standard browser to avoid being blocked by common websites
4. IF the HTTP response status code is not in the 2xx range, THEN THE Web_Importer SHALL return an error message including the status code: "网页请求失败（状态码：{status_code}）"
5. IF the request times out after 15 seconds, THEN THE Web_Importer SHALL return an error message "网页请求超时，请检查网址是否可访问"
6. IF a network error occurs during the request, THEN THE Web_Importer SHALL return an error message "无法连接到该网页，请检查网址是否正确"

### Requirement 4: 正文提取

**User Story:** As a 语言学习者, I want 系统自动提取网页正文并去除无关内容, so that 我的学习材料只包含有意义的文章文本。

#### Acceptance Criteria

1. WHEN HTML content is successfully fetched, THE Readability_Extractor SHALL parse the HTML using the Mozilla Readability algorithm to extract the main article content
2. THE Readability_Extractor SHALL remove navigation elements, advertisements, sidebars, footers, and other non-article content from the extracted result
3. THE Readability_Extractor SHALL convert the extracted article HTML to plain text, preserving paragraph breaks as newline characters
4. IF the Readability_Extractor cannot identify any main article content from the HTML, THEN THE Web_Importer SHALL return an error message "无法从该网页提取正文内容，该网页可能不包含文章"
5. IF the extracted plain text content is empty or contains only whitespace after extraction, THEN THE Web_Importer SHALL return an error message "提取的网页内容为空"

### Requirement 5: 标题自动提取

**User Story:** As a 语言学习者, I want 系统自动从网页获取文章标题, so that 我不需要手动输入每篇文章的标题。

#### Acceptance Criteria

1. WHEN a webpage is successfully parsed, THE Web_Importer SHALL attempt to extract the article title in the following priority order: Readability extracted title, then og:title meta tag, then HTML title tag
2. IF the user has provided a custom title in the title input field, THE Import_Service SHALL use the user-provided title instead of the auto-extracted title
3. IF no title can be extracted from the webpage and the user has not provided a custom title, THE Import_Service SHALL use the first 20 characters of the extracted text as the lesson title

### Requirement 6: 课程创建（复用现有流程）

**User Story:** As a 语言学习者, I want 网页导入的课程与文件导入的课程有相同的学习体验, so that 我可以无缝使用所有导入方式的课程进行学习。

#### Acceptance Criteria

1. WHEN text content is successfully extracted from a webpage, THE Import_Service SHALL tokenize the text using the tokenizer corresponding to the user-selected Target_Language
2. WHEN text content is successfully extracted from a webpage, THE Import_Service SHALL create a new Lesson record with the extracted text, resolved title, and selected Target_Language
3. WHEN a lesson is successfully created from a webpage import, THE Import_Service SHALL save all tokens to the lesson_tokens table
4. WHEN a lesson is successfully created from a webpage import, THE Import_Service SHALL initialize word statuses for all unique words at Level 1

### Requirement 7: 内容类型检查

**User Story:** As a 语言学习者, I want 系统在遇到非 HTML 内容时给出明确提示, so that 我知道哪些 URL 无法作为学习材料导入。

#### Acceptance Criteria

1. WHEN the HTTP response Content-Type header does not contain "text/html", THE Web_Importer SHALL return an error message "该网址返回的不是网页内容（类型：{content_type}），仅支持导入 HTML 网页"
2. THE Web_Importer SHALL check the Content-Type header before attempting to parse the response body as HTML

### Requirement 8: 字符编码处理

**User Story:** As a 语言学习者, I want 系统正确处理不同编码的网页, so that 我可以导入各种语言的网页而不出现乱码。

#### Acceptance Criteria

1. THE Web_Importer SHALL detect the character encoding from the HTTP response Content-Type header charset parameter
2. IF no charset is specified in the Content-Type header, THE Web_Importer SHALL detect the encoding from the HTML meta charset tag
3. IF no encoding can be detected, THE Web_Importer SHALL default to UTF-8 encoding
4. THE Web_Importer SHALL decode the response body using the detected encoding before passing it to the Readability_Extractor

### Requirement 9: 导入状态反馈

**User Story:** As a 语言学习者, I want 在网页导入过程中看到明确的进度反馈, so that 我知道系统正在处理我的请求。

#### Acceptance Criteria

1. WHEN a URL import is submitted, THE Import_Modal SHALL display a loading indicator with the text "正在抓取网页..."
2. WHEN the import process completes successfully, THE Import_Modal SHALL close and trigger a lesson list refresh
3. WHEN the import process fails, THE Import_Modal SHALL display the error message returned by the Web_Importer and allow the user to modify the URL and retry
4. WHILE the import is in progress, THE Import_Modal SHALL disable the submit button to prevent duplicate submissions

### Requirement 10: 内容大小限制

**User Story:** As a 系统管理员, I want 限制可导入的网页内容大小, so that 系统不会因为处理超大网页而耗尽资源。

#### Acceptance Criteria

1. THE Web_Importer SHALL reject HTTP responses larger than 5 MB before attempting to parse them
2. IF the response body exceeds 5 MB, THEN THE Web_Importer SHALL return an error message "网页内容过大（超过 5 MB），无法导入"
3. THE Web_Importer SHALL limit the extracted plain text content to 500,000 characters
4. IF the extracted text exceeds 500,000 characters, THE Web_Importer SHALL truncate the text at 500,000 characters and proceed with the truncated content
