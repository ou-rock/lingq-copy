# Design Document: SiliconFlow AI TTS

## 1. Overview

本设计在现有 React + Express + TypeScript + SQLite 应用中，将服务端 TTS 从单一 Edge 实现演进为可测试的 `SiliconFlow -> Edge` 提供方链，并保留浏览器 SpeechSynthesis 作为仅由前端触发的最终降级。设计保持受认证 `POST /api/tts`、`GET /api/tts/audio/:file`、MP3 URL、时间轴字段和 Range 播放语义兼容；新增 `provider: "siliconflow" | "edge"`，并移除前端遗留但后端已不再返回的 `volc` 类型。

核心安全边界如下：

- 后端只允许向完整主机名 `api.siliconflow.com` 的固定 `/v1/audio/speech` 路径发起 HTTPS 请求；这是本功能的完整主机 allowlist，不使用 `.com` 后缀匹配，也不接受 `.cn`、重定向、IP 地址或客户端 URL。
- SiliconFlow Secret 只从后端进程环境或云 Secret 注入读取；未配置、轮换证明缺失或任一安全/费用配置无效时，应用继续启动，但 SiliconFlow 对全部或受影响语言失效并转 Edge。
- 缓存命中发生在任何 SiliconFlow 配额或并发预留之前；缓存发布、授权、完整性校验和 Range 读取由服务端控制。
- SiliconFlow MP3 必须通过边界、格式、大小、时长和时间轴不变量校验；任一失败都丢弃该结果并在同一请求中转 Edge。
- 本设计只定义应用和未来部署配置契约，不创建或修改云资源，不执行部署、Git commit 或 Git push。

## 2. Existing System Constraints

现有实现提供以下可复用边界：

- `backend/src/server.ts` 已在 `/api` 业务路由前执行 `attachUserContext`、same-origin 校验和 `requireSession`，并以 lazy router 挂载 `/api/tts`。
- `backend/src/routes/tts.ts` 已保留 POST 合成和 GET 音频路由，但需要补全严格输入校验、错误翻译、对象级缓存授权和完整 Range 解析。
- `backend/src/services/tts-service.ts` 已实现 Edge MP3、词边界解析、32 位十六进制缓存文件名和五语 Edge voice；该导出文件继续作为兼容 façade。
- `better-sqlite3`、WAL、事务迁移、临时数据库测试和 `fast-check` + Vitest 已存在，不需要引入新的数据库、队列、限流或 PBT 依赖。
- `frontend/src/api/client.ts` 已集中翻译 `{ error, message }`，`frontend/src/utils/tts.ts` 已支持服务端音频和浏览器语音，但当前会对所有错误普通朗读降级、且跟读失败时不启动浏览器语音，需要收紧状态边界。
- 现有 AI 限流只持久化每日请求数，短窗口和 pending 位于进程内；TTS 费用保护需要独立的请求数、字符数和全局并发原子模型，不能直接复用当前语义。

## 3. Architecture and Request Flow

### 3.1 Backend synthesis flow

1. Express 全局认证与 same-origin 中间件先执行；未认证请求返回 401，不进入 TTS router。
2. Route schema 校验 `text`、`language`、`rate`，拒绝任何 `provider`、`model`、`voice` 或 voice-cloning 字段。
3. `TtsService` 规范化首尾 Unicode whitespace，以 Unicode code point 计数并在缓存前执行单请求上限。
4. `ProviderChain` 根据 kill switch、Secret、主机、冻结路由和费用配置生成可用的服务端候选顺序。
5. 对候选顺序逐个计算 provider-aware cache identity；有效缓存命中立即写入当前用户 grant 并返回，费用状态不变化。
6. SiliconFlow 缓存未命中时，`CostGuard` 原子预留短窗口、当日请求/字符预算和全局并发槽；被拒绝时不向客户端暴露 429，而是转 Edge。
7. `SiliconFlowProvider` 使用受限 HTTPS transport 合成 MP3。transport 开始写上游请求时将预留标记为 started 并精确记账一次。
8. `Mp3Inspector` 测量总时长；`TimelineEstimator` 生成并验证时间轴。任何上游、MP3、时长或时间轴错误都释放槽位、丢弃结果并转 Edge。
9. `EdgeProvider` 复用现有 `MsEdgeTTS` 和词边界解析。Edge 的可重试失败转换为 HTTP 503 的通用 `{ error, message }`。
10. 有效结果通过临时文件、fsync 和最后提交 manifest 的方式原子发布；写入用户 grant 后返回现有响应字段。
11. `finally` 路径以幂等方式释放 timer、stream、文件句柄和并发 lease。

### 3.2 Frontend playback flow

- `synthesizeSpeech` 成功：普通朗读播放 `audioUrl`；跟读仅在 `timings` 非空且可对齐时显示同步高亮。
- HTTP 400、401、403：显示请求或访问失败，不调用 SpeechSynthesis。
- 网络不可达或 HTTP 5xx：普通朗读调用浏览器语音；跟读调用浏览器语音但先清除高亮，整个播放期间不产生同步 token 高亮。
- Browser Provider 不可用或播放失败：停止播放、清除高亮、调用完成回调并报告通用不可用状态。

## 4. Components and File Responsibilities

| Component | Primary location | Responsibility |
|---|---|---|
| TTS route | `backend/src/routes/tts.ts` | Authentication defense-in-depth, request validation, response compatibility, Range and sanitized errors |
| TTS façade/orchestrator | `backend/src/services/tts-service.ts` | Preserve existing imports; normalize, cache-first lookup, provider-chain execution, grant result |
| Shared types | `backend/src/services/tts/tts-types.ts` | Provider contracts, artifacts, metadata, error codes and configuration types |
| Runtime config | `backend/src/services/tts/tts-config.ts` | Read backend-only env, validate bounds/attestation/kill switch, load one frozen manifest |
| Model router | `backend/src/services/tts/model-router.ts` | Exact five-language mapping and model/voice allowlist validation |
| Provider abstraction | `backend/src/services/tts/providers/tts-provider.ts` | Injectable interface used by unit tests and chain |
| SiliconFlow provider | `backend/src/services/tts/providers/siliconflow-provider.ts` | Fixed international request shape, response validation and bounded errors |
| Restricted transport | `backend/src/services/tts/providers/siliconflow-http.ts` | Exact host/path, TLS 1.2+, no redirects, timeout, bounded streaming |
| Edge provider | `backend/src/services/tts/providers/edge-provider.ts` | Existing Edge implementation and authoritative word boundaries |
| MP3 inspector | `backend/src/services/tts/mp3-inspector.ts` | Validate MPEG Layer III frames and compute finite positive duration |
| Timeline estimator | `backend/src/services/tts/timeline-estimator.ts` | Speakable unit extraction, grapheme weighting, timeline construction/validation |
| Cache store | `backend/src/services/tts/tts-cache.ts` | Identity, strict metadata, migration-on-read, atomic publication and invalidation |
| Cost guard | `backend/src/services/tts/tts-cost-guard.ts` | SQLite atomic reserve/start/release and daily persistence |
| Observability | `backend/src/services/tts/tts-observability.ts` | JSON events, bounded metrics/reason codes and redaction |
| Database migration | `backend/src/db/schema.sql`, `backend/src/db/database.ts` | Add TTS quota reservation and cache grant tables/indexes |
| API client | `frontend/src/api/client.ts` | Required provider union and typed `ApiError` status |
| Playback/fallback | `frontend/src/utils/tts.ts` | Status-aware browser fallback and unsynchronized read-along behavior |
| Versioned routing | `backend/config/tts-routing/<version>.json` | Non-secret, reviewed frozen five-language manifest |

`tts-service.ts` remains the public module exporting `synthesize`, `getCachedAudioPath`-compatible behavior, `WordTiming`, `TtsResult`, Edge `VOICES`, and request-limit information where existing tests/importers rely on them. Internally it delegates to the new components.

## 5. Core TypeScript Interfaces

```typescript
export type TtsProvider = 'siliconflow' | 'edge';

export interface WordTiming {
  text: string;
  startMs: number;
  durationMs: number;
}

export interface ProviderRequest {
  text: string;
  language: TargetLanguage;
  rate: number;
  correlationId: string;
}

export interface ProviderArtifact {
  provider: TtsProvider;
  model: string;
  voice: string;
  routingVersion: string;
  audio: Buffer;
  durationMs: number;
  timings: WordTiming[];
}

export interface TtsProviderAdapter {
  readonly id: TtsProvider;
  isAvailable(language: TargetLanguage): ProviderAvailability;
  synthesize(request: ProviderRequest, signal: AbortSignal): Promise<ProviderArtifact>;
}

export interface TtsResult {
  audioUrl: string;
  timings: WordTiming[];
  cached: boolean;
  voice: string;
  audioBytes: number;
  provider: TtsProvider;
}

export type FallbackReason =
  | 'disabled'
  | 'missing_secret'
  | 'invalid_host'
  | 'invalid_routing'
  | 'invalid_cost_config'
  | 'short_window'
  | 'daily_requests'
  | 'daily_characters'
  | 'concurrency'
  | 'timeout'
  | 'upstream_auth'
  | 'upstream_model'
  | 'upstream_status'
  | 'invalid_content_type'
  | 'invalid_audio'
  | 'invalid_duration'
  | 'invalid_timeline'
  | 'edge_failure';
```

Provider tests inject fake adapters and fake transport; no test needs a live SiliconFlow or Edge endpoint except explicitly separated acceptance tests.

## 6. SiliconFlow International Boundary

### 6.1 Complete outbound allowlist

The complete hostname allowlist for this feature is:

```typescript
export const SILICONFLOW_HOST_ALLOWLIST = new Set([
  'api.siliconflow.com',
] as const);

export const SILICONFLOW_SPEECH_URL =
  new URL('https://api.siliconflow.com/v1/audio/speech');
```

Validation is exact and case-normalized after URL parsing. It rejects:

- every `.cn` hostname, including any future SiliconFlow `.cn` endpoint;
- suffix confusables such as `api.siliconflow.com.attacker.invalid`;
- user-info, fragments, non-443 explicit ports, IP literals and runtime/client-provided URLs;
- redirects, including redirects to another `.com` hostname;
- DNS results in loopback, link-local or private ranges as defense in depth.

The production transport uses `node:https` with `minVersion: 'TLSv1.2'`, SNI set to the allowlisted hostname, `redirect` behavior absent by construction, an `AbortSignal` timeout, and streaming byte accounting. The fixed path is not configurable. If proxy support remains required, the existing `https-proxy-agent` package must move to runtime dependencies at its lockfile-resolved exact version; the destination URL is still validated before agent invocation. Otherwise proxy support is removed from the SiliconFlow adapter rather than adding a new package.

### 6.2 Request and response boundary

The adapter sends only the provider fields required for speech synthesis: frozen `model`, frozen `voice`, normalized `input`, `response_format: 'mp3'`, and validated `speed`. It sets `Authorization` internally and never exposes headers to callers or telemetry.

A response is accepted only when all are true:

- status is successful;
- content type parses as `audio/mpeg`;
- body size is greater than zero and no greater than `TTS_MAX_AUDIO_BYTES`;
- `Mp3Inspector` recognizes a bounded contiguous MPEG Layer III stream and computes a finite positive duration;
- generated timing metadata passes all invariants.

The stream aborts immediately when the configured maximum is crossed. Upstream response bodies and free-form error messages are discarded; only a bounded `FallbackReason` survives.

## 7. Frozen Five-Language Routing

A routing manifest is non-secret release configuration. Runtime accepts a version identifier only; it does not accept arbitrary model or voice values from env, API input or frontend code.

```typescript
interface FrozenRoutingManifest {
  schemaVersion: 1;
  routingVersion: string;
  accountScope: 'siliconflow-international';
  apiHost: 'api.siliconflow.com';
  endpointPath: '/v1/audio/speech';
  allowedModels: readonly string[];
  allowedVoices: readonly string[];
  mappings: Record<TargetLanguage, {
    model: string;
    voice: string;
    evidenceId: string;
  }>;
  contentSha256: string;
}
```

Manifest validation requires exactly `japanese`, `cantonese`, `german`, `italian`, and `korean`; exactly one mapping per language; non-empty identifiers; membership in the same manifest's international allowlists; no duplicate language keys after parsing; correct fixed host/path; a matching content digest; and release evidence for every mapping. Placeholder values and manifests marked unverified are rejected. A bad mapping disables SiliconFlow only for that language; a bad host, account scope, digest or global schema disables it globally. Edge voices remain the current five `*Neural` values.

Promotion creates a new immutable file and version; an existing version is never edited. Delivery verification calls the international account with one fixed non-sensitive sample per language, validates MP3 and duration, and records reviewer intelligibility acceptance before the version becomes selectable.

## 8. Configuration and Secret Contract

### 8.1 Runtime settings

| Setting | Source | Validation and behavior |
|---|---|---|
| `SILICONFLOW_TTS_ENABLED` | backend env/config | Default false; false is the kill switch and skips SiliconFlow cache/provider |
| `SILICONFLOW_API_KEY` | backend env or cloud Secret injection only | Blank/missing disables SiliconFlow; never returned or persisted |
| `TTS_ROUTING_VERSION` | non-secret backend env | Must name one verified immutable manifest |
| `SILICONFLOW_TIMEOUT_MS` | backend env | Required when enabled; integer 1000-60000 |
| `TTS_MAX_AUDIO_BYTES` | backend env | Required when enabled; integer 1048576-67108864 |
| `TTS_MAX_CODEPOINTS` | backend env | Integer 1-4000; default 4000 |
| `TTS_SHORT_WINDOW_SECONDS` | backend env | Required when enabled; integer 1-3600 |
| `TTS_SHORT_WINDOW_REQUESTS` | backend env | Required when enabled; integer 1-100 |
| `TTS_DAILY_REQUESTS` | backend env | Required when enabled; integer 1-10000 |
| `TTS_DAILY_CHARACTERS` | backend env | Required when enabled; integer 1-10000000 |
| `TTS_GLOBAL_CONCURRENCY` | backend env | Required when enabled; integer 1-100 |
| `TTS_CACHE_DIR` | backend env/runtime path | Defaults to existing data directory `tts-cache` |
| rotation attestation reference | non-secret deployment config | Must resolve to status + timestamp evidence; never contains a credential |

Startup builds an immutable `TtsRuntimeConfig` once. It validates all settings before accepting traffic and emits only availability/reason codes. Invalid SiliconFlow configuration does not terminate Edge service: it disables SiliconFlow fail-closed. The actual Secret is held in a closure/private field, excluded from `describeConfig`, JSON serialization and error objects. No `VITE_*` or frontend setting may carry it.

### 8.2 Future deployment contract

A reviewable deployment configuration must additionally name the Secret resource, backend identity, cache location, quota store, log destination/retention, network egress policy, frozen routing version and kill switch. Future cloud acceptance must require encryption at rest, TLS 1.2+, least-privilege resource/action policies, centralized append-only or tamper-evident logs retained at least 90 days, and access logs for any load balancer/API gateway/CDN. A multi-instance backend is blocked unless all instances share a transactional Cost Guard store; local SQLite is valid only for a single application deployment sharing one database file.

This fast-task produces the contract only. No cloud mutation command belongs to implementation or acceptance of this spec.

## 9. Input Validation and API Compatibility

`POST /api/tts` retains body `{ text, language, rate? }`. Validation occurs before cache/provider work:

- body must be an object and contain no routing override keys;
- `text` must be a string; normalization removes only leading/trailing characters matching Unicode `White_Space` and preserves all internal order/content;
- code-point count uses `Array.from(normalizedText).length`, not UTF-16 `.length`;
- empty or whitespace-only text and text beyond the configured 1-4000 limit return 400;
- `language` must be one of the exact five literals;
- omitted `rate` becomes `1`; a supplied rate must be a finite number in `(0.5, 2]`, otherwise 400;
- malformed/oversized JSON remains rejected by Express before the route.

Success response remains:

```typescript
interface TtsApiResponse {
  audioUrl: string;
  timings: WordTiming[];
  cached: boolean;
  voice: string;
  audioBytes: number;
  provider: 'siliconflow' | 'edge';
}
```

Errors preserve `{ error, message }`. Validation/access errors retain 400/401/403. When both server providers fail retryably, the route returns 503 with a generic message. Upstream authentication is a SiliconFlow provider failure, not a client 401; it first falls back to Edge and never leaks account/header/body details.

## 10. MP3 Duration and Estimated Timeline

### 10.1 MP3 inspection without a new runtime dependency

`Mp3Inspector` is a small injectable TypeScript component using Node buffers. It skips a bounded ID3v2 prefix, accepts MPEG-1/2/2.5 Layer III frame headers, calculates each frame length from version/bitrate/sample-rate/padding, walks contiguous frames, and sums samples per frame (`1152` for MPEG-1 Layer III, `576` for MPEG-2/2.5 Layer III). It permits a valid trailing ID3v1 tag, rejects truncated/discontinuous/unsupported streams, requires at least two audio frames, and returns `durationMs = totalSamples / sampleRate * 1000`.

This avoids a new package for a narrowly scoped read-only operation. If implementation evidence shows the internal parser cannot accept the provider's valid VBR/metadata variants, replacement by a mature MP3 metadata parser is allowed only with a documented compatibility reason, official-registry source, exact package version plus lockfile resolution, vulnerability review and SBOM update.

### 10.2 Speakable units and weighting

`SpeakableUnitExtractor` preserves source offsets and uses existing language tokenization where available. It fills tokenizer gaps with `Intl.Segmenter(..., { granularity: 'grapheme' })`, so no speakable source grapheme is silently lost. A unit containing only Unicode whitespace is omitted. A pure Unicode punctuation unit is retained with zero duration for alignment. All other units receive weight equal to their count of speakable Unicode grapheme clusters; UTF-16 code units are never used.

For total weight `W` and measured duration `D`, speakable unit `i` with prefix weight `P` and weight `w` receives cumulative boundaries derived from `D * P / W` and `D * (P + w) / W`. Integer millisecond rounding is applied to cumulative boundaries rather than each independent duration, and the last speakable boundary is pinned to rounded `D`. This prevents accumulated drift. Punctuation inherits the preceding speakable start (or `0` when leading), has duration `0`, and does not change later boundaries.

### 10.3 Timeline validation

The validator rejects unless all conditions hold:

- at least one speakable unit exists;
- text order and source offsets are preserved;
- every start/duration is finite and non-negative;
- starts are non-decreasing and every end is within measured duration;
- covered speakable grapheme count divided by source speakable grapheme count is at least 0.95;
- final speakable end is within `max(250ms, 0.05 * durationMs)` of the MP3 end.

Rejection returns no SiliconFlow artifact and triggers Edge. The frontend continues to use server timings for both providers. Punctuation tokens inherit the prior resolved start without advancing the cursor; if timings are absent, read-along never claims synchronization.

## 11. Cache Identity, Metadata, Publication and Authorization

### 11.1 Identity and schema

The internal canonical identity includes all output-affecting fields in fixed order:

```typescript
interface CacheIdentityInput {
  provider: 'siliconflow' | 'edge';
  routingVersion: string;
  model: string;
  voice: string;
  language: TargetLanguage;
  rate: string;
  normalizedText: string;
}
```

`rate` is a canonical decimal representation. SHA-256 of a length-prefixed canonical encoding produces a full internal digest; the externally visible `cacheId` remains the first 32 lowercase hex characters for URL compatibility. Metadata stores the full digest to detect a truncated-ID collision. Neither raw text nor Secret is stored in the URL, metadata or logs.

```typescript
interface TtsCacheMetadataV2 {
  schemaVersion: 2;
  cacheId: string;
  identitySha256: string;
  provider: 'siliconflow' | 'edge';
  routingVersion: string;
  model: string;
  voice: string;
  language: TargetLanguage;
  rate: number;
  audioFile: `${string}.mp3`;
  audioBytes: number;
  audioSha256: string;
  durationMs: number;
  timings: WordTiming[];
  createdAt: string;
}
```

Parsing treats JSON as `unknown` and validates schema version, exact provider/language allowlists, identifier format, model/voice membership for the referenced route, finite numeric ranges, audio filename equality, audio size/hash and timeline invariants. Invalid entries are quarantined or removed and treated as misses.

### 11.2 Atomic publication

A unique same-directory temporary MP3 and metadata file are written with exclusive create, fsynced, and closed. The MP3 is renamed to its content-addressed final name first. The validated metadata manifest is renamed last and is the commit point; readers never consider an MP3 without a committed valid manifest usable. The directory is fsynced after renames. Any exception removes temporary files; an orphan MP3 before manifest commit is harmless and cleaned during bounded maintenance. Existing final entries are immutable.

### 11.3 Cache-first order and grants

For active providers, lookup follows provider priority and precedes `CostGuard.reserve`. On a valid hit, the service inserts an idempotent `(user_id, cache_id)` grant and returns metadata with `cached: true`. On a miss, a grant is created only after a complete entry is committed. The audio route requires both valid metadata and a grant for `req.user.id`; invalid, absent and unauthorized identifiers all return the same 404.

### 11.4 Range behavior

The parser supports one range only: `bytes=start-end`, `bytes=start-`, and `bytes=-suffixLength`. It rejects malformed/multiple ranges, zero suffix, start beyond EOF, end before start and other unsatisfiable values with 416 and `Content-Range: bytes */{size}`. Valid ranges are clamped only where RFC single-range semantics allow, return 206, exact `Content-Range`, partial `Content-Length`, `audio/mpeg`, `Accept-Ranges: bytes`, and immutable cache headers. Full authorized reads return 200 and full length. Stream errors call `next(error)` and are handled by the global error middleware.

## 12. Atomic Cost Guard

### 12.1 SQLite model

The migration is additive:

```sql
CREATE TABLE IF NOT EXISTS tts_daily_quota (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0 CHECK (request_count >= 0),
  character_count INTEGER NOT NULL DEFAULT 0 CHECK (character_count >= 0),
  updated_at TEXT NOT NULL,
  PRIMARY KEY (user_id, usage_date)
);

CREATE TABLE IF NOT EXISTS tts_cost_reservations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  usage_date TEXT NOT NULL,
  character_count INTEGER NOT NULL CHECK (character_count > 0),
  reserved_at_ms INTEGER NOT NULL,
  started_at_ms INTEGER,
  expires_at_ms INTEGER NOT NULL,
  released_at_ms INTEGER,
  state TEXT NOT NULL CHECK (state IN ('reserved', 'started', 'released', 'expired'))
);

CREATE TABLE IF NOT EXISTS tts_cache_grants (
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cache_id TEXT NOT NULL,
  granted_at TEXT NOT NULL,
  PRIMARY KEY (user_id, cache_id)
);
```

Indexes cover `(user_id, reserved_at_ms)`, `(usage_date, user_id)`, active reservation state/expiry and cache grant lookup. Daily rows and started reservations survive restart. Expired unreleased leases recover capacity but never refund a started daily charge.

### 12.2 Reservation protocol

`reserve` runs synchronously inside a `better-sqlite3` immediate transaction, so competing processes sharing the database serialize the read-check-write sequence:

1. expire stale unstarted reservations and stale concurrency leases;
2. count the user's recent started requests plus active reserved starts for the short window;
3. read charged daily totals and add active reservations prospectively;
4. count all active global reservations/starts;
5. reject with one bounded reason or insert one `reserved` row.

The reserved row is the global concurrency slot. Immediately before the HTTPS transport writes the upstream request, `markStarted(id)` atomically changes only `reserved -> started` and increments the daily row by exactly one request and the normalized Unicode code-point count. Duplicate calls make no change. A pre-start local failure releases without daily charge. Once started, success, provider failure, cancellation and timeout retain the charge.

`release(id)` updates only unreleased `reserved` or `started` rows and is idempotent. It runs in `finally` and from abort/stream terminal handlers; repeated terminal events therefore release the slot exactly once. Short-window calculations continue to include recently started rows after release. UTC dates are derived from an injected clock using ISO UTC date, allowing exact midnight tests.

A future multi-instance cloud design must replace SQLite with a `CostGuardStore` that offers the same atomic transaction semantics; it may not emulate global concurrency with per-instance memory.

## 13. Error Model and Fail-Safe Behavior

Internal errors use typed classes and never cross the route directly:

| Class | Client result | Chain behavior |
|---|---|---|
| `TtsValidationError` | 400 `{ error, message }` | No cache/provider/browser fallback |
| authentication/authorization middleware | 401/403 | No TTS work and no browser fallback |
| `ProviderFailure` with bounded reason | not directly returned | Try next server provider |
| `RetryableTtsUnavailableError` | 503 generic shape | Frontend may invoke Browser Provider |
| unexpected error | global handler 500 generic shape | No internal detail; frontend treats as retryable |

Provider auth/model errors disable or bypass SiliconFlow for the request and fall back to Edge. Control-plane uncertainty is fail-closed: authentication, authorization, cache grant, metadata, quota persistence or Secret retrieval errors never bypass the control; they deny the protected operation or skip SiliconFlow.

`server.ts` receives a final four-argument global error middleware after all routes. It records a redacted event and returns a generic production response if headers are not sent; stream errors destroy the stream safely. Process-level startup failure reporting never serializes config/Secret objects.

## 14. Observability

A TTS-scoped logger writes structured JSON to stdout through one interface, replacing TTS `console.*` calls. The hosting environment is responsible for centralized collection. Each synthesis completion event contains timestamp, generated/validated correlation ID, level, outcome, selected provider, bounded fallback reason, elapsed milliseconds, cache hit, Unicode code-point count and HTTP status.

Metrics include:

- request count and latency by bounded outcome/provider;
- cache hit/miss ratio;
- accepted SiliconFlow starts;
- Edge fallback count by bounded reason;
- short-window, daily-request, daily-character and concurrency denials;
- charged daily characters;
- active global concurrency;
- invalid configuration/authentication count.

Labels never include user ID, raw text, Secret, authorization/cookie values, audio, model error body, full cache identity or profile data. Correlation IDs are random or strictly validated bounded incoming IDs. Metric publication is wrapped so a non-security sink failure cannot alter authentication, validation, Cost Guard or provider selection.

Future cloud configuration defines alerts for repeated provider authentication failures, authorization denials, invalid config, sustained fallback rate, quota exhaustion and concurrency saturation, plus a dashboard for the required aggregate metrics. Security-relevant configuration changes record actor, timestamp, changed names and non-secret before/after values in append-only audit storage.

## 15. Frontend Changes

`frontend/src/api/client.ts` makes `provider` required and narrows it to `'siliconflow' | 'edge'`. `ApiError.status` remains the decision input; no provider details or Secret are added to errors.

`frontend/src/utils/tts.ts` adds a pure classifier:

```typescript
type ClientFallbackDecision = 'show-error' | 'browser' | 'unavailable';

function classifyTtsFailure(error: unknown): ClientFallbackDecision {
  const status = isApiError(error) ? error.status : undefined;
  if (status !== undefined && status < 500) return 'show-error';
  return hasBrowserSpeechSynthesis() ? 'browser' : 'unavailable';
}
```

Ordinary reading uses Browser Provider only for network/5xx failures. Read-along browser fallback invokes SpeechSynthesis but never runs the token timer; it calls `onHighlight(-1)` before speech and on every terminal path. Browser `onend`/`onerror` invoke `onComplete` exactly once. Existing UI gains no voice/model/cloning control.

## 16. Migration and Backward Compatibility

- API paths and request/success fields are additive-compatible; `provider` remains present but gains `siliconflow`. Frontend removes stale `volc` typing.
- Existing Edge voice names and `parseTimings` behavior remain behind `EdgeProvider` and retain current tests.
- New SQLite objects are additive and created with `IF NOT EXISTS`; no existing business table is rebuilt. TTS tables are added to ownership/migration checks where applicable.
- New cache keys include provider, routing version, model, language, rate and text. On an Edge v2 miss, the service can compute the legacy key from the current request, validate the legacy MP3/array metadata, inspect duration, and atomically publish an equivalent v2 entry. It then grants only the requesting user. Legacy files are never trusted from filename alone.
- A pre-existing legacy audio URL without a matching user grant returns 404. This intentional authorization tightening takes precedence over direct legacy URL reuse; a normal repeated POST transparently migrates and returns a usable authorized URL.
- Kill switch default false-for-SiliconFlow means rollout begins Edge-only. Enabling requires rotated Secret attestation, complete explicit thresholds and a verified frozen route.
- No new dependency is planned. Existing `fast-check`, Vitest, SQLite, Node crypto/HTTPS/fs and `Intl.Segmenter` are sufficient. Any later dependency follows exact-version/lockfile, approved-registry, vulnerability and SBOM gates.

## 17. Testing Strategy

### 17.1 Unit tests

- `tts-config.test.ts`: exact host allowlist, `.cn`/confusables, required thresholds, kill switch, missing Secret, five-language manifest.
- `provider-chain.test.ts`: every SiliconFlow failure/cost reason, Edge fallback, both-server 503, no provider artifact leakage.
- `siliconflow-provider.test.ts`: mocked transport request shape, timeout, status/content-type/body-size and redaction.
- `mp3-inspector.test.ts`: CBR/VBR frame fixtures, ID3, truncated/invalid/oversized streams and duration.
- `timeline-estimator.test.ts`: all five languages, combining characters, surrogate pairs, punctuation, repeated tokens and invalid durations.
- `tts-cache.test.ts`: strict unknown-JSON parsing, collision check, corrupt metadata, migration-on-read and injected publication failures.
- `tts-cost-guard.test.ts`: UTC boundary, atomic reserve/start/release, restart persistence and user isolation.
- frontend tests: error status classifier, browser ordinary fallback, browser read-along without highlights, unavailable cleanup and punctuation alignment.

### 17.2 Integration tests

Supertest against the real Express wiring and a temporary SQLite/cache directory verifies:

- 401 precedes POST/GET processing; cross-origin POST remains 403;
- valid legacy request/response and strict invalid inputs;
- cache hit occurs before Cost Guard and provider calls;
- grants isolate users and all unauthorized/malformed/missing IDs return 404;
- full, open-ended, suffix, satisfiable and unsatisfiable Range behavior;
- atomic cache failure leaves no committed manifest;
- SQLite daily usage survives close/reopen and concurrent reservation attempts stay bounded;
- route/global error handler responses contain no canary Secret, upstream body, path or stack;
- injected HTTP, file, DB and stream failures create no unhandled rejection.

Live SiliconFlow calls are excluded from ordinary CI. A separately authorized delivery-verification job uses only fixed non-sensitive samples and the injected international account.

### 17.3 Property-based tests

Use the existing `fast-check` with Vitest, at least 100 runs per property. Reusable arbitraries live in `backend/src/services/tts/__tests__/arbitraries.ts` and cover five-language Unicode, grapheme clusters, CJK, combining marks, surrogate pairs, whitespace, punctuation, repeated tokens, durations, rates, routing manifests, quota states, metadata and command sequences. Each generator explicitly includes empty, minimum, maximum and immediately-outside-boundary cases where the domain permits.

Every PBT test name includes `Feature: siliconflow-ai-tts, Property N: <title>`. CI uses a fixed documented seed or prints the generated seed; fast-check shrinking remains enabled and failure output retains seed, path and minimal synthetic counterexample. No production text or Secret participates. A discovered shrunk case is added as an example regression before closure.

### 17.4 Five-language manual acceptance

For each target language, maintain at least 10 fixed non-sensitive sentences spanning short/long text, repeated words, mixed punctuation and numbers. At rate 1, reviewers record:

- international account/model/voice availability;
- non-empty playable MP3 and intelligibility/voice acceptance;
- manually annotated speakable starts;
- at least 90% of estimated starts within 500ms;
- per-language P95 absolute start error no greater than 800ms;
- ordinary and read-along playback on supported browsers;
- Edge and browser fallback behavior.

Failure blocks that language's frozen mapping and leaves Edge active. Evidence contains identifiers/version/results but no Secret or learner data.

### 17.5 Delivery checks

Before release approval: backend/frontend build, all Vitest suites, dependency vulnerability scan, SBOM, source/history/build/config/log Secret scan, routing manifest digest/evidence, security headers/CORS regression, config bounds, kill-switch rollback and no-deployment audit. This specification phase does not execute the cloud acceptance suite.

## 18. Correctness Properties

A property is a behavior that must hold for all valid generated inputs and executions. Properties complement example, integration, smoke and manual acceptance tests; they do not replace them.

### Property reflection

The acceptance-criteria prework was reviewed for logical overlap before retaining the properties below. Five per-language routing candidates were consolidated into one total frozen-routing property; timeline ordering, numeric bounds, coverage and final-end candidates were consolidated into one estimator invariant; short-window, daily-request, daily-character and concurrency candidates were consolidated into one transactional state-machine property; and response/log/metric/Secret leakage candidates were consolidated into one redaction property. Cache response projection remains separate from cache-hit accounting neutrality, and transactional limit safety remains separate from terminal resource cleanup, because neither member of either pair logically implies the other. Each remaining property therefore exercises a distinct correctness risk.

### Property 1: Provider-chain precedence and fail-safe fallback

For all request modes, provider availability states, bounded SiliconFlow failure reasons and Cost Guard decisions, the server attempt sequence is a prefix of `SiliconFlow -> Edge`; SiliconFlow is first only when globally and language-eligible, every SiliconFlow failure/denial transitions to Edge, a disabled switch or missing/invalid configuration makes zero SiliconFlow calls, and every successful server response identifies exactly the provider that produced it.

**Validates: Requirements 1.1, 1.2, 1.3, 1.4, 1.8, 3.8, 7.9, 7.10, 7.11, 7.12, 8.4, 8.5, 9.5, 11.8**

### Property 2: International endpoint confinement

For all parsed outbound URL candidates, hostnames, ports and routing identifiers, SiliconFlow eligibility is true only for HTTPS to the exact host `api.siliconflow.com` on port 443 with the fixed speech path and identifiers in an international allowlist; every `.cn`, suffix-confusable, IP, redirect or non-allowlisted candidate is rejected without transmitting a Secret.

**Validates: Requirements 2.1, 2.2, 2.3, 2.4**

### Property 3: Frozen routing is total, unique and allowlisted

For all valid frozen manifests and every Target_Language, Model_Router returns exactly one model and one Fixed_Voice contained in that manifest's international allowlists; for all missing, duplicate, extra-scope or non-allowlisted mappings, the affected language is SiliconFlow-ineligible.

**Validates: Requirements 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 13.5**

### Property 4: Client routing overrides never reach providers

For any otherwise valid request containing one or more client-controlled provider, model, voice or voice-cloning fields, request validation returns HTTP 400 before cache lookup, Cost Guard evaluation or provider invocation.

**Validates: Requirements 3.9**

### Property 5: Unicode-aware request validation

For all request bodies, normalization removes only leading/trailing Unicode whitespace, code-point length is independent of UTF-16 width, omitted rate becomes 1, and only non-empty strings within the configured 1-4000 code-point limit, exact Target_Language values and finite rates in `(0.5, 2]` can reach cache lookup.

**Validates: Requirements 4.3, 4.4, 4.5, 4.6, 4.7, 4.8**

### Property 6: Successful response projection preserves artifact meaning

For any valid cached or newly synthesized server artifact, API projection preserves audio URL, timings, cache status, voice and audio byte count, and returns `provider: "siliconflow"` exactly for SiliconFlow artifacts or `provider: "edge"` exactly for Edge artifacts.

**Validates: Requirements 4.9, 4.10, 4.11, 5.4**

### Property 7: Error and telemetry output is bounded and redacted

For all internal errors, upstream bodies, headers, Secret canaries, raw learner text, audio bytes, paths, stacks, model details, cache digests and profile values, client responses and observability outputs contain none of those values and map provider failures to a server-defined bounded reason code.

**Validates: Requirements 4.13, 8.3, 9.4, 9.9, 10.3, 10.4**

### Property 8: Cache identity is opaque and dimension-sensitive

For any valid cache identity tuple, changing provider, frozen routing version, model, voice, Target_Language, canonical rate or Normalized_Text changes the full identity digest, while the externally visible identifier is always exactly 32 lowercase hexadecimal characters and contains neither raw text nor Secret material.

**Validates: Requirements 5.2, 13.6**

### Property 9: Cache metadata serialization round trip

For any valid `TtsCacheMetadataV2`, serializing to JSON and parsing through the strict validator returns equivalent provider, routing version, model, voice, language, rate, audio fields and Word_Timing values within the documented millisecond precision.

**Validates: Requirements 13.2, 12.4**

### Property 10: Invalid cache metadata is never usable

For any mutation of valid cache metadata that makes a required field missing, wrongly typed, non-finite, out of bounds, non-allowlisted, inconsistent with the audio identifier, size, hash or timeline, cache lookup returns a miss/invalidation and never an API result.

**Validates: Requirements 5.5, 12.4**

### Property 11: Cache hits are accounting-neutral

For any authenticated user and valid matching cache entry, synthesis returns that entry before external providers and leaves short-window counts, daily request count, daily character count and global concurrency state exactly unchanged.

**Validates: Requirements 5.3, 5.4, 7.3**

### Property 12: Single-range normalization is byte-correct

For any positive audio size and syntactically valid satisfiable single byte range, normalization produces bounds within the artifact and a content length of `end - start + 1`; for any malformed, multiple or unsatisfiable range, it produces HTTP 416 semantics with total size and never reads outside the artifact.

**Validates: Requirements 5.10, 5.11**

### Property 13: Estimated timeline invariants

For any finite positive MP3 duration and generated five-language text containing speakable grapheme clusters, timeline estimation preserves unit order, assigns zero positive weight to whitespace/pure punctuation, uses grapheme rather than UTF-16 counts, produces finite non-negative monotonic bounded timings, covers at least 95% of speakable graphemes and places the final speakable end within the required tolerance; any input or output violating an invariant is rejected for Edge fallback.

**Validates: Requirements 6.1, 6.2, 6.3, 6.5, 6.6, 6.7, 6.8, 6.9, 6.12, 6.13, 13.4**

### Property 14: Punctuation alignment does not shift speech

For any speakable token sequence and any punctuation tokens inserted between its items, each inserted punctuation token inherits the preceding speakable start with no positive duration, and all later speakable start times remain equal to those from the sequence without inserted punctuation.

**Validates: Requirements 6.4**

### Property 15: Cost configuration fails closed

For all threshold configurations, SiliconFlow is eligible only when every short-window, daily-request, daily-character and concurrency value is an integer inside its documented positive bounds; every missing or invalid threshold disables SiliconFlow while leaving Edge selectable.

**Validates: Requirements 7.1, 7.2**

### Property 16: Atomic Cost Guard never exceeds limits

For any interleaving of users, Unicode code-point character counts, reserve/start/release/timeout operations and UTC timestamps, the transactional Cost Guard never authorizes starts beyond the short-window, daily-request, daily-character or global-concurrency limit; each started request is charged exactly once, releases at most once, prior-day totals remain unchanged, and one user's state does not alter another user's limits.

**Validates: Requirements 7.4, 7.5, 7.6, 7.7, 7.8, 7.13, 7.14, 7.16, 13.7**

### Property 17: Quota state serialization round trip

For any valid persistent Cost Guard state, serialization and deserialization preserve user identity, UTC day, request count, character count and reservation lifecycle fields without introducing negative values or changing limit decisions.

**Validates: Requirements 13.3**

### Property 18: SiliconFlow response acceptance is strict

For any generated upstream status, content type, body length and MP3 byte sequence, SiliconFlow returns an artifact only when status, exact audio type, configured size bounds, MP3 frame validity and finite positive duration all pass; every other combination produces a bounded provider failure and no cache publication.

**Validates: Requirements 8.2**

### Property 19: Browser fallback respects the HTTP trust boundary

For any TTS client failure, HTTP 400, 401 and 403 never invoke Browser Provider, while network failures and retryable 5xx failures invoke it when available; read-along browser fallback has no synchronized highlighting and all unavailable/error paths clear active highlighting.

**Validates: Requirements 1.6, 1.7, 8.6, 8.7, 8.8, 8.9**

### Property 20: Protected controls fail closed and clean up deterministically

For any indeterminate authentication, authorization, validation, quota, cache authorization or Secret retrieval error and any provider terminal outcome, the protected operation is denied or SiliconFlow is skipped, and each timer, stream, file handle, reservation and concurrency lease is released no more than once without bypassing a control.

**Validates: Requirements 8.10, 12.11, 12.12**

### Property 21: Structured TTS events have a fixed safe shape

For any synthesis and Cost Guard outcome, emitted application events contain all required timestamp, correlation, level, outcome, provider, reason, latency, cache, character-count and status fields with bounded types, while metric updates correspond exactly to the selected outcome and remain insensitive to raw request content.

**Validates: Requirements 10.1, 10.2**

### Property 22: Cache publication is atomic at every failure boundary

For any valid provider artifact and any injected failure before, during, or after temporary MP3 creation, metadata creation, file synchronization, audio rename, or manifest commit, cache readers observe either the previous complete valid entry or the newly committed complete valid entry, never a partial entry; any artifact that fails synthesis or metadata validation leaves no usable committed cache entry.

**Validates: Requirements 5.6, 5.7**

## 19. Security and PBT Compliance

### 19.1 Security Baseline

| Rule | Design status | Rationale |
|---|---|---|
| SECURITY-01 | Compliant | Future cache/quota stores require at-rest encryption and TLS 1.2+; local storage remains within existing deployment boundary |
| SECURITY-02 | Compliant | Deployment contract requires access logging for every network intermediary |
| SECURITY-03 | Compliant | Structured TTS logger, correlation IDs, centralized destination and redaction are defined |
| SECURITY-04 | Compliant | Existing headers are preserved; deployment acceptance adds restrictive CSP and HTTPS HSTS verification |
| SECURITY-05 | Compliant | All body fields, Unicode lengths, rates, IDs, Range and metadata are allowlist/bounds validated |
| SECURITY-06 | Compliant | Future roles are scoped to specific Secret/log/cache/quota actions/resources |
| SECURITY-07 | Compliant | Egress is exact-host port 443; public/private ingress contract is deny-by-default |
| SECURITY-08 | Compliant | Global session middleware plus per-object cache grants and restrictive same-origin behavior |
| SECURITY-09 | Compliant | Generic errors, no directory listing/public cache and supported-runtime delivery gate |
| SECURITY-10 | Compliant | No new dependency planned; exact/lockfile, scan and SBOM gates apply to any later addition |
| SECURITY-11 | Compliant | Secret, validation, Cost Guard, cache authorization and provider transport are isolated with layered controls |
| SECURITY-12 | Compliant for this feature | No new user authentication mechanism; provider Secret is backend-only and rotation-gated; existing auth controls are preserved |
| SECURITY-13 | Compliant | Strict metadata deserialization, artifact hashes, routing digests and audited config changes |
| SECURITY-14 | Compliant | 90-day tamper-evident logs, alerts and dashboards are required by deployment contract |
| SECURITY-15 | Compliant | Fail-closed controls, typed errors, global handler and deterministic cleanup are designed |

No design-stage blocking Security Baseline finding remains.

### 19.2 Partial PBT Enforcement

| Rule | Status | Rationale |
|---|---|---|
| PBT-02 | Compliant | Cache metadata and quota-state round trips are explicit properties |
| PBT-03 | Compliant | Routing, timeline, cache, accounting, range and cleanup invariants are explicit |
| PBT-07 | Compliant | Central reusable domain generators and boundary values are specified |
| PBT-08 | Compliant | Shrinking remains enabled; fixed/logged seeds and regression capture are required |
| PBT-09 | Compliant | Existing `fast-check` + Vitest stack is retained |
| PBT-01, PBT-04, PBT-05, PBT-06, PBT-10 | Advisory | Relevant design elements are included where useful, but these rules are non-blocking under selected Partial mode |

No design-stage blocking PBT finding remains.
