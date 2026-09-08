# Implementation Plan: SiliconFlow AI TTS

## Overview

本计划以现有 TypeScript、Express、React、SQLite、Vitest 和 fast-check 技术栈为基础，按增量方式把当前 Edge-only TTS 演进为 `SiliconFlow -> Edge -> Browser` 降级链。每个实现任务都必须保持现有认证 API 和 Edge 能力可用，并以 SiliconFlow 默认关闭、配置失效时 fail-closed 为前提。

计划不包含真实 Secret、云资源变更、部署、Git commit 或 Git push。任何 SiliconFlow 在线调用都只允许在任务 9.25 中执行，并且必须先由用户完成旧凭证撤销、通过后端环境或 Secret 注入提供已轮换的新 Secret；不得在聊天、命令参数、日志、证据或文件中复述、读取或写入旧 Key。

## Tasks

- [x] 1. 建立共享契约、冻结路由加载与运行时配置边界
  - [x] 1.1 定义 TTS 共享类型、受限错误和 Provider 接口
    - **Files:** `backend/src/services/tts/tts-types.ts`（新建）、`backend/src/services/tts/providers/tts-provider.ts`（新建）
    - 定义五种 `TargetLanguage`、`TtsProvider`、请求/产物/结果、时间轴、配置、availability、lease 和 bounded fallback reason；错误对象不得携带 Secret、上游 body 或原始文本。
    - 保持 `tts-service.ts` 后续可重导出 `WordTiming`、`TtsResult`、`VOICES` 和请求上限，避免破坏既有 import。
    - **Verification:** `npm run build --workspace=backend`。
    - _Requirements: 1.1, 1.8, 3.1, 4.9-4.11, 8.3, 10.3, 12.3_

  - [x] 1.2 实现冻结五语 manifest 校验与 Model Router
    - **Files:** `backend/src/services/tts/model-router.ts`（新建）、`backend/config/tts-routing/schema.json`（新建）
    - 严格校验 schema、digest、国际站 account scope、固定 host/path、恰好五语、模型/音色 allowlist、每语种唯一映射和 evidence ID；坏的全局字段全局禁用，坏的语言映射仅禁用该语言。
    - 只实现 schema/loader/router，不臆造或激活未经在线验收的模型/音色；运行时不得接受来自 API、前端或任意 env 的 model/voice override。
    - **Verification:** 构建后用测试 fixture 证明五语总映射和缺失/重复/`.cn`/digest 错误均被拒绝。
    - _Requirements: 2.3-2.8, 3.1-3.8, 11.1, 11.8, 12.13_

  - [x] 1.3 实现后端专用、fail-closed 的 TTS 运行时配置
    - **Files:** `backend/src/services/tts/tts-config.ts`（新建）
    - 读取 kill switch、后端 Secret、routing version、timeout、音频字节上限、Unicode code-point 上限、短窗口、每日请求/字符及全局并发阈值；按设计范围验证正整数和 host。
    - Secret 仅保存在闭包或私有字段中，`describeConfig`、JSON 序列化、错误和日志只能返回 availability/reason；缺失 Secret、轮换证明或任一阈值时禁用 SiliconFlow 但保留 Edge。
    - **Verification:** 构建并以不含 Secret 的配置描述输出检查 enabled/disabled reason。
    - _Requirements: 1.3, 2.1-2.2, 4.7, 7.1-7.2, 8.1, 9.1-9.7, 11.1, 11.8, 12.11_

  - [ ]* 1.4 编写配置和五语路由单元测试
    - **Files:** `backend/src/services/tts/tts-config.test.ts`（新建）、`backend/src/services/tts/model-router.test.ts`（新建）
    - 覆盖 kill switch、Secret 缺失、完整主机匹配、`.cn`/confusable、全部边界阈值、五语唯一映射、digest/evidence、语言级和全局级禁用。
    - 用 canary Secret 断言配置描述、错误和序列化结果不泄漏值。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/tts-config.test.ts src/services/tts/model-router.test.ts`。
    - _Requirements: 2.1-2.8, 3.1-3.8, 7.1-7.2, 9.2-9.6, 13.5_

- [x] 2. 实现国际站受限 transport 与 SiliconFlow Provider
  - [x] 2.1 实现固定国际站 HTTPS transport
    - **Files:** `backend/src/services/tts/providers/siliconflow-http.ts`（新建）
    - 使用 `node:https` 固定 `https://api.siliconflow.com/v1/audio/speech`、443、SNI 和 TLS 1.2+；拒绝 user-info、IP、私网/loopback/link-local DNS 结果、重定向、非固定路径和任何 `.cn`/后缀混淆主机。
    - 实现 AbortSignal timeout、流式字节上限和幂等终止清理；Authorization 只在 transport 内构造且从不返回给调用方。
    - **Verification:** 构建并用 fake DNS/HTTPS adapter 验证拒绝路径在写出请求前结束。
    - _Requirements: 2.1-2.4, 8.1, 9.3-9.4, 11.4, 12.1, 12.7, 12.12_

  - [x] 2.2 实现 SiliconFlow Provider 请求与响应边界
    - **Files:** `backend/src/services/tts/providers/siliconflow-provider.ts`（新建）
    - 只发送冻结的 model、voice、normalized input、`response_format: "mp3"` 和校验后的 speed；注入 transport、MP3 inspector 和 timeline estimator 以便离线测试。
    - 严格检查状态、解析后的 `audio/mpeg`、非零/最大 body、MP3 playability、有限正时长及时间轴；所有失败映射到 bounded reason 并丢弃音频/上游 body。
    - 在所有成功、失败、取消和 timeout 路径关闭 stream/timer；本任务不得调用真实 SiliconFlow。
    - **Verification:** `npm run build --workspace=backend`，并通过 mocked transport 证明无网络访问。
    - _Requirements: 1.4, 2.1, 4.10, 8.1-8.5, 9.9, 12.12_

  - [ ]* 2.3 编写受限 transport 与 SiliconFlow Provider 单元测试
    - **Files:** `backend/src/services/tts/providers/siliconflow-http.test.ts`（新建）、`backend/src/services/tts/providers/siliconflow-provider.test.ts`（新建）
    - 覆盖固定 request shape、TLS/host/path、重定向、DNS 防护、timeout、abort、状态、content type、body size、无效 MP3、无效 timeline 及 canary redaction。
    - 断言全部测试使用 fake transport/fake DNS，零真实外网调用。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/providers/siliconflow-http.test.ts src/services/tts/providers/siliconflow-provider.test.ts`。
    - _Requirements: 2.1-2.4, 8.1-8.4, 9.4, 9.9, 12.12_

- [x] 3. 实现 MP3 Inspector 与 Unicode 时间轴估算
  - [x] 3.1 实现有界 MP3 帧检查和时长测量
    - **Files:** `backend/src/services/tts/mp3-inspector.ts`（新建）、`backend/src/services/tts/__tests__/fixtures/mp3/`（新建非敏感合成 fixtures）
    - 跳过有界 ID3v2，解析 MPEG-1/2/2.5 Layer III 帧并按 samples/sample-rate 累计时长；允许 ID3v1 尾，拒绝少于两帧、截断、不连续、非 Layer III、越界或非有限时长。
    - fixture 必须是测试生成或可审计的非敏感短音频，不含用户数据或在线服务响应。
    - **Verification:** `npm run build --workspace=backend`，并检查每个 fixture 的预期 duration tolerance。
    - _Requirements: 4.13, 6.1, 6.12, 8.2, 12.13_

  - [x] 3.2 实现五语 grapheme-aware Speakable Unit 与 Timeline Estimator
    - **Files:** `backend/src/services/tts/timeline-estimator.ts`（新建）
    - 使用既有 tokenizer 并以 `Intl.Segmenter` grapheme 填补间隙，保留 source offset/order；空白无项，纯标点零 duration 并继承前一 speakable start。
    - 以累计权重边界分配 duration、固定最后边界，并验证有限/非负/单调/音频边界、95% coverage 和 final-end tolerance；无效时返回 typed fallback reason。
    - **Verification:** 构建并以日/粤/德/意/韩、combining mark、surrogate pair、重复词、标点和无效 duration 的示例运行 targeted tests。
    - _Requirements: 6.1-6.9, 6.12-6.15, 12.13_

  - [ ]* 3.3 编写 MP3 与时间轴示例单元测试
    - **Files:** `backend/src/services/tts/mp3-inspector.test.ts`（新建）、`backend/src/services/tts/timeline-estimator.test.ts`（新建）
    - 覆盖 CBR/VBR header、ID3、截断/不连续流、五语 Unicode、CJK grapheme、combining mark、astral symbol、空白、混合标点、重复 token 和所有时间轴失败条件。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/mp3-inspector.test.ts src/services/tts/timeline-estimator.test.ts`。
    - _Requirements: 6.1-6.9, 6.12-6.15, 8.2_

- [x] 4. 抽取 Edge Provider 并建立服务端 Provider Chain
  - [x] 4.1 抽取 Edge Provider 并保持兼容 façade
    - **Files:** `backend/src/services/tts/providers/edge-provider.ts`（新建）、`backend/src/services/tts-service.ts`（修改）
    - 将当前 `MsEdgeTTS`、SSML escaping、word-boundary parsing、五语 `VOICES`、timeout 和 stream cleanup 抽到 adapter；保留 façade 导出和既有 Edge 行为。
    - 先让 façade 通过新 adapter 完成 Edge-only 合成，确保重构过程中没有未接线组件或 API 回归。
    - **Verification:** 运行既有 `tts-service.test.ts` 并构建后端；不得要求真实 SiliconFlow。
    - _Requirements: 1.3, 3.8, 4.9, 4.11, 6.14, 8.5, 12.12_

  - [x] 4.2 实现 Provider Chain 并接入 SiliconFlow-first/Edge fallback
    - **Files:** `backend/src/services/tts/provider-chain.ts`（新建）、`backend/src/services/tts-service.ts`（修改）
    - 按 config/language availability 形成 `SiliconFlow -> Edge` 前缀；所有 SiliconFlow bounded failure 和费用 denial 转 Edge；双服务端 retryable failure 转 sanitized 503。
    - 将 SiliconFlow provider 接入 façade，但保持 kill switch 默认关闭；结果 provider 必须和实际产物一致，失败产物不得跨 provider 复用。
    - **Verification:** 构建并以 fake provider 执行全部 availability/failure 序列。
    - _Requirements: 1.1-1.5, 1.8, 3.8, 7.9-7.12, 8.4-8.5, 9.5, 11.8, 12.11_

  - [ ]* 4.3 编写 Provider Chain 与 Edge 回归测试
    - **Files:** `backend/src/services/tts/provider-chain.test.ts`（新建）、`backend/src/services/tts-service.test.ts`（修改）
    - 覆盖 disabled/missing/invalid config、每个 SiliconFlow/cost reason、Edge success、Edge failure、provider projection、parseTimings 兼容和资源终止事件重复触发。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/provider-chain.test.ts src/services/tts-service.test.ts`。
    - _Requirements: 1.1-1.5, 1.8, 4.9-4.11, 8.4-8.5, 12.12_

- [x] 5. 实现 provider-aware 原子缓存与严格 metadata
  - [x] 5.1 实现不透明 cache identity 和 metadata v2 严格解析
    - **Files:** `backend/src/services/tts/tts-cache.ts`（新建）
    - 使用 length-prefixed canonical encoding 和完整 SHA-256 覆盖 provider、routing version、model、voice、language、canonical rate 和 normalized text；URL 仅暴露前 32 位小写十六进制。
    - 将 JSON 作为 `unknown` 验证 schema、allowlist、identifier、finite bounds、audio filename/size/hash、duration 和 timings；不得存储 raw text 或 Secret。
    - **Verification:** 构建并以有效/畸形 metadata fixture 检查 parser 决策。
    - _Requirements: 5.1-5.5, 9.4, 12.4, 12.13, 13.2, 13.6_

  - [x] 5.2 实现缓存 lookup、原子发布、失效与 legacy migration-on-read
    - **Files:** `backend/src/services/tts/tts-cache.ts`（修改）
    - 用同目录 exclusive temp、fsync/close、先 MP3 rename、最后 manifest commit 和目录 fsync；任一失败清理 temp，manifest 前 orphan 不可读。
    - 有效命中返回完整 artifact；缺失、hash/size/timeline 不一致时 quarantine/remove 并 miss；Edge legacy 条目必须完整验证后发布 v2，不能仅信任文件名。
    - **Verification:** 用注入式 fs failure points 验证每个边界只能观察旧完整条目或新完整条目。
    - _Requirements: 5.3-5.7, 12.4, 12.12-12.13_

  - [ ]* 5.3 编写缓存 identity、metadata、迁移和原子发布单元测试
    - **Files:** `backend/src/services/tts/tts-cache.test.ts`（新建）
    - 覆盖全部 identity 维度、截断碰撞校验、unknown JSON、损坏 MP3/metadata、legacy migration、不可变命中和每个 publication failure point。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/tts-cache.test.ts`。
    - _Requirements: 5.1-5.7, 12.4, 13.2, 13.6_

- [ ] 6. 实现 SQLite Grant 与硬性费用保护
  - [x] 6.1 添加 TTS quota reservation 与 cache grant migration
    - **Files:** `backend/src/db/schema.sql`（修改）、`backend/src/db/database.ts`（修改）、`backend/src/db/database.test.ts`（修改）
    - 添加 `tts_daily_quota`、`tts_cost_reservations`、`tts_cache_grants` 及设计中的 CHECK/FK/PK/index；迁移必须 additive、`IF NOT EXISTS`、事务安全且不重建既有业务表。
    - 把适用表加入 ownership/migration/integrity 检查，但不得把 quota/grant 误当作可由首位管理员认领的 legacy 内容。
    - **Verification:** 在空库和既有临时库上各运行两次 migration，比较既有业务记录数并检查 FK/index。
    - _Requirements: 5.8, 7.7, 7.15-7.16, 11.3, 12.13_

  - [x] 6.2 实现原子 reserve/markStarted/release Cost Guard
    - **Files:** `backend/src/services/tts/tts-cost-guard.ts`（新建）
    - 使用 `better-sqlite3` immediate transaction 原子完成 stale expiry、用户短窗口、UTC 每日请求/字符、全局 active lease 检查与 reservation insert。
    - `markStarted` 只允许 `reserved -> started` 并精确记账一次；`release` 幂等；started 失败不退款，pre-start 失败不收费，重启恢复每日使用和活动状态。
    - 注入 clock/ID，按 Unicode code point 计费并隔离 user；持久化不确定性必须 skip SiliconFlow，不得 fail-open。
    - **Verification:** 构建并以临时 SQLite 顺序模拟 midnight、restart、duplicate terminal events 和竞争 reserve。
    - _Requirements: 7.3-7.16, 10.2, 12.11-12.12, 13.3, 13.7_

  - [ ] 6.3 实现用户 cache grant 的幂等写入与 fail-closed 查询
    - **Files:** `backend/src/services/tts/tts-cache.ts`（修改）
    - 暴露 grant-after-valid-hit/commit 和 `hasGrant(userId, cacheId)`；使用参数化 SQL、同一用户幂等、跨用户隔离，DB 错误不得授予访问。
    - 保证 grant 只在 metadata/audio 完整有效后创建，未授权/缺失/畸形 ID 对外统一由路由返回 404。
    - **Verification:** 以两用户临时库验证共享 cache identity 只有分别完成 POST 后才各自可访问。
    - _Requirements: 5.8, 5.12, 12.5, 12.8, 12.11_

  - [ ]* 6.4 编写 Cost Guard、restart 和 grant 隔离测试
    - **Files:** `backend/src/services/tts/tts-cost-guard.test.ts`（新建）、`backend/src/services/tts/tts-cache-grants.test.ts`（新建）
    - 覆盖每个阈值边界、用户隔离、UTC 切换、close/reopen、pre-start/started failure、exactly-once charge/release、stale lease 和 grant DB failure。
    - **Verification:** `npm run test --workspace=backend -- src/services/tts/tts-cost-guard.test.ts src/services/tts/tts-cache-grants.test.ts`。
    - _Requirements: 5.8, 7.3-7.16, 12.8, 12.11-12.12, 13.3, 13.7_

- [ ] 7. 完成 cache-first 编排、严格路由、Range 与脱敏可观测性
  - [x] 7.1 实现固定 shape 的 TTS observability
    - **Files:** `backend/src/services/tts/tts-observability.ts`（新建）
    - 输出 JSON event 和 bounded metrics：timestamp、校验后的 correlation ID、level、outcome、provider、fallback reason、elapsed、cache hit、code-point count、HTTP status、quota/concurrency counters。
    - 统一移除 user ID、PII、raw text、Secret/header/cookie、audio、上游 body、model error、完整 cache digest；非安全 metric sink 失败不得改变控制流。
    - **Verification:** 构建并用 canary values 检查 serialized logs/labels 全部不包含敏感输入。
    - _Requirements: 9.4, 10.1-10.4, 10.9, 12.10_

  - [ ] 7.2 将 cache-first、Cost Guard、Provider Chain、grant 和 cleanup 接入 façade
    - **Files:** `backend/src/services/tts-service.ts`（修改）
    - 首尾 Unicode whitespace 规范化和 code-point 上限必须在 cache/provider 前；按 provider 优先级 lookup，有效命中先 grant 后返回且零 quota/concurrency。
    - SiliconFlow miss 才 reserve；transport 写出前 markStarted；所有 terminal path 在 `finally` 幂等 release；有效结果 commit 后 grant，失败不得产生可用缓存。
    - 保留旧 façade 导出和 response shape；provider/voice/bytes/timings 必须来自实际 artifact。
    - **Verification:** 用 fake provider/cache/cost store 验证调用顺序及命中/失败状态快照。
    - _Requirements: 1.1-1.5, 4.7-4.11, 5.3-5.8, 7.3-7.13, 8.10, 12.3, 12.11-12.12_

  - [ ] 7.3 严格实现 POST 校验、授权音频读取与单 Range 语义
    - **Files:** `backend/src/routes/tts.ts`（修改）
    - POST 只接受 `text`、`language`、可选 `rate`，拒绝 provider/model/voice/voice-cloning key；类型、Unicode whitespace、五语、finite `(0.5, 2]` 和 code-point limit 错误统一现有 `{ error, message }` 400。
    - GET 在 metadata/grant 验证后支持 full、`start-end`、`start-`、`-suffix`；multiple/malformed/unsatisfiable 均 416 + `bytes */size`，缺失/畸形/未授权统一非披露 404。
    - 流错误调用 `next(error)`；400/401/403/503/500 不得暴露 stack、path、配置、upstream body 或 Secret。
    - **Verification:** 构建并用 Supertest 验证认证先于 TTS 处理及完整 Range header/content-length 矩阵。
    - _Requirements: 3.9-3.10, 4.1-4.13, 5.8-5.12, 8.3, 8.5, 9.9, 12.1, 12.5, 12.8-12.9_

  - [ ] 7.4 补全全局错误处理与 TTS redacted terminal logging
    - **Files:** `backend/src/server.ts`（修改）
    - 在所有路由后安装四参数 global error middleware；headers 未发送时返回 generic production error，stream 已开始时安全销毁；通过 TTS logger 记录 bounded event。
    - 保持既有 same-origin、session、CORS 和安全 header 次序/行为，不为 TTS 放宽任何全局安全控制。
    - **Verification:** `npm run test --workspace=backend -- src/server-security.test.ts src/authentication-boundary.test.ts`。
    - _Requirements: 4.2, 4.12-4.13, 8.10, 10.3, 12.1-12.4, 12.7-12.9, 12.11-12.13_

  - [ ]* 7.5 编写真实 Express/SQLite/cache 集成测试
    - **Files:** `backend/src/routes/tts.integration.test.ts`（新建）、`backend/src/services/tts/tts-orchestration.integration.test.ts`（新建）
    - 用 Supertest、临时 DB/cache 和 fake providers 覆盖 401/403 前置、严格请求、legacy response、cache-before-cost、用户 grant、full/range/416、daily restart、并发 reservation 和双 provider 503。
    - 注入 HTTP/fs/DB/stream 错误，监听 unhandled rejection，并断言 response/log 不含 canary Secret、文本、body、path 或 stack。
    - **Verification:** `npm run test --workspace=backend -- src/routes/tts.integration.test.ts src/services/tts/tts-orchestration.integration.test.ts`。
    - _Requirements: 1.1-1.8, 4.1-4.13, 5.1-5.12, 7.3-7.16, 8.1-8.10, 9.3-9.9, 10.1-10.4, 12.1-12.4, 12.11-12.13_

- [ ] 8. 实现前端状态感知 Browser 降级与无伪同步跟读
  - [x] 8.1 收紧前端 TTS API 类型和状态边界
    - **Files:** `frontend/src/api/client.ts`（修改）
    - 将 `provider` 改为必填 `'siliconflow' | 'edge'` 并移除遗留 `volc`；保留 `ApiError.status` 作为 fallback classifier 的唯一 HTTP 信任边界。
    - 不增加 model/voice/cloning 请求参数、UI 控件、Secret 或 provider 内部错误。
    - **Verification:** `npm run build --workspace=frontend`。
    - _Requirements: 1.8, 3.9-3.10, 4.9-4.11, 9.3_

  - [x] 8.2 实现普通朗读和跟读的状态感知 Browser fallback
    - **Files:** `frontend/src/utils/tts.ts`（修改）
    - 新增纯 `classifyTtsFailure`：400/401/403 只显示错误且不调用 browser；network/5xx 在可用时 browser fallback，否则 unavailable。
    - 普通朗读播放 browser speech；跟读 browser fallback 必须先清除 highlight、完全禁用 token timer，并在 end/error/cancel/playback failure 上 exactly-once complete/cleanup。
    - 服务端 timings 为空或不可对齐时不得宣称同步；标点继承前一 speakable start 且不能推动后续 speakable token。
    - **Verification:** 前端构建并以 mock Audio/SpeechSynthesis 执行 success/error/cancel 状态矩阵。
    - _Requirements: 1.5-1.7, 6.4, 6.15, 8.6-8.9, 12.12_

  - [ ]* 8.3 编写前端 fallback、跟读 cleanup 与标点对齐测试
    - **Files:** `frontend/src/utils/tts.test.ts`（新建）、`frontend/src/utils/tts-align.test.ts`（修改）
    - 覆盖 400/401/403、network/500/503、browser 缺失、普通朗读、无 highlight 跟读、onend/onerror/cancel exactly-once、空 timings 及混合标点。
    - **Verification:** `npm run test --workspace=frontend -- src/utils/tts.test.ts src/utils/tts-align.test.ts`。
    - _Requirements: 1.6-1.7, 6.4, 6.15, 8.6-8.9_

- [ ] 9. 完成 PBT、五语验收工具和显式在线音质验收
  - [ ]* 9.1 创建可复用 fast-check domain generators 与可复现 runner
    - **Files:** `backend/src/services/tts/__tests__/arbitraries.ts`（新建）、`frontend/src/utils/tts-arbitraries.ts`（新建）
    - 覆盖五语 Unicode、CJK、grapheme、combining mark、surrogate pair、空白、标点、重复 token、duration、rate、route、quota、metadata 和并发 command；显式包含 empty/min/max/just-outside。
    - 每个 property 至少 100 runs，保留 shrinking，固定或打印 seed/path/minimal synthetic counterexample；不得使用生产文本或 Secret。
    - **Verification:** 用一个故意失败的本地示例确认 seed/shrink 输出后移除该示例，再运行 targeted PBT。
    - _Requirements: 13.8-13.12; PBT-07, PBT-08, PBT-09_

  - [ ]* 9.2 编写 Property 1：Provider-chain precedence and fail-safe fallback
    - **Files:** `backend/src/services/tts/__tests__/properties/property-01-provider-chain.test.ts`（新建）
    - **Property 1:** 对生成的 availability、failure reason、cost decision 和模式，尝试序列只能是 `SiliconFlow -> Edge` 的前缀且结果 provider 精确。
    - **Verification:** 至少 100 runs，输出可复现 seed；失败 shrunk case 转示例回归。
    - **Validates: Requirements 1.1-1.4, 1.8, 3.8, 7.9-7.12, 8.4-8.5, 9.5, 11.8**

  - [ ]* 9.3 编写 Property 2：International endpoint confinement
    - **Files:** `backend/src/services/tts/__tests__/properties/property-02-endpoint-confinement.test.ts`（新建）
    - **Property 2:** 仅固定 HTTPS host/443/path 和国际 allowlist 标识可用；`.cn`、IP、confusable、redirect 和其他输入在 Secret 发出前拒绝。
    - **Verification:** 至少 100 runs，含 DNS/private-range 生成案例。
    - **Validates: Requirements 2.1-2.4**

  - [ ]* 9.4 编写 Property 3：Frozen routing is total, unique and allowlisted
    - **Files:** `backend/src/services/tts/__tests__/properties/property-03-frozen-routing.test.ts`（新建）
    - **Property 3:** 有效 manifest 对五语各返回唯一 allowlisted model/voice；缺失、重复、scope/allowlist 错误使对应范围不可用。
    - **Verification:** 至少 100 runs，验证所有 Target_Language 与畸形 manifest mutation。
    - **Validates: Requirements 3.1-3.8, 13.5**

  - [ ]* 9.5 编写 Property 4：Client routing overrides never reach providers
    - **Files:** `backend/src/services/tts/__tests__/properties/property-04-routing-overrides.test.ts`（新建）
    - **Property 4:** 任一 provider/model/voice/cloning override 都在 cache/cost/provider 调用前得到 400。
    - **Verification:** 生成 override key 组合并用 spies 断言零下游调用。
    - **Validates: Requirements 3.9**

  - [ ]* 9.6 编写 Property 5：Unicode-aware request validation
    - **Files:** `backend/src/services/tts/__tests__/properties/property-05-unicode-validation.test.ts`（新建）
    - **Property 5:** 仅裁首尾 Unicode whitespace、按 code point 限长、rate 默认 1，且只有有效五语/文本/rate 到达 cache。
    - **Verification:** 生成 BMP/astral/combining/边界长度和非 finite rate。
    - **Validates: Requirements 4.3-4.8**

  - [ ]* 9.7 编写 Property 6：Successful response projection preserves artifact meaning
    - **Files:** `backend/src/services/tts/__tests__/properties/property-06-response-projection.test.ts`（新建）
    - **Property 6:** 任一有效 cached/new artifact 的 URL、timings、cached、voice、bytes、provider 投影不改变语义。
    - **Verification:** 生成两 provider artifact 和 cache 状态执行 round-trip projection。
    - **Validates: Requirements 4.9-4.11, 5.4**

  - [ ]* 9.8 编写 Property 7：Error and telemetry output is bounded and redacted
    - **Files:** `backend/src/services/tts/__tests__/properties/property-07-redaction.test.ts`（新建）
    - **Property 7:** response/log/metric 对生成的 Secret、header、body、原文、audio、path、stack、digest、profile canary 全不泄漏，仅 bounded reason。
    - **Verification:** 对序列化输出做 canary absence 和 reason allowlist 断言。
    - **Validates: Requirements 4.13, 8.3, 9.4, 9.9, 10.3-10.4**

  - [ ]* 9.9 编写 Property 8：Cache identity is opaque and dimension-sensitive
    - **Files:** `backend/src/services/tts/__tests__/properties/property-08-cache-identity.test.ts`（新建）
    - **Property 8:** 改变任一 identity 维度必须改变 full digest，外部 ID 恒为 32 位小写 hex 且不含原文/Secret。
    - **Verification:** 逐维 mutation，不以 hash collision 不可能为假设，校验 full digest/metadata collision guard。
    - **Validates: Requirements 5.2, 13.6**

  - [ ]* 9.10 编写 Property 9：Cache metadata serialization round trip
    - **Files:** `backend/src/services/tts/__tests__/properties/property-09-cache-roundtrip.test.ts`（新建）
    - **Property 9:** 有效 metadata JSON serialize/strict parse 后字段与 timings 在毫秒精度内等价。
    - **Verification:** 使用 domain metadata generator 和自动 shrinking。
    - **Validates: Requirements 13.2, 12.4; PBT-02**

  - [ ]* 9.11 编写 Property 10：Invalid cache metadata is never usable
    - **Files:** `backend/src/services/tts/__tests__/properties/property-10-invalid-cache.test.ts`（新建）
    - **Property 10:** 任一 required/type/bound/allowlist/id/size/hash/timeline mutation 都只能 miss/invalidate，不能返回 API 结果。
    - **Verification:** 对有效 metadata 做单字段 mutation 并检查无 usable entry。
    - **Validates: Requirements 5.5, 12.4**

  - [ ]* 9.12 编写 Property 11：Cache hits are accounting-neutral
    - **Files:** `backend/src/services/tts/__tests__/properties/property-11-cache-accounting.test.ts`（新建）
    - **Property 11:** 任一有效 hit 在 provider 前返回，short/daily chars/daily requests/concurrency 快照完全不变。
    - **Verification:** 生成用户、entry 和 guard state，比较调用前后状态。
    - **Validates: Requirements 5.3-5.4, 7.3**

  - [ ]* 9.13 编写 Property 12：Single-range normalization is byte-correct
    - **Files:** `backend/src/services/tts/__tests__/properties/property-12-range.test.ts`（新建）
    - **Property 12:** satisfiable 单 Range 归一化后边界/length 正确，malformed/multiple/unsatisfiable 恒为 416 且不越界读取。
    - **Verification:** 生成正 size 和三种 Range 形式及畸形输入。
    - **Validates: Requirements 5.10-5.11**

  - [ ]* 9.14 编写 Property 13：Estimated timeline invariants
    - **Files:** `backend/src/services/tts/__tests__/properties/property-13-timeline.test.ts`（新建）
    - **Property 13:** 五语可发音 grapheme 的 order、zero-weight、finite/nonnegative/monotonic/bounds、coverage 和 final-end 恒成立，违例触发 Edge fallback。
    - **Verification:** 生成 Unicode 文本和 duration，至少 100 runs。
    - **Validates: Requirements 6.1-6.3, 6.5-6.9, 6.12-6.13, 13.4**

  - [ ]* 9.15 编写 Property 14：Punctuation alignment does not shift speech
    - **Files:** `backend/src/services/tts/__tests__/properties/property-14-punctuation.test.ts`（新建）
    - **Property 14:** 插入任意纯标点只继承前一 start、duration 为 0，后续 speakable start 与未插入序列相等。
    - **Verification:** 对五语 token 序列随机插入混合 Unicode 标点。
    - **Validates: Requirements 6.4**

  - [ ]* 9.16 编写 Property 15：Cost configuration fails closed
    - **Files:** `backend/src/services/tts/__tests__/properties/property-15-cost-config.test.ts`（新建）
    - **Property 15:** 只有全部阈值为文档范围内正整数时 SiliconFlow eligible，其余均禁用且 Edge 可选。
    - **Verification:** 生成 missing/zero/negative/fraction/just-outside/max 值。
    - **Validates: Requirements 7.1-7.2**

  - [ ]* 9.17 编写 Property 16：Atomic Cost Guard never exceeds limits
    - **Files:** `backend/src/services/tts/__tests__/properties/property-16-cost-guard.test.ts`（新建）
    - **Property 16:** 任意多用户 reserve/start/release/timeout/UTC interleaving 不超四类上限，charge/release exactly once，日期和用户隔离。
    - **Verification:** 使用 fast-check commands 与简化 reference model；失败保留 seed/path。
    - **Validates: Requirements 7.4-7.8, 7.13-7.14, 7.16, 13.7**

  - [ ]* 9.18 编写 Property 17：Quota state serialization round trip
    - **Files:** `backend/src/services/tts/__tests__/properties/property-17-quota-roundtrip.test.ts`（新建）
    - **Property 17:** quota state serialize/read 后 user/date/count/reservation lifecycle 和 limit decision 不变且无负值。
    - **Verification:** 使用有效持久状态 generator 和临时 SQLite read-back。
    - **Validates: Requirements 13.3; PBT-02**

  - [ ]* 9.19 编写 Property 18：SiliconFlow response acceptance is strict
    - **Files:** `backend/src/services/tts/__tests__/properties/property-18-provider-response.test.ts`（新建）
    - **Property 18:** 只有 status/type/size/MP3/duration 全通过才产出 artifact，其他组合均 bounded failure 且零 cache publication。
    - **Verification:** 生成 response tuple 和合成 MP3 bytes，全程 fake transport。
    - **Validates: Requirements 8.2**

  - [ ]* 9.20 编写 Property 19：Browser fallback respects the HTTP trust boundary
    - **Files:** `frontend/src/utils/tts-fallback.property.test.ts`（新建）
    - **Property 19:** 400/401/403 永不 browser fallback，network/5xx 可 fallback；read-along 无同步 highlight，全部失败路径清理。
    - **Verification:** 生成 status/error/browser availability/terminal event 序列并检查 exactly-once callback。
    - **Validates: Requirements 1.6-1.7, 8.6-8.9**

  - [ ]* 9.21 编写 Property 20：Protected controls fail closed and clean up deterministically
    - **Files:** `backend/src/services/tts/__tests__/properties/property-20-fail-closed-cleanup.test.ts`（新建）
    - **Property 20:** auth/authorization/validation/quota/cache/Secret 不确定性拒绝或跳过 SiliconFlow，timer/stream/file/lease 最多释放一次。
    - **Verification:** 生成 failure point 与重复 terminal event interleaving。
    - **Validates: Requirements 8.10, 12.11-12.12**

  - [ ]* 9.22 编写 Property 21：Structured TTS events have a fixed safe shape
    - **Files:** `backend/src/services/tts/__tests__/properties/property-21-events.test.ts`（新建）
    - **Property 21:** 每个 synthesis/cost outcome 都有固定 bounded 字段和准确 metric 更新，labels 不随原文内容变化。
    - **Verification:** 生成 outcome/provider/reason/timing/cache/count 并验证 schema 与 counter delta。
    - **Validates: Requirements 10.1-10.2**

  - [ ]* 9.23 编写 Property 22：Cache publication is atomic at every failure boundary
    - **Files:** `backend/src/services/tts/__tests__/properties/property-22-cache-publication.test.ts`（新建）
    - **Property 22:** 在 temp/write/fsync/rename/manifest 任一注入失败下，reader 只能见旧完整或新完整 entry，永不见 partial。
    - **Verification:** 生成 failure boundary 和原有 entry 状态，检查 filesystem model 与实际 temp dir。
    - **Validates: Requirements 5.6-5.7**

  - [ ]* 9.24 实现离线五语验收 corpus、CLI 和证据校验器
    - **Files:** `backend/src/services/tts/__tests__/fixtures/timeline-acceptance-corpus.json`（新建）、`tools/tts-acceptance.ts`（新建）、`tools/tts-acceptance.test.ts`（新建）、`package.json`（修改）
    - 每语种至少 10 条固定非敏感句子，覆盖短/长、重复词、混合标点和数字，并存放人工起点 schema；CLI 支持 fake transport 离线验证 corpus、MP3、coverage、90%/500ms 和 P95/800ms 计算。
    - CLI 默认不得联网；live 模式必须显式 flag、rotation attestation、后端 env Secret 和候选非 Secret routing 输入齐全，输出必须经过 redaction schema。
    - **Verification:** 运行 CLI 离线模式和单元测试，确认无 Secret 环境时 live 模式 fail-closed 且零网络调用。
    - _Requirements: 2.5-2.8, 6.10-6.11, 9.1, 11.7, 13.8-13.12_

  - [ ]* 9.25 执行需要“已轮换的新 Secret”的显式 SiliconFlow 在线五语音质验收
    - **Gate:** 仅当用户确认旧凭证已撤销并通过后端环境变量或受控 Secret 注入提供“已轮换的新 Secret”后执行；不得要求用户把 Secret 粘贴到聊天，不得读取、打印、复述或尝试使用任何聊天中暴露的旧 Key。Gate 不满足时保持本任务未完成、保持 kill switch 关闭并继续使用 Edge。
    - **Files:** `backend/config/tts-routing/<new-immutable-version>.json`（仅全五语通过后新建）、`aidlc-docs/construction/siliconflow-ai-tts/acceptance-evidence/<run-id>.json`（新建、仅非敏感证据）
    - 使用任务 9.24 CLI 对候选五语 model/voice 各运行固定 corpus，验证国际 `.com` 账号可用、Playable MP3、duration、coverage、90%/500ms、P95/800ms，并记录人工 intelligibility/voice acceptance；任一语言失败就不推广该映射并保留 Edge fallback。
    - 输出只含 routing/evidence ID、状态、时间戳和聚合指标；不得含 Secret、Authorization、原文用户数据、完整上游 body 或音频 bytes。不得修改既有 immutable manifest，不得部署、提交或推送。
    - **Verification:** 验收后运行 Secret scan 与 manifest digest 校验；只有五语全部成功和 reviewer acceptance 时才允许设置新的 `Frozen_Routing_Version` 候选。
    - _Requirements: 2.5-2.8, 3.2-3.8, 6.10-6.11, 9.1-9.9, 11.7-11.10_

- [ ] 10. 完成非 Secret 配置、验收工件与交付回归门禁
  - [ ] 10.1 添加非 Secret 环境和未来部署配置示例
    - **Files:** `backend/.env.example`（修改）、`desktop/env.example`（修改）、`backend/config/tts-deployment.example.json`（新建）
    - 列出 kill switch、host allowlist、routing version、timeout、request/audio limits、全部 cost thresholds、cache/log destination、Secret resource reference 和 rotation attestation reference；只能使用明显 placeholder，绝不放 Secret 值。
    - 表达单实例 SQLite 限制、多实例共享事务 store 要求、TLS/at-rest encryption、端口/egress、least privilege、90-day tamper-evident logs、alerts/dashboard 和 rollback switch。
    - **Verification:** 配置 schema/loader dry-run；扫描确认无 `VITE_*` Secret 和非 placeholder credential。
    - _Requirements: 9.2-9.7, 10.5-10.8, 11.1-11.8, 12.1-12.7, 12.9-12.10_

  - [ ] 10.2 编写不执行部署的配置与验收 runbook
    - **Files:** `aidlc-docs/construction/siliconflow-ai-tts/deployment-acceptance.md`（新建）、`aidlc-docs/construction/siliconflow-ai-tts/rotation-attestation.example.json`（新建）
    - 记录 Secret 注入/轮换证明、五语、absence、所有 Edge/Browser fallback、cache/Range、timeline、quota/concurrency、redaction、security headers/CORS、kill switch rollback 和证据格式。
    - 明确云日志/存储/网络/IAM 条件检查及多实例阻塞条件；所有步骤只能检查/产证，不得创建或修改云资源，不得执行 Git commit/push。
    - **Verification:** 校对所有 Requirement 11.7 场景都有非部署检查项，JSON example 只含非 Secret 状态/时间戳/reference。
    - _Requirements: 9.1-9.8, 10.5-10.8, 11.1-11.10, 12.1-12.10_

  - [ ] 10.3 实现 Secret 扫描、依赖/SBOM 与构建回归脚本
    - **Files:** `tools/verify-tts-delivery.mjs`（新建）、`package.json`（修改）
    - 以参数数组安全调用 backend/frontend tests/build、dependency audit、SBOM、source/current-history/build/config/log Secret scan、manifest digest/evidence、CORS/security headers 和 no-deployment audit；输出机器可读 summary。
    - scan 必须检测 SiliconFlow credential pattern 和配置的 canary，排除合法 placeholder 但不得打印命中 Secret 全值；high-severity/supported-runtime failure、PBT failure 或非 placeholder credential 必须阻塞。
    - 不新增未批准依赖；如实现中确需依赖，必须使用官方 registry、精确版本/lockfile、漏洞检查和 SBOM 更新。
    - **Verification:** dry-run、canary fixture fail、clean fixture pass；命令中不得包含部署、commit 或 push。
    - _Requirements: 9.8, 11.9-11.10, 12.2, 12.4-12.10, 13.1, 13.10-13.13_

  - [ ]* 10.4 编写交付验证脚本测试并运行完整回归
    - **Files:** `tools/verify-tts-delivery.test.mjs`（新建）
    - 覆盖 placeholder/realistic canary、redacted finding、history/build/config/log 输入、audit/SBOM/build failure propagation 和禁止 deployment/Git action。
    - **Verification:** 运行 `npm test`、`npm run build:backend`、`npm run build:frontend` 及交付验证脚本；记录 PBT seed、dependency/SBOM 和 Secret scan 非敏感摘要。
    - _Requirements: 9.8, 11.7-11.10, 12.2, 12.4-12.10, 13.1, 13.10-13.13_

- [ ] 11. Final checkpoint - Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.
  - 确认 SiliconFlow 在无已轮换新 Secret、无有效轮换证明或无已验收冻结路由时保持关闭，Edge 与 Browser fallback 正常。
  - 确认未部署、未创建/修改云资源、未写入真实 Secret、未执行 Git commit 或 Git push。

## Notes

- 任务按实现依赖组织；每个叶子任务均可由 `spec-task-execution` 单独执行，并以列出的文件范围和验证命令收敛。
- 按 Fast Task 规则，带 `*` 的测试/验收子任务为可选任务，执行时需显式启动；但 Requirement 13 将 PBT-02、PBT-03、PBT-07、PBT-08、PBT-09 及相应属性作为发布阻塞门禁，不能在发布验收中静默跳过。
- 任务 9.25 是唯一允许真实 SiliconFlow 在线请求的任务。它必须等待用户通过安全后端注入提供已轮换的新 Secret；旧 Key 永远不得被复述、读取或使用。
- 所有普通 CI、单元、集成和 PBT 必须使用 fake provider/transport、合成 fixture 和非敏感文本，不依赖真实 Edge 或 SiliconFlow 网络。
- 不得在本计划执行期间部署、创建或修改云资源、Git commit、Git push 或发布仓库。

### Extension Compliance

- **Security Baseline:** SECURITY-01 至 SECURITY-15 均由实现、测试或未来部署配置/验收任务覆盖；云专属控制只生成非部署配置与证据，不执行资源变更。当前任务计划无阻塞缺口。
- **Partial PBT:** PBT-02、PBT-03、PBT-07、PBT-08、PBT-09 由任务 9.1-9.23 和 10.3-10.4 覆盖；其余 PBT 规则保持建议性但设计中的 22 条属性均有独立任务。当前任务计划无阻塞缺口。

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "6.1"] },
    { "id": 1, "tasks": ["1.2", "3.1", "6.2", "8.1"] },
    { "id": 2, "tasks": ["1.3", "2.1", "3.2", "5.1", "7.1", "8.2"] },
    { "id": 3, "tasks": ["2.2", "5.2", "8.3"] },
    { "id": 4, "tasks": ["4.1", "6.3", "1.4", "2.3", "3.3", "5.3"] },
    { "id": 5, "tasks": ["4.2"] },
    { "id": 6, "tasks": ["4.3", "6.4"] },
    { "id": 7, "tasks": ["7.2"] },
    { "id": 8, "tasks": ["7.3", "7.4"] },
    { "id": 9, "tasks": ["7.5"] },
    { "id": 10, "tasks": ["9.1", "9.24", "10.1"] },
    { "id": 11, "tasks": ["10.2", "10.3"] },
    { "id": 12, "tasks": ["9.2", "9.3", "9.4", "9.5", "9.6", "9.7", "9.8", "9.9", "9.10", "9.11", "9.12", "9.13", "9.14", "9.15", "9.16", "9.17", "9.18", "9.19", "9.20", "9.21", "9.22", "9.23", "10.4"] },
    { "id": 13, "tasks": ["9.25"] }
  ]
}
```
