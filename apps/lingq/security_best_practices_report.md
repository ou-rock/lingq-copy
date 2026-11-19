# 项目安全最佳实践审查报告

审查日期：2026-07-24

审查范围：

- 后端：Node.js、Express、TypeScript、SQLite、文件/EPUB 导入、网页导入、第三方 AI/词典调用
- 前端：React、TypeScript、Vite、浏览器存储、路由和动态内容渲染
- 依赖：生产依赖的 `npm audit` 结果

## 执行摘要

本次审查发现 8 项问题：

| 严重性 | 数量 |
| --- | ---: |
| Critical | 1 |
| High | 3 |
| Medium | 3 |
| Low | 1 |

最高优先级问题是源码中存在正在被请求代码使用的明文第三方 API 凭据。该凭据必须立即在服务商侧吊销/轮换；只从当前文件删除并不足以消除已经发生的泄露。

项目文档将系统定义为本地自托管、个人单用户应用，但后端没有绑定到回环地址，同时启用了任意来源 CORS，且所有数据修改、网页抓取和付费 AI 接口均无认证。这个实现与“仅本地使用”的信任边界不一致。

建议处理顺序：

1. 立即处理 SBP-001，吊销并轮换已经暴露的凭据。
2. 临时关闭或限制网页 URL 导入，然后修复 SBP-002。
3. 将服务限制到回环地址并收紧 CORS，处理 SBP-003。
4. 增加上传、解压和下载流量上限，处理 SBP-004、SBP-005。
5. 再处理依赖、数据文件忽略规则和通用加固项。

## Critical

### SBP-001：第三方 API 凭据以明文硬编码在源码中

- Rule ID：SECRET-001 / Security skill safety baseline
- Severity：Critical
- Location：
  - `backend/src/services/dictionary-service.ts:41`
  - `backend/src/services/phrase-scanner-service.ts:8`
  - `backend/src/routes/vocabulary.ts:337`
  - 对应的 Bearer 使用点：`dictionary-service.ts:62-67`、`phrase-scanner-service.ts:71-76`、`vocabulary.ts:342-347`
- Evidence：

  ```ts
  const DEEPSEEK_API_KEY = '<redacted hard-coded credential>';
  // ...
  'Authorization': `Bearer ${DEEPSEEK_API_KEY}`
  ```

  同一个格式上有效的凭据字面量在三个运行时代码路径中重复出现。报告按安全要求不复述其值。

- Impact：任何能读取源码、备份、共享压缩包或历史版本的人都可能直接使用该凭据，造成第三方账户额度耗尽、费用损失和服务滥用。由于凭据已经进入源码，应视为已经泄露。
- Fix：
  1. 立即在 DeepSeek 控制台吊销当前凭据并创建新凭据。
  2. 从三个源码位置删除字面量，统一从 `process.env.DEEPSEEK_API_KEY` 读取。
  3. 启动时校验配置；缺少凭据时让相关功能明确不可用，不要回退到内置值。
  4. 只提交 `.env.example` 占位符；不要提交真实 `.env`。
  5. 检查代码托管、聊天记录、备份、CI 日志和发布包，并从可控历史中清理旧值。
- Mitigation：在服务商侧设置额度、速率和费用告警；按用途拆分凭据，降低单个凭据的权限和额度。
- False positive notes：即使该值是测试值或已经过期，也必须确认服务商侧已吊销；硬编码模式本身仍需移除。本地目录没有可用的 Git 元数据，因此本次无法核验历史版本。

## High

### SBP-002：网页导入可被用于服务端请求伪造（SSRF）

- Rule ID：EXPRESS-SSRF-001
- Severity：High
- Location：
  - 请求入口：`backend/src/routes/lessons.ts:22-28`
  - URL 检查：`backend/src/services/web-importer-service.ts:12-16`
  - 服务端请求及自动重定向：`backend/src/services/web-importer-service.ts:35-46`
- Evidence：

  ```ts
  if (!url.startsWith('http://') && !url.startsWith('https://')) {
    throw new Error(...);
  }

  const response = await fetch(url, {
    signal: controller.signal,
    headers: { 'User-Agent': USER_AGENT },
    redirect: 'follow',
  });
  ```

  当前检查只验证字符串前缀，没有阻止回环、私网、链路本地、云元数据地址或经重定向进入这些地址，也没有防御 DNS 重绑定。

- Impact：能调用 API 的攻击者可让后端访问 `localhost`、局域网服务或云元数据端点。返回 HTML 会被提取、存入课程并可通过课程 API 读回，因此不仅是盲 SSRF；某些内部管理页面或元数据响应可能被外带。即使响应不是 HTML，攻击者仍可对内部 GET 接口产生副作用或探测可达性。
- Fix：
  1. 使用 `new URL()` 解析并只允许精确的 `http:`、`https:` 协议。
  2. 拒绝 URL 中的用户名/密码，并按业务限制端口。
  3. 在连接前解析主机名，阻止 IPv4/IPv6 回环、私网、链路本地、组播和保留地址。
  4. 改为手动处理有限次数的重定向，并对每个新目标重新执行完整检查。
  5. 防御 DNS 重绑定：校验实际连接 IP，或通过受控出站代理/网络策略执行请求。
  6. 如果业务允许，优先使用明确的公共域名 allowlist。
- Mitigation：修复前关闭 URL 导入，或只允许少量可信内容站点；在网络层禁止访问内网和元数据地址。
- False positive notes：本地单用户部署降低了远程攻击概率，但当前 API 自身没有强制本地边界；只要调用方能访问该端点，SSRF 路径就成立。

### SBP-003：本地单用户 API 对所有网卡开放，且无认证并允许任意来源 CORS

- Rule ID：EXPRESS-CORS-001 / EXPRESS-INPUT-001
- Severity：High
- Location：
  - 任意来源 CORS：`backend/src/server.ts:18-20`
  - 未指定监听主机：`backend/src/index.ts:9-16`
  - 无认证的删除接口示例：`backend/src/routes/lessons.ts:111-121`
  - 无认证的付费调用入口：`backend/src/routes/vocabulary.ts:243-253`、`298-313`、`323-366`
- Evidence：

  ```ts
  app.use(cors());
  app.use(express.json());
  // routes are mounted directly; no authentication/authorization middleware

  app.listen(PORT, () => { ... });
  ```

  Node 在未指定 host 时不会保证只监听 `127.0.0.1`。代码中也没有 API 认证、来源 allowlist 或速率限制。

- Impact：只要端口可从局域网、容器网络或错误配置的公网入口访问，其他主机就能读取全部学习数据、修改词汇状态、删除课程、触发 SSRF，并反复调用第三方 AI 接口消耗额度。宽松 CORS 还允许浏览器来源读取响应；具体浏览器的 Private Network Access 策略可能降低部分跨网段利用，但不能作为服务端安全边界。
- Fix：
  1. 对当前本地产品形态，默认使用 `app.listen(PORT, '127.0.0.1', ...)`。
  2. 前后端同源时移除 CORS；开发模式只允许 `http://localhost:5173` 和明确需要的回环来源。
  3. 校验 `Origin`/`Host`，降低恶意网页和 DNS 重绑定访问本地服务的风险。
  4. 如果需要局域网或公网访问，增加真正的认证、授权和 TLS 终止，不要依赖 CORS 充当认证。
  5. 对网页导入和第三方 AI 路由增加按客户端/用户的速率限制、并发限制和费用预算。
  6. 将会产生第三方费用的翻译请求从 GET 改为受保护的 POST，避免普通跨站资源加载触发工作。
- Mitigation：使用主机防火墙仅允许回环访问 3001 端口，并在第三方服务商侧设置速率/费用上限。
- False positive notes：操作系统防火墙或容器网络可能已经阻止外部访问，但这些保护在仓库中不可见，需在运行环境验证。审查时 3001 端口没有正在监听的进程。

### SBP-004：内存上传和 EPUB 解压均缺少资源上限

- Rule ID：EXPRESS-UPLOAD-001 / EXPRESS-DOS-001
- Severity：High
- Location：
  - Multer 内存存储无 limits：`backend/src/routes/lessons.ts:15-16`
  - 无认证上传入口：`backend/src/routes/lessons.ts:41-60`
  - EPUB 整体加载与逐项解压：`backend/src/parsers/epub-parser.ts:153-160`、`189-208`
- Evidence：

  ```ts
  const upload = multer({ storage: multer.memoryStorage() });
  router.post('/', upload.single('file'), ...);

  zip = await JSZip.loadAsync(fileBuffer);
  const htmlContent = await file.async('string');
  ```

  Multer 会先把整个上传保存到内存；随后 EPUB 内容还会被解压成字符串。没有文件大小、字段大小、文件数量、ZIP 项目数量或累计解压大小限制。

- Impact：攻击者可用超大 multipart 请求或高压缩比 EPUB 消耗进程内存和 CPU，导致 Node 进程崩溃或长时间不可用。小体积 ZIP bomb 也可能在通过上传大小检查后产生巨大解压数据。
- Fix：
  1. 为 Multer 配置 `limits.fileSize`、`limits.files`、`limits.fields` 和 `limits.fieldSize`。
  2. 使用 `fileFilter` 做初筛，并在服务端校验实际文件签名和格式；不要只信任扩展名/MIME。
  3. 为 EPUB 设置最大 ZIP 项数、单项解压大小和累计解压大小。
  4. 在读取每个 spine 项之前检查元数据并累计实际输出字节，超限立即中止。
  5. 为最终提取文本和分词 token 数量设置业务上限。
- Mitigation：在反向代理/网关设置请求体上限，并对导入接口限速、限并发。
- False positive notes：仅回环使用时攻击面较小；但 SBP-003 显示应用代码没有强制回环边界。

## Medium

### SBP-005：网页响应大小限制在完整缓冲之后才生效

- Rule ID：EXPRESS-SSRF-001 / EXPRESS-DOS-001
- Severity：Medium
- Location：`backend/src/services/web-importer-service.ts:55-64`
- Evidence：

  ```ts
  const contentLength = response.headers.get('content-length');
  if (contentLength && parseInt(contentLength) > MAX_RESPONSE_SIZE) {
    throw new Error(...);
  }

  const buffer = Buffer.from(await response.arrayBuffer());
  if (buffer.length > MAX_RESPONSE_SIZE) {
    throw new Error(...);
  }
  ```

  当服务器省略或伪造 `Content-Length`、使用 chunked 响应时，`arrayBuffer()` 会先把全部响应载入内存，再执行 5 MB 检查。15 秒超时限制时间，但不限制这段时间内接收的字节数。

- Impact：恶意或被劫持的目标服务器可高速返回超大响应，造成内存峰值、垃圾回收压力或进程退出。
- Fix：通过 `response.body.getReader()` 流式读取，累计字节数超过 5 MB 时立即取消流并中止；`Content-Length` 只作为提前拒绝，不能替代实际流量计数。
- Mitigation：通过受控出站代理限制响应大小和带宽。
- False positive notes：请求超时和正常服务器的 `Content-Length` 会降低风险，但不能阻止恶意 chunked 响应。

### SBP-006：安装的 React Router 版本存在已知中危公告

- Rule ID：REACT-SUPPLY-001
- Severity：Medium
- Location：
  - 依赖声明：`frontend/package.json:17`
  - 锁定版本：`package-lock.json:4248-4277`
- Evidence：
  - 实际安装：`react-router-dom@6.30.4`、`react-router@6.30.4`
  - `npm audit --omit=dev` 报告：
    - `GHSA-jjmj-jmhj-qwj2`：open redirect leading to XSS
    - `GHSA-wrjc-x8rr-h8h6`：`<Link>` / `useNavigate` 反斜杠绕过
    - `GHSA-337j-9hxr-rhxg`：SSR hydration 错误反序列化路径
- Impact：当不可信输入直接控制导航目标或使用受影响 SSR hydration 路径时，可能产生开放重定向、XSS 或构造器注入。当前项目是 Vite SPA，没有发现 SSR hydration；现有 `<Link>` 目标大多是常量或固定路径前缀，因此本次未证明可直接利用，但易受攻击的库代码仍在生产依赖中。
- Fix：升级到 `npm audit` 不再报告上述公告的 React Router 版本；审计给出的 `react-router` 受影响范围为 `<7.18.0`，因此需要按一次主版本迁移处理并完整回归路由行为。
- Mitigation：升级前继续确保所有 `to`/`navigate` 目标均为固定内部路径或经过同源 allowlist 校验。
- False positive notes：当前调用点降低了实际可利用性，所以没有将其评为 High。另一个 `uuid@10.0.0` 中危公告影响带 buffer 的 v3/v5/v6 路径；项目只调用 v4（`import-service.ts:7,137`、`phrase-service.ts:7,42`），本次未将其计为可达漏洞，但该版本已被标记为不再支持，仍应计划升级。

### SBP-007：SQLite WAL/SHM 旁路文件未被忽略，可能泄露个人数据

- Rule ID：DATA-ARTIFACT-001
- Severity：Medium
- Location：
  - 忽略规则：`.gitignore:3-4`
  - 当前存在：`backend/data/lingq.db-wal`、`backend/data/lingq.db-shm`
- Evidence：

  ```gitignore
  *.db
  *.sqlite
  ```

  `*.db` 不匹配 `lingq.db-wal` 和 `lingq.db-shm`。审查时 WAL 文件约 4 MB。

- Impact：SQLite WAL 可能包含当前或历史课程正文、词汇、释义和设置。共享项目目录、创建源码压缩包或初始化版本库时，这些旁路文件可能在主数据库被忽略的情况下单独泄露。
- Fix：
  1. 增加 `*.db-*`、`*.sqlite-*`，或直接忽略 `backend/data/` 并只保留 `.gitkeep`。
  2. 创建备份/发布包前正常关闭数据库并执行受控 checkpoint。
  3. 如果旁路文件曾进入远端历史，从版本控制历史和发布附件中清理。
- Mitigation：将运行时数据目录移到源码树之外，并限制为当前用户可读写。
- False positive notes：当前目录不是可识别的 Git 仓库，本次无法确认这些文件是否曾被提交；问题是现有忽略规则无法保护未来的提交或打包流程。

## Low

### SBP-008：缺少统一的 Express 安全头和生产错误处理

- Rule ID：EXPRESS-HEADERS-001 / EXPRESS-FINGERPRINT-001 / EXPRESS-ERROR-001
- Severity：Low
- Location：
  - 当前中间件：`backend/src/server.ts:18-20`
  - 路由挂载结束位置：`backend/src/server.ts:27-35`
  - 返回内部错误消息示例：`backend/src/routes/lessons.ts:75`、`backend/src/routes/vocabulary.ts:118`
  - 前端入口：`frontend/index.html:3-10`
- Evidence：没有看到 `helmet()`、`app.disable('x-powered-by')`、自定义 404 或集中式错误处理中间件；多个路由把 `error.message` 拼入响应。仓库中也没有生产边缘/反向代理配置可用于确认 CSP 等响应头。
- Impact：响应会暴露 Express 指纹和部分内部错误细节；如果未来错误包含路径、数据库细节或上游响应，可能帮助攻击者侦察。缺少 CSP、点击劫持和 `nosniff` 等头也减少了浏览器侧纵深防御。
- Fix：
  1. 禁用 `X-Powered-By`。
  2. 添加适合 API/SPA 的 Helmet 配置；在实际托管 React HTML 的服务器或边缘设置 CSP、`frame-ancestors`、`nosniff` 和 Referrer Policy。
  3. 增加集中式 404/错误处理，只向客户端返回稳定的通用错误码和消息，详细信息在服务端脱敏记录。
  4. 为 `express.json()` 设置明确的业务大小上限。
- Mitigation：在部署边缘统一设置安全响应头并过滤错误响应。
- False positive notes：生产 CDN/反向代理可能已经设置这些头，但仓库中不可见，应通过实际响应头验证。由于当前 React 渲染没有发现危险 HTML sink，此项保持 Low。

## 已验证的良好实践

- 没有发现请求输入直接拼接进 SQL。查询值使用 `better-sqlite3` 占位符，动态排序/过滤片段由固定分支选择。
- React 源码中没有发现 `dangerouslySetInnerHTML`、`innerHTML`、`eval`、`new Function`、`document.write` 或不安全 `postMessage` 路径。
- 课程正文、词典结果和用户释义通过普通 JSX 渲染，受 React 默认转义保护。
- 网页导入使用 Readability 的 `textContent`，没有把抓取到的原始 HTML 直接返回前端执行。
- `localStorage` 只保存阅读辅助开关和主题等非敏感偏好，没有发现认证令牌或会话 ID。
- 外部词典链接使用 `target="_blank"` 时同时设置了 `rel="noopener noreferrer"`。
- 当前没有 Cookie/Session 认证，因此经典 Cookie CSRF 不适用。若以后增加 Cookie 登录，所有状态修改接口必须同步增加 CSRF 防护。

## 验证记录

- `npm audit --omit=dev --json`：
  - 0 critical、0 high、3 moderate、0 low。
  - React Router 公告列入 SBP-006。
  - `uuid` 公告经调用路径分析后未证明可达。
- 后端测试：
  - 376 passed，5 failed。
  - 失败集中在 CJK 标点分词预期和新增 Level 5 后未更新的断言，与本次安全审查无直接关系。
- 前端测试：12 passed。
- 没有发现针对 SSRF、上传大小、ZIP bomb、CORS/监听边界、认证或速率限制的安全回归测试。
- 本次只生成报告，没有修改应用代码或依赖。
