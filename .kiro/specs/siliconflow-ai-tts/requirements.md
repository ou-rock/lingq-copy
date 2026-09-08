# Requirements Document

## Introduction

SiliconFlow AI TTS 为现有 LingQ 类语言学习应用增加一个仅连接 SiliconFlow 国际站的服务端语音提供方。SiliconFlow 在配置合格的后端 Secret 时作为首选提供方；现有 Microsoft Edge TTS 作为服务端降级提供方；浏览器 SpeechSynthesis 作为最后一级客户端降级。普通朗读与跟读均优先播放 SiliconFlow MP3。跟读时间轴基于音频总时长与语言 token/字符估算；估算无效时改用 Edge TTS 的词级时间轴。

本功能保持现有受认证 `POST /api/tts` 请求、响应、MP3 缓存与 HTTP Range 音频路由兼容，并增加五语模型路由、固定音色、硬性费用保护、脱敏可观测性及云端配置验收边界。本文只定义功能、配置与验收要求；本文不授权真实云端部署、资源变更、Git 提交或 Git 推送。

## Scope

### In Scope

- SiliconFlow 国际站 `.com` 服务端 TTS 接入
- SiliconFlow → Edge → Browser 的降级链
- 日语、粤语、德语、意大利语、韩语自动模型路由与每语种固定音色
- 普通朗读、跟读、估算时间轴、MP3 缓存和 Range 播放
- 单请求限制、每用户短时限流、每日请求/字符配额及并发保护
- Secret 生命周期、脱敏日志、云端配置契约与验收检查
- 现有 API、前端调用和音频路由兼容性

### Out of Scope

- SiliconFlow 国内站 `.cn` 的端点、模型或凭证
- 用户可选音色界面、声音克隆和用户上传声音
- 本规格阶段的真实云端部署、云资源创建、Git 提交或 Git 推送
- 对 `POST /api/tts` 之外业务 API 的功能变更

## Glossary

- **TTS_System**: 由后端 TTS 服务、受认证 TTS API、缓存音频路由和前端播放工具组成的语音系统。
- **TTS_API**: 现有受认证 `POST /api/tts` 及 `GET /api/tts/audio/:file` HTTP 接口。
- **Frontend_TTS**: 调用 TTS_API、播放服务端 MP3 并执行客户端降级的前端语音工具。
- **SiliconFlow_Provider**: 仅通过经批准的 SiliconFlow 国际站 HTTPS 主机调用语音合成的后端提供方。
- **Edge_Provider**: 现有基于 Microsoft Edge TTS 的后端提供方，可返回 MP3 和服务端词级时间轴。
- **Browser_Provider**: 浏览器原生 SpeechSynthesis 客户端降级能力。
- **Provider_Chain**: 按 SiliconFlow_Provider、Edge_Provider、Browser_Provider 顺序选择可用语音能力的策略。
- **International_Host_Allowlist**: 根据 SiliconFlow 国际站官方文档确认的完整 `.com` HTTPS 主机名集合；后缀匹配不能替代完整主机名匹配。
- **Eligible_SiliconFlow_Configuration**: 同时具有已轮换后端 Secret、获准国际站主机、五语模型/音色映射和全部有效费用阈值的配置。
- **Target_Language**: 五个受支持语言标识之一：`japanese`、`cantonese`、`german`、`italian`、`korean`。
- **Model_Router**: 根据 Target_Language 从服务端 allowlist 选择一个已批准国际站模型和一个固定音色的组件。
- **Frozen_Routing_Version**: 在国际站账号可用性和语音验收通过后形成的不可变模型/音色映射版本。
- **Fixed_Voice**: 由服务端为一个 Target_Language 配置的唯一预设音色，客户端不能覆盖。
- **Word_Timing**: 包含文本、相对音频起点毫秒数和持续毫秒数的时间轴项。
- **Estimated_Timeline**: Timeline_Estimator 根据音频总时长与 speakable token/字符权重生成的 Word_Timing 序列。
- **Timeline_Estimator**: 为 SiliconFlow 音频生成 Estimated_Timeline 并验证时间轴不变量的组件。
- **Speakable_Unit**: 去除空白和纯标点后需要发音的语言 token；当 tokenizer 不能产生 token 时，Speakable_Unit 为 Unicode grapheme cluster。
- **Normalized_Text**: 仅移除输入首尾 Unicode 空白并保留内部字符顺序和字符内容的 TTS 文本。
- **Playable_MP3**: 具有 `audio/mpeg` 类型、非零且不超过配置字节上限、能被验收解码器读取并具有有限正数时长的 MP3。
- **Retryable_TTS_Failure**: 服务端不可达、提供方超时、网络失败、上游非成功响应、无效音频或内部 HTTP 5xx；HTTP 400、401 和 403 不属于 Retryable_TTS_Failure。
- **Opaque_Audio_Identifier**: 不含原始文本或 Secret 且不能直接表达用户内容的服务端生成音频标识。
- **CJK_Text**: 包含汉字、日文假名或相关全角标点的文本。
- **Timeline_Coverage**: 被 Estimated_Timeline 覆盖的可发音 Unicode grapheme cluster 数量除以输入中的可发音 Unicode grapheme cluster 总数。
- **Timeline_Acceptance_Corpus**: 每个 Target_Language 至少 10 条、包含短句、长句、重复词、混合标点和数字的固定非敏感验收语句及人工标注发音起点。
- **TTS_Cache**: 保存不可变 MP3 和对应时间轴元数据的现有服务端缓存。
- **Cache_Hit**: 在调用任一外部 TTS 提供方前找到且完整性校验通过的匹配缓存条目。
- **Cost_Guard**: 在 SiliconFlow 调用前执行单请求字符上限、每用户短时限流、每日请求/字符配额和全局并发上限的组件。
- **Short_Window_Limit**: 一个配置的正整数时间窗口秒数及同一用户在窗口内可启动的最大 SiliconFlow 请求数。
- **Daily_Request_Quota**: 同一认证用户在一个 UTC 自然日内可启动的最大 SiliconFlow 请求数。
- **Daily_Character_Quota**: 同一认证用户在一个 UTC 自然日内可提交给 SiliconFlow 的最大字符数。
- **Concurrency_Limit**: 所有用户合计可同时执行的最大 SiliconFlow 上游请求数。
- **Valid_Secret**: 已撤销聊天中暴露的旧凭证后创建、只通过后端环境变量或云端 Secret 服务注入且未出现在其他存储或输出中的新 SiliconFlow 凭证。
- **Secret_Configuration**: 管理 Valid_Secret 注入、访问、轮换和缺失行为的后端配置边界。
- **Observability_System**: 生成结构化指标、日志、告警和关联请求标识且执行敏感信息脱敏的运行时能力。
- **Deployment_Configuration**: 描述未来云端 Secret、网络、缓存、日志、阈值、模型路由和回滚开关的配置工件与验收程序。
- **Delivery_Verification**: 在发布前执行配置、构建产物、依赖、安全和测试检查的验证过程。
- **PBT**: Property-Based Testing，使用生成输入验证通用性质并自动缩减失败样例的测试方式。
- **P95**: 一组测量值的第 95 百分位。
- **MP3**: TTS_System 返回和缓存的 MPEG 音频格式。
- **HTTP_Range**: 使用 `Range` 请求头读取音频字节区间并以 `206 Partial Content` 返回的 HTTP 行为。
- **TLS_1_2_Plus**: TLS 1.2 或更高版本的加密传输。

## Requirements

### Requirement 1: Provider 优先级与降级链

**User Story:** As a 语言学习者, I want 系统优先提供 SiliconFlow 语音并在故障时自动降级, so that 普通朗读和跟读可以持续工作而无需手动切换提供方。

#### Acceptance Criteria

1. THE Provider_Chain SHALL order server and client providers as SiliconFlow_Provider, Edge_Provider, then Browser_Provider.
2. WHERE an Eligible_SiliconFlow_Configuration is active, THE Provider_Chain SHALL attempt SiliconFlow_Provider before Edge_Provider for ordinary reading and read-along requests.
3. WHERE an Eligible_SiliconFlow_Configuration is absent, THE Provider_Chain SHALL skip SiliconFlow_Provider and attempt Edge_Provider.
4. IF SiliconFlow_Provider times out, rejects authentication, rejects the selected model, returns a non-success status, returns an invalid payload, or is blocked by Cost_Guard, THEN THE Provider_Chain SHALL attempt Edge_Provider within the same user request.
5. IF Edge_Provider also fails after a Retryable_TTS_Failure, THEN THE TTS_API SHALL return a sanitized retryable failure that allows Frontend_TTS to invoke Browser_Provider.
6. WHILE Browser_Provider is serving ordinary reading, THE Frontend_TTS SHALL play available browser speech for the requested Target_Language.
7. WHILE Browser_Provider is serving read-along, THE Frontend_TTS SHALL complete browser speech without presenting token highlighting as synchronized server timing.
8. WHEN TTS_API returns a successful server synthesis result, THE TTS_API SHALL set `provider` to exactly `siliconflow` or `edge`.

### Requirement 2: SiliconFlow 国际站边界与路由冻结

**User Story:** As a 系统维护者, I want SiliconFlow 请求严格限定到已验证的国际站配置, so that 国际站凭证不会误发到国内站或未批准主机。

#### Acceptance Criteria

1. THE SiliconFlow_Provider SHALL send outbound requests only through TLS_1_2_Plus to a full hostname present in International_Host_Allowlist.
2. IF a configured hostname ends in `.cn` or is absent from International_Host_Allowlist, THEN THE Secret_Configuration SHALL mark SiliconFlow_Provider unavailable and preserve Edge_Provider operation.
3. THE Model_Router SHALL select model and voice identifiers only from a server-side allowlist associated with SiliconFlow international `.com` account semantics.
4. IF a model or voice identifier is associated only with SiliconFlow `.cn`, THEN THE Model_Router SHALL reject the identifier from the international allowlist.
5. WHEN a routing version is proposed for release, THE Delivery_Verification SHALL verify every Target_Language mapping with a fixed non-sensitive sample against the configured international account.
6. WHEN a Target_Language mapping is verified, THE Delivery_Verification SHALL confirm a successful response, a non-empty Playable_MP3, and reviewer acceptance of target-language intelligibility for the fixed sample.
7. IF any Target_Language mapping fails account availability or audio acceptance, THEN THE Delivery_Verification SHALL block Frozen_Routing_Version promotion for that mapping and require Edge_Provider fallback.
8. WHEN all five Target_Language mappings pass verification, THE Deployment_Configuration SHALL reference the resulting Frozen_Routing_Version without runtime acceptance of arbitrary model or voice identifiers.

### Requirement 3: 五语自动模型路由与固定音色

**User Story:** As a 语言学习者, I want 系统根据学习语言自动选择经过验证的模型和音色, so that 五种目标语言无需额外设置即可获得一致语音。

#### Acceptance Criteria

1. THE Model_Router SHALL support exactly the five Target_Language values defined in the Glossary.
2. WHEN Model_Router receives a supported Target_Language, THE Model_Router SHALL return exactly one allowlisted international model and one Fixed_Voice for the active Frozen_Routing_Version.
3. WHEN TTS_API receives `japanese`, THE Model_Router SHALL use the frozen Japanese model and Fixed_Voice mapping.
4. WHEN TTS_API receives `cantonese`, THE Model_Router SHALL use the frozen Cantonese model and Fixed_Voice mapping.
5. WHEN TTS_API receives `german`, THE Model_Router SHALL use the frozen German model and Fixed_Voice mapping.
6. WHEN TTS_API receives `italian`, THE Model_Router SHALL use the frozen Italian model and Fixed_Voice mapping.
7. WHEN TTS_API receives `korean`, THE Model_Router SHALL use the frozen Korean model and Fixed_Voice mapping.
8. IF any configured mapping is missing, duplicated, or outside the server-side allowlist, THEN THE Model_Router SHALL mark SiliconFlow_Provider unavailable for the affected Target_Language and select Edge_Provider.
9. WHEN a client supplies `provider`, `model`, `voice`, or voice-cloning parameters, THE TTS_API SHALL reject the routing override with HTTP 400.
10. THE Frontend_TTS SHALL preserve the existing UI without adding voice selection or voice-cloning controls in this feature.

### Requirement 4: 认证、输入校验与响应兼容性

**User Story:** As an authenticated 语言学习者, I want the existing TTS API contract to remain stable and validate requests, so that current reading features continue to work safely.

#### Acceptance Criteria

1. THE TTS_API SHALL keep `POST /api/tts` as the synthesis endpoint with request fields `text`, `language`, and optional `rate`.
2. WHEN an unauthenticated request accesses `POST /api/tts` or `GET /api/tts/audio/:file`, THE TTS_API SHALL return HTTP 401 before TTS processing or audio access.
3. WHEN `text` is not a string or contains only Unicode whitespace, THE TTS_API SHALL return HTTP 400 with the existing `{ error, message }` error shape.
4. WHEN `language` is not a Target_Language, THE TTS_API SHALL return HTTP 400 with the existing `{ error, message }` error shape.
5. WHEN `rate` is omitted, THE TTS_API SHALL use a rate multiplier of `1`.
6. WHEN `rate` is not a finite number greater than `0.5` and less than or equal to `2`, THE TTS_API SHALL return HTTP 400.
7. THE TTS_System SHALL configure a single-request text limit from 1 through 4000 Unicode code points with a default of 4000.
8. WHEN Normalized_Text exceeds the configured single-request text limit, THE TTS_API SHALL return HTTP 400 before cache lookup or provider selection.
9. WHEN a server provider succeeds, THE TTS_API SHALL return `audioUrl`, `timings`, `cached`, `voice`, `audioBytes`, and `provider` with the existing field meanings.
10. WHEN SiliconFlow_Provider succeeds, THE TTS_API SHALL return `provider: "siliconflow"` and the selected Fixed_Voice in `voice`.
11. WHEN Edge_Provider succeeds, THE TTS_API SHALL return `provider: "edge"` and the selected Edge voice in `voice`.
12. IF request JSON is malformed or exceeds the application request-body limit, THEN THE TTS_API SHALL reject the request before TTS_System processing.
13. IF TTS_System encounters an internal or upstream error, THEN THE TTS_API SHALL return a generic user-facing message without stack traces, internal paths, upstream response bodies, model configuration, or Secret material.

### Requirement 5: MP3 缓存、授权与 HTTP Range 兼容性

**User Story:** As a 语言学习者, I want repeated speech to reuse secure cached audio and remain seekable, so that playback is responsive without unnecessary provider cost.

#### Acceptance Criteria

1. THE TTS_Cache SHALL preserve MP3 audio and corresponding Word_Timing metadata for successful SiliconFlow_Provider and Edge_Provider results.
2. THE TTS_Cache SHALL derive an opaque cache identity from provider, frozen routing version, model, voice, Target_Language, rate, and Normalized_Text without including raw text or Secret material in the externally visible identifier.
3. WHEN a matching Cache_Hit passes MP3 and metadata integrity validation, THE TTS_System SHALL return the cached result before Cost_Guard reserves SiliconFlow quota or concurrency.
4. WHEN a cached result is returned, THE TTS_API SHALL set `cached` to `true` and preserve the provider, voice, audio byte count, audio URL, and timings stored for the result.
5. IF cached MP3 or metadata is missing, malformed, inconsistent, or outside declared bounds, THEN THE TTS_Cache SHALL invalidate the cache entry and continue through Provider_Chain.
6. WHEN a cache miss produces a complete valid result, THE TTS_Cache SHALL publish the MP3 and metadata as one usable cache entry after synthesis validation succeeds.
7. IF synthesis or metadata validation fails, THEN THE TTS_Cache SHALL leave no usable partial cache entry.
8. WHEN an authenticated user receives or reuses a cache entry, THE TTS_System SHALL authorize that user to retrieve the corresponding audio artifact without granting access to unrelated cache artifacts.
9. WHEN an authorized request reads a complete cached MP3 without a Range header, THE TTS_API SHALL return `Content-Type: audio/mpeg`, `Accept-Ranges: bytes`, immutable cache headers, and the full content length.
10. WHEN an authorized request supplies a satisfiable HTTP_Range, THE TTS_API SHALL return HTTP 206 with correct `Content-Range` and partial `Content-Length` values.
11. IF an authorized request supplies an unsatisfiable HTTP_Range, THEN THE TTS_API SHALL return HTTP 416 with `Content-Range: bytes */{total_size}`.
12. IF an audio filename is missing, unauthorized, or outside the accepted Opaque_Audio_Identifier format, THEN THE TTS_API SHALL return a non-disclosing HTTP 404 response.

### Requirement 6: SiliconFlow 估算时间轴与同步精度

**User Story:** As a 跟读学习者, I want SiliconFlow audio to drive a predictable approximate highlight timeline, so that I can follow text even when the provider does not return word boundaries.

#### Acceptance Criteria

1. WHEN SiliconFlow_Provider returns a Playable_MP3 with a finite positive duration and the input contains Speakable_Unit values, THE Timeline_Estimator SHALL generate an Estimated_Timeline from the audio duration and Speakable_Unit token/character weights.
2. WHEN CJK_Text is estimated, THE Timeline_Estimator SHALL count Unicode grapheme clusters rather than UTF-16 code units for character weighting.
3. WHEN whitespace or pure punctuation is encountered, THE Timeline_Estimator SHALL assign no positive spoken-duration weight to the whitespace or pure punctuation.
4. WHEN punctuation appears between speakable tokens, THE Frontend_TTS SHALL keep punctuation highlighting at the preceding speakable start time without shifting later speakable tokens.
5. THE Timeline_Estimator SHALL preserve Speakable_Unit text order in Estimated_Timeline.
6. THE Timeline_Estimator SHALL produce finite non-negative start and duration values for every Word_Timing item.
7. THE Timeline_Estimator SHALL produce non-decreasing start times with no item ending after the measured MP3 duration.
8. THE Timeline_Estimator SHALL achieve Timeline_Coverage of at least 95 percent for each accepted request.
9. THE Timeline_Estimator SHALL place the final speakable item end within the greater of 250 milliseconds or 5 percent of measured MP3 duration from the MP3 end.
10. WHEN Frozen_Routing_Version is evaluated with Timeline_Acceptance_Corpus at rate `1`, THE Delivery_Verification SHALL confirm at least 90 percent of estimated speakable starts are within 500 milliseconds of manually annotated starts for each Target_Language.
11. WHEN Frozen_Routing_Version is evaluated with Timeline_Acceptance_Corpus at rate `1`, THE Delivery_Verification SHALL confirm a per-language P95 absolute start error no greater than 800 milliseconds.
12. IF MP3 duration is unavailable, non-finite, or non-positive, THEN THE Timeline_Estimator SHALL reject Estimated_Timeline and require Edge_Provider fallback.
13. IF Timeline_Coverage, monotonicity, numeric bounds, or final-end tolerance fails, THEN THE Timeline_Estimator SHALL reject Estimated_Timeline and require Edge_Provider fallback.
14. WHEN Edge_Provider supplies valid word boundaries after timeline-estimation fallback, THE TTS_API SHALL return Edge_Provider MP3 and timings with `provider: "edge"`.
15. IF both Estimated_Timeline and Edge_Provider word boundaries are unavailable for read-along, THEN THE Frontend_TTS SHALL complete audio fallback without representing token highlighting as synchronized.

### Requirement 7: 硬性费用、配额与并发保护

**User Story:** As a 系统所有者, I want deterministic SiliconFlow cost limits with automatic Edge fallback, so that a traffic spike or abusive client cannot create unbounded provider charges.

#### Acceptance Criteria

1. WHERE SiliconFlow_Provider is enabled, THE Cost_Guard SHALL require positive integer configuration for Short_Window_Limit, Daily_Request_Quota, Daily_Character_Quota, and Concurrency_Limit.
2. IF any required Cost_Guard threshold is absent, zero, negative, non-integer, or outside documented deployment bounds, THEN THE Secret_Configuration SHALL mark SiliconFlow_Provider unavailable and preserve Edge_Provider operation.
3. WHEN a Cache_Hit is returned, THE Cost_Guard SHALL consume zero short-window requests, zero daily requests, zero daily characters, and zero concurrency slots.
4. WHEN a cache miss is eligible for SiliconFlow_Provider, THE Cost_Guard SHALL evaluate the authenticated user short-window count before starting the upstream request.
5. WHEN a cache miss is eligible for SiliconFlow_Provider, THE Cost_Guard SHALL evaluate the authenticated user UTC-day request and character totals before starting the upstream request.
6. WHEN a cache miss is eligible for SiliconFlow_Provider, THE Cost_Guard SHALL acquire a global concurrency slot before starting the upstream request.
7. WHEN concurrent requests evaluate the same user or global limit, THE Cost_Guard SHALL reserve quota and concurrency atomically so accepted SiliconFlow requests cannot exceed a configured limit.
8. WHEN a SiliconFlow upstream request starts, THE Cost_Guard SHALL charge exactly one daily request and the Normalized_Text Unicode code-point count regardless of upstream success or failure.
9. IF Short_Window_Limit is reached, THEN THE Provider_Chain SHALL skip SiliconFlow_Provider and attempt Edge_Provider without returning a SiliconFlow rate-limit error to the user.
10. IF Daily_Request_Quota is reached, THEN THE Provider_Chain SHALL skip SiliconFlow_Provider and attempt Edge_Provider.
11. IF Daily_Character_Quota would be exceeded, THEN THE Provider_Chain SHALL skip SiliconFlow_Provider and attempt Edge_Provider.
12. IF Concurrency_Limit is reached, THEN THE Provider_Chain SHALL skip SiliconFlow_Provider and attempt Edge_Provider.
13. WHEN a SiliconFlow upstream request terminates by success, failure, cancellation, or timeout, THE Cost_Guard SHALL release the concurrency slot exactly once.
14. WHEN a UTC day boundary passes, THE Cost_Guard SHALL evaluate new requests against a new daily request and character budget without altering prior-day audit metrics.
15. WHEN the backend restarts within a UTC day, THE Cost_Guard SHALL restore per-user Daily_Request_Quota and Daily_Character_Quota usage before authorizing another SiliconFlow request.
16. THE Cost_Guard SHALL isolate short-window and daily usage by authenticated user identity.

### Requirement 8: 提供方错误处理与客户端降级边界

**User Story:** As a 语言学习者, I want retryable provider failures to degrade safely while request errors remain visible, so that fallback does not hide authentication or malformed-input problems.

#### Acceptance Criteria

1. THE SiliconFlow_Provider SHALL apply a configurable finite timeout to every international upstream request.
2. WHEN SiliconFlow_Provider receives a response, THE SiliconFlow_Provider SHALL validate success status, audio content type, non-zero body length, configured maximum body length, and MP3 playability before cache publication.
3. IF SiliconFlow_Provider returns an upstream error body, THEN THE TTS_System SHALL exclude the upstream body from client responses and persistent logs.
4. IF SiliconFlow_Provider fails before returning a valid MP3, THEN THE Provider_Chain SHALL discard the failed provider result and attempt Edge_Provider.
5. IF Edge_Provider succeeds after a SiliconFlow failure or Cost_Guard decision, THEN THE TTS_API SHALL return HTTP 200 with `provider: "edge"`.
6. WHEN TTS_API returns HTTP 400, 401, or 403, THE Frontend_TTS SHALL present the request or access failure without invoking Browser_Provider.
7. WHEN TTS_API returns a Retryable_TTS_Failure or cannot be reached, THE Frontend_TTS SHALL invoke Browser_Provider for ordinary reading.
8. WHEN TTS_API returns a Retryable_TTS_Failure or cannot be reached during read-along, THE Frontend_TTS SHALL invoke Browser_Provider without synchronized token highlighting.
9. IF Browser_Provider is unavailable after both server providers fail, THEN THE Frontend_TTS SHALL terminate playback, clear active highlighting, and report a generic TTS unavailable state.
10. THE TTS_System SHALL handle external HTTP, file I/O, cache parsing, quota persistence, and audio stream errors without unhandled promise rejection or uncaught process termination.

### Requirement 9: Secret 撤销、轮换与隔离

**User Story:** As a security owner, I want the exposed credential revoked and every replacement Secret confined to backend-controlled injection, so that credential material cannot leak through application artifacts or telemetry.

#### Acceptance Criteria

1. THE Delivery_Verification SHALL block SiliconFlow_Provider enablement until the previously exposed credential has a recorded revocation-and-rotation attestation containing status and timestamp without credential material.
2. THE Secret_Configuration SHALL accept a new Valid_Secret only from a backend process environment variable or a cloud Secret injection mechanism.
3. THE Secret_Configuration SHALL make Valid_Secret unavailable to browser code, frontend build variables, frontend network responses, and client-side storage.
4. THE TTS_System SHALL exclude Valid_Secret values from Git-tracked files, databases, logs, error messages, telemetry attributes, metrics labels, cache metadata, and cache identities.
5. WHEN Valid_Secret is absent, THE Provider_Chain SHALL skip SiliconFlow_Provider without logging a Secret value and attempt Edge_Provider.
6. WHEN Valid_Secret is rotated, THE Secret_Configuration SHALL allow the backend runtime to consume the replacement without placing credential material in application source or a frontend rebuild.
7. WHEN a cloud runtime reads Valid_Secret, THE Deployment_Configuration SHALL grant only the TTS backend identity permission to read the specific configured Secret.
8. WHEN Delivery_Verification scans source, Git history in the delivery branch, build artifacts, logs, and generated configuration, THE Delivery_Verification SHALL fail if SiliconFlow credential material or a non-placeholder Secret value is detected.
9. IF an upstream authentication failure occurs, THEN THE TTS_API SHALL return a generic fallback outcome or sanitized failure without exposing credential fragments, headers, account identifiers, or upstream response bodies.

### Requirement 10: 脱敏可观测性与告警

**User Story:** As an operator, I want actionable TTS metrics and logs without learner text or Secrets, so that I can diagnose reliability and cost behavior safely.

#### Acceptance Criteria

1. WHEN TTS_API processes a synthesis request, THE Observability_System SHALL emit structured fields for timestamp, correlation ID, log level, outcome, selected provider, fallback reason code, elapsed milliseconds, cache-hit status, normalized character count, and HTTP status.
2. WHEN Cost_Guard evaluates a request, THE Observability_System SHALL emit aggregate counters for accepted SiliconFlow calls, Edge fallbacks by reason, quota denials, concurrency denials, and cache hits.
3. THE Observability_System SHALL exclude Secret values, authorization headers, cookies, raw learner text, generated audio bytes, full cache identities, upstream response bodies, and personally identifying profile data from logs, traces, metrics labels, and alerts.
4. WHEN SiliconFlow_Provider fails, THE Observability_System SHALL record a bounded reason code from a server-defined allowlist instead of an unbounded upstream message.
5. WHERE Deployment_Configuration targets a cloud environment, THE Observability_System SHALL route application and access logs to centralized append-only or tamper-evident storage with a minimum retention of 90 days.
6. WHERE a network-facing load balancer, API gateway, or CDN is configured, THE Deployment_Configuration SHALL enable access logging for the configured intermediary.
7. WHERE cloud monitoring is enabled, THE Observability_System SHALL define alerts for repeated authentication failures, authorization denials, invalid SiliconFlow configuration, sustained provider fallback rate, quota exhaustion, and concurrency saturation.
8. WHERE cloud monitoring is enabled, THE Observability_System SHALL provide dashboard metrics for request count, cache-hit ratio, provider selection, fallback reasons, latency, daily characters, and active concurrency without sensitive dimensions.
9. IF Observability_System fails to publish a non-security metric, THEN THE TTS_System SHALL preserve authentication, input validation, Cost_Guard, and Provider_Chain safety behavior.

### Requirement 11: 云端配置与非部署交付边界

**User Story:** As a deployment engineer, I want a complete cloud configuration and acceptance contract without an automatic deployment, so that infrastructure work can be reviewed before any production change.

#### Acceptance Criteria

1. THE Deployment_Configuration SHALL define backend Secret injection, International_Host_Allowlist, Frozen_Routing_Version, five Fixed_Voice values, provider timeout, single-request limit, Short_Window_Limit, Daily_Request_Quota, Daily_Character_Quota, Concurrency_Limit, cache location, logging destination, and SiliconFlow enable/disable switch without embedding a Secret value.
2. WHERE Deployment_Configuration stores TTS_Cache artifacts in cloud storage, THE Deployment_Configuration SHALL require encryption at rest and TLS_1_2_Plus for every cache transfer.
3. WHERE Deployment_Configuration persists quota or authorization data, THE Deployment_Configuration SHALL require encryption at rest and TLS_1_2_Plus for every data transfer.
4. WHERE Deployment_Configuration permits outbound network access, THE Deployment_Configuration SHALL restrict TTS backend egress to required DNS, required cloud services, and International_Host_Allowlist over port 443.
5. WHERE Deployment_Configuration defines a public entry point, THE Deployment_Configuration SHALL expose only ports 80 and 443 at the public intermediary and SHALL restrict application and data tiers to approved private sources.
6. WHERE Deployment_Configuration defines application roles, THE Deployment_Configuration SHALL grant specific actions on specific Secret, log, cache, and quota resources without wildcard actions or wildcard resources unless a service lacks resource-level permissions and the exception is documented.
7. WHEN cloud acceptance is executed, THE Delivery_Verification SHALL verify authentication, five-language routing, Secret absence behavior, SiliconFlow success, every Edge fallback reason, browser fallback, cache hit, HTTP_Range behavior, timeline acceptance, quota boundaries, concurrency boundaries, log redaction, and disable-switch rollback.
8. WHEN the SiliconFlow enable/disable switch is disabled, THE Provider_Chain SHALL skip SiliconFlow_Provider and preserve Edge_Provider and Browser_Provider behavior.
9. THE Delivery_Verification SHALL produce reviewable configuration and acceptance evidence without creating or modifying cloud resources during this fast-task specification workflow.
10. THE Delivery_Verification SHALL leave Git commit, Git push, and repository publication actions unexecuted during this fast-task specification workflow.

### Requirement 12: Security Baseline 与交付完整性

**User Story:** As a security reviewer, I want the TTS feature to preserve the enabled Security Baseline, so that adding an external provider does not weaken the application security posture.

#### Acceptance Criteria

1. THE TTS_System SHALL keep authentication and authorization enforcement in server middleware rather than client-side controls.
2. THE TTS_System SHALL preserve existing restrictive CORS behavior and HTML security headers, including Content Security Policy, Strict Transport Security in HTTPS deployments, `X-Content-Type-Options`, `X-Frame-Options`, and `Referrer-Policy`.
3. THE TTS_System SHALL isolate provider authentication, Secret access, input validation, Cost_Guard, cache authorization, and error translation in server-controlled components.
4. WHEN TTS_Cache reads metadata, THE TTS_Cache SHALL validate the parsed structure, field types, numeric ranges, provider allowlist, and audio identifier before use.
5. WHEN implementation introduces or updates a dependency, THE Delivery_Verification SHALL require an exact version or lock-file resolution from an approved registry.
6. WHEN implementation is prepared for release, THE Delivery_Verification SHALL run dependency vulnerability scanning and produce a Software Bill of Materials.
7. IF a production dependency or runtime has an unresolved supported-version or high-severity security failure, THEN THE Delivery_Verification SHALL block release approval until remediation or an approved time-bounded exception exists.
8. WHERE an external browser resource is introduced, THE Delivery_Verification SHALL require a same-origin asset or a verified Subresource Integrity hash and an approved Content Security Policy source.
9. WHERE a deployment pipeline is defined, THE Deployment_Configuration SHALL require access-controlled pipeline definitions and a deployment approval identity distinct from unreviewed application execution.
10. WHEN a security-relevant TTS configuration changes, THE Observability_System SHALL record actor identity, timestamp, changed setting names, and before/after non-secret values without recording Secret material.
11. IF authentication, authorization, input validation, quota persistence, cache authorization, or Secret retrieval encounters an indeterminate error, THEN THE TTS_System SHALL deny the affected protected operation or skip SiliconFlow_Provider rather than bypass the failed control.
12. WHEN an external call or stream terminates, THE TTS_System SHALL release timers, streams, file handles, quota reservations, and concurrency slots through a deterministic cleanup path.
13. THE TTS_System SHALL use the application global error handler for unhandled route errors and return sanitized production responses.

### Requirement 13: PBT Partial 阻塞验证

**User Story:** As a maintainer, I want property-based tests for serialization and core invariants, so that multilingual Unicode, timing, routing, cache, quota, and concurrency edge cases are reproducible.

#### Acceptance Criteria

1. THE Delivery_Verification SHALL treat PBT-02, PBT-03, PBT-07, PBT-08, and PBT-09 as blocking requirements for this feature.
2. WHEN TTS_Cache serializes and deserializes valid timeline metadata, THE PBT suite SHALL verify round-trip equality for provider, voice, model, rate, audio metadata, and Word_Timing values within documented numeric precision.
3. WHEN persistent Cost_Guard state has a serialization boundary, THE PBT suite SHALL verify valid quota state survives serialization and deserialization without changing user identity, UTC day, request count, character count, or reservations.
4. THE PBT suite SHALL verify Estimated_Timeline length, text order, finite numeric values, non-negative values, monotonic starts, audio-duration bounds, Timeline_Coverage, and final-end tolerance across generated valid inputs.
5. THE PBT suite SHALL verify Model_Router returns only an allowlisted model and Fixed_Voice for every generated Target_Language and rejects every generated non-allowlisted routing override.
6. THE PBT suite SHALL verify Cache_Hit decisions preserve cache identity sensitivity to provider, frozen routing version, model, voice, Target_Language, rate, and Normalized_Text.
7. THE PBT suite SHALL verify concurrent Cost_Guard reservation sequences do not exceed Short_Window_Limit, Daily_Request_Quota, Daily_Character_Quota, or Concurrency_Limit.
8. THE PBT suite SHALL use reusable domain generators for five-language Unicode text, CJK_Text, combining characters, surrogate pairs, whitespace, punctuation, repeated tokens, audio durations, rates, routing configurations, quota states, cache metadata, and concurrent request sequences.
9. THE PBT suite SHALL include empty, minimum, maximum, and immediately-outside-boundary values permitted by each generated domain.
10. THE PBT suite SHALL use the existing TypeScript `fast-check` framework integrated with Vitest.
11. WHEN a PBT property fails, THE PBT framework SHALL preserve automatic shrinking and report the reproducible seed, execution path, and minimal counterexample without Secret or raw production-user data.
12. WHEN PBT runs in continuous integration, THE Delivery_Verification SHALL use a fixed seed or log the generated seed for every run and SHALL execute PBT without silent retry suppression.
13. IF a PBT discovers a defect, THEN THE Delivery_Verification SHALL add the shrunk counterexample as an example-based regression test before closing the defect.

## Requirement Traceability

| Concern | Covered By |
|---|---|
| SiliconFlow → Edge → Browser order | Requirement 1 |
| International `.com` only and `.cn` prohibition | Requirement 2 |
| Five-language allowlist routing and Fixed_Voice | Requirements 2 and 3 |
| Existing authenticated API and response contract | Requirement 4 |
| MP3 cache and HTTP Range | Requirement 5 |
| Estimated timeline, CJK, punctuation, synchronization accuracy | Requirement 6 |
| Request, quota, short-window, daily-character and concurrency limits | Requirement 7 |
| Upstream validation and fallback errors | Requirement 8 |
| Leaked credential revocation and new Secret isolation | Requirement 9 |
| Redacted logs, metrics, dashboards and alerts | Requirement 10 |
| Cloud configuration without deployment or Git push | Requirement 11 |
| Enabled Security Baseline | Requirements 4, 5, and 8 through 12 |
| PBT Partial blocking rules | Requirement 13 |

## Security Baseline Coverage

| Rule | Requirements Coverage | Requirements-Phase Status |
|---|---|---|
| SECURITY-01 | 11.2-11.3 | Covered |
| SECURITY-02 | 10.6 | Covered when a network intermediary exists |
| SECURITY-03 | 10.1-10.5 | Covered |
| SECURITY-04 | 12.2 | Covered |
| SECURITY-05 | 3.9, 4.3-4.8, 8.2 | Covered |
| SECURITY-06 | 9.7, 11.6 | Covered |
| SECURITY-07 | 11.4-11.5 | Covered |
| SECURITY-08 | 4.2, 5.8, 12.1 | Covered |
| SECURITY-09 | 4.13, 8.3, 12.7 | Covered |
| SECURITY-10 | 12.5-12.7 | Covered |
| SECURITY-11 | 7.1-7.16, 12.3 | Covered |
| SECURITY-12 | 9.1-9.9 | Covered for SiliconFlow credentials; existing user authentication remains inherited |
| SECURITY-13 | 5.5-5.7, 12.4, 12.8-12.10 | Covered |
| SECURITY-14 | 10.5-10.8 | Covered for future cloud configuration |
| SECURITY-15 | 8.10, 12.11-12.13 | Covered |

No unresolved Security Baseline gap is accepted by these requirements. A later design or implementation that fails an applicable Security Baseline criterion is blocking.

## PBT Partial Coverage

| Blocking Rule | Requirements Coverage | Requirements-Phase Status |
|---|---|---|
| PBT-02 | 13.2-13.3 | Covered |
| PBT-03 | 13.4-13.7 | Covered |
| PBT-07 | 13.8-13.9 | Covered |
| PBT-08 | 13.11-13.13 | Covered |
| PBT-09 | 13.10 | Covered |

PBT-01, PBT-04, PBT-05, PBT-06, and PBT-10 remain advisory under the selected Partial mode. A later implementation that omits any blocking PBT criterion is blocking.
